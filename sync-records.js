// Transport-neutral foundation only. Callers must authenticate peers, persist
// clocks atomically and validate domain payloads before applying records.
const MAX_DEVICES=32,MAX_RECORDS=4096,MAX_BYTES=24*1024*1024,MAX_VALUE=6*1024*1024;
const encoder=new TextEncoder(),check=(x,m)=>{if(!x)throw Error(m)};
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x)&&(Object.getPrototypeOf(x)===Object.prototype||Object.getPrototypeOf(x)===null);
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(x);
const counter=x=>Number.isSafeInteger(x)&&x>0&&x<Number.MAX_SAFE_INTEGER;
const kinds=new Set(['book','session','task','result','draft','rating','dictionary','profile','package']);
const fields=(x,allowed)=>object(x)&&Object.keys(x).length===allowed.length&&allowed.every(k=>Object.hasOwn(x,k));
const canonical=x=>Array.isArray(x)?x.map(canonical):object(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const equal=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const bytes=x=>encoder.encode(JSON.stringify(x)).length;
const key=r=>JSON.stringify([r.kind,r.id]);
function validIdentity(kind,id){
 check(kinds.has(kind)&&typeof id==='string'&&id.length>0&&id.length<=200&&id.trim()===id&&!/[\u0000-\u001f\u007f]/u.test(id),'Некорректный ID записи');
 if(['session','result','rating'].includes(kind))check(uuid(id),'Нужен UUID записи');
}
function validateValue(value){
 let nodes=0;
 const visit=(x,depth)=>{
  check(++nodes<=200000&&depth<=32,'Слишком сложная запись');
  if(x===null||typeof x==='boolean'||typeof x==='string')return;
  if(typeof x==='number'){check(Number.isFinite(x),'Некорректное число');return}
  if(Array.isArray(x)){check(Object.keys(x).length===x.length,'Разреженный массив');for(const v of x)visit(v,depth+1);return}
  check(object(x),'Некорректное значение');
  for(const [k,v] of Object.entries(x)){
   check(k.length<=200&&!['__proto__','prototype','constructor'].includes(k),'Некорректное поле записи');visit(v,depth+1);
  }
 };
 check(object(value),'Нужен объект записи');visit(value,0);check(bytes(value)<=MAX_VALUE,'Запись слишком большая');
}
export function validateClock(clock){
 check(object(clock),'Некорректная версия записи');
 const entries=Object.entries(clock);
 check(entries.length>0&&entries.length<=MAX_DEVICES&&entries.every(([id,n])=>uuid(id)&&counter(n)),'Некорректные счётчики устройств');
 return Object.fromEntries(entries.sort(([a],[b])=>a<b?-1:a>b?1:0));
}
export function validateRecord(record){
 check(fields(record,['kind','id','clock','deleted','value']),'Некорректная запись синхронизации');
 validIdentity(record.kind,record.id);const clock=validateClock(record.clock);
 check(typeof record.deleted==='boolean','Некорректный признак удаления');
 if(record.deleted)check(record.value===null,'Удаление не должно содержать данные');else validateValue(record.value);
 return {kind:record.kind,id:record.id,clock,deleted:record.deleted,value:structuredClone(record.value)};
}
function order(a,b){
 let greater=false,less=false;
 for(const id of new Set([...Object.keys(a),...Object.keys(b)])){
  const l=a[id]??0,r=b[id]??0;greater||=l>r;less||=l<r;
 }
 return greater&&less?'concurrent':greater?'after':less?'before':'equal';
}
export function compareClocks(a,b){return order(validateClock(a),validateClock(b))}
function join(a,b){
 const clock=Object.fromEntries([...new Set([...Object.keys(a),...Object.keys(b)])].map(id=>[id,Math.max(a[id]??0,b[id]??0)]));
 return validateClock(clock);
}
function tick(clock,device){
 check(uuid(device),'Некорректный ID устройства');
 const next={...clock,[device]:(clock[device]??0)+1};return validateClock(next);
}
export function createRecord(kind,id,device,value){
 return validateRecord({kind,id,clock:tick({},device),deleted:false,value});
}
export function updateRecord(previous,device,value){
 const p=validateRecord(previous);
 check(!p.deleted,'Удалённая запись требует явного восстановления');
 return validateRecord({...p,clock:tick(p.clock,device),value});
}
export function deleteRecord(previous,device){
 const p=validateRecord(previous);check(!p.deleted,'Запись уже удалена');
 return validateRecord({...p,clock:tick(p.clock,device),deleted:true,value:null});
}
export function restoreRecord(previous,device,value){
 const p=validateRecord(previous);check(p.deleted,'Запись не удалена');
 return validateRecord({...p,clock:tick(p.clock,device),deleted:false,value});
}
function pair(left,right){
 check(key(left)===key(right),'Разные идентификаторы записей');
 const relation=order(left.clock,right.clock);
 if(relation==='equal')check(equal(left,right),'Одинаковая версия с разным содержимым');
 return relation;
}
export function reconcileRecord(a,b){
 const left=validateRecord(a),right=validateRecord(b),relation=pair(left,right);
 if(relation==='concurrent')return {status:'conflict',local:left,incoming:right};
 return {status:relation==='before'?'incoming':relation==='after'?'local':'unchanged',record:relation==='before'?right:left};
}
export function resolveConflict(a,b,choice,device){
 const c=reconcileRecord(a,b);
 check(c.status==='conflict'&&['local','incoming'].includes(choice),'Нужен явный выбор конфликтующих версий');
 const selected=c[choice],clock=tick(join(c.local.clock,c.incoming.clock),device);
 return validateRecord({...selected,clock});
}
export function validateSnapshot(snapshot){
 check(fields(snapshot,['format','version','records'])&&snapshot.format==='focus-sync-records'&&snapshot.version===1&&Array.isArray(snapshot.records)&&snapshot.records.length<=MAX_RECORDS,'Некорректный пакет синхронизации');
 const records=[],ids=new Set();let size=0;
 for(const raw of snapshot.records){
  const r=validateRecord(raw),k=key(r);check(!ids.has(k),'Повтор ID записи');ids.add(k);
  size+=bytes(r);check(size<=MAX_BYTES,'Пакет синхронизации слишком большой');records.push(r);
 }
 return {format:'focus-sync-records',version:1,records};
}
export function reconcileSnapshots(a,b){
 const local=validateSnapshot(a),incoming=validateSnapshot(b);
 const records=new Map(local.records.map(r=>[key(r),r])),conflicts=[];
 for(const r of incoming.records){
  const k=key(r),prior=records.get(k);
  if(!prior){records.set(k,r);continue}
  const result=reconcileRecord(prior,r);
  if(result.status==='conflict'){conflicts.push(result);continue}
  records.set(k,result.record);
 }
 // Missing records never imply deletion. Unresolved pairs remain separate;
 // candidate snapshot is intentionally withheld until all conflicts resolve.
 if(conflicts.length)return {status:'conflict',conflicts,snapshot:null};
 return {status:'ready',conflicts:[],snapshot:validateSnapshot({format:'focus-sync-records',version:1,records:[...records.values()].sort((a,b)=>key(a)<key(b)?-1:key(a)>key(b)?1:0)})};
}

// Resolve a reviewed pair of complete snapshots. The caller must bind the
// choices to those exact snapshots; never silently re-use choices after fetch.
export function resolveSnapshots(a,b,choices,device){
 const local=validateSnapshot(a),incoming=validateSnapshot(b);
 const plan=reconcileSnapshots(local,incoming);
 check(Array.isArray(choices)&&choices.length===plan.conflicts.length,'Нужно разрешить каждый конфликт');
 const selections=new Map();
 for(const c of choices){
  check(fields(c,['kind','id','choice'])&&['local','incoming'].includes(c.choice),'Некорректный выбор версии');
  validIdentity(c.kind,c.id);const k=key(c);check(!selections.has(k),'Повтор выбора версии');selections.set(k,c.choice);
 }
 const resolved=new Map();
 for(const c of plan.conflicts){
  const k=key(c.local);check(selections.has(k),'Отсутствует выбор версии');
  resolved.set(k,resolveConflict(c.local,c.incoming,selections.get(k),device));
 }
 const result=reconcileSnapshots({...local,records:local.records.map(r=>resolved.get(key(r))??r)},incoming);
 check(result.status==='ready','Остались конфликты');return result.snapshot;
}
