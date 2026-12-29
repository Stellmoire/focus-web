import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {epubFixture,docxFixture,zip} from './zip-fixtures.js';
import {pdfFixture,protectedPdf,encryptedPdf} from './pdf-fixtures.js';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
const atlasDir=process.env.FOCUS_ATLAS_DIR;if(!atlasDir)throw Error('Set FOCUS_ATLAS_DIR to an ATLAS checkout');
const {makeTask,blankClub,importFocus,addChapter,starter}=await import(pathToFileURL(path.resolve(atlasDir,'literature.js')));
const require=createRequire(import.meta.url);
const puppeteer=require(process.env.FOCUS_PUPPETEER||'puppeteer');
const root=fileURLToPath(new URL('../',import.meta.url)).replace(/\/$/,'');const dir=await fs.mkdtemp(path.join(tmpdir(),'focus-web-smoke-'));
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png','.svg':'image/svg+xml'};
const server=http.createServer(async(req,res)=>{try{const u=new URL(req.url,'http://127.0.0.1');if(!u.pathname.startsWith('/focus-web/'))throw Error();const f=path.resolve(root,u.pathname.slice('/focus-web/'.length)||'index.html');if(!f.startsWith(root+'/'))throw Error();res.setHeader('Content-Type',mime[path.extname(f)]||'application/octet-stream');res.end(await fs.readFile(f))}catch{res.statusCode=404;res.end()}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port+'/focus-web/';
let browser;try{
 browser=await puppeteer.launch({headless:true,executablePath:process.env.FOCUS_CHROMIUM||undefined,args:['--disable-dev-shm-usage',...(process.env.FOCUS_TEST_NO_SANDBOX==='1'?['--no-sandbox']:[])]});
 const page=await browser.newPage();await page.setViewport({width:1280,height:900});const errors=[],unexpectedRequests=[];page.on('request',req=>{if(req.url().startsWith('http')&&!req.url().startsWith(base))unexpectedRequests.push(req.url())});page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});page.on('dialog',d=>d.accept());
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
 const epub=path.join(dir,'sample.epub'),docx=path.join(dir,'sample.docx'),fb2=path.join(dir,'sample.fb2'),txt=path.join(dir,'sample.txt');
 await fs.writeFile(epub,epubFixture());await fs.writeFile(docx,docxFixture());
 await fs.writeFile(fb2,'<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><description><title-info><book-title>Тест FB2</book-title></title-info></description><body><section><p>Текст старого формата.</p></section></body></FictionBook>');
 await fs.writeFile(txt,'Проверка простого текста.');
 const upload=async(file,title)=>{const picker=await page.waitForSelector('main input[type=file]');await picker.uploadFile(file);await contains(title);await page.waitForFunction(t=>Array.from(document.querySelectorAll('main h3')).some(h=>h.textContent===t),{},title)};
 const bookClick=async(title,label)=>{const cards=await page.$$('main .card');for(const card of cards){const name=await card.$eval('h3',x=>x.textContent).catch(()=>null);if(name!==title)continue;for(const button of await card.$$('button'))if(await button.evaluate(x=>x.textContent)===label){await button.click();return}}throw Error('Missing book action '+title+' '+label)};
 const modalContains=async(t)=>page.waitForFunction(t=>document.querySelector('#modal').open&&document.querySelector('#modal').textContent.includes(t),{},t);
 await upload(epub,'Тест EPUB');await contains('Автор EPUB');await bookClick('Тест EPUB','Подробнее');await modalContains('Глава первая');await modalContains('Глава вторая');await click('Глава вторая','#modal');await page.waitForFunction(()=>document.querySelector('#page')?.textContent.startsWith('Глава вторая'));assert.equal(await page.$eval('#page',x=>x.textContent.includes('NO_SCRIPT')),false);await click('Оглавление');await click('Глава первая','#modal');await page.waitForFunction(()=>document.querySelector('#page')?.textContent.startsWith('Глава первая'));await click('← Выйти');await page.waitForSelector('main input[type=file]');await contains('Тест EPUB');console.log('PASS offline EPUB import, spine order, metadata and reader chapter navigation');
 await upload(docx,'Тест DOCX');await contains('Автор DOCX');await bookClick('Тест DOCX','Подробнее');await modalContains('Конец');await click('Начало','#modal');await page.waitForFunction(()=>document.querySelector('#page')?.textContent.includes('Обычный текст.'));assert.equal(await page.$eval('#page',x=>x.textContent.includes('NO_DELETED')),false);assert.equal(await page.$eval('#page',x=>x.textContent.includes('Следующая строка.')),true);await click('← Выйти');await page.waitForSelector('main input[type=file]');await contains('Тест DOCX');console.log('PASS offline DOCX import, paragraphs, headings and deleted text exclusion');
 await upload(fb2,'Тест FB2');await upload(txt,'sample');console.log('PASS TXT and FB2 file import regression');
 await page.reload({waitUntil:'domcontentloaded'});await contains('Тест EPUB');await contains('Тест DOCX');await bookClick('Тест EPUB','Подробнее');await modalContains('Глава вторая');await click('Закрыть','#modal');console.log('PASS imported chapters persisted after reload');
 const pdf=path.join(dir,'sample.pdf');await fs.writeFile(pdf,pdfFixture(['First page','','Third page']));
 await upload(pdf,'Test PDF');await contains('Test Author');await bookClick('Test PDF','Подробнее');await modalContains('без текста: 1');await modalContains('Страница 3');await click('Страница 3','#modal');await page.waitForFunction(()=>document.querySelector('#page')?.textContent.startsWith('Third page'));await click('← Выйти');await page.waitForSelector('main input[type=file]');await contains('Test PDF');console.log('PASS offline PDF import, metadata, skipped pages confirmation and page navigation');
 await page.reload({waitUntil:'domcontentloaded'});await contains('Test PDF');await bookClick('Test PDF','Подробнее');await modalContains('Страница 3');await click('Закрыть','#modal');console.log('PASS PDF pages persisted after reload');
 await page.setViewport({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);console.log('PASS mobile viewport overflow');assert.deepEqual(unexpectedRequests,[]);assert.deepEqual(errors,[]);console.log('PASS browser errors 0 and external HTTP requests 0');
 // A hostile archive is rejected at the file picker, with no partial book insertion.
 const invalid=path.join(dir,'malicious.epub');await fs.writeFile(invalid,zip([['../escape','x']]));
 const before=await page.$$eval('main h3',xs=>xs.length);await (await page.$('main input[type=file]')).uploadFile(invalid);
 await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Небезопасный'));
 assert.equal(await page.$$eval('main h3',xs=>xs.length),before);console.log('PASS malformed ZIP rejected without library mutation');
 const blank=path.join(dir,'blank.pdf');await fs.writeFile(blank,pdfFixture(['']));
 await (await page.$('main input[type=file]')).uploadFile(blank);
 await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('нет читаемого текстового слоя'));
 assert.equal(await page.$$eval('main h3',xs=>xs.length),before);console.log('PASS textless PDF rejected without library mutation');
 for(const [name,data,expected] of [['password.pdf',protectedPdf,'защищён паролем'],['encrypted.pdf',encryptedPdf,'Зашифрованные']]){
  const file=path.join(dir,name);await fs.writeFile(file,data);await (await page.$('main input[type=file]')).uploadFile(file);
  await page.waitForFunction(t=>document.querySelector('#status').textContent.toLowerCase().includes(t.toLowerCase()),{},expected==='Зашифрованные'?'зашифрованные':expected);
  assert.equal(await page.$$eval('main h3',xs=>xs.length),before);
 }
 console.log('PASS password-protected and empty-password encrypted PDFs rejected');
}finally{await browser?.close();await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true})}
