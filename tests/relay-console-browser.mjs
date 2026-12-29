import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startReferenceRelay} from '../relay/reference.js';
import {relayClient} from '../relay/client.js';
const require=createRequire(import.meta.url),puppeteer=require(process.env.FOCUS_PUPPETEER||'puppeteer');
const dir=await mkdtemp(join(tmpdir(),'focus-console-test-'));
let relay,browser;
try{
 relay=await startReferenceRelay({consoleUI:true,file:join(dir,'vault.db'),initialize:true});
 browser=await puppeteer.launch({headless:true,executablePath:process.env.FOCUS_CHROMIUM||undefined,userDataDir:join(dir,'browser'),ignoreDefaultArgs:process.env.FOCUS_USE_DEV_SHM==='1'?['--disable-dev-shm-usage']:undefined,args:[...(process.env.FOCUS_USE_DEV_SHM==='1'?[]:['--disable-dev-shm-usage']),...(process.env.FOCUS_TEST_NO_SANDBOX==='1'?['--no-sandbox']:[])]});
 const contexts=await Promise.all([browser.createBrowserContext(),browser.createBrowserContext()]);
 const [owner,peer]=await Promise.all(contexts.map(c=>c.newPage())),unexpected=[],errors=[],calls=[];
 for(const p of [owner,peer]){
  p.on('request',req=>{const url=new URL(req.url());if(url.protocol==='http:'||url.protocol==='https:'){if(url.origin!==relay.url)unexpected.push(url.origin);calls.push([req.method(),url.pathname])}});
  p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
  await p.setViewport({width:390,height:844});await p.goto(relay.url+'/console/',{waitUntil:'networkidle0'});
 }
 const fill=(p,id,v)=>p.$eval('#'+id,(e,v)=>{e.value=v},v);
 const click=async(p,id)=>{await p.waitForFunction(id=>{const e=document.getElementById(id);return e&&!e.disabled&&e.getClientRects().length>0},{},id);await p.click('#'+id)};
 const wait=(p,text)=>p.waitForFunction(t=>document.getElementById('status').textContent.includes(t),{},text);
 const visible=(p,id)=>p.$eval('#'+id,e=>!e.hidden);
 const blankStorage=async p=>{const state=await p.evaluate(async()=>({local:localStorage.length,session:sessionStorage.length,cookies:document.cookie,db:(await indexedDB.databases()).length,caches:(await caches.keys()).length}));assert.deepEqual(state,{local:0,session:0,cookies:'',db:0,caches:0})};
 await fill(owner,'credential',relay.owner.token);await click(owner,'connect');await wait(owner,'Доступ подтверждён');
 assert.equal(await visible(owner,'owner'),true);assert.equal(await owner.$eval('#credential',e=>e.value),'');
 await click(owner,'invite');await wait(owner,'Приглашение создано');
 const invite=await owner.$eval('#invite-code',e=>e.value);assert.match(invite,/^[a-f0-9]{64}$/);assert.equal(await owner.$eval('#invite-code',e=>e.type),'password');
 await click(owner,'show-invite');assert.equal(await owner.$eval('#invite-code',e=>e.type),'text');await click(owner,'hide-invite');assert.equal(await owner.$eval('#invite-code',e=>e.value),'');
 await fill(peer,'credential',invite);await click(peer,'enroll');await wait(peer,'Устройство подключено');
 assert.equal(await visible(peer,'owner'),false);assert.equal(await visible(peer,'receipt'),true);
 const token=await peer.$eval('#issued',e=>e.value);assert.match(token,/^[a-f0-9]{64}$/);assert.notEqual(token,invite);
 await click(peer,'reveal');assert.equal(await peer.$eval('#issued',e=>e.type),'text');await click(peer,'hide-receipt');assert.equal(await peer.$eval('#issued',e=>e.value),'');
 await blankStorage(owner);await blankStorage(peer);
 await peer.reload({waitUntil:'networkidle0'});assert.equal(await visible(peer,'login'),true);assert.equal(await visible(peer,'session'),false);assert.equal(await peer.$eval('#credential',e=>e.value),'');
 await fill(peer,'credential',invite);await click(peer,'enroll');await wait(peer,'Ключ недействителен');
 await fill(peer,'credential',token);await click(peer,'connect');await wait(peer,'Доступ подтверждён');
 await click(owner,'refresh');await wait(owner,'Доступ подтверждён');await owner.waitForSelector('button[data-device]');
 await owner.click('button[data-device]');await wait(owner,'Доступ отозван');
 await click(peer,'refresh');await wait(peer,'Ключ недействителен');assert.equal(await visible(peer,'session'),false);
 await fill(peer,'credential',token);await click(peer,'connect');await wait(peer,'Ключ недействителен');
 await click(owner,'disconnect');await wait(owner,'Сеанс завершён');assert.equal(await owner.$eval('#devices',e=>e.children.length),0);
 await blankStorage(owner);await blankStorage(peer);
 for(const p of [owner,peer])assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 assert.equal((await relayClient(relay.url,relay.owner.token).read()).pin.revision,0);
 assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);assert.equal(calls.some(([m,p])=>p==='/v1/snapshot'||m==='PUT'),false);
 console.log('PASS isolated Chromium profiles: invite, enroll, reveal/clear key, reload, replay refusal, revoke, disconnect, zero persistent credentials, zero snapshot or external requests');
}finally{if(browser)await browser.close();if(relay)await relay.close();await rm(dir,{recursive:true,force:true})}
