import {scan,validateTask,validateBackup} from './core.js';
import {cleanMeta} from './coach.js';
import {same,mergeResults,validatePackageMap,validateWebDraft} from './lab-backup.js';
import {validateFullBackupEnvelope} from './encrypted-backup.js';

const obj=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const text=(x,max)=>typeof x==='string'&&x.length<=max;
const int=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x);
const check=(x,m)=>{if(!x)throw Error(m)};
const copy=structuredClone;
const profiles=['classic','fiction','study'];
const keys=['date','title','mode','words','active','wall','pauses','rewinds','rests'];
const termKey=t=>t.trim().toLowerCase();
function indexed(rows,key,label){
 const out=new Map();for(const row of rows){const id=key(row);check(!out.has(id),'Повтор идентификатора: '+label);out.set(id,row)}return out;
}
function profile(p){
 check(obj(p)&&int(p.wpm,200,550)&&p.wpm%25===0&&int(p.font,15,28)&&int(p.strength,0,200)&&int(p.pageSize,40,200)&&['dark','black','paper'].includes(p.theme)&&typeof p.rest==='boolean','Некорректный профиль');
 return copy(p);
}
function book(raw,b){
 check(text(raw.id,200)&&raw.id.trim()&&raw.id===b.id&&raw.words===b.words&&raw.pos===b.pos&&raw.mode===b.mode&&(raw.notes??'')===b.notes,'Некорректный ID или позиция книги');
 for(const k of ['chapters','bookmarks']){
  check(raw[k]===undefined||Array.isArray(raw[k]),'Некорректное оглавление или закладки');
  check((raw[k]?.length??0)===b[k].length,'Некорректное оглавление или закладки');
  for(const [i,x] of (raw[k]??[]).entries()){
   const y=b[k][i];for(const field of ['title','label','quote','note'])if(x[field]!==undefined)check(text(x[field],field==='title'||field==='label'?500:1000),'Некорректная запись книги');
   if(k==='bookmarks'&&x.title!==undefined&&x.label!==undefined)check(x.title===x.label,'Несогласованное название закладки');
   check(x.pos===y.pos,'Некорректная позиция закладки');
  }
 }
 for(const k of ['author','format','collection','cover'])if(raw[k]!==undefined)check(text(raw[k],k==='cover'?350000:500),'Некорректные метаданные книги');
 if(raw.hybridFocus!==undefined)check(typeof raw.hybridFocus==='boolean','Некорректный режим книги');
 return copy(raw);
}
function normalized(raw){
 validateFullBackupEnvelope(raw);
 indexed(raw.library.books,b=>{check(b&&text(b.id,200)&&b.id.trim(),'Отсутствует ID книги');return b.id},'книги');
 const lib=validateBackup(raw.library);
 const books=raw.library.books.map((b,i)=>book(b,lib.books[i]));indexed(books,b=>b.id,'книги');
 const history=raw.library.history.map((r,i)=>{
  check(obj(r)&&keys.every(k=>r[k]===lib.history[i][k]),'Некорректная статистика');
  return copy(r);
 });
 check(raw.tasks.length<=1000&&raw.results.length<=1000,'Слишком много исследований');
 const tasks=raw.tasks.map(validateTask),byTask=indexed(tasks,t=>t.id,'задания');
 const results=mergeResults([],raw.results);check(results.length===raw.results.length,'Повтор ID отчёта');
 const resultIds=new Set(results.map(r=>r.resultId));
 const drafts={};
 for(const [k,d] of Object.entries(raw.drafts)){
  const t=byTask.get(k.startsWith('task:')?k.slice(5):null);check(t,'Черновик без задания');
  validateWebDraft(t,d);drafts[k]=copy(d);
 }
 const coachMeta=cleanMeta(raw.coachMeta,results),packageMap=validatePackageMap(raw.packageMap,tasks);
 const dictionary=raw.library.readingGlossary??[];
 check(Array.isArray(dictionary)&&dictionary.length<=500&&dictionary.every(x=>obj(x)&&text(x.term,200)&&x.term.trim()&&text(x.label,200)&&text(x.definition,1000)),'Некорректный словарь');
 indexed(dictionary,x=>termKey(x.term),'словарь');
 check(obj(raw.profiles)&&profiles.includes(raw.profile),'Некорректные профили');
 const settings=Object.fromEntries(profiles.map(k=>[k,profile(raw.profiles[k])]));
 const out={books,history,tasks,results,drafts,coachMeta,packageMap,dictionary:copy(dictionary),profiles:settings,profile:raw.profile};
 validateLinks(out,resultIds);
 return out;
}
function validateLinks(s,resultIds=new Set(s.results.map(r=>r.resultId))){
 const ids=new Set(),parents=new Set(),completedParents=new Set(s.results.filter(r=>r.parentResultId).map(r=>r.parentResultId));
 for(const t of s.tasks)if(t.parentResultId){
  check(uuid(t.parentResultId)&&!parents.has(t.parentResultId),'Дублирующееся отложенное задание');parents.add(t.parentResultId);
 }
 for(const [k,d] of Object.entries(s.drafts)){
  check(!ids.has(d.attemptId)&&!resultIds.has(d.attemptId),'Попытка уже завершена или имеет конфликт ID');ids.add(d.attemptId);
  const t=s.tasks.find(t=>'task:'+t.id===k);check(t&&(!t.parentResultId||!completedParents.has(t.parentResultId)),'Отложенная попытка уже завершена');
 }
 const pm=validatePackageMap(s.packageMap,s.tasks),byUuid=new Map(Object.entries(pm).map(([k,v])=>[v.uuid,k]));
 for(const r of s.results)if(r.packageKey&&byUuid.has(r.packageKey))check(byUuid.get(r.packageKey)==='task:'+r.taskId,'Отчёт связан с другим заданием');
}
const canonical=x=>Array.isArray(x)?x.map(canonical):obj(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
function historyKey(row){return JSON.stringify(canonical(row))}
function mergeHistory(local,incoming){
 const counts=new Map(),seen=new Map(),ids=new Map(),out=copy(local);
 for(const row of local){
  if(row.sessionId){ids.set(row.sessionId,row);continue}
  const k=historyKey(row);counts.set(k,(counts.get(k)??0)+1);
 }
 for(const row of incoming){
  if(row.sessionId){
   const prior=ids.get(row.sessionId);check(!prior||same(prior,row),'Конфликт ID сеанса');
   if(!prior){ids.set(row.sessionId,row);out.push(copy(row))}
   continue;
  }
  const k=historyKey(row),n=(seen.get(k)??0)+1;seen.set(k,n);if(n>(counts.get(k)??0))out.push(copy(row));
 }
 check(out.length<=500,'Объединённая статистика превышает 500 записей');
 return out;
}
const conflictLabel={books:'Книга',drafts:'Черновик',coachMeta:'Самооценка',dictionary:'Словарь',profiles:'Профиль',profile:'Активный профиль'};
function comparableBook(b){
 return {...b,hybridFocus:b.hybridFocus??false,notes:b.notes??'',chapters:(b.chapters??[]).map(x=>({...x,quote:x.quote??'',note:x.note??''})),bookmarks:(b.bookmarks??[]).map(x=>({...x,title:x.title??x.label??'',label:x.title??x.label??'',quote:x.quote??'',note:x.note??''}))};
}
function describe(kind,value){
 if(kind==='books'){const {text,...details}=value;return details}
 if(kind==='drafts')return value;
 return value;
}
export function planMerge(localRaw,incomingRaw){
 const local=normalized(localRaw),incoming=normalized(incomingRaw);
 const base=copy(local),conflicts=[],added={books:0,history:0,tasks:0,results:0,drafts:0,coachMeta:0,packageMap:0,dictionary:0};
 const pending=[];
 const reconcile=(kind,key,a,b,set,label=key)=>{
  if(same(kind==='books'?comparableBook(a):a,kind==='books'?comparableBook(b):b))return;
  const id='conflict-'+conflicts.length;
  conflicts.push({id,kind,label:conflictLabel[kind]+' · '+label,local:describe(kind,a),incoming:describe(kind,b)});
  pending.push({id,apply:target=>set(target,copy(b))});
 };
 for(const [kind,idOf] of [['books',x=>x.id],['tasks',x=>x.id],['dictionary',x=>termKey(x.term)]]){
  const indices=new Map(base[kind].map((x,i)=>[idOf(x),i]));
  for(const b of incoming[kind]){
   const id=idOf(b),i=indices.get(id);
   if(i===undefined){base[kind].push(copy(b));added[kind]++;continue}
   const a=base[kind][i];
   if(kind==='tasks'){check(same(a,b),'Конфликт неизменяемого задания: '+id);continue}
   if(kind==='books')check(a.text===b.text,'Одинаковый ID, различный текст книги: '+id);
   reconcile(kind,id,a,b,(target,x)=>{target[kind][i]=x},kind==='books'?a.title:b.term);
  }
 }
 base.history=mergeHistory(local.history,incoming.history);added.history=base.history.length-local.history.length;
 base.results=mergeResults(local.results,incoming.results);added.results=base.results.length-local.results.length;
 for(const kind of ['drafts','coachMeta','packageMap']){
  for(const [k,b] of Object.entries(incoming[kind])){
   if(!Object.hasOwn(base[kind],k)){base[kind][k]=copy(b);added[kind]++;continue}
   const a=base[kind][k];
   if(kind==='packageMap'){check(same(a,b),'Конфликт UUID пакета: '+k);continue}
   reconcile(kind,k,a,b,(target,x)=>{target[kind][k]=x});
  }
 }
 for(const k of profiles)reconcile('profiles',k,local.profiles[k],incoming.profiles[k],(target,x)=>{target.profiles[k]=x});
 reconcile('profile','',local.profile,incoming.profile,(target,x)=>{target.profile=x},'выбор');
 check(base.books.length<=1000&&base.tasks.length<=1000&&base.dictionary.length<=500,'Объединённый архив превышает лимит');
 // Build an immutable plan, then apply choices to a fresh copy. Re-plan for every commit,
 // rather than retaining mutable closures over data exposed to the UI.
 const resolve=choices=>{
  check(obj(choices)&&Object.keys(choices).length===conflicts.length&&conflicts.every(c=>['local','incoming'].includes(choices[c.id])),'Нужно разрешить каждый конфликт');
  const next=copy(base);
  for(const c of conflicts){
   if(choices[c.id]!=='incoming')continue;
   pending.find(p=>p.id===c.id).apply(next);
  }
  validateLinks(next);
  return next;
 };
 return {added,conflicts,resolve};
}
