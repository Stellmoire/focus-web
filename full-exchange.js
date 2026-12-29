import {projectReadingExchange,validateReadingExchange,planReadingExchange} from './reading-exchange.js';
import {planMerge} from './portable-merge.js';
import {same} from './lab-backup.js';

const keys=['tasks','drafts','results','coachMeta','packageMap','dictionary','profiles','profile'];
const check=(x,m)=>{if(!x)throw Error(m)};
const pick=state=>Object.fromEntries(keys.map(k=>[k,state[k]]));
function archive(d){
 return {format:'focus-web-backup',version:1,library:{format:'focus-backup',version:1,books:[],history:[],readingGlossary:d.dictionary},...Object.fromEntries(keys.filter(k=>k!=='dictionary').map(k=>[k,d[k]]))};
}
function domains(raw){
 check(raw&&Object.keys(raw).length===keys.length&&keys.every(k=>Object.hasOwn(raw,k)),'Некорректные данные исследований и настроек');
 // Use the canonical portable merge validators. Reject any lossy normalization.
 const normalized=pick(planMerge(archive(raw),archive(raw)).resolve({}));
 check(same(normalized,raw),'Данные исследований требуют исправления перед обменом');
 return structuredClone(raw);
}
export function validateFullExchange(raw){
 check(raw&&Object.keys(raw).length===4&&raw.format==='focus-full-exchange'&&raw.version===3&&Object.hasOwn(raw,'reading')&&Object.hasOwn(raw,'domains'),'Некорректный формат полного обмена');
 return {format:raw.format,version:3,reading:validateReadingExchange(raw.reading),domains:domains(raw.domains)};
}
export function projectFullExchange(ledger,state,revision){
 return validateFullExchange({format:'focus-full-exchange',version:3,reading:projectReadingExchange(ledger,state.books,state.history,revision),domains:pick(state)});
}
export function planFullExchange(ledger,state,revision,raw){
 const incoming=validateFullExchange(raw),local=domains(pick(state));
 const reading=planReadingExchange(ledger,state.books,state.history,revision,incoming.reading);
 const other=planMerge(archive(local),archive(incoming.domains));
 return {changes:reading.changes,conflicts:reading.conflicts,addedSessions:reading.addedSessions,domainConflicts:other.conflicts,domainAdded:Object.fromEntries(Object.entries(other.added).filter(([k])=>keys.includes(k))),resolve(choices,domainChoices){
  const merged=reading.resolve(choices),data=pick(other.resolve(domainChoices));
  domains(data);
  const next={...state,books:merged.books,history:merged.history,...data};
  return {state:next,ledger:merged.ledger};
 }};
}
