import {planFullExchange} from './full-exchange.js';
import {planReadingExchange} from './reading-exchange.js';
import {validateBookLedger,createBookLedger,advanceBookLedger,planBookExchange} from './book-ledger.js';
export class RevisionConflict extends Error {
 constructor(){super('Данные уже изменены другой вкладкой. Сохрани отдельную копию и обнови страницу.');this.name='RevisionConflict'}
}
const validRevision=n=>Number.isSafeInteger(n)&&n>=0&&n<Number.MAX_SAFE_INTEGER;
export function openStorage(name='focus-web-v1'){
 return new Promise((resolve,reject)=>{
  const req=indexedDB.open(name,1);
  req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('state'))req.result.createObjectStore('state')};
  req.onsuccess=()=>{req.result.onversionchange=()=>req.result.close();resolve(req.result)};
  req.onerror=()=>reject(req.error);req.onblocked=()=>reject(Error('Хранилище занято другой вкладкой'));
 });
}
export function readSnapshot(db){
 return new Promise((resolve,reject)=>{
  const tx=db.transaction('state','readonly'),store=tx.objectStore('state');
  const main=store.get('main'),revision=store.get('revision'),ledger=store.get('book-ledger');
  tx.oncomplete=()=>{
   const r=revision.result??0;
   if(!validRevision(r)){reject(Error('Некорректная ревизия хранилища'));return}
   const snapshot={value:main.result,revision:r};
   if(ledger.result!==undefined){
    try{snapshot.bookLedger=validateBookLedger(ledger.result,main.result?.books,r)}
    catch(e){snapshot.bookLedgerError=e.message}
   }
   resolve(snapshot);
  };
  tx.onabort=()=>reject(tx.error??Error('Чтение прервано'));
  tx.onerror=()=>reject(tx.error??Error('Ошибка чтения'));
 });
}
export function writeSnapshot(db,value,expected,options={}){
 if(!validRevision(expected)||!validRevision(expected+1))return Promise.reject(Error('Некорректная ревизия записи'));
 return new Promise((resolve,reject)=>{
  // main and revision are committed in the same transaction. The old schema is retained.
  const tx=db.transaction('state','readwrite'),store=tx.objectStore('state'),req=store.get('revision'),ledger=store.get('book-ledger');
  let failure;
  // Read the previous library only for an active ledger or explicit enrollment.
  // Normal local-only saves retain their lightweight write path.
  const commit=nextLedger=>{store.put(value,'main');store.put(expected+1,'revision');if(nextLedger)store.put(nextLedger,'book-ledger')};
  const abort=e=>{failure=e;tx.abort()};
  ledger.onsuccess=()=>{
   const r=req.result??0;
   if(!validRevision(r)||r!==expected){abort(new RevisionConflict());return}
   try{
    if(ledger.result===undefined&&!options.enableBookLedger){if(options.bookExchange||options.readingExchange||options.fullExchange)throw Error('Сначала включи журнал версий');commit();return}
    const previous=store.get('main');
    previous.onsuccess=()=>{
     try{
      if(ledger.result!==undefined){
       if(options.enableBookLedger)throw Error('Журнал версий уже включён');
       if(options.fullExchange){
        if(options.bookExchange||options.readingExchange||options.replaceLibrary||options.deleteBookId!==undefined)throw Error('Несовместимые операции');
        const {incoming,choices,domainChoices}=options.fullExchange;
        const result=planFullExchange(ledger.result,previous.result,expected,incoming).resolve(choices,domainChoices);
        if(JSON.stringify(result.state)!==JSON.stringify(value))throw Error('План обмена не соответствует записи');
        commit(result.ledger);
       }else if(options.readingExchange){
        if(options.bookExchange||options.replaceLibrary||options.deleteBookId!==undefined)throw Error('Несовместимые операции');
        const {incoming,choices}=options.readingExchange;
        const result=planReadingExchange(ledger.result,previous.result?.books,previous.result?.history,expected,incoming).resolve(choices);
        const {books:oldBooks,history:oldHistory,...oldRest}=previous.result,{books:newBooks,history:newHistory,...newRest}=value;
        if(JSON.stringify(oldRest)!==JSON.stringify(newRest)||JSON.stringify(result.books)!==JSON.stringify(newBooks)||JSON.stringify(result.history)!==JSON.stringify(newHistory))throw Error('План обмена не соответствует записи');
        commit(result.ledger);
       }else if(options.bookExchange){
        if(options.replaceLibrary||options.deleteBookId!==undefined)throw Error('Несовместимые операции');
        const {incoming,choices}=options.bookExchange;
        const result=planBookExchange(ledger.result,previous.result?.books,expected,incoming).resolve(choices);
        const {books:oldBooks,...oldRest}=previous.result,{books:newBooks,...newRest}=value;
        if(JSON.stringify(oldRest)!==JSON.stringify(newRest)||JSON.stringify(result.books)!==JSON.stringify(newBooks))throw Error('План обмена не соответствует записи');
        commit(result.ledger);
       }else commit(advanceBookLedger(ledger.result,previous.result?.books,value.books,expected,options));
      }else{
       // Enrollment is not an implicit edit or replacement of the library.
       if(options.bookExchange||options.readingExchange||options.fullExchange)throw Error('Несовместимые операции');
       const oldBooks=previous.result?.books??[];
       if(JSON.stringify(oldBooks)!==JSON.stringify(value.books))throw Error('Сначала сохрани библиотеку');
       commit(createBookLedger(value.books,expected+1,options.deviceId));
      }
     }catch(e){abort(e)}
    };
   }catch(e){abort(e)}
  };
  tx.oncomplete=()=>resolve(expected+1);
  tx.onabort=()=>reject(failure??tx.error??Error('Сохранение прервано'));
  tx.onerror=()=>{/* onabort reports the transaction failure */}
 });
}
export {MiB,BACKUP_LIMIT,WEB_BACKUP_LIMIT,backupJson} from './backup-limits.js';
