import {validateBackup} from './core.js';
import {same} from './lab-backup.js';
import {projectBookRecords,validateBookExchange,planBookExchange} from './book-ledger.js';
const check=(x,m)=>{if(!x)throw Error(m)};
const fields=['sessionId','title','mode','totalWords','words','active','wall','pauses','rewinds','rests','initialWpm','finalWpm','speedChanged','actualWpm','date'];
function sessions(rows){
 check(Array.isArray(rows)&&rows.length<=500,'Лимит истории чтения — 500 сеансов');
 for(const r of rows)check(r&&Object.keys(r).length===fields.length&&fields.every(k=>Object.hasOwn(r,k)),'Некорректная запись сеанса');
 return validateBackup({format:'focus-backup',version:1,books:[],history:rows}).history;
}
export function validateReadingExchange(raw){
 check(raw&&Object.keys(raw).length===4&&raw.format==='focus-reading-exchange'&&raw.version===2&&Object.hasOwn(raw,'books')&&Object.hasOwn(raw,'sessions'),'Некорректный формат обмена чтением');
 return {format:raw.format,version:2,books:validateBookExchange(raw.books),sessions:sessions(raw.sessions)};
}
export function projectReadingExchange(ledger,books,history,revision){
 check(Array.isArray(history)&&history.length<=500,'Некорректная история чтения');
 return validateReadingExchange({format:'focus-reading-exchange',version:2,books:projectBookRecords(ledger,books,revision),sessions:history.filter(r=>Object.hasOwn(r,'sessionId'))});
}
export function planReadingExchange(ledger,books,history,revision,raw){
 const incoming=validateReadingExchange(raw);
 check(Array.isArray(history)&&history.length<=500,'Некорректная история чтения');
 const local=sessions(history.filter(r=>Object.hasOwn(r,'sessionId'))),ids=new Map(local.map(r=>[r.sessionId,r]));
 const added=[];
 for(const row of incoming.sessions){
  const prior=ids.get(row.sessionId);
  check(!prior||same(prior,row),'Конфликт неизменяемого сеанса: '+row.sessionId);
  if(!prior){added.push(row);ids.set(row.sessionId,row)}
 }
 check(history.length+added.length<=500,'Объединённая история превышает 500 сеансов. Сохрани отдельные копии.');
 const bookPlan=planBookExchange(ledger,books,revision,incoming.books);
 return {changes:bookPlan.changes,conflicts:bookPlan.conflicts,addedSessions:structuredClone(added),resolve(choices){
  const result=bookPlan.resolve(choices);
  return {...result,history:structuredClone([...history,...added])};
 }};
}
