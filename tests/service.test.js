import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,chmod,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile,execFileSync,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {initializeVault,serveVault} from '../deploy/service.mjs';
import {relayClient} from '../relay/client.js';
import {openRelayStore} from '../relay/store.js';
const exec=promisify(execFile);
const scope=async fn=>{const dir=await mkdtemp(join(tmpdir(),'focus-tls-test-'));try{return await fn(dir)}finally{await rm(dir,{recursive:true,force:true})}};
async function port(){
 const s=createServer();await new Promise((resolve,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',resolve)});
 const p=s.address().port;await new Promise(resolve=>s.close(resolve));return p;
}
async function cert(dir,name,ip){
 const key=join(dir,name+'.key'),crt=join(dir,name+'.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1','-subj','/CN=FOCUS synthetic fixture','-addext','subjectAltName=IP:'+ip,'-keyout',key,'-out',crt],{stdio:'ignore'});
 await chmod(key,0o600);await chmod(crt,0o600);return {key,crt};
}
test('offline CLI initialization creates one private receipt and never overwrites',async()=>scope(async dir=>{
 const file=join(dir,'vault.db'),receipt=join(dir,'owner.json');
 const out=execFileSync(process.execPath,['deploy/service.mjs','init',file,receipt],{encoding:'utf8',stdio:['ignore','pipe','pipe']});
 const raw=await readFile(receipt,'utf8'),owner=JSON.parse(raw);
 assert.equal(owner.format,'focus-owner-receipt');assert.equal(owner.version,1);assert.match(owner.token,/^[0-9a-f]{64}$/);assert.equal(out.includes(owner.token),false);
 assert.equal((await stat(receipt)).mode&0o077,0);
 assert.throws(()=>initializeVault(file,receipt),/EEXIST/);assert.equal(await readFile(receipt,'utf8'),raw);
 assert.throws(()=>initializeVault(join(dir,'other.db'),join(dir,'other.db')),/separate/);
 const store=openRelayStore({file});try{assert.equal(store.status(owner.token).epoch,owner.epoch)}finally{store.close()}
}));
test('actual TLS CLI: trusted client, untrusted certificate refusal, authenticated CAS and same-origin policy', {timeout:30000},async(t)=>scope(async dir=>{
 const file=join(dir,'vault.db'),receipt=join(dir,'owner.json'),{key,crt}=await cert(dir,'server','127.0.0.1');
 initializeVault(file,receipt);const owner=JSON.parse(await readFile(receipt,'utf8')),p=await port(),url='https://127.0.0.1:'+p;
 const child=spawn(process.execPath,['deploy/service.mjs','serve',file,key,crt,String(p)],{stdio:['ignore','pipe','pipe']});
 let output='',errors='',workloadReceipt;
 child.stdout.on('data',d=>output+=d);child.stderr.on('data',d=>errors+=d);
 const stop=async()=>{if(child.exitCode===null&&child.signalCode===null){const exited=once(child,'exit');child.kill('SIGTERM');await exited}};
 try{
  for(let i=0;i<100&&!output.includes('LISTENING');i++){if(child.exitCode!==null)throw Error('CLI exited');await new Promise(r=>setTimeout(r,50))}
  assert.match(output,/LISTENING https:\/\/127\.0\.0\.1:/);
  assert.equal(output.includes(owner.token),false);assert.equal(errors.includes(owner.token),false);
  // A separately started default-trust client must refuse the synthetic self-signed leaf.
  const untrusted=await exec(process.execPath,['--input-type=module','-e',"try{await fetch(process.argv[1]);process.exitCode=2}catch(e){console.log(e.cause?.code)}",url],{env:{...process.env,NODE_EXTRA_CA_CERTS:'',NODE_TLS_REJECT_UNAUTHORIZED:'1'}});
  assert.match(untrusted.stdout,/DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN/);
  const script=[
   "import assert from 'node:assert/strict';",
   "import {relayClient} from './relay/client.js';",
   "import {createBookLedger} from './book-ledger.js';",
   "import {projectFullExchange} from './full-exchange.js';",
   "import {encryptFullExchange,decryptFullExchange} from './encrypted-backup.js';",
   "import {readFileSync} from 'node:fs';",
   "const [url,receipt]=process.argv.slice(1),owner=JSON.parse(readFileSync(receipt));",
   "const a=relayClient(url,owner.token),info=await a.status();assert.equal(info.epoch,owner.epoch);",
   "const unauthorized=relayClient(url,'0'.repeat(64));await assert.rejects(unauthorized.read(),e=>e.status===401);",
   "const invite=await a.invite(),peer=await relayClient(url,invite.invitation).enroll(),b=relayClient(url,peer.token);",
   "const p={wpm:350,font:19,strength:100,theme:'dark',rest:true,pageSize:100};",
   "const s={books:[],history:[],tasks:[],drafts:{},results:[],coachMeta:{},packageMap:{},dictionary:[],profiles:{classic:{...p},fiction:{...p},study:{...p}},profile:'classic'};",
   "const pw='synthetic TLS fixture passphrase',bytes=await encryptFullExchange(projectFullExchange(createBookLedger([],1,crypto.randomUUID()),s,1),pw);",
   "const initial=(await a.read()).pin;const outcomes=await Promise.allSettled([a.write(initial,bytes),b.write(initial,bytes)]);",
   "assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);assert.equal(outcomes.find(x=>x.status==='rejected').reason.status,412);",
   "const saved=await b.read(initial);assert.equal(saved.pin.revision,1);assert.deepEqual(saved.bytes,bytes);assert.equal((await decryptFullExchange(saved.bytes,pw)).domains.profile,'classic');",
   "const html=await fetch(url+'/focus-web/');assert.equal(html.status,200);assert.match(await html.text(),/TEST \\/ β06b/);",
   "const cross=await fetch(url+'/v1/status',{headers:{authorization:'Bearer '+owner.token,origin:'http://127.0.0.1:'+new URL(url).port}});assert.equal(cross.status,403);",
   "await a.revoke(peer.deviceId);await assert.rejects(b.read(),e=>e.status===401);",
   "console.log('TLS_TRUST_CAS_PASS');"
  ].join('\n');
  const trusted=await exec(process.execPath,['--input-type=module','-e',script,url,receipt],{env:{...process.env,NODE_EXTRA_CA_CERTS:crt,NODE_TLS_REJECT_UNAUTHORIZED:'1'},timeout:20000});
  assert.match(trusted.stdout,/TLS_TRUST_CAS_PASS/);
  const workload=await exec(process.execPath,['tests/fixtures/relay-workload.mjs',url,receipt],{env:{...process.env,NODE_EXTRA_CA_CERTS:crt},timeout:20000});
  const metrics=JSON.parse(workload.stdout);assert.equal(metrics.revision,5);assert.ok(metrics.bytes>3900000);workloadReceipt=metrics;t.diagnostic('TLS synthetic workload '+JSON.stringify(metrics));
 }finally{await stop()}
 assert.equal(child.exitCode,0);
 const store=openRelayStore({file});try{const saved=store.read(owner.token);assert.equal(saved.pin.revision,5);assert.equal(saved.pin.digest,workloadReceipt.digest);assert.equal(saved.bytes.length,workloadReceipt.bytes)}finally{store.close()}
}));
test('TLS startup rejects invalid identity, wrong key, unsafe file and missing database',async()=>scope(async dir=>{
 const file=join(dir,'vault.db'),receipt=join(dir,'owner.json'),good=await cert(dir,'good','127.0.0.1'),bad=await cert(dir,'bad','127.0.0.2');
 initializeVault(file,receipt);const p=await port(),opts={file,keyFile:good.key,certFile:good.crt,port:p};
 await assert.rejects(serveVault({...opts,keyFile:bad.key}),/identity/);
 await assert.rejects(serveVault({...opts,keyFile:bad.key,certFile:bad.crt}),/identity/);
 await assert.rejects(serveVault({...opts,port:0}),/port/);
 await chmod(good.key,0o644);await assert.rejects(serveVault(opts),/private file/);await chmod(good.key,0o600);
 await assert.rejects(serveVault({...opts,file:join(dir,'missing.db')}),/ENOENT/);
}));
