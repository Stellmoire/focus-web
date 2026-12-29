const alnum=/[\p{L}\p{Nd}]/u, space=/[\s\p{Z}\u001c-\u001f]/u;
const size=x=>new TextEncoder().encode(x).length;
const assert=(x,m)=>{if(!x)throw Error(m)};
const str=(v,max,empty=false)=>typeof v==='string'&&v.length<=max&&(empty||v.trim().length>0);
const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
function walkWords(source,emit){
 let pending=-1,i=0,count=0;
 while(i<source.length){
  let c=String.fromCodePoint(source.codePointAt(i));if(space.test(c)){i+=c.length;continue}
  const start=i;let has=false;
  while(i<source.length){c=String.fromCodePoint(source.codePointAt(i));if(space.test(c))break;has||=alnum.test(c);i+=c.length}
  if(has){count++;if(emit)emit(pending<0?start:pending,i);pending=-1}
  else if(i-start===1&&'—–-'.includes(source[start]))pending=start;
 }
 return count;
}
export function countWords(source){return walkWords(source)}
export function scan(source){
 const offsets=[];walkWords(source,(start,end)=>offsets.push([start,end]));
 return offsets.map(([start,end],k)=>{
  const text=source.slice(start,end),letters=[];let j=0;
  for(const c of text){if(alnum.test(c))letters.push(j);j+=c.length}
  const n=letters.length,pivot=letters[Math.min(n-1,Math.floor(n*.38))]??0;
  const mark=text.replace(/[»”"')\]]+$/u,'').slice(-1);
  const sentence=mark!==''&&'.!?…'.includes(mark),comma=mark!==''&&',;:'.includes(mark);
  const sep=source.slice(end,offsets[k+1]?.[0]??source.length).replace(/\r\n/g,'\n').replace(/\u2029/g,'\n\n');
  const paragraph=k===offsets.length-1||(sep.match(/[\r\n]/g)||[]).length>=2;
  const weight=.77+Math.min(n,15)*.042+Math.max(0,n-7)*.055+(sentence?.8:comma?.3:0)+(paragraph?.65:0);
  return {text,start,end,pivot,sentence,paragraph,weight};
 });
}
const sums=new WeakMap();
export function duration(words,index,wpm,strength=100){
 assert(Number.isFinite(wpm)&&wpm>0&&int(strength,0,200)&&words[index],'Некорректный темп');
 if(!sums.has(words))sums.set(words,words.reduce(([a,b],w)=>[a+w.weight,b+w.weight**2],[0,0]));
 const [s,s2]=sums.get(words),w=words[index].weight,n=words.length,base=w/s*n;
 return 60000/wpm*(strength<=100?1+(base-1)*strength/100:base+(w*w/s2*n-base)*(strength-100)/100);
}
export function sentenceStart(w,index){let p=Math.max(0,Math.min(index,w.length-1));while(p>0&&!w[p-1].sentence&&!w[p-1].paragraph)p--;return p}
export function previousSentence(w,index){const p=sentenceStart(w,index);return p===index&&p>0?sentenceStart(w,p-1):p}
export function pageEnd(w,start,limit){const max=Math.min(w.length,start+limit);if(max===w.length)return max;for(const key of ['paragraph','sentence'])for(let i=max;i>start+limit/2;i--)if(w[i-1][key])return i;return max}
export const uuid=()=>crypto.randomUUID();
function questions(qs){
 assert(Array.isArray(qs)&&qs.length>=1&&qs.length<=100,'Нужны 1–100 вопросов');let closed=false;const ids=new Set();
 for(const q of qs){assert(q&&str(q.id,100)&&str(q.prompt,3000)&&!ids.has(q.id),'Некорректный или повторный вопрос');ids.add(q.id);
  if(q.type==='open'){assert(!closed,'Открытые вопросы должны быть первыми');continue}
  closed=true;assert(['choice','survey'].includes(q.type)&&Array.isArray(q.options)&&q.options.length>=2&&q.options.length<=12&&q.options.every(x=>str(x,1000))&&new Set(q.options).size===q.options.length,'Некорректные варианты');
  if(q.type==='choice')assert(int(q.correctIndex,0,q.options.length-1)&&['memory','understanding'].includes(q.category),'Некорректный ключ или категория');
 }
}
export function validateTask(t){
 assert(t?.format==='focus-lab'&&t.version===1&&size(JSON.stringify(t))<=2*1024*1024,'Нужен focus-lab v1 до 2 МБ');
 assert(str(t.id,100)&&str(t.title,200)&&str(t.text??'',500000,true),'Некорректное задание');
 questions(t.questions);
 const reading={mode:'Focus',wpm:250,autoBreaks:true,...t.reading};
 assert(['Focus','Immersion'].includes(reading.mode)&&int(reading.wpm,200,550)&&reading.wpm%25===0&&typeof reading.autoBreaks==='boolean','Некорректные настройки чтения');
 const recallPolicy=t.recallPolicy??'standard';
 assert(['standard','none'].includes(recallPolicy)&&!(recallPolicy==='none'&&t.delayedQuestions!==undefined),'Некорректная политика повторения');
 if(t.delayedQuestions!==undefined)questions(t.delayedQuestions);
 if(t.parentResultId!==undefined)assert(typeof t.parentResultId==='string'&&/^[0-9a-f-]{36}$/i.test(t.parentResultId)&&int(t.dueAt,1,Number.MAX_SAFE_INTEGER)&&!(t.text??'').trim()&&t.delayedQuestions===undefined,'Некорректное повторение');
 const glossary=t.glossary??[];assert(Array.isArray(glossary)&&glossary.length<=200&&glossary.every(x=>x&&str(x.term,200)&&str(x.label,200)&&str(x.definition,1000))&&new Set(glossary.map(x=>x.term.toLowerCase())).size===glossary.length,'Некорректный словарь');
 return {...structuredClone(t),text:t.text??'',reading,recallPolicy,glossary};
}
export function makeResult(t,answers,reading,meta){
 assert(answers.length===t.questions.length,'Нет полного набора ответов');
 const score={total:0,correct:0,withoutGuess:0,unknown:0,wrong:0,guessed:0,confidentCorrect:0,confidentWrong:0,memoryTotal:0,memoryCorrect:0,understandingTotal:0,understandingCorrect:0,confidence:Array.from({length:4},()=>({count:0,correct:0}))};
 const detailed=t.questions.map((q,i)=>{
  const a=answers[i],out={id:q.id,prompt:q.prompt,type:q.type};assert(a,'Нет ответа');
  if(q.type==='open'){assert(str(a.answer,20000,true),'Некорректный ответ');return {...out,answer:a.answer,...(['reported','partial','unknown'].includes(a.recall)?{recall:a.recall}:{})}}
  assert(int(a.selected,q.type==='choice'?-1:0,q.options.length-1),'Некорректный вариант');
  if(q.type==='survey')return {...out,selected:a.selected,answer:q.options[a.selected]};
  assert(a.selected===-1?a.confidence===-1:int(a.confidence,0,3),'Некорректная уверенность');
  const ok=a.selected===q.correctIndex;score.total++;score[q.category+'Total']++;
  if(a.selected===-1)score.unknown++;else{score.confidence[a.confidence].count++;if(ok)score.confidence[a.confidence].correct++;if(a.confidence===3)score.guessed++;if(a.confidence===0)score[ok?'confidentCorrect':'confidentWrong']++;if(!ok)score.wrong++}
  if(ok){score.correct++;score[q.category+'Correct']++;if(a.confidence!==3)score.withoutGuess++}
  return {...out,selected:a.selected,confidence:a.confidence,category:q.category,correctIndex:q.correctIndex,correctAnswer:q.options[q.correctIndex],correct:ok,answer:a.selected===-1?'Не помню':q.options[a.selected]};
 });
 return {format:'focus-lab-result',version:1,taskId:t.id,title:t.title,resultId:meta.id,startedAt:meta.startedAt,completedAt:meta.completedAt,source:'web',genre:t.genre??'other',reading,score,answers:detailed,confidenceLabels:['Точно помню','Сомневаюсь','По логике','Угадала'],...(t.parentResultId?{parentResultId:t.parentResultId,dueAt:t.dueAt}:{})};
}
export function delayedTask(t,r){
 if((t.recallPolicy??'standard')!=='standard'||!t.text?.trim()||t.parentResultId)return null;
 return validateTask({format:'focus-lab',version:1,id:'recall-'+r.resultId,title:('Повторение · '+t.title).slice(0,200),text:'',genre:['fiction','study','other'].includes(r.genre)?r.genre:'other',recallPolicy:'none',parentResultId:r.resultId,dueAt:r.completedAt+86400000,questions:t.delayedQuestions??['Что происходило в тексте?','Какие детали и связи запомнились?','Какова основная мысль?'].map((prompt,i)=>({id:'r'+i,type:'open',prompt}))});
}
export function validateBackup(b){
 assert(b?.format==='focus-backup'&&b.version===1&&size(JSON.stringify(b))<=24*1024*1024&&Array.isArray(b.books)&&b.books.length<=1000&&Array.isArray(b.history)&&b.history.length<=500,'Некорректная резервная копия');
 const ids=new Set();
 const books=b.books.map(x=>{
  assert(x&&str(x.title,500)&&str(x.text,5*1024*1024)&&size(x.text)<=5*1024*1024&&!x.text.includes('\0'),'Некорректная книга');
  const words=countWords(x.text);assert(words>0,'Пустая книга');const id=str(x.id,200)&&!ids.has(x.id)?x.id:uuid();ids.add(id);
  return {...x,id,words,pos:Math.max(0,Math.min(words,Number.isInteger(x.pos)?x.pos:0)),mode:['Focus','Immersion','Hybrid','Study'].includes(x.mode)?x.mode:'Immersion',notes:str(x.notes??'',200000,true)?x.notes??'':'',chapters:Array.isArray(x.chapters)?x.chapters.filter(y=>y&&int(y.pos,0,words-1)&&str(y.title,500)).slice(0,2000).map(y=>({pos:y.pos,title:y.title,quote:typeof y.quote==='string'?y.quote.slice(0,1000):'',note:typeof y.note==='string'?y.note.slice(0,1000):''})):[],bookmarks:Array.isArray(x.bookmarks)?x.bookmarks.filter(y=>y&&int(y.pos,0,words)&&str(y.title??y.label??'',500,true)).slice(0,1000).map(y=>({...y,title:y.title??y.label??'',label:y.title??y.label??'',quote:typeof y.quote==='string'?y.quote.slice(0,1000):'',note:typeof y.note==='string'?y.note.slice(0,1000):''})):[]};
 });
 const sessionIds=new Set();
 const history=b.history.map(x=>{
  assert(x&&typeof x==='object'&&!Array.isArray(x),'Некорректная статистика');
  const r={title:String(x.title??'').slice(0,500),mode:String(x.mode??'').slice(0,30)};
  const fields=['date','words','active','wall','pauses','rewinds','rests'];
  for(const k of fields)r[k]=int(x[k],0,Number.MAX_SAFE_INTEGER)?x[k]:0;
  if(Object.hasOwn(x,'sessionId')){
   assert(typeof x.sessionId==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(x.sessionId)&&!sessionIds.has(x.sessionId),'Некорректный или повторный ID сеанса');
   assert(typeof x.title==='string'&&x.title===r.title&&['Immersion','Focus','Hybrid'].includes(x.mode)&&fields.every(k=>Number.isSafeInteger(x[k])&&x[k]===r[k])&&x.wall>=x.active,'Некорректный сеанс с ID');
   for(const k of ['totalWords','initialWpm','finalWpm','actualWpm'])assert(Number.isSafeInteger(x[k])&&x[k]>=0,'Некорректная метрика сеанса');
   assert(x.words<=x.totalWords&&x.initialWpm>=200&&x.initialWpm<=550&&x.initialWpm%25===0&&x.finalWpm>=200&&x.finalWpm<=550&&x.finalWpm%25===0&&typeof x.speedChanged==='boolean','Некорректный темп сеанса');
   sessionIds.add(x.sessionId);
   return structuredClone(x);
  }
  // Old native and Web records do not have a shared identity. Retain known optional
  // metrics when valid; never invent an ID or conflate distinct sessions.
  for(const k of ['totalWords','initialWpm','finalWpm','actualWpm'])if(Number.isSafeInteger(x[k])&&x[k]>=0)r[k]=x[k];
  if(typeof x.speedChanged==='boolean')r.speedChanged=x.speedChanged;
  return r;
 });
 return {...b,books,history,wpm:int(b.wpm,200,550)&&b.wpm%25===0?b.wpm:350,font:int(b.font,15,28)?b.font:19,rest:b.rest!==false};
}
