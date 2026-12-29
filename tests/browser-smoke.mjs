import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
const atlasDir=process.env.FOCUS_ATLAS_DIR;if(!atlasDir)throw Error('Set FOCUS_ATLAS_DIR to an ATLAS checkout');
const {makeTask,blankClub,importFocus,addChapter,starter}=await import(pathToFileURL(path.resolve(atlasDir,'literature.js')));
const require=createRequire(import.meta.url);
const puppeteer=require(process.env.FOCUS_PUPPETEER||'puppeteer');
const root=fileURLToPath(new URL('../',import.meta.url)).replace(/\/$/,'');const dir=await fs.mkdtemp(path.join(tmpdir(),'focus-web-smoke-'));
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png','.svg':'image/svg+xml'};
const server=http.createServer(async(req,res)=>{try{const u=new URL(req.url,'http://127.0.0.1');if(!u.pathname.startsWith('/focus-web/'))throw Error();const f=path.resolve(root,u.pathname.slice('/focus-web/'.length)||'index.html');if(!f.startsWith(root+'/'))throw Error();res.setHeader('Content-Type',mime[path.extname(f)]||'application/octet-stream');res.end(await fs.readFile(f))}catch{res.statusCode=404;res.end()}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port+'/focus-web/';
let browser;try{
 browser=await puppeteer.launch({headless:true,executablePath:process.env.FOCUS_CHROMIUM||undefined,args:['--disable-dev-shm-usage',...(process.env.FOCUS_TEST_NO_SANDBOX==='1'?['--no-sandbox']:[])]});
 const page=await browser.newPage();await page.setViewport({width:1280,height:900});const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});page.on('dialog',d=>d.accept());
 const click=async(label,scope='main')=>{await page.waitForFunction((l,s)=>[...document.querySelectorAll(s+' button')].some(b=>b.textContent.trim()===l&&!b.disabled),{},label,scope);const handles=await page.$$(scope+' button');for(const b of handles){if((await b.evaluate(el=>el.textContent.trim()))===label){await b.click();return}}throw Error('Missing button '+label)};
 const contains=async(t)=>page.waitForFunction(t=>document.querySelector('main').textContent.includes(t),{},t);
 const fill=async(sel,value)=>{await page.waitForSelector(sel);await page.$eval(sel,(e,v)=>{e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}))},value)};
 await page.goto(base,{waitUntil:'networkidle0'});await contains('Читай в своём ритме');await click('Добавить книгу');await contains('Библиотека');await click('Вставить текст');await fill('#modal input','Тестовая книга');await fill('#modal textarea','Первое предложение. Второе предложение.\n\nТретий абзац.');await click('Сохранить','#modal');await contains('Тестовая книга');await click('Читать');await contains('Первое предложение.');await click('Завершить');await contains('100%');console.log('PASS library paste, immersion, completion');
 await page.select('main select','Focus');await click('Перечитать');await page.waitForSelector('.rsvp');await click('Читать');await page.waitForFunction(()=>document.querySelector('#read-position')?.textContent.startsWith('1 /')||document.querySelector('#read-position')?.textContent.startsWith('2 /'));await click('Пауза');await click('↶ Предложение');await click('← Выйти');await contains('Тестовая книга');console.log('PASS RSVP play, pause, rewind');
 await click('Reading Lab','header');await click('Вставить JSON');const task=makeTask(starter,{text:'Тестовый текст. Ещё предложение.',mode:'Immersion',wpm:250});await fill('#modal textarea',JSON.stringify(task));await click('Импортировать','#modal');await contains(task.title);await click('Начать');await contains('Тестовый текст.');await click('Завершить');
 for(let i=0;i<task.questions.length;i++){await contains(task.questions[i].prompt);await fill('main textarea','Ответ '+(i+1));await click(i===task.questions.length-1?'Завершить':'Далее')}
 await contains('Результат');
 const cdp=await page.createCDPSession();await cdp.send('Page.setDownloadBehavior',{behavior:'allow',downloadPath:dir});await click('Скачать JSON');let files=[];for(let i=0;i<30;i++){files=(await fs.readdir(dir)).filter(x=>x.startsWith('FOCUS-result-')&&x.endsWith('.json'));if(files.length)break;await new Promise(r=>setTimeout(r,100))}
 assert.equal(files.length,1);const result=JSON.parse(await fs.readFile(path.join(dir,files[0]),'utf8'));const imported=importFocus(addChapter(blankClub(),starter),starter.id,result);assert.equal(imported.chapters[0].answers.length,5);assert.equal(result.reading.totalWords,4);console.log('PASS ATLAS task browser→download→actual ATLAS importer');
 await page.reload({waitUntil:'networkidle0'});await contains(task.title);await contains('Архив результатов');console.log('PASS persisted result after reload');
 await page.evaluate(async()=>{await navigator.serviceWorker.ready});await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
 await page.setOfflineMode(true);await page.reload({waitUntil:'domcontentloaded'});await contains('Архив результатов');await click('Библиотека','header');await contains('Тестовая книга');console.log('PASS offline reload and library');
 await page.setViewport({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);console.log('PASS mobile viewport overflow');assert.deepEqual(errors,[]);console.log('PASS browser errors 0');
}finally{await browser?.close();await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true})}
