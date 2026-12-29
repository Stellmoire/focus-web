import {backupJson,WEB_BACKUP_LIMIT} from './storage.js';
const encoder=new TextEncoder();
const MAGIC=encoder.encode('FOCUSENC');
export const HEADER_SIZE=48,TAG_SIZE=16,ITERATIONS=600000;
export const ENCRYPTED_LIMIT=HEADER_SIZE+WEB_BACKUP_LIMIT+TAG_SIZE;
const check=(condition,message)=>{if(!condition)throw Error(message)};
function cryptoApi(){check(globalThis.crypto?.subtle&&globalThis.crypto?.getRandomValues,'Шифрование требует защищённого контекста HTTPS и Web Crypto.');return globalThis.crypto}
function passwordBytes(password){
 check(typeof password==='string'&&password.length<=1024&&[...password].length>=12,'Пароль должен содержать не менее 12 символов и не более 1024 байт UTF-8.');
 // No Unicode normalization: the same exact password is required.
 check(!/[\uD800-\uDFFF]/u.test(password),'Пароль содержит некорректный символ Unicode.');
 const bytes=encoder.encode(password);
 check(bytes.length<=1024,'Пароль слишком длинный.');return bytes;
}
export function validateFullBackupEnvelope(value){
 check(value?.format==='focus-web-backup'&&value.version===1&&value.library?.format==='focus-backup'&&value.library.version===1,'Нужна полная копия FOCUS Web v1.');
 check(Array.isArray(value.library.books)&&Array.isArray(value.library.history)&&Array.isArray(value.tasks)&&Array.isArray(value.results)&&value.drafts&&typeof value.drafts==='object'&&!Array.isArray(value.drafts),'Некорректная структура копии.');
 backupJson(value.library);
 backupJson({tasks:value.tasks,drafts:value.drafts,results:value.results,coachMeta:value.coachMeta,packageMap:value.packageMap});
 return backupJson(value,WEB_BACKUP_LIMIT);
}
function inputBytes(input){
 check(input instanceof ArrayBuffer||input instanceof Uint8Array,'Некорректный файл.');
 return input instanceof Uint8Array?input:new Uint8Array(input);
}
export function parseHeader(input){
 const bytes=inputBytes(input);
 check(bytes.length>=HEADER_SIZE+TAG_SIZE+1&&bytes.length<=ENCRYPTED_LIMIT,'Недопустимый размер зашифрованного файла.');
 check(MAGIC.every((n,i)=>n===bytes[i]),'Неизвестный формат зашифрованной копии.');
 const v=new DataView(bytes.buffer,bytes.byteOffset,HEADER_SIZE);
 check(v.getUint8(8)===1&&v.getUint8(9)===1&&v.getUint8(10)===1&&v.getUint8(11)===0,'Неподдерживаемая версия или алгоритм копии.');
 check(v.getUint32(12)===ITERATIONS,'Неподдерживаемые параметры ключа.');
 const size=v.getUint32(16);
 check(size>0&&size<=WEB_BACKUP_LIMIT&&bytes.length===HEADER_SIZE+size+TAG_SIZE,'Повреждённая длина копии.');
 return {bytes,header:bytes.slice(0,HEADER_SIZE),size,salt:bytes.slice(20,36),nonce:bytes.slice(36,48)};
}
async function derive(api,password,salt,usage){
 const bytes=passwordBytes(password);
 try{
  const material=await api.subtle.importKey('raw',bytes,'PBKDF2',false,['deriveKey']);
  return await api.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:ITERATIONS},material,{name:'AES-GCM',length:256},false,[usage]);
 }finally{bytes.fill(0)}
}
export async function encryptBackup(value,password){
 const api=cryptoApi(),plain=encoder.encode(validateFullBackupEnvelope(value));
 try{
  const header=new Uint8Array(HEADER_SIZE);header.set(MAGIC);
  const v=new DataView(header.buffer);v.setUint8(8,1);v.setUint8(9,1);v.setUint8(10,1);v.setUint32(12,ITERATIONS);v.setUint32(16,plain.length);
  api.getRandomValues(header.subarray(20,36));api.getRandomValues(header.subarray(36,48));
  const key=await derive(api,password,header.slice(20,36),'encrypt');
  const encrypted=new Uint8Array(await api.subtle.encrypt({name:'AES-GCM',iv:header.slice(36,48),additionalData:header,tagLength:128},key,plain));
  const output=new Uint8Array(HEADER_SIZE+encrypted.length);output.set(header);output.set(encrypted,HEADER_SIZE);return output;
 }finally{plain.fill(0)}
}
export async function decryptBackup(input,password){
 const {bytes,header,salt,nonce}=parseHeader(input),api=cryptoApi();
 const key=await derive(api,password,salt,'decrypt');
 let plain;
 try{plain=new Uint8Array(await api.subtle.decrypt({name:'AES-GCM',iv:nonce,additionalData:header,tagLength:128},key,bytes.subarray(HEADER_SIZE)))}
 catch{throw Error('Неверный пароль или файл повреждён. Данные не восстановлены.')}
 try{
  let value;try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(plain))}catch{throw Error('Некорректное содержимое копии.')}
  validateFullBackupEnvelope(value);return value;
 }finally{plain.fill(0)}
}
