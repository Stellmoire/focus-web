import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,copyFile,writeFile,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {startReferenceRelay} from '../relay/reference.js';
import {relayClient} from '../relay/client.js';
import {encryptFullExchange,decryptFullExchange} from '../encrypted-backup.js';
import {createBookLedger} from '../book-ledger.js';
import {projectFullExchange} from '../full-exchange.js';
const password='synthetic persisted test passphrase';
const profile={wpm:350,font:19,strength:100,theme:'dark',rest:true,pageSize:100};
const device='00000000-0000-4000-8000-000000000001';
const fixture=()=>({books:[],history:[],tasks:[],drafts:{},results:[],coachMeta:{},packageMap:{},dictionary:[],profiles:{classic:{...profile},fiction:{...profile},study:{...profile}},profile:'classic'});
const payload=async wpm=>{const state=fixture();state.profiles.classic.wpm=wpm;return encryptFullExchange(projectFullExchange(createBookLedger([],1,device),state,1),password)};
const status=n=>e=>e.status===n;
const scope=async fn=>{const dir=await mkdtemp(join(tmpdir(),'focus-relay-test-'));try{return await fn(dir)}finally{await rm(dir,{recursive:true,force:true})}};
test('durable credentials, invitations, opaque snapshot and revision survive restart',async()=>scope(async dir=>{
 const file=join(dir,'vault.db');let relay,owner,revoked,active,invite,consumed,pin,bytes;
 try{
  relay=await startReferenceRelay({file,initialize:true});
  owner=relay.owner;const c=relayClient(relay.url,owner.token);
  consumed=await c.invite();revoked=await relayClient(relay.url,consumed.invitation).enroll();
  active=await relayClient(relay.url,(await c.invite()).invitation).enroll();
  invite=await c.invite();await c.revoke(revoked.deviceId);
  bytes=await payload(425);pin=await c.write((await c.read()).pin,bytes);
  await relay.close();relay=null;
  assert.equal((await stat(file)).mode&0o077,0);
  const raw=await readFile(file);
  for(const s of [owner.token,revoked.token,active.token,invite.invitation,consumed.invitation,password])assert.equal(raw.includes(Buffer.from(s)),false);
  relay=await startReferenceRelay({file});assert.equal(relay.owner,null);
  const c2=relayClient(relay.url,owner.token),a2=relayClient(relay.url,active.token);
  const current=await a2.read(pin);assert.deepEqual(current.pin,pin);assert.deepEqual(current.bytes,bytes);
  assert.equal((await decryptFullExchange(current.bytes,password)).domains.profiles.classic.wpm,425);
  await assert.rejects(relayClient(relay.url,revoked.token).read(),status(401));
  await assert.rejects(relayClient(relay.url,consumed.invitation).enroll(),status(401));
  const newly=await relayClient(relay.url,invite.invitation).enroll();
  assert.equal((await relayClient(relay.url,newly.token).read()).pin.revision,1);
  assert.equal((await c2.devices()).devices.length,3);
  await assert.rejects(startReferenceRelay({file,initialize:true}),/EEXIST/);
 }finally{if(relay)await relay.close()}
}));
test('independent relay connections share transactional invitation, CAS and revocation',async()=>scope(async dir=>{
 const file=join(dir,'vault.db'),a=await startReferenceRelay({file,initialize:true});let b;
 try{
  b=await startReferenceRelay({file});
  const ca=relayClient(a.url,a.owner.token),cb=relayClient(b.url,a.owner.token),invite=await ca.invite();
  const claims=await Promise.allSettled([relayClient(a.url,invite.invitation).enroll(),relayClient(b.url,invite.invitation).enroll()]);
  assert.equal(claims.filter(x=>x.status==='fulfilled').length,1);assert.equal(claims.find(x=>x.status==='rejected').reason.status,401);
  const peer=claims.find(x=>x.status==='fulfilled').value,cp=relayClient(b.url,peer.token);
  const p=(await ca.read()).pin;assert.deepEqual((await cb.read()).pin,p);
  const x=await payload(350),y=await payload(400);
  const writes=await Promise.allSettled([ca.write(p,x),cp.write(p,y)]);
  assert.equal(writes.filter(x=>x.status==='fulfilled').length,1);assert.equal(writes.find(x=>x.status==='rejected').reason.status,412);
  const final=await cb.read(p);assert.equal(final.pin.revision,1);assert.deepEqual((await ca.read()).bytes,final.bytes);
  await ca.revoke(peer.deviceId);await assert.rejects(cp.write(final.pin,y),status(401));
 }finally{if(b)await b.close();await a.close()}
}));
test('explicit initialization and corrupt/rolled-back storage fail closed',async()=>scope(async dir=>{
 const file=join(dir,'vault.db'),missing=join(dir,'missing.db'),old=join(dir,'old.db'),bad=join(dir,'bad.db');
 await assert.rejects(startReferenceRelay({file:missing}),/ENOENT/);
 const a=await startReferenceRelay({file,initialize:true}),owner=a.owner;
 await a.close();await copyFile(file,old);
 const b=await startReferenceRelay({file});let pin;
 try{const c=relayClient(b.url,owner.token);pin=await c.write((await c.read()).pin,await payload(350))}
 finally{await b.close()}
 const rollback=await startReferenceRelay({file:old});
 try{await assert.rejects(relayClient(rollback.url,owner.token).read(pin),/rollback/)}finally{await rollback.close()}
 await copyFile(file,bad);
 const db=new DatabaseSync(bad);db.exec("UPDATE snapshot SET digest='"+'1'.repeat(64)+"'");db.close();
 await assert.rejects(startReferenceRelay({file:bad}),/digest mismatch/);
 const invalid=join(dir,'invalid.db');await writeFile(invalid,'not a database',{mode:0o600});
 await assert.rejects(startReferenceRelay({file:invalid}));
 assert.equal(await readFile(invalid,'utf8'),'not a database');
}));
test('independent processes fence concurrent writes and acknowledged commit survives forced termination', {timeout:30000},async()=>scope(async dir=>{
 const file=join(dir,'vault.db'),child=fork(fileURLToPath(new URL('./fixtures/relay-child.mjs',import.meta.url)),[file,'init'],{stdio:['ignore','ignore','pipe','ipc']});
 let exited=false;child.once('exit',()=>{exited=true});
 try{
  const started=await Promise.race([once(child,'message').then(([m])=>m),once(child,'exit').then(()=>{throw Error('Test child exited before ready')})]);
  const c=relayClient(started.url,started.owner.token),bytes=await payload(450),otherBytes=await payload(475);
  const parent=await startReferenceRelay({file});
  let pin,winner;
  try{
   const p=(await c.read()).pin,peer=relayClient(parent.url,started.owner.token);
   const writes=await Promise.allSettled([c.write(p,bytes),peer.write(p,otherBytes)]);
   assert.equal(writes.filter(x=>x.status==='fulfilled').length,1);assert.equal(writes.find(x=>x.status==='rejected').reason.status,412);
   const current=await c.read(p);assert.equal(current.pin.revision,1);
   winner=writes[0].status==='fulfilled'?bytes:otherBytes;assert.deepEqual(current.bytes,winner);
   // Ensure the child itself commits and acknowledges the next revision.
   pin=await c.write(current.pin,bytes);winner=bytes;assert.equal(pin.revision,2);
  }finally{await parent.close()}
  const exit=once(child,'exit');child.kill('SIGKILL');await exit;
  const r=await startReferenceRelay({file});
  try{const read=await relayClient(r.url,started.owner.token).read(pin);assert.deepEqual(read.pin,pin);assert.deepEqual(read.bytes,winner)}
  finally{await r.close()}
 }finally{if(!exited){const exit=once(child,'exit');child.kill('SIGKILL');await exit}}
}));
test('expired invitations remain invalid after restart; private file boundary rejects symlinks',async()=>scope(async dir=>{
 let time=1000000;const now=()=>time,file=join(dir,'vault.db');
 const a=await startReferenceRelay({file,initialize:true,now}),owner=a.owner;let invitation;
 try{invitation=await relayClient(a.url,owner.token).invite()}finally{await a.close()}
 time=invitation.expiresAt;
 const b=await startReferenceRelay({file,now});
 try{await assert.rejects(relayClient(b.url,invitation.invitation).enroll(),status(401))}
 finally{await b.close()}
 const {symlink}=await import('node:fs/promises'),link=join(dir,'link.db');await symlink(file,link);
 await assert.rejects(startReferenceRelay({file:link}),/private and regular/);
}));
