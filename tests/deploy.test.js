import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {startReferenceRelay} from '../relay/reference.js';
import {relayClient} from '../relay/client.js';
import {backupVault,restoreVault} from '../deploy/backup.mjs';
import {createBookLedger} from '../book-ledger.js';
import {projectFullExchange} from '../full-exchange.js';
import {encryptFullExchange,decryptFullExchange} from '../encrypted-backup.js';

const scope=async fn=>{const dir=await mkdtemp(join(tmpdir(),'focus-deploy-test-'));try{return await fn(dir)}finally{await rm(dir,{recursive:true,force:true})}};
const password='synthetic rehearsal only passphrase';
const fixture=()=>{const p={wpm:350,font:19,strength:100,theme:'dark',rest:true,pageSize:100};return {books:[],history:[],tasks:[],drafts:{},results:[],coachMeta:{},packageMap:{},dictionary:[],profiles:{classic:{...p},fiction:{...p},study:{...p}},profile:'classic'}};
const payload=()=>{const state=fixture();return encryptFullExchange(projectFullExchange(createBookLedger([],1,crypto.randomUUID()),state,1),password)};
const status=n=>e=>e.status===n;

test('deterministic package verifies, refuses overwrite and runs extracted relay',async()=>scope(async dir=>{
 const run=(...args)=>execFileSync('python3',['-B','deploy/package.py',...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 const a=join(dir,'a.tar.gz'),b=join(dir,'b.tar.gz'),extracted=join(dir,'extracted');
 const sha=run('build',a);assert.match(sha,/^[a-f0-9]{64}$/);assert.equal(run('build',b),sha);assert.deepEqual(await readFile(a),await readFile(b));
 assert.throws(()=>run('build',a));
 assert.throws(()=>run('verify',a,'0'.repeat(64)));
 assert.match(run('verify',a,sha,'--extract',extracted),/Verified files:/);
 assert.throws(()=>run('verify',a,sha,'--extract',extracted));
 const {startReferenceRelay:packaged}=await import(pathToFileURL(join(extracted,'relay/reference.js')).href);
 const relay=await packaged({file:join(dir,'packaged.db'),initialize:true,focusUI:true,consoleUI:true});
 try{
  const c=relayClient(relay.url,relay.owner.token),initial=await c.read();
  const bytes=await payload(),pin=await c.write(initial.pin,bytes);
  assert.deepEqual((await c.read()).bytes,bytes);assert.equal(pin.revision,1);
  const html=await fetch(relay.url+'/focus-web/');assert.equal(html.status,200);assert.match(await html.text(),/TEST \/ β06b/);
  const consolePage=await fetch(relay.url+'/console/');assert.equal(consolePage.status,200);await consolePage.arrayBuffer();
 }finally{await relay.close()}
}));
test('online SQLite backup with live relay; exclusive restore retains exact snapshot and revocations',async()=>scope(async dir=>{
 const file=join(dir,'live.db'),saved=join(dir,'backup.db'),restored=join(dir,'restored.db');
 const relay=await startReferenceRelay({file,initialize:true});
 try{
  const c=relayClient(relay.url,relay.owner.token);
  const peer=await relayClient(relay.url,(await c.invite()).invitation).enroll();
  await c.revoke(peer.deviceId);
  const bytes=await payload(),pin=await c.write((await c.read()).pin,bytes);
  const receipt=await backupVault(file,saved);assert.match(receipt.sha256,/^[a-f0-9]{64}$/);
  assert.equal((await stat(saved)).mode&0o077,0);
  const original=await readFile(saved);
  await assert.rejects(backupVault(file,saved),/EEXIST/);assert.deepEqual(await readFile(saved),original);
  assert.throws(()=>restoreVault(saved,restored,'0'.repeat(64)),/digest mismatch/);
  assert.throws(()=>restoreVault(saved,file,receipt.sha256),/EEXIST/);
  restoreVault(saved,restored,receipt.sha256);
  const recovered=await startReferenceRelay({file:restored});
  try{
   const cc=relayClient(recovered.url,relay.owner.token),result=await cc.read(pin);
   assert.deepEqual(result.pin,pin);assert.deepEqual(result.bytes,bytes);
   assert.equal((await decryptFullExchange(result.bytes,password)).domains.profile,'classic');
   await assert.rejects(relayClient(recovered.url,peer.token).read(),status(401));
   assert.equal(recovered.owner,null);
  }finally{await recovered.close()}
  // The live vault still progresses; backup cannot silently reset it.
  const newer=await c.write(pin,await payload());assert.equal(newer.revision,2);
  assert.throws(()=>restoreVault(saved,restored,receipt.sha256),/EEXIST/);
  assert.equal((await c.read()).pin.revision,2);
 }finally{await relay.close()}
}));
