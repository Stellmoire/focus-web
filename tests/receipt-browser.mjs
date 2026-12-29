import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),puppeteer=require(process.env.FOCUS_PUPPETEER||'puppeteer');
const root=fileURLToPath(new URL('../',import.meta.url)),dir=await fs.mkdtemp(path.join(tmpdir(),'focus-receipt-browser-'));
const server=http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://127.0.0.1');
  if(url.pathname==='/test'){res.setHeader('content-type','text/html');res.end('<!doctype html><title>Synthetic receipt test</title>');return}
  const name=path.resolve(root,'.'+url.pathname);
  if(!name.startsWith(root)||!name.endsWith('.js'))throw Error();
  res.setHeader('content-type','text/javascript');res.end(await fs.readFile(name));
 }catch{res.statusCode=404;res.end()}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port+'/test';
let browser;
try{
 browser=await puppeteer.launch({headless:true,executablePath:process.env.FOCUS_CHROMIUM||undefined,userDataDir:path.join(dir,'profile'),ignoreDefaultArgs:process.env.FOCUS_USE_DEV_SHM==='1'?['--disable-dev-shm-usage']:undefined,args:[...(process.env.FOCUS_USE_DEV_SHM==='1'?[]:['--disable-dev-shm-usage']),...(process.env.FOCUS_TEST_NO_SANDBOX==='1'?['--no-sandbox']:[])]});
 const a=await browser.newPage(),b=await browser.newPage();
 await Promise.all([a.goto(base),b.goto(base)]);
 const errors=[];for(const p of [a,b])p.on('pageerror',e=>errors.push(e.message));
 const epoch=await a.evaluate(async()=>{
  const {openStorage,writeSnapshot,readSnapshot}=await import('/storage.js');
  const db=await openStorage('receipt-browser-test');
  try{
   const p={wpm:350,font:19,strength:100,theme:'dark',rest:true,pageSize:100};
   const state={books:[],history:[],tasks:[],drafts:{},results:[],coachMeta:{},packageMap:{},dictionary:[],profiles:{classic:{...p},fiction:{...p},study:{...p}},profile:'classic'};
   await writeSnapshot(db,state,0);await writeSnapshot(db,state,1,{enableBookLedger:true,deviceId:crypto.randomUUID()});
   return crypto.randomUUID();
  }finally{db.close()}
 });
 const init=async(p)=>p.evaluate(async epoch=>{
  const {openStorage,readSnapshot}=await import('/storage.js');
  const {createSyncCycle,indexedDbSyncAdapter}=await import('/relay/sync-cycle.js');
  const {indexedDbReceiptJournal}=await import('/relay/receipt-journal.js');
  const db=await openStorage('receipt-browser-test'),s=await readSnapshot(db),binding={deviceId:s.bookLedger.deviceId,epoch};
  window.j=indexedDbReceiptJournal(db,binding);window.db=db;
  window.remoteData={pin:{epoch,revision:0,digest:'0'.repeat(64)},bytes:null};window.writes=0;
  window.cycle=createSyncCycle({local:indexedDbSyncAdapter(db),journal:j,remote:{
   read:async()=>structuredClone(remoteData),
   write:async(pin,bytes)=>{
    window.writes++;
    const pending=(await j.read()).pending;if(!pending)throw Error('Missing durable intent');
    window.sent=Array.from(bytes);window.started=true;
    await new Promise(resolve=>window.releaseWrite=resolve);
    throw Error('Lost synthetic acknowledgment');
   }
  }});
 },epoch);
 await init(a);await init(b);
 const pass='synthetic receipt browser password';
 await a.evaluate(async pw=>{window.preview=await cycle.prepare(pw)},pass);
 const sending=a.evaluate(pw=>cycle.apply(preview.ticket,{confirm:true,password:pw}),pass);
 await a.waitForFunction(()=>window.started===true);
 // Second tab must queue behind the first tab's Web Lock, not read/recover early.
 const waiting=b.evaluate(async pw=>{window.waiting=true;try{await cycle.prepare(pw);return 'unexpected'}catch(e){return e.message}finally{window.finished=true}},pass);
 await b.waitForFunction(()=>window.waiting===true);
 await new Promise(r=>setTimeout(r,150));
 assert.equal(await b.evaluate(()=>!!window.finished),false);
 const sent=await a.evaluate(()=>window.sent);
 await a.evaluate(()=>window.releaseWrite());
 assert.equal((await sending).status,'uncertain');
 assert.match(await waiting,/Resolve uncertain/);
 // Reload a tab, re-open DB and recover the same durable intent.
 await a.reload();await init(a);
 const recovered=await a.evaluate(async({pw,sent})=>{
  const restored=await cycle.restore();if(!restored.pending)throw Error('Intent missing after reload');
  const bytes=new Uint8Array(sent),digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
  remoteData={pin:{epoch:restored.pin.epoch,revision:1,digest},bytes};
  const r=await cycle.recover(pw),stored=await j.read();return {r,stored,writes};
 },{pw:pass,sent});
 assert.equal(recovered.r.status,'observed-commit');assert.equal(recovered.stored.pending,null);assert.equal(recovered.stored.pin.revision,1);assert.equal(recovered.writes,0);
 // Stale DB CAS, wrong vault and rollback fail closed.
 const boundary=await b.evaluate(async()=>{
  const {indexedDbReceiptJournal}=await import('/relay/receipt-journal.js');
  const stale=await j.read(),fresh=await j.commit(stale,stale.pin,null);
  let cas=false,mismatch=false,rollback=false;
  try{await j.commit(stale,stale.pin,null)}catch{cas=true}
  try{await indexedDbReceiptJournal(db,{...j.binding,epoch:crypto.randomUUID()}).read()}catch{mismatch=true}
  try{await j.commit(fresh,{epoch:fresh.pin.epoch,revision:0,digest:'0'.repeat(64)},null)}catch{rollback=true}
  return {cas,mismatch,rollback};
 });
 assert.deepEqual(boundary,{cas:true,mismatch:true,rollback:true});
 const raw=await a.evaluate(async()=>await new Promise((resolve,reject)=>{
  const t=db.transaction('state','readonly'),r=t.objectStore('state').get('relay-receipt-v1');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
 }));
 assert.equal(raw.pin.revision,1);assert.equal(raw.pending,null);assert.equal(JSON.stringify(raw).includes(pass),false);
 // Corrupt the receipt in the synthetic DB and verify that it cannot be ignored or overwritten.
 const corrupt=await a.evaluate(async()=>{
  await new Promise((resolve,reject)=>{const t=db.transaction('state','readwrite');t.objectStore('state').put({broken:true},'relay-receipt-v1');t.oncomplete=resolve;t.onabort=reject});
  try{await cycle.restore();return false}catch{return true}
 });
 assert.equal(corrupt,true);assert.deepEqual(errors,[]);
 console.log('PASS real Chromium: shared Web Lock, durable intent across reload, no retry, receipt CAS, binding/rollback/corruption refusal');
}finally{await browser?.close();await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true})}
