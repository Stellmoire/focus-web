import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {startReferenceRelay} from '../relay/reference.js';
import {relayClient} from '../relay/client.js';
import {etag,verifyAdvance,MAX_SNAPSHOT} from '../relay/contract.js';
import {encryptFullExchange,decryptFullExchange} from '../encrypted-backup.js';
import {createBookLedger} from '../book-ledger.js';
import {projectFullExchange} from '../full-exchange.js';
const password='synthetic relay test password';
const profile={wpm:350,font:19,strength:100,theme:'dark',rest:true,pageSize:100};
const device='00000000-0000-4000-8000-000000000001';
const fixture=()=>({books:[],history:[],tasks:[],drafts:{},results:[],coachMeta:{},packageMap:{},dictionary:[],profiles:{classic:{...profile},fiction:{...profile},study:{...profile}},profile:'classic'});
const payload=async wpm=>{const state=fixture();state.profiles.classic.wpm=wpm;return encryptFullExchange(projectFullExchange(createBookLedger([],1,device),state,1),password)};
const status=n=>e=>e.status===n;
test('real HTTP: enroll, private access, CAS, decrypt, revoke, replay and expiration',async()=>{
 let time=1000000;const r=await startReferenceRelay({now:()=>time});
 try{
  const owner=relayClient(r.url,r.owner.token),stranger=relayClient(r.url,randomBytes(32).toString('hex'));
  await assert.rejects(stranger.read(),status(401));
  const invite=await owner.invite(),registration=relayClient(r.url,invite.invitation),peer=await registration.enroll();
  await assert.rejects(registration.enroll(),status(401));
  const other=relayClient(r.url,peer.token);
  await assert.rejects(other.invite(),status(403));await assert.rejects(other.devices(),status(403));await assert.rejects(other.revoke(r.owner.deviceId),status(403));
  const devices=await owner.devices();assert.equal(devices.devices.length,2);assert.ok(devices.devices.every(d=>!('token'in d)&&!('hash'in d)));
  const expired=await owner.invite();time=expired.expiresAt;
  await assert.rejects(relayClient(r.url,expired.invitation).enroll(),status(401));
  const initial=await owner.read();assert.equal(initial.bytes,null);assert.equal(initial.pin.revision,0);
  const a=await payload(350),b=await payload(400);
  const pin1=await owner.write(initial.pin,a);assert.equal(pin1.revision,1);
  const seen=await other.read(initial.pin);assert.deepEqual(seen.pin,pin1);assert.deepEqual(seen.bytes,a);
  assert.equal((await decryptFullExchange(seen.bytes,password)).domains.profiles.classic.wpm,350);
  const results=await Promise.allSettled([owner.write(pin1,a),other.write(pin1,b)]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(results.find(x=>x.status==='rejected').reason.status,412);
  const current=await other.read(pin1);assert.equal(current.pin.revision,2);
  assert.equal((await decryptFullExchange(current.bytes,password)).domains.profiles.classic.wpm,results[0].status==='fulfilled'?350:400);
  await assert.rejects(owner.write(pin1,a),status(412));assert.deepEqual((await owner.read()).pin,current.pin);
  await owner.revoke(peer.deviceId);await assert.rejects(other.read(),status(401));await assert.rejects(other.write(current.pin,b),status(401));
  await assert.rejects(owner.revoke(r.owner.deviceId),status(400));
  assert.equal((await owner.devices()).devices.length,1);
 }finally{await r.close()}
});
test('HTTP rejects absent precondition, invalid format, oversized and cross-origin requests',async()=>{
 const r=await startReferenceRelay();
 try{
  const owner=relayClient(r.url,r.owner.token),{pin}=await owner.read(),bytes=await payload(350);
  const req=(headers,body)=>fetch(r.url+'/v1/snapshot',{method:'PUT',headers:{authorization:'Bearer '+r.owner.token,'content-type':'application/octet-stream',...headers},body});
  const headers={'if-match':etag(pin),'x-focus-epoch':pin.epoch};
  let res=await req({},bytes);assert.equal(res.status,428);await res.arrayBuffer();
  res=await req(headers,new Uint8Array([1,2,3]));assert.equal(res.status,400);await res.arrayBuffer();
  res=await req({...headers,origin:'https://example.test'},bytes);assert.equal(res.status,403);await res.arrayBuffer();
  res=await req({...headers,'content-type':'text/plain'},bytes);assert.equal(res.status,415);await res.arrayBuffer();
  assert.equal((await owner.read()).pin.revision,0);
  // The actual HTTP body cap is exercised without allocating 49 MiB.
  const {request}=await import('node:http');
  const oversize=await new Promise((resolve,reject)=>{
   const q=request(r.url+'/v1/snapshot',{method:'PUT',headers:{authorization:'Bearer '+r.owner.token,'content-type':'application/octet-stream','content-length':MAX_SNAPSHOT+1,...headers}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode))});
   q.on('error',reject);q.end();
  });
  assert.equal(oversize,413);assert.equal((await owner.read()).pin.revision,0);
 }finally{await r.close()}
});
test('pins detect older revision, changed digest at same revision and different relay epoch',async()=>{
 const r=await startReferenceRelay(),other=await startReferenceRelay();
 try{
  const client=relayClient(r.url,r.owner.token),initial=await client.read(),bytes=await payload(350),pin=await client.write(initial.pin,bytes);
  assert.throws(()=>verifyAdvance(pin,initial.pin),/rollback/);
  assert.throws(()=>verifyAdvance(pin,{...pin,digest:'1'.repeat(64)}),/rollback/);
  await assert.rejects(relayClient(other.url,other.owner.token).read(pin),/rollback/);
  await assert.rejects(client.read({...pin,revision:pin.revision+1}),/rollback/);
  await assert.rejects(client.read({...pin,digest:'1'.repeat(64)}),/rollback/);
  assert.throws(()=>relayClient('https://example.test',r.owner.token),/loopback/);
  assert.throws(()=>relayClient(r.url,'short'),/credential/);
 }finally{await r.close();await other.close()}
});

test('one-use invitation cannot enroll twice concurrently; revocation blocks an in-flight upload',async()=>{
 const r=await startReferenceRelay();
 try{
  const owner=relayClient(r.url,r.owner.token),i=await owner.invite(),registration=relayClient(r.url,i.invitation);
  const two=await Promise.allSettled([registration.enroll(),registration.enroll()]);
  assert.equal(two.filter(x=>x.status==='fulfilled').length,1);assert.equal(two.find(x=>x.status==='rejected').reason.status,401);
  const peer=two.find(x=>x.status==='fulfilled').value,bytes=await payload(350),{pin}=await owner.read();
  const {request}=await import('node:http');
  let q,continued;
  const ready=new Promise(r=>continued=r);
  const response=new Promise((resolve,reject)=>{
   q=request(r.url+'/v1/snapshot',{method:'PUT',headers:{authorization:'Bearer '+peer.token,'content-type':'application/octet-stream','content-length':bytes.length,'if-match':etag(pin),'x-focus-epoch':pin.epoch,expect:'100-continue'}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode))});
   q.on('error',reject);q.on('continue',()=>{q.write(bytes.subarray(0,32));continued()});q.flushHeaders();
  });
  // Wait for the partial upload, revoke with an independent request, then finish it.
  await ready;await owner.revoke(peer.deviceId);q.end(bytes.subarray(32));
  assert.equal(await response,401);assert.equal((await owner.read()).pin.revision,0);
 }finally{await r.close()}
});
test('client rejects dishonest digest receipt and never follows a redirect',async()=>{
 const {createServer}=await import('node:http'),{randomUUID}=await import('node:crypto');
 const bytes=await payload(350),epoch=randomUUID();let redirect=false,followed=false;
 const s=createServer((req,res)=>{
  if(req.url==='/leak'){followed=true;res.writeHead(204);return res.end()}
  if(redirect){res.writeHead(302,{location:'/leak'});return res.end()}
  res.writeHead(200,{'content-type':'application/octet-stream','content-length':bytes.length,'etag':'"1-'+'a'.repeat(64)+'"','x-focus-sha256':'a'.repeat(64),'x-focus-epoch':epoch});res.end(bytes);
 });
 await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));
 try{
  const c=relayClient('http://127.0.0.1:'+s.address().port,randomBytes(32).toString('hex'));
  await assert.rejects(c.read(),/digest mismatch/);
  redirect=true;await assert.rejects(c.read());assert.equal(followed,false);
 }finally{s.closeAllConnections();await new Promise(resolve=>s.close(resolve))}
});

test('console is explicit opt-in; status is authenticated and same-origin policy is bounded',async()=>{
 const off=await startReferenceRelay(),on=await startReferenceRelay({consoleUI:true});
 try{
  let res=await fetch(off.url+'/console/');assert.equal(res.status,404);await res.arrayBuffer();
  res=await fetch(on.url+'/console/');assert.equal(res.status,200);assert.match(res.headers.get('content-security-policy'),/connect-src 'self'/);assert.equal(res.headers.get('cache-control'),'no-store');assert.equal(res.headers.get('x-frame-options'),'DENY');assert.match(await res.text(),/Подключение устройств/);
  const auth={authorization:'Bearer '+on.owner.token};
  res=await fetch(on.url+'/v1/status');assert.equal(res.status,401);await res.arrayBuffer();
  res=await fetch(on.url+'/v1/status',{headers:auth});assert.equal(res.status,200);const data=await res.json();assert.equal(data.deviceId,on.owner.deviceId);assert.equal(data.role,'owner');assert.equal(data.revision,0);assert.deepEqual(Object.keys(data).sort(),['deviceId','epoch','revision','role']);
  for(const headers of [{...auth,origin:'https://example.test'},{...auth,'sec-fetch-site':'same-site'},{...auth,origin:'null'}]){
   res=await fetch(on.url+'/v1/status',{headers});assert.equal(res.status,403);await res.arrayBuffer();
  }
  res=await fetch(on.url+'/v1/invites',{method:'POST',headers:{...auth,origin:on.url,'sec-fetch-site':'same-origin'}});assert.equal(res.status,201);await res.arrayBuffer();
  res=await fetch(off.url+'/v1/invites',{method:'POST',headers:{authorization:'Bearer '+off.owner.token,origin:off.url}});assert.equal(res.status,403);await res.arrayBuffer();
  res=await fetch(on.url+'/console/store.js');assert.equal(res.status,404);await res.arrayBuffer();
 }finally{await off.close();await on.close()}
});

test('actual FOCUS network UI is opt-in and test assets are bounded',async()=>{
 const off=await startReferenceRelay(),on=await startReferenceRelay({focusUI:true});
 try{
  let res=await fetch(off.url+'/focus-web/');assert.equal(res.status,404);await res.arrayBuffer();
  res=await fetch(on.url+'/focus-web/');assert.equal(res.status,200);assert.match(await res.text(),/TEST \/ β06b/);
  res=await fetch(on.url+'/focus-web/app.js');assert.equal(res.status,200);const js=await res.text();assert.match(js,/openNetworkTestDialog/);assert.doesNotMatch(js,/navigator\.serviceWorker\.register/);
  for(const name of ['sw.js','relay/store.js','relay/focus-test-hook.js','package.json']){
   res=await fetch(on.url+'/focus-web/'+name);assert.equal(res.status,404);await res.arrayBuffer();
  }
  assert.equal((await relayClient(on.url,on.owner.token).status()).role,'owner');
  res=await fetch(on.url+'/focus-web/',{headers:{origin:'https://example.test'}});assert.equal(res.status,403);await res.arrayBuffer();
 }finally{await off.close();await on.close()}
});
