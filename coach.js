/** Local conservative trial rules ported from Android ReadingCoach.java.
 * Imported data is evidence, not a medical assessment or proven optimum. */
export const DAY=86400000;
export const GENRES=['fiction','study','other'];
const uuid=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const int=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const speedOK=x=>int(x,200,550)&&x%25===0;
const knownGenre=x=>GENRES.includes(x);
export const genreLabel=g=>({fiction:'Художественная',study:'Учебная',other:'Другая / не указана'}[g]??'Другая / не указана');
const own=(o,k)=>o&&Object.hasOwn(o,k)?o[k]:undefined;
const genreOf=(r,meta)=>{const g=own(meta,r.resultId)?.genre??r.genre;return knownGenre(g)?g:'other'};
export function tempo(r){
 const x=r?.reading;
 if(!x||!['Focus','RSVP'].includes(x.mode))return 0;
 const w=x.initialWpm??x.targetWpm;
 if(!speedOK(w)||(x.finalWpm??w)!==w||x.speedChanged===true||!int(x.actualWpm,1,10000)||Math.abs(x.actualWpm-w)>w*.2)return 0;
 if(!int(x.totalWords,1,500000)||x.words!==x.totalWords||!int(x.active,1,DAY*7)||!int(x.wall,x.active,DAY*7))return 0;
 const measured=x.words*60000/x.active;
 if(Math.abs(x.actualWpm-measured)>Math.max(2,measured*.02))return 0;
 return w;
}
function basicScore(s){
 return !!s&&int(s.total,1,100)&&int(s.correct,0,s.total)&&int(s.withoutGuess,0,s.correct);
}
function categories(s){
 return int(s.memoryTotal,2,s.total)&&int(s.understandingTotal,2,s.total)&&s.memoryTotal+s.understandingTotal===s.total&&
 int(s.memoryCorrect,0,s.memoryTotal)&&int(s.understandingCorrect,0,s.understandingTotal)&&s.memoryCorrect+s.understandingCorrect===s.correct;
}
function validTime(r,now){return int(r?.completedAt,1,now)&&int(r.startedAt,1,r.completedAt)}
export function eligible(r,now=Date.now()){
 return !!r&&!Object.hasOwn(r,'parentResultId')&&typeof r.resultId==='string'&&uuid.test(r.resultId)&&
 typeof r.taskId==='string'&&r.taskId.trim().length>0&&r.taskId.length<=100&&validTime(r,now)&&tempo(r)>0&&basicScore(r.score)&&r.score.total>=8&&categories(r.score);
}
export function cleanMeta(raw,rows){
 if(raw===undefined)return {};
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length>1000)throw Error('Некорректные оценки тренера');
 const known=new Set(rows.map(r=>r.resultId)),out={};
 for(const [id,x] of Object.entries(raw)){
  if(!uuid.test(id)||!known.has(id)||!x||typeof x!=='object'||Array.isArray(x)||!knownGenre(x.genre))throw Error('Некорректная оценка тренера');
  const v={genre:x.genre};
  if(Object.hasOwn(x,'comfort')){if(!int(x.comfort,1,5))throw Error('Комфорт вне диапазона');v.comfort=x.comfort}
  if(Object.hasOwn(x,'fatigue')){if(!int(x.fatigue,0,4))throw Error('Усталость вне диапазона');v.fatigue=x.fatigue}
  out[id]=v;
 }
 return out;
}
export function advise(rows,metadata,genre,fallback=350,now=Date.now()){
 if(!knownGenre(genre))throw Error('Неизвестный жанр');
 const candidates=rows.filter(r=>eligible(r,now)&&genreOf(r,metadata)===genre).sort((a,b)=>b.completedAt-a.completedAt||a.resultId.localeCompare(b.resultId));
 const speed=candidates.length?tempo(candidates[0]):Math.min(550,Math.max(200,Math.round((Number.isFinite(fallback)?fallback:350)/25)*25));
 const tasks=new Set(),ids=new Map();
 let count=0,n=0,right=0,m=0,mr=0,u=0,ur=0,comfortCount=0,comfortSum=0,fatigueCount=0,highFatigue=0,lowComfort=0;
 for(const r of candidates){
  if(tempo(r)!==speed||tasks.has(r.taskId)||ids.has(r.resultId))continue;
  tasks.add(r.taskId);ids.set(r.resultId,r.completedAt);
  const s=r.score,meta=own(metadata,r.resultId)??{};
  count++;n+=s.total;right+=s.withoutGuess;m+=s.memoryTotal;mr+=s.memoryCorrect;u+=s.understandingTotal;ur+=s.understandingCorrect;
  if(int(meta.comfort,1,5)){comfortCount++;comfortSum+=meta.comfort;if(meta.comfort<=2)lowComfort++}
  if(int(meta.fatigue,0,4)){fatigueCount++;if(meta.fatigue>=3)highFatigue++}
  if(count===5)break;
 }
 let delayedN=0,delayedRight=0;const parents=new Set();
 // Earliest valid delayed attempt per selected parent, not the best score.
 for(const r of [...rows].filter(x=>x&&validTime(x,now)).sort((a,b)=>a.completedAt-b.completedAt||String(a.resultId).localeCompare(String(b.resultId)))){
  const parent=r.parentResultId;
  if(!ids.has(parent)||parents.has(parent)||r.startedAt<ids.get(parent)+DAY||r.completedAt<ids.get(parent)+DAY||!basicScore(r.score))continue;
  parents.add(parent);delayedN+=r.score.total;delayedRight+=r.score.withoutGuess;
 }
 let proposed=speed,state='collect',reason='Нужно 3 разных текста одного жанра при одинаковом темпе, минимум 8 закрытых вопросов на текст.';
 if(count>=3){
  state='hold';reason='Сохрани темп и собери дополнительные данные.';
  const threshold=genre==='study'?.85:.8;
  if(right/n<.65||mr/m<.6||ur/u<.7||lowComfort>0||highFatigue>0||(delayedN>=4&&delayedRight/delayedN<.6)){
   proposed=Math.max(200,speed-25);state='reduce';reason='Есть слабый результат памяти, понимания или комфорта. Попробуй на 25 слов/мин медленнее; обычное чтение тоже остаётся вариантом.';
  }else if(right/n>=threshold&&mr/m>=threshold&&ur/u>=threshold&&comfortCount===count&&fatigueCount===count&&comfortSum>=4*count&&highFatigue===0&&(delayedN<4||delayedRight/delayedN>=threshold)){
   proposed=Math.min(550,speed+25);state='trial';reason='Результаты достаточно устойчивы для пробного шага +25. Это гипотеза, не доказанный оптимум.';
  }else if(comfortCount<count||fatigueCount<count)reason='Не хватает оценок комфорта и усталости. Скорость не повышается.';
 }
 if(proposed===speed&&state==='trial'){state='hold';reason='Достигнут верхний предел диапазона. Сохрани темп.'}
 if(proposed===speed&&state==='reduce'){state='hold';reason='Достигнут нижний предел RSVP. Попробуй обычное чтение или более короткие сеансы.'}
 return {speed:proposed,baseline:speed,state,reason,runs:count,total:n,right,memory:mr,memoryTotal:m,meaning:ur,meaningTotal:u,comfortCount,fatigueCount,delayedTotal:delayedN,delayedRight,attemptIds:[...ids.keys()]};
}
