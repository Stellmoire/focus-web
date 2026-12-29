import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startReferenceRelay} from '../relay/reference.js';
import {relayClient} from '../relay/client.js';
import {decryptFullExchange} from '../encrypted-backup.js';
const require=createRequire(import.meta.url),puppeteer=require(process.env.FOCUS_PUPPETEER||'puppeteer');
const dir=await mkdtemp(join(tmpdir(),'focus-network-test-'));
let relay,browser;
try{
 relay=await startReferenceRelay({focusUI:true,file:join(dir,'vault.db'),initialize:true});
 const ownerClient=relayClient(relay.url,relay.owner.token),peer=await relayClient(relay.url,(await ownerClient.invite()).invitation).enroll();
 const pass='synthetic network test passphrase';
 browser=await puppeteer.launch({headless:true,executablePath:process.env.FOCUS_CHROMIUM||undefined,userDataDir:join(dir,'browser'),ignoreDefaultArgs:process.env.FOCUS_USE_DEV_SHM==='1'?['--disable-dev-shm-usage']:undefined,args:[...(process.env.FOCUS_USE_DEV_SHM==='1'?[]:['--disable-dev-shm-usage']),...(process.env.FOCUS_TEST_NO_SANDBOX==='1'?['--no-sandbox']:[])]});
 const contexts=await Promise.all([browser.createBrowserContext(),browser.createBrowserContext()]);
 const [a,b]=await Promise.all(contexts.map(c=>c.newPage())),unexpected=[],errors=[],puts=[];
 let dismiss=false;
 for(const page of [a,b]){
  page.on('request',req=>{const url=new URL(req.url());if(['http:','https:'].includes(url.protocol)&&url.origin!==relay.url)unexpected.push(url.origin);if(req.method()==='PUT')puts.push(url.pathname)});
  page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>{if(dismiss&&d.type()==='confirm'){dismiss=false;return d.dismiss()}return d.accept()});
  await page.setViewport({width:1280,height:900});await page.goto(relay.url+'/focus-web/#settings',{waitUntil:'networkidle0'});
 }
 const click=async(page,label,scope='main')=>{
  await page.waitForFunction((l,s)=>[...document.querySelectorAll(s+' button')].some(b=>b.textContent.trim()===l&&!b.disabled&&!b.closest('[inert]')&&b.getClientRects().length),{},label,scope);
  for(const b of await page.$$(scope+' button'))if(await b.evaluate(x=>x.textContent.trim())===label){await b.click();return}throw Error(label);
 };
 const fill=async(page,sel,value)=>{await page.waitForSelector(sel);await page.$eval(sel,(e,v)=>{e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}))},value)};
 const wait=(page,text)=>page.waitForFunction(t=>document.querySelector('#network-status')?.textContent.includes(t),{},text);
 const contains=(page,text)=>page.waitForFunction(t=>document.querySelector('main').textContent.includes(t),{},text);
 const stored=page=>page.evaluate(async()=>{const {openStorage,readSnapshot}=await import('/focus-web/storage.js');const db=await openStorage();try{return await readSnapshot(db)}finally{db.close()}});
 const closeModal=async page=>{await click(page,'Закрыть','#modal');await page.waitForFunction(()=>!document.querySelector('#modal').open)};
 const open=async(page,key)=>{await click(page,'Открыть сетевой тест');await fill(page,'#network-key',key);await click(page,'Подключиться','#modal');await wait(page,'Подключение подтверждено')};
 const prepare=async page=>{await fill(page,'#network-password',pass);await click(page,'Предпросмотр синхронизации','#modal');await wait(page,'Проверь изменения')};
 const choose=async page=>{for(const s of await page.$$('#network-content select'))await s.select('incoming')};
 const note=async(page,text)=>{
  await click(page,'Библиотека','header');await contains(page,'Synthetic shared book');await click(page,'Подробнее');
  await fill(page,'#modal textarea',text);await click(page,'Сохранить','#modal');await page.waitForFunction(()=>!document.querySelector('#modal').open);
  await click(page,'Сервис','header');
 };
 await click(a,'Библиотека','header');await click(a,'Вставить текст');await fill(a,'#modal input','Synthetic shared book');await fill(a,'#modal textarea','One two three.');await click(a,'Сохранить','#modal');await contains(a,'Synthetic shared book');await click(a,'Сервис','header');
 for(const page of [a,b]){
  await click(page,'Включить журнал версий');await page.waitForFunction(()=>document.querySelector('#book-ledger-status').textContent.includes('включён'));
 }
 await open(a,relay.owner.token);await prepare(a);
 dismiss=true;await click(a,'Подтвердить синхронизацию','#modal');await wait(a,'отменена');
 assert.equal((await ownerClient.read()).pin.revision,0);assert.equal(puts.length,0);
 await click(a,'Подтвердить синхронизацию','#modal');await wait(a,'Снимок опубликован');assert.equal((await ownerClient.read()).pin.revision,1);await closeModal(a);
 await open(b,peer.token);await prepare(b);assert.match(await b.$eval('#network-content',x=>x.textContent),/Synthetic shared book/);
 await choose(b);await click(b,'Подтвердить синхронизацию','#modal');await wait(b,'Данные согласованы');await closeModal(b);
 await b.waitForFunction(()=>!document.querySelector('#modal').open&&document.querySelector('#book-ledger-status')?.textContent.includes('включён'));
 assert.equal((await stored(b)).value.books[0].title,'Synthetic shared book');
 await note(a,'Owner note');await note(b,'Peer note');
 await open(a,relay.owner.token);await prepare(a);await click(a,'Подтвердить синхронизацию','#modal');await wait(a,'Снимок опубликован');await closeModal(a);
 await open(b,peer.token);await prepare(b);
 assert.match(await b.$eval('#network-content',x=>x.textContent),/Конфликты книг: 1/);
 assert.equal(await b.$$eval('#network-content button',bs=>bs.find(x=>x.textContent==='Подтвердить синхронизацию').disabled),true);
 await choose(b);await click(b,'Подтвердить синхронизацию','#modal');await wait(b,'Снимок опубликован');await closeModal(b);
 assert.equal((await stored(b)).value.books[0].notes,'Owner note');
 assert.equal((await decryptFullExchange((await ownerClient.read()).bytes,pass)).reading.books.records[0].value.notes,'Owner note');
 // Lose the actual HTTP receipt after commit. Reload and read back, with no second PUT.
 await note(b,'Lost receipt note');await open(b,peer.token);await prepare(b);relay.dropNextReceipt();
 const before=puts.length;await click(b,'Подтвердить синхронизацию','#modal');await wait(b,'Результат отправки неизвестен');
 assert.equal(puts.length,before+1);
 await b.reload({waitUntil:'networkidle0'});await open(b,peer.token);
 assert.match(await b.$eval('#network-content',x=>x.textContent),/Незавершённая отправка/);
 await fill(b,'#network-password',pass);await click(b,'Проверить отправку','#modal');await wait(b,'Запись подтверждена');assert.equal(puts.length,before+1);await closeModal(b);
 assert.equal((await decryptFullExchange((await ownerClient.read()).bytes,pass)).reading.books.records[0].value.notes,'Lost receipt note');
 assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 for(const page of [a,b]){
  const storage=await page.evaluate(async()=>({ls:localStorage.length,ss:sessionStorage.length,sw:(await navigator.serviceWorker.getRegistrations()).length}));
  assert.deepEqual(storage,{ls:0,ss:0,sw:0});
 }
 console.log('PASS actual FOCUS UI and SQLite HTTP relay: two profiles, cancel, merge, explicit conflict, lost receipt, reload recovery, no retransmission or external requests');
}finally{await browser?.close();await relay?.close();await rm(dir,{recursive:true,force:true})}
