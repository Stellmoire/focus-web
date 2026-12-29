import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {startReferenceRelay} from '../relay/reference.js';
import {relayClient} from '../relay/client.js';
import {backupVault,recoverVault} from '../deploy/backup.mjs';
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
test('online SQLite backup and quarantined recovery rotate all historical credentials',async()=>scope(async dir=>{
 const file=join(dir,'live.db'),saved=join(dir,'backup.db'),restored=join(dir,'restored.db');
 const relay=await startReferenceRelay({file,initialize:true});
 try{
  const c=relayClient(relay.url,relay.owner.token);
  const peer=await relayClient(relay.url,(await c.invite()).invitation).enroll();
  const invite=await c.invite();
  const bytes=await payload(),pin=await c.write((await c.read()).pin,bytes);
  const receipt=await backupVault(file,saved);
  // Revocation and invitation consumption happen AFTER the saved copy.
  await c.revoke(peer.deviceId);
  const late=await relayClient(relay.url,invite.invitation).enroll();assert.match(receipt.sha256,/^[a-f0-9]{64}$/);
  assert.equal((await stat(saved)).mode&0o077,0);
  const original=await readFile(saved);
  await assert.rejects(backupVault(file,saved),/EEXIST/);assert.deepEqual(await readFile(saved),original);
  assert.throws(()=>recoverVault(saved,restored,receipt.sha256),/confirmation/);
  assert.throws(()=>recoverVault(saved,restored,'0'.repeat(64),{confirm:true}),/digest mismatch/);
  assert.throws(()=>recoverVault(saved,file,receipt.sha256,{confirm:true}),/EEXIST/);
  const recovery=recoverVault(saved,restored,receipt.sha256,{confirm:true});
  assert.notEqual(recovery.pin.epoch,pin.epoch);assert.equal(recovery.pin.digest,pin.digest);assert.equal(recovery.requiresReenrollment,true);
  assert.deepEqual(await readFile(saved),original);
  const recovered=await startReferenceRelay({file:restored});
  try{
   const cc=relayClient(recovered.url,recovery.owner.token),result=await cc.read();
   assert.deepEqual(result.pin,recovery.pin);await assert.rejects(cc.read(pin),/rollback/);assert.deepEqual(result.bytes,bytes);
   assert.equal((await decryptFullExchange(result.bytes,password)).domains.profile,'classic');
   await assert.rejects(relayClient(recovered.url,peer.token).read(),status(401));
   await assert.rejects(relayClient(recovered.url,relay.owner.token).read(),status(401));
   await assert.rejects(relayClient(recovered.url,late.token).read(),status(401));
   await assert.rejects(relayClient(recovered.url,invite.invitation).enroll(),status(401));
   assert.equal((await cc.devices()).devices.length,1);
   assert.equal(recovered.owner,null);
  }finally{await recovered.close()}
  // The live vault still progresses; backup cannot silently reset it.
  const newer=await c.write(pin,await payload());assert.equal(newer.revision,2);
  assert.throws(()=>recoverVault(saved,restored,receipt.sha256,{confirm:true}),/EEXIST/);
  assert.equal((await c.read()).pin.revision,2);
 }finally{await relay.close()}
}));

test('package verifier rejects traversal, symlinks, unknown inventory and oversized expanded tar before extraction',async()=>scope(async dir=>{
 const run=(...args)=>execFileSync('python3',['-B','deploy/package.py',...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 const good=join(dir,'good.tar.gz');run('build',good);
 const script=String.raw`
import sys, tarfile, gzip, io, json, hashlib
from pathlib import Path
root=Path(sys.argv[1])
with tarfile.open(root/'good.tar.gz','r:gz') as t:
    files={m.name:t.extractfile(m).read() for m in t}
def put(t,name,data):
    m=tarfile.TarInfo(name);m.size=len(data);t.addfile(m,io.BytesIO(data))
for variant in ('traversal','link','inventory','duplicate'):
    with tarfile.open(root/(variant+'.tar.gz'),'w:gz') as t:
        copy=dict(files)
        if variant=='inventory':
            copy['unexpected.js']=b'not permitted'
            manifest=json.loads(copy['MANIFEST.json'])
            manifest['files']['unexpected.js']={'size':len(copy['unexpected.js']),'sha256':hashlib.sha256(copy['unexpected.js']).hexdigest()}
            copy['MANIFEST.json']=json.dumps(manifest).encode()
        for name,data in copy.items():put(t,name,data)
        if variant=='traversal':put(t,'../escape',b'x')
        if variant=='duplicate':put(t,'app.js',b'x')
        if variant=='link':
            m=tarfile.TarInfo('badlink');m.type=tarfile.SYMTYPE;m.linkname='/etc/passwd';t.addfile(m)
with gzip.open(root/'expanded.tar.gz','wb') as f:f.write(b'\0'*(19*1024*1024))
`;
 execFileSync('python3',['-B','-c',script,dir]);
 const {createHash}=await import('node:crypto');
 for(const name of ['traversal','link','inventory','duplicate','expanded']){
  const file=join(dir,name+'.tar.gz'),dest=join(dir,name+'-out'),sha=createHash('sha256').update(await readFile(file)).digest('hex');
  assert.throws(()=>run('verify',file,sha,'--extract',dest));await assert.rejects(stat(dest),/ENOENT/);
 }
}));
test('empty vault recovery rotates epoch and owner without inventing snapshot',async()=>scope(async dir=>{
 const source=join(dir,'source.db'),saved=join(dir,'saved.db'),target=join(dir,'new.db');
 const r=await startReferenceRelay({file:source,initialize:true});
 const old=relayClient(r.url,r.owner.token),oldPin=(await old.read()).pin;
 try{
  const {sha256}=await backupVault(source,saved);
  const rec=recoverVault(saved,target,sha256,{confirm:true});
  assert.equal(rec.pin.revision,0);assert.notEqual(rec.pin.epoch,oldPin.epoch);
  const fresh=await startReferenceRelay({file:target});
  try{
   assert.equal((await relayClient(fresh.url,rec.owner.token).read()).bytes,null);
   await assert.rejects(relayClient(fresh.url,r.owner.token).read(),status(401));
  }finally{await fresh.close()}
  assert.deepEqual((await old.read()).pin,oldPin);
 }finally{await r.close()}
}));
