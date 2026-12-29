import {countWords,validateTask,uuid} from './core.js';
import {cleanMeta} from './coach.js';
const LIMIT=24*1024*1024,DAY=86400000;
const encoder=new TextEncoder();
const isObject=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const isUuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x);
const int=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const check=(x,m)=>{if(!x)throw Error(m)};
const key=t=>'task:'+t.id;
const clone=x=>structuredClone(x);
const canonical=x=>Array.isArray(x)?x.map(canonical):isObject(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
export const same=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const bounded=x=>check(encoder.encode(JSON.stringify(x)).length<=LIMIT,'Архив больше 24 МиБ');
const text=(x,max)=>typeof x==='string'&&x.length<=max;
function task(raw){
 const t=validateTask(raw);
 check(!Object.hasOwn(raw,'genre')||['fiction','study','other'].includes(raw.genre),'Неизвестный жанр');
 if(t.parentResultId)check(isUuid(t.parentResultId),'Некорректная связь повторения');
 const norm=s=>s.trim().toLowerCase().replace(/ё/g,'е').replace(/[\s!"#$%&'()*+,\-./:;<=>?@[\\\]^_\x60{|}~«»—–]+/g,' ').trim();
 const terms=t.glossary.map(x=>norm(x.term));check(terms.every(Boolean)&&new Set(terms).size===terms.length,'Повтор или пустой термин словаря');
 return t;
}
export function normalizeResult(r){
 check(isObject(r)&&r.format==='focus-lab-result'&&r.version===1&&isUuid(r.resultId)&&text(r.title,250)&&r.title.trim()&&text(r.taskId,100)&&r.taskId.trim()&&int(r.completedAt,0,Number.MAX_SAFE_INTEGER),'Некорректный отчёт или устаревший отчёт без стабильного ID');
 const s=r.score;check(isObject(s)&&int(s.total,0,100)&&int(s.correct,0,s.total),'Некорректный счёт');
 for(const [k,max] of Object.entries({withoutGuess:s.correct,unknown:s.total-s.correct,wrong:s.total-s.correct,guessed:s.total,confidentCorrect:s.correct,confidentWrong:s.total-s.correct,memoryTotal:s.total,understandingTotal:s.total}))if(Object.hasOwn(s,k))check(int(s[k],0,max),'Некорректная метрика '+k);
 for(const p of ['memory','understanding'])if(Object.hasOwn(s,p+'Correct'))check(int(s[p+'Total'],0,s.total)&&int(s[p+'Correct'],0,s[p+'Total']),'Некорректная категория');
 if('unknown'in s&&'wrong'in s)check(s.unknown+s.wrong+s.correct===s.total,'Несогласованные ответы');
 for(const [a,b,n] of [['memoryTotal','understandingTotal',s.total],['memoryCorrect','understandingCorrect',s.correct]])if(a in s&&b in s)check(s[a]+s[b]===n,'Несогласованные категории');
 check(Array.isArray(r.answers)&&r.answers.length<=100&&r.answers.every(a=>isObject(a)&&typeof a.prompt==='string'&&typeof a.answer==='string'),'Некорректные ответы');
 if('parentResultId'in r)check(isUuid(r.parentResultId)&&int(r.dueAt,1,Number.MAX_SAFE_INTEGER),'Некорректная связь отчёта');
 if('packageKey'in r)check(isUuid(r.packageKey),'Некорректный UUID задания');
 return clone(r);
}
export function mergeResults(old,incoming){
 check(Array.isArray(old)&&Array.isArray(incoming)&&incoming.length<=1000,'Некорректная история');
 const map=new Map();
 for(const x of [...old,...incoming]){
  const r=normalizeResult(x),prior=map.get(r.resultId);
  check(!prior||same(prior,r),'Конфликт ID отчёта');
  if(!prior)map.set(r.resultId,r);
  check(map.size<=1000,'Лимит истории');
 }
 const rows=[...map.values()];bounded(rows);return rows;
}
// Java UUID.nameUUIDFromBytes uses MD5 (identity compatibility only, not security).
export function nativeDelayedKey(parent){
 check(isUuid(parent),'Некорректный ID повторения');
 const raw=encoder.encode('focus-delay:'+parent),n=Math.ceil((raw.length+9)/64)*64,b=new Uint8Array(n);b.set(raw);b[raw.length]=128;
 const v=new DataView(b.buffer);v.setUint32(n-8,raw.length*8,true);
 const shifts=[7,12,17,22,5,9,14,20,4,11,16,23,6,10,15,21],K=Array.from({length:64},(_,i)=>Math.floor(Math.abs(Math.sin(i+1))*4294967296)>>>0);
 let A=0x67452301,B=0xefcdab89,C=0x98badcfe,D=0x10325476;
 for(let off=0;off<n;off+=64){
  let a=A,b=B,c=C,d=D;
  for(let i=0;i<64;i++){
   let f,g;if(i<16){f=(b&c)|(~b&d);g=i}else if(i<32){f=(d&b)|(~d&c);g=(5*i+1)%16}else if(i<48){f=b^c^d;g=(3*i+5)%16}else{f=c^(b|~d);g=(7*i)%16}
   const x=(a+f+K[i]+v.getUint32(off+4*g,true))|0,s=shifts[4*Math.floor(i/16)+i%4];
   [a,b,c,d]=[d,(b+((x<<s)|(x>>>(32-s))))|0,b,c];
  }
  A=(A+a)|0;B=(B+b)|0;C=(C+c)|0;D=(D+d)|0;
 }
 const out=new Uint8Array(16),view=new DataView(out.buffer);[A,B,C,D].forEach((x,i)=>view.setUint32(i*4,x,true));out[6]=(out[6]&15)|48;out[8]=(out[8]&63)|128;
 const h=Array.from(out,x=>x.toString(16).padStart(2,'0')).join('');return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
}
function answer(q,a){
 check(isObject(a),'Некорректный ответ');
 if(q.type==='open'){
  check(text(a.answer,20000)&&(!('recall'in a)||['reported','partial','unknown'].includes(a.recall)),'Некорректный открытый ответ');return clone(a);
 }
 check(int(a.selected,q.type==='choice'?-1:0,q.options.length-1),'Некорректный вариант');
 if(q.type==='choice')check(a.selected===-1?a.confidence===-1:int(a.confidence,0,3),'Некорректная уверенность');
 return clone(a);
}
function decodeDraft(t,fields){
 const raw=fields['lab-draft'];
 check(typeof raw==='string','Черновик без основной записи');
 let d;try{d=JSON.parse(raw)}catch{throw Error('Повреждён черновик')}
 check(isObject(d)&&isUuid(d.attemptId)&&int(d.startedAt,1,Number.MAX_SAFE_INTEGER),'Устаревший черновик без стабильного ID');
 const n=countWords(t.text),base={attemptId:d.attemptId,startedAt:d.startedAt,phase:d.phase,position:0,answers:[],reading:{}};
 if(d.phase==='reading'){
  check(n>0&&int(d.position,0,n)&&int(d.wpm,200,550)&&d.wpm%25===0,'Некорректная позиция или темп');
  const max=d.maxPosition??d.position,active=d.active??0,wall=d.wall??0;
  check(int(max,d.position,n)&&int(active,0,10*DAY)&&int(wall,active,10*DAY),'Некорректный замер чтения');
  const cp={...d,max,active,wall};for(const k of ['pauses','rewinds','rests'])check(int(cp[k]??0,0,1000000),'Некорректный счётчик');
  check(int(cp.breakAt??120000,0,10*DAY+120000),'Некорректный перерыв');
  check(!('font'in d)||int(d.font,15,28),'Некорректный шрифт');check(!('autoRest'in d)||typeof d.autoRest==='boolean','Некорректный режим перерывов');
  check(!('speedChanged'in d)||typeof d.speedChanged==='boolean','Некорректная смена скорости');
  check(Object.keys(fields).length===1,'Лишние поля черновика чтения');
  return {...base,position:d.position,wpm:d.wpm,checkpoint:cp,readerFont:d.font??19,readerRest:d.autoRest??t.reading.autoBreaks};
 }
 check(d.phase==='questions'&&int(d.index,0,t.questions.length)&&Array.isArray(d.answers)&&d.answers.length===d.index&&isObject(d.reading),'Некорректный черновик вопросов');
 base.position=n;base.answers=d.answers.map((a,i)=>answer(t.questions[i],a));base.reading=clone(d.reading);
 const q=t.questions[d.index],current={};let has=false;
 for(const [k,val] of Object.entries(fields)){
  if(k==='lab-draft')continue;
  const [kind,idx]=k.split(':');check(q&&idx===String(d.index),'Устаревшие поля черновика: требуется разрешить конфликт в исходном приложении');
  if(kind==='lab-input'){check(q.type==='open'&&text(val,20000),'Некорректный текст черновика');current.answer=val;has=true}
  else if(kind==='lab-partial'){check(q.type==='open'&&typeof val==='boolean','Некорректный флаг');current.partial=val;has=true}
  else if(kind==='lab-choice'){check(q.type!=='open'&&int(val,-1,q.options.length-(q.type==='choice'?0:1)),'Некорректный вариант');current.selected=val===-1?null:val===q.options.length?-1:val;has=true}
  else if(kind==='lab-cert'){check(q.type==='choice'&&int(val,-1,3),'Некорректная уверенность');current.confidence=val===-1?null:val;has=true}
  else throw Error('Неизвестное поле черновика');
 }
 if(has)base.current=current;return base;
}
function encodeDraft(t,d){
 const out={};
 check(isObject(d)&&isUuid(d.attemptId)&&int(d.startedAt,1,Number.MAX_SAFE_INTEGER),'Некорректный ID черновика');
 if(d.phase==='reading'){
  const c=d.checkpoint??{},n=countWords(t.text);
  const a={...c,phase:'reading',attemptId:d.attemptId,startedAt:d.startedAt,position:d.position,maxPosition:c.max??d.position,wpm:d.wpm??t.reading.wpm,font:d.readerFont??19,autoRest:d.readerRest??t.reading.autoBreaks,active:c.active??0,wall:c.wall??0,breakAt:c.breakAt??120000,pauses:c.pauses??0,rewinds:c.rewinds??0,rests:c.rests??0,speedChanged:c.speedChanged??false};
  delete a.max;check(int(d.position,0,n),'Некорректная позиция');out['lab-draft']=JSON.stringify(a);
 }else{
  check(d.phase==='questions'&&Array.isArray(d.answers)&&d.answers.length<=t.questions.length&&isObject(d.reading),'Некорректный черновик');
  const i=d.answers.length,q=t.questions[i],c=d.current;
  out['lab-draft']=JSON.stringify({phase:'questions',attemptId:d.attemptId,startedAt:d.startedAt,answers:d.answers.map((a,j)=>answer(t.questions[j],a)),reading:d.reading,index:i});
  if(c&&q){
   if(q.type==='open'){if('answer'in c)out['lab-input:'+i]=c.answer;if('partial'in c)out['lab-partial:'+i]=c.partial}
   else{if(c.selected!==null&&c.selected!==undefined)out['lab-choice:'+i]=c.selected===-1?q.options.length:c.selected;if(q.type==='choice'&&c.confidence!==null&&c.confidence!==undefined)out['lab-cert:'+i]=c.confidence}
  }
 }
 decodeDraft(t,out);return out;
}
function sameDraft(t,a,b){
 const aa=encodeDraft(t,a),bb=encodeDraft(t,b);
 return same({...aa,'lab-draft':JSON.parse(aa['lab-draft'])},{...bb,'lab-draft':JSON.parse(bb['lab-draft'])});
}
export function validatePackageMap(raw,tasks){
 if(raw===undefined)return {};
 check(isObject(raw)&&Object.keys(raw).length<=500,'Некорректные UUID заданий');
 const byId=new Map(tasks.map(t=>[key(t),t])),used=new Set(),out={};
 for(const [k,v] of Object.entries(raw)){
  check(byId.has(k)&&isObject(v)&&isUuid(v.uuid)&&!used.has(v.uuid)&&same(task(v.raw),byId.get(k)),'Конфликт UUID или содержимого задания');
  used.add(v.uuid);out[k]=clone(v);
 }
 return out;
}
export function importLabBackup(local,raw){
 check(isObject(raw)&&raw.format==='focus-lab-backup'&&raw.version===1&&isObject(raw.packages)&&isObject(raw.state)&&Array.isArray(raw.results),'Нужен focus-lab-backup v1');
 bounded(raw);check(Object.keys(raw.packages).length<=500&&Object.keys(raw.state).length<=50000,'Слишком большой архив');
 const tasks=clone(local.tasks),drafts=clone(local.drafts),results=mergeResults(local.results,raw.results),coachMeta=cleanMeta(local.coachMeta,results),packageMap=validatePackageMap(local.packageMap,tasks);
 const incoming=new Map(),seen=new Set(),byUuid=new Map(Object.entries(packageMap).map(([k,v])=>[v.uuid,k]));
 for(const [id,p] of Object.entries(raw.packages)){
  check(isUuid(id),'Некорректный UUID задания');const t=task(p),k=key(t);
  check(!seen.has(k),'Несколько Android UUID имеют одинаковый ID задания; архив не изменён');seen.add(k);
  check(!byUuid.has(id)||byUuid.get(id)===k,'Конфликт UUID задания');
  const prior=tasks.find(x=>x.id===t.id),mapped=packageMap[k];
  check(!prior||same(prior,t),'Конфликт задания '+t.id);
  check(!mapped||mapped.uuid===id&&same(mapped.raw,p),'Конфликт UUID или исходного пакета');
  if(!prior)tasks.push(t);
  packageMap[k]={uuid:id,raw:clone(p)};byUuid.set(id,k);incoming.set(id,{t,fields:{}});
 }
 check(tasks.length<=500,'Более 500 заданий: архив не изменён');
 const delayed=new Set();for(const t of tasks)if(t.parentResultId){check(!delayed.has(t.parentResultId),'Дублирующееся отложенное задание');delayed.add(t.parentResultId)}
 for(const [k,v] of Object.entries(raw.state)){
  const [kind,id,idx,...extra]=k.split(':');
  check(incoming.has(id)&&!extra.length&&['lab-draft','lab-input','lab-choice','lab-cert','lab-partial'].includes(kind)&&(kind==='lab-draft'?idx===undefined:/^(0|[1-9]\d*)$/.test(idx??'')),'Неизвестное поле черновика или отсутствующее задание');
  incoming.get(id).fields[kind+(idx===undefined?'':':'+idx)]=v;
 }
 const usedAttempts=new Set();
 for(const {t,fields} of incoming.values()){
  if(!Object.keys(fields).length)continue;const d=decodeDraft(t,fields),k=key(t);
  check(!drafts[k]||sameDraft(t,drafts[k],d),'Конфликт черновика '+t.id);
  if(!drafts[k])drafts[k]=d;
 }
 for(const d of Object.values(drafts)){check(isUuid(d.attemptId)&&!usedAttempts.has(d.attemptId)&&!results.some(r=>r.resultId===d.attemptId),'Конфликт ID незавершённой попытки');usedAttempts.add(d.attemptId)}
 for(const [id,x] of Object.entries(cleanMeta(raw.coachMeta,results))){check(!coachMeta[id]||same(coachMeta[id],x),'Конфликт самооценки');coachMeta[id]=x}
 for(const r of results)if(r.packageKey&&byUuid.has(r.packageKey))check(byUuid.get(r.packageKey)==='task:'+r.taskId,'Отчёт связан с другим заданием');
 const next={tasks,drafts,results,coachMeta,packageMap};bounded(next);return next;
}
export function ensurePackageMapping(mapping,t,results=[]){
 const k=key(t);if(mapping[k])return mapping;
 check(Object.keys(mapping).length<500,'Лимит UUID заданий');
 const linked=[...new Set(results.filter(r=>r.taskId===t.id&&r.packageKey).map(r=>r.packageKey))];
 check(linked.length<=1,'Несколько UUID отчётов для одного задания');
 const id=t.parentResultId?nativeDelayedKey(t.parentResultId):(linked[0]??uuid());
 check(isUuid(id)&&(!linked.length||linked[0]===id)&&!Object.values(mapping).some(x=>x.uuid===id),'Конфликт UUID задания');
 task(t);return {...mapping,[k]:{uuid:id,raw:clone(t)}};
}
export function exportLabBackup(local){
 const {tasks,drafts}=local;check(tasks.length<=500,'Более 500 заданий');
 let packageMap=validatePackageMap(local.packageMap,tasks);const packages={},state={},usedAttempts=new Set(),taskKeys=new Set(tasks.map(key));
 check(taskKeys.size===tasks.length,'Повтор ID задания');
 for(const [k,d] of Object.entries(drafts)){check(taskKeys.has(k)&&isUuid(d.attemptId)&&!usedAttempts.has(d.attemptId)&&!local.results.some(r=>r.resultId===d.attemptId),'Конфликт или отсутствующее задание черновика');usedAttempts.add(d.attemptId)}
 const results=mergeResults([],local.results),coachMeta=cleanMeta(local.coachMeta,results);
 for(const t of tasks){
  task(t);const k=key(t);
  packageMap=ensurePackageMapping(packageMap,t,results);
  const {uuid:id,raw}=packageMap[k];packages[id]=clone(raw);
  if(drafts[k]){
   for(const [field,value] of Object.entries(encodeDraft(t,drafts[k]))){
    const [kind,index]=field.split(':');state[kind+':'+id+(index===undefined?'':':'+index)]=value;
   }
  }
 }
 const byUuid=new Map(Object.entries(packageMap).map(([k,v])=>[v.uuid,k]));for(const r of results)if(r.packageKey&&byUuid.has(r.packageKey))check(byUuid.get(r.packageKey)==='task:'+r.taskId,'Отчёт связан с другим заданием');
 const parentIds=new Set();for(const t of tasks)if(t.parentResultId){check(!parentIds.has(t.parentResultId),'Дублирующееся отложенное задание');parentIds.add(t.parentResultId)}
 const backup={format:'focus-lab-backup',version:1,packages,state,results,coachMeta};bounded(backup);return {backup,packageMap};
}

export function validateWebDraft(t,d){
 check(isObject(d)&&['reading','questions'].includes(d.phase)&&Array.isArray(d.answers)&&int(d.position,0,countWords(t.text))&&isObject(d.reading),'Некорректный черновик Web');
 if(d.phase==='reading')check(!d.answers.length&&!d.current,'Ответы в черновике чтения');
 else{
  check(d.answers.length<=t.questions.length,'Некорректный индекс');
  const q=t.questions[d.answers.length],c=d.current;
  if(c!==undefined){
   check(q&&isObject(c),'Некорректный текущий ответ');
   if(q.type==='open'){
    check(Object.keys(c).every(k=>['answer','partial'].includes(k))&&(!('answer'in c)||text(c.answer,20000))&&(!('partial'in c)||typeof c.partial==='boolean'),'Некорректный открытый ответ');
   }else{
    check(Object.keys(c).every(k=>['selected','confidence'].includes(k))&&(!('selected'in c)||c.selected===null||int(c.selected,q.type==='choice'?-1:0,q.options.length-1)),'Некорректный вариант');
    check(!('confidence'in c)||c.confidence===null||q.type==='choice'&&int(c.confidence,0,3),'Некорректная уверенность');
   }
  }
 }
 encodeDraft(t,d);return d;
}
