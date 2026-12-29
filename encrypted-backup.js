import {validateFullExchange} from './full-exchange.js';
import {validateReadingExchange} from './reading-exchange.js';
import {validateBookExchange} from './book-ledger.js';
import {backupJson,WEB_BACKUP_LIMIT,validateFullBackupEnvelope} from './backup-limits.js';
export {validateFullBackupEnvelope} from './backup-limits.js';
const encoder=new TextEncoder();
const MAGIC=encoder.encode('FOCUSENC'),SYNC_MAGIC=encoder.encode('FOCUSSY1'),READING_MAGIC=encoder.encode('FOCUSSY2'),FULL_MAGIC=encoder.encode('FOCUSSY3');
export const HEADER_SIZE=48,TAG_SIZE=16,ITERATIONS=600000;
export const ENCRYPTED_LIMIT=HEADER_SIZE+WEB_BACKUP_LIMIT+TAG_SIZE;
const SYNC_LIMIT=24*1024*1024+1024*1024;
const FULL_SYNC_LIMIT=49*1024*1024;
export const ENCRYPTED_SYNC_LIMIT=HEADER_SIZE+FULL_SYNC_LIMIT+TAG_SIZE;
const check=(condition,message)=>{if(!condition)throw Error(message)};
function cryptoApi(){check(globalThis.crypto?.subtle&&globalThis.crypto?.getRandomValues,'Шифрование требует защищённого контекста HTTPS и Web Crypto.');return globalThis.crypto}
function passwordBytes(password){
 check(typeof password==='string'&&password.length<=1024&&[...password].length>=12,'Пароль должен содержать не менее 12 символов и не более 1024 байт UTF-8.');
 // No Unicode normalization: the same exact password is required.
 check(!/[\uD800-\uDFFF]/u.test(password),'Пароль содержит некорректный символ Unicode.');
 const bytes=encoder.encode(password);
 check(bytes.length<=1024,'Пароль слишком длинный.');return bytes;
}
function inputBytes(input){
 check(input instanceof ArrayBuffer||input instanceof Uint8Array,'Некорректный файл.');
 return input instanceof Uint8Array?input:new Uint8Array(input);
}
function parseEnvelope(input,magic,limit){
 const bytes=inputBytes(input);
 check(bytes.length>=HEADER_SIZE+TAG_SIZE+1&&bytes.length<=HEADER_SIZE+limit+TAG_SIZE,'Недопустимый размер зашифрованного файла.');
 check(magic.every((n,i)=>n===bytes[i]),'Неизвестный формат зашифрованной копии.');
 const v=new DataView(bytes.buffer,bytes.byteOffset,HEADER_SIZE);
 check(v.getUint8(8)===1&&v.getUint8(9)===1&&v.getUint8(10)===1&&v.getUint8(11)===0,'Неподдерживаемая версия или алгоритм копии.');
 check(v.getUint32(12)===ITERATIONS,'Неподдерживаемые параметры ключа.');
 const size=v.getUint32(16);
 check(size>0&&size<=limit&&bytes.length===HEADER_SIZE+size+TAG_SIZE,'Повреждённая длина копии.');
 return {bytes,header:bytes.slice(0,HEADER_SIZE),size,salt:bytes.slice(20,36),nonce:bytes.slice(36,48)};
}
async function derive(api,password,salt,usage){
 const bytes=passwordBytes(password);
 try{
  const material=await api.subtle.importKey('raw',bytes,'PBKDF2',false,['deriveKey']);
  return await api.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:ITERATIONS},material,{name:'AES-GCM',length:256},false,[usage]);
 }finally{bytes.fill(0)}
}
async function encryptEnvelope(json,password,magic){
 const api=cryptoApi(),plain=encoder.encode(json);
 try{
  const header=new Uint8Array(HEADER_SIZE);header.set(magic);
  const v=new DataView(header.buffer);v.setUint8(8,1);v.setUint8(9,1);v.setUint8(10,1);v.setUint32(12,ITERATIONS);v.setUint32(16,plain.length);
  api.getRandomValues(header.subarray(20,36));api.getRandomValues(header.subarray(36,48));
  const key=await derive(api,password,header.slice(20,36),'encrypt');
  const encrypted=new Uint8Array(await api.subtle.encrypt({name:'AES-GCM',iv:header.slice(36,48),additionalData:header,tagLength:128},key,plain));
  const output=new Uint8Array(HEADER_SIZE+encrypted.length);output.set(header);output.set(encrypted,HEADER_SIZE);return output;
 }finally{plain.fill(0)}
}
async function decryptEnvelope(input,password,magic,limit,validate){
 const {bytes,header,salt,nonce}=parseEnvelope(input,magic,limit),api=cryptoApi();
 const key=await derive(api,password,salt,'decrypt');
 let plain;
 try{plain=new Uint8Array(await api.subtle.decrypt({name:'AES-GCM',iv:nonce,additionalData:header,tagLength:128},key,bytes.subarray(HEADER_SIZE)))}
 catch{throw Error('Неверный пароль или файл повреждён. Данные не восстановлены.')}
 try{
  let value;try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(plain))}catch{throw Error('Некорректное содержимое копии.')}
  validate(value);return value;
 }finally{plain.fill(0)}
}

export const parseHeader=input=>parseEnvelope(input,MAGIC,WEB_BACKUP_LIMIT);
export const parseSyncHeader=input=>parseEnvelope(input,SYNC_MAGIC,SYNC_LIMIT);
export const encryptBackup=async(value,password)=>encryptEnvelope(validateFullBackupEnvelope(value),password,MAGIC);
export const decryptBackup=async(input,password)=>decryptEnvelope(input,password,MAGIC,WEB_BACKUP_LIMIT,validateFullBackupEnvelope);
const syncJson=value=>backupJson(validateBookExchange(value),SYNC_LIMIT);
export const encryptBookExchange=async(value,password)=>encryptEnvelope(syncJson(value),password,SYNC_MAGIC);
export const decryptBookExchange=async(input,password)=>decryptEnvelope(input,password,SYNC_MAGIC,SYNC_LIMIT,validateBookExchange);

export const parseReadingHeader=input=>parseEnvelope(input,READING_MAGIC,SYNC_LIMIT);
export const encryptReadingExchange=async(value,password)=>encryptEnvelope(backupJson(validateReadingExchange(value),SYNC_LIMIT),password,READING_MAGIC);
export const decryptReadingExchange=async(input,password)=>decryptEnvelope(input,password,READING_MAGIC,SYNC_LIMIT,validateReadingExchange);
export function parseAnySyncHeader(input){
 const b=inputBytes(input);
 return FULL_MAGIC.every((n,i)=>n===b[i])?parseEnvelope(input,FULL_MAGIC,FULL_SYNC_LIMIT):READING_MAGIC.every((n,i)=>n===b[i])?parseReadingHeader(input):parseSyncHeader(input);
}
export function decryptAnySync(input,password){
 const b=inputBytes(input);
 return FULL_MAGIC.every((n,i)=>n===b[i])?decryptFullExchange(input,password):READING_MAGIC.every((n,i)=>n===b[i])?decryptReadingExchange(input,password):decryptBookExchange(input,password);
}

export const encryptFullExchange=async(value,password)=>encryptEnvelope(backupJson(validateFullExchange(value),FULL_SYNC_LIMIT),password,FULL_MAGIC);
export const decryptFullExchange=async(input,password)=>decryptEnvelope(input,password,FULL_MAGIC,FULL_SYNC_LIMIT,validateFullExchange);
