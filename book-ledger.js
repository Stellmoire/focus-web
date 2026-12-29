import {validateClock,validateSnapshot,reconcileRecord,resolveSnapshots,compareClocks} from './sync-records.js';
import {same} from './lab-backup.js';
import {validateBackup} from './core.js';
const check=(condition,message)=>{if(!condition)throw Error(message)};
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(x);
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x)&&(Object.getPrototypeOf(x)===Object.prototype||Object.getPrototypeOf(x)===null);
const fields=(x,keys)=>object(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const validRevision=x=>Number.isSafeInteger(x)&&x>=0&&x<Number.MAX_SAFE_INTEGER;
const validId=x=>typeof x==='string'&&x.length>0&&x.length<=200&&x.trim()===x&&!/[\u0000-\u001f\u007f]/u.test(x);
const MAX_ENTRIES=4096;
function bookMap(books){
 check(Array.isArray(books)&&books.length<=1000,'Некорректная библиотека журнала');
 const map=new Map();
 for(const b of books){
  check(object(b)&&validId(b.id)&&typeof b.text==='string'&&typeof b.title==='string'&&!map.has(b.id),'Некорректный или повторный ID книги');
  map.set(b.id,b);
 }
 return map;
}
function tick(clock,device){
 return validateClock({...clock,[device]:(clock[device]??0)+1});
}
export function validateBookLedger(ledger,books,revision){
 check(fields(ledger,['format','version','deviceId','revision','entries'])&&ledger.format==='focus-book-ledger'&&ledger.version===1&&uuid(ledger.deviceId)&&validRevision(revision)&&ledger.revision===revision&&Array.isArray(ledger.entries)&&ledger.entries.length<=MAX_ENTRIES,'Журнал версий не соответствует ревизии библиотеки');
 const map=bookMap(books),ids=new Set(),entries=[];
 for(const raw of ledger.entries){
  check(fields(raw,['id','clock','deleted'])&&validId(raw.id)&&typeof raw.deleted==='boolean'&&!ids.has(raw.id),'Некорректная запись журнала');
  const clock=validateClock(raw.clock);
  check(raw.deleted!==map.has(raw.id),'Состояние книги не соответствует журналу');
  ids.add(raw.id);entries.push({id:raw.id,clock,deleted:raw.deleted});
 }
 check([...map.keys()].every(id=>ids.has(id)),'Книга отсутствует в журнале');
 return {...ledger,entries};
}
export function createBookLedger(books,revision,deviceId){
 check(uuid(deviceId)&&validRevision(revision),'Некорректное устройство или ревизия');
 const entries=[...bookMap(books).keys()].map(id=>({id,clock:{[deviceId]:1},deleted:false}));
 return validateBookLedger({format:'focus-book-ledger',version:1,deviceId,revision,entries},books,revision);
}
// All inputs are committed or captured application state, never imported ledger metadata.
// Explicit deletion IDs or a separately confirmed replacement are the only removal intents.
export function advanceBookLedger(ledger,previousBooks,nextBooks,expected,{deleteBookId,replaceLibrary=false}={}){
 const current=validateBookLedger(ledger,previousBooks,expected);
 check(typeof replaceLibrary==='boolean'&&(deleteBookId===undefined||validId(deleteBookId))&&!(replaceLibrary&&deleteBookId!==undefined),'Некорректное намерение изменения');
 const old=bookMap(previousBooks),next=bookMap(nextBooks),entries=[];
 const removed=[...old.keys()].filter(id=>!next.has(id));
 check(replaceLibrary||removed.length===0&&deleteBookId===undefined||removed.length===1&&removed[0]===deleteBookId,'Удаление книги требует отдельного подтверждения');
 for(const e of current.entries){
  const before=old.get(e.id),after=next.get(e.id);
  if(before&&after){
   check(before.text===after.text,'Разный текст под одним ID книги');
   const {text:oldText,...oldMeta}=before,{text:newText,...newMeta}=after;
   entries.push(same(oldMeta,newMeta)?e:{...e,clock:tick(e.clock,current.deviceId)});
  }else if(before&&!after)entries.push({...e,deleted:true,clock:tick(e.clock,current.deviceId)});
  else if(e.deleted&&after){
   check(replaceLibrary,'Архив содержит удалённую книгу. Для явного восстановления используй полную замену библиотеки.');
   entries.push({...e,deleted:false,clock:tick(e.clock,current.deviceId)});
  }else entries.push(e);
 }
 const known=new Set(entries.map(e=>e.id));
 for(const id of next.keys())if(!known.has(id))entries.push({id,clock:{[current.deviceId]:1},deleted:false});
 check(entries.length<=MAX_ENTRIES,'Лимит журнала версий. Сохрани отдельную резервную копию.');
 return validateBookLedger({...current,revision:expected+1,entries},nextBooks,expected+1);
}
export function projectBookRecords(ledger,books,revision){
 const current=validateBookLedger(ledger,books,revision),map=bookMap(books);
 return validateSnapshot({format:'focus-sync-records',version:1,records:current.entries.map(e=>({kind:'book',id:e.id,clock:e.clock,deleted:e.deleted,value:e.deleted?null:map.get(e.id)}))});
}

// Validate imported records before planning or applying. Use the existing book
// parser as a structural oracle, but preserve exact records and reject lossy repair.
export function validateBookExchange(raw){
 const snapshot=validateSnapshot(raw),books=[];
 for(const r of snapshot.records){
  check(r.kind==='book','Обмен поддерживает только книги');
  if(r.deleted)continue;
  const b=r.value;
  check(b.id===r.id&&typeof b.title==='string'&&b.title.trim()&&b.title.length<=500&&typeof b.text==='string','Некорректный ID или текст книги');
  books.push(b);
 }
 const clean=validateBackup({format:'focus-backup',version:1,books,history:[]});
 for(const [i,b] of books.entries()){
  const c=clean.books[i];
  check(b.words===c.words&&b.pos===c.pos&&b.mode===c.mode&&(b.notes??'')===c.notes,'Некорректная позиция или режим книги');
  for(const k of ['author','format','collection','cover'])if(b[k]!==undefined)check(typeof b[k]==='string'&&b[k].length<=(k==='cover'?350000:500),'Некорректные метаданные книги');
  if(b.hybridFocus!==undefined)check(typeof b.hybridFocus==='boolean','Некорректный режим книги');
  for(const k of ['chapters','bookmarks']){
   check(b[k]===undefined||Array.isArray(b[k]),'Некорректные закладки');
   check((b[k]?.length??0)===c[k].length,'Некорректные закладки');
   for(const [j,x] of (b[k]??[]).entries()){
    check(x.pos===c[k][j].pos,'Некорректная позиция закладки');
    for(const f of ['title','label','quote','note'])if(x[f]!==undefined)check(typeof x[f]==='string'&&x[f].length<=((f==='title'||f==='label')?500:1000),'Некорректная закладка');
    if(x.title!==undefined&&x.label!==undefined)check(x.title===x.label,'Несогласованное название закладки');
   }
  }
 }
 return snapshot;
}
export function planBookExchange(ledger,books,revision,raw){
 const current=validateBookLedger(ledger,books,revision),local=validateBookExchange(projectBookRecords(current,books,revision)),incoming=validateBookExchange(raw);
 const byId=new Map(local.records.map(r=>[r.id,r])),changes=[],conflicts=[];
 for(const remote of incoming.records){
  const prior=byId.get(remote.id);
  // A file cannot legitimately know a future counter of this local device.
  // This also catches many (not all) restored/cloned-device scenarios.
  check((remote.clock[current.deviceId]??0)<=(prior?.clock[current.deviceId]??0),'Архив содержит неизвестную локальную версию. Обмен остановлен.');
  if(prior&&!prior.deleted&&!remote.deleted)check(prior.value.text===remote.value.text,'Разный текст под одним ID книги');
  if(!prior){changes.push({kind:remote.deleted?'marker':'add',id:remote.id,local:null,incoming:remote});continue}
  const r=reconcileRecord(prior,remote);
  if(r.status==='conflict'){conflicts.push(r);continue}
  if(r.status==='incoming')changes.push({kind:remote.deleted?(prior.deleted?'marker':'delete'):prior.deleted?'restore':'update',id:remote.id,local:prior,incoming:remote});
 }
 return {changes,conflicts,resolve(choices){
  const merged=validateBookExchange(resolveSnapshots(local,incoming,choices,current.deviceId));
  const nextBooks=merged.records.filter(r=>!r.deleted).map(r=>r.value);
  const nextLedger=validateBookLedger({...current,revision:revision+1,entries:merged.records.map(({id,clock,deleted})=>({id,clock,deleted}))},nextBooks,revision+1);
  return {books:nextBooks,ledger:nextLedger};
 }};
}
