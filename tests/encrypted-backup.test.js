import test from 'node:test';
import assert from 'node:assert/strict';
import {pbkdf2Sync,createCipheriv,createDecipheriv} from 'node:crypto';
import {encryptBackup,decryptBackup,parseHeader,HEADER_SIZE,ITERATIONS,ENCRYPTED_LIMIT} from '../encrypted-backup.js';
const password='Синтетический пароль 🐧 only-test';
const fixture={format:'focus-web-backup',version:1,library:{format:'focus-backup',version:1,books:[{title:'Secret title',text:'Текст only-test'}],history:[]},tasks:[],drafts:{},results:[]};
function independentEnvelope(plain,pass=password){
 const body=Buffer.from(plain),header=Buffer.alloc(48);
 header.write('FOCUSENC');header[8]=header[9]=header[10]=1;header.writeUInt32BE(600000,12);header.writeUInt32BE(body.length,16);
 for(let i=20;i<48;i++)header[i]=i;
 const key=pbkdf2Sync(Buffer.from(pass),header.subarray(20,36),600000,32,'sha256');
 const cipher=createCipheriv('aes-256-gcm',key,header.subarray(36,48));cipher.setAAD(header);
 return Buffer.concat([header,cipher.update(body),cipher.final(),cipher.getAuthTag()]);
}
test('independent Node crypto envelope decrypts via WebCrypto',async()=>{
 const sample=independentEnvelope(JSON.stringify(fixture));
 assert.deepEqual(await decryptBackup(sample,password),fixture);
});
test('WebCrypto output decrypts independently; salt and nonce change each export',async()=>{
 const a=await encryptBackup(fixture,password),b=await encryptBackup(fixture,password);
 assert.notDeepEqual(a.slice(20,36),b.slice(20,36));assert.notDeepEqual(a.slice(36,48),b.slice(36,48));
 assert.equal(Buffer.from(a).includes(Buffer.from('Secret title')),false);
 const p=parseHeader(a),key=pbkdf2Sync(Buffer.from(password),p.salt,ITERATIONS,32,'sha256');
 const decipher=createDecipheriv('aes-256-gcm',key,p.nonce);decipher.setAAD(p.header);decipher.setAuthTag(a.slice(-16));
 assert.deepEqual(JSON.parse(Buffer.concat([decipher.update(a.slice(HEADER_SIZE,-16)),decipher.final()]).toString('utf8')),fixture);
});
test('wrong password, authenticated header, ciphertext and tag tampering fail closed',async()=>{
 const a=independentEnvelope(JSON.stringify(fixture));
 await assert.rejects(decryptBackup(a,'wrong password only-test'),/Неверный пароль/);
 for(const offset of [20,36,48,a.length-1]){
  const copy=Buffer.from(a);copy[offset]^=1;await assert.rejects(decryptBackup(copy,password),/Неверный пароль/);
 }
});
test('malformed bounds and algorithms reject before KDF',()=>{
 const a=independentEnvelope(JSON.stringify(fixture));
 for(const i of [0,8,9,10,11,12,16]){const copy=Buffer.from(a);copy[i]^=1;assert.throws(()=>parseHeader(copy))}
 assert.throws(()=>parseHeader(a.subarray(0,-1)));assert.throws(()=>parseHeader(Buffer.concat([a,Buffer.alloc(1)])));
 assert.throws(()=>parseHeader(new Uint8Array(ENCRYPTED_LIMIT+1)));
});
test('authenticated but invalid payload and invalid passwords reject',async()=>{
 await assert.rejects(decryptBackup(independentEnvelope('{"format":"wrong"}'),password),/полная копия/);
 await assert.rejects(decryptBackup(independentEnvelope('{'),password),/содержимое/);
 await assert.rejects(encryptBackup(fixture,'short'),/Пароль/);
 await assert.rejects(encryptBackup(fixture,'a'.repeat(1025)),/Пароль/);
 await assert.rejects(encryptBackup(fixture,'abcdefghijkl\uD800'),/Unicode/);
});
