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
  const main=store.get('main'),revision=store.get('revision');
  tx.oncomplete=()=>{
   const r=revision.result??0;
   if(!validRevision(r)){reject(Error('Некорректная ревизия хранилища'));return}
   resolve({value:main.result,revision:r});
  };
  tx.onabort=()=>reject(tx.error??Error('Чтение прервано'));
  tx.onerror=()=>reject(tx.error??Error('Ошибка чтения'));
 });
}
export function writeSnapshot(db,value,expected){
 if(!validRevision(expected)||!validRevision(expected+1))return Promise.reject(Error('Некорректная ревизия записи'));
 return new Promise((resolve,reject)=>{
  // main and revision are committed in the same transaction. The old schema is retained.
  const tx=db.transaction('state','readwrite'),store=tx.objectStore('state'),req=store.get('revision');
  let failure;
  req.onsuccess=()=>{
   const r=req.result??0;
   if(!validRevision(r)||r!==expected){failure=new RevisionConflict();tx.abort();return}
   try{store.put(value,'main');store.put(expected+1,'revision')}catch(e){failure=e;tx.abort()}
  };
  tx.oncomplete=()=>resolve(expected+1);
  tx.onabort=()=>reject(failure??tx.error??Error('Сохранение прервано'));
  tx.onerror=()=>{/* onabort reports the transaction failure */}
 });
}
export const MiB=1024*1024;
export const BACKUP_LIMIT=24*MiB,WEB_BACKUP_LIMIT=48*MiB;
export function backupJson(value,limit=BACKUP_LIMIT){
 const json=JSON.stringify(value);
 if(typeof json!=='string'||new TextEncoder().encode(json).length>limit)throw Error('Копия превышает допустимый размер. Экспортируй библиотеку и исследования отдельно.');
 return json;
}
