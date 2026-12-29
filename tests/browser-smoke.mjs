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
let nextRelease=false;
const server=http.createServer(async(req,res)=>{try{const u=new URL(req.url,'http://127.0.0.1');if(!u.pathname.startsWith('/focus-web/'))throw Error();const f=path.resolve(root,u.pathname.slice('/focus-web/'.length)||'index.html');if(!f.startsWith(root+'/'))throw Error();res.setHeader('Content-Type',mime[path.extname(f)]||'application/octet-stream');let body=await fs.readFile(f);if(nextRelease&&f.endsWith('/sw.js'))body=Buffer.from(body.toString().replace('focus-web-release-1.0','focus-web-release-1.0.1'));if(nextRelease&&f.endsWith('/index.html'))body=Buffer.from(body.toString().replace('WEB / 1.0','WEB / 1.0.1'));res.end(body)}catch{res.statusCode=404;res.end()}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port+'/focus-web/';
let browser;try{
 browser=await puppeteer.launch({headless:true,executablePath:process.env.FOCUS_CHROMIUM||undefined,userDataDir:path.join(dir,'chromium-profile'),ignoreDefaultArgs:process.env.FOCUS_USE_DEV_SHM==='1'?['--disable-dev-shm-usage']:undefined,args:[...(process.env.FOCUS_USE_DEV_SHM==='1'?[]:['--disable-dev-shm-usage']),...(process.env.FOCUS_TEST_NO_SANDBOX==='1'?['--no-sandbox']:[])]});
 const page=await browser.newPage();await page.setViewport({width:1280,height:900});const errors=[],unexpectedRequests=[];page.on('request',req=>{if(req.url().startsWith('http')&&!req.url().startsWith(base))unexpectedRequests.push(req.url())});page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});let dismissNextConfirm=false;page.on('dialog',d=>{if(dismissNextConfirm&&d.type()==='confirm'){dismissNextConfirm=false;return d.dismiss()}return d.accept()});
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
 // Synthetic imported reports with complete comparable reading metrics.
 await click('Reading Lab','header');await contains('Архив результатов');await click('Reading Coach');await contains('Сбор данных');
 const stamp=Date.now()-1000000,coachRows=Array.from({length:3},(_,i)=>({format:'focus-lab-result',version:1,resultId:'12345678-1234-4234-8234-'+String(i+1).padStart(12,'0'),taskId:'coach-'+i,title:'Coach text '+(i+1),genre:'fiction',startedAt:stamp+i,completedAt:stamp+i+30000,reading:{mode:'Focus',initialWpm:300,finalWpm:300,actualWpm:300,speedChanged:false,words:100,totalWords:100,active:20000,wall:21000},score:{total:10,correct:9,withoutGuess:9,memoryTotal:5,memoryCorrect:4,understandingTotal:5,understandingCorrect:5},answers:Array.from({length:10},(_,j)=>({prompt:'Question '+j,answer:'Answer',type:'choice',correct:j!==0,correctAnswer:'Answer'}))}));
 await click('← Reading Lab');await contains('Архив результатов');
 const history=path.join(dir,'coach-history.json');await fs.writeFile(history,JSON.stringify({format:'focus-lab-history',version:1,results:coachRows}));
 await page.waitForFunction(()=>document.querySelectorAll('main input[type=file]').length>=2);
 await (await page.$$('main input[type=file]'))[1].uploadFile(history);
 await contains('Coach text 3');await click('Reading Coach');await contains('Не хватает оценок комфорта и усталости');
 assert.equal(await page.evaluate(()=>[...document.querySelectorAll('main button')].some(x=>x.textContent.startsWith('Применить '))),false);
 for(const r of coachRows){
  await bookClick(r.title,'Отчёт и самооценка');await contains('Самооценка чтения');
  await page.evaluate(()=>document.querySelector('#status').textContent='');await page.select('#coach-comfort','4');await page.select('#coach-fatigue','1');await click('Сохранить самооценку');
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Самооценка сохранена'));
  await click('Reading Coach');await contains('Сопоставимые результаты');
 }
 await contains('Пробный шаг +25');await contains('300 → 325 слов/мин');await contains('Текущий профиль: 400 слов/мин');
 await click('Применить 325 слов/мин');await contains('Текущий профиль: 325 слов/мин');
 await page.reload({waitUntil:'domcontentloaded'});await contains('Текущий профиль: 325 слов/мин');await contains('Пробный шаг +25');
 console.log('PASS offline coach, missing rating hold, explicit +25 trial and persistence');
 await click('Сервис','header');await contains('Резервная копия');await click('Полная копия Web');
 const backup=path.join(dir,'FOCUS-web-backup.json');
 for(let i=0;i<50;i++){if(await fs.stat(backup).then(()=>true).catch(()=>false))break;await new Promise(r=>setTimeout(r,100))}
 const backupData=JSON.parse(await fs.readFile(backup,'utf8'));assert.equal(Object.keys(backupData.coachMeta).length,3);assert.equal(backupData.profiles.fiction.wpm,325);
 await (await page.waitForSelector('main input[type=file]')).uploadFile(backup);
 await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Копия восстановлена'));
 await click('Reading Lab','header');await click('Reading Coach');await contains('Текущий профиль: 325 слов/мин');await contains('Пробный шаг +25');console.log('PASS full Web backup restores coach ratings and profile');
 // Encrypted archive in a real offline browser, with independent decryption and destructive restore guard.
 await click('Сервис','header');await click('Защищённая копия Web');
 const testPassword='synthetic only-test 🐧 пароль';
 await fill('#encrypted-password',testPassword);await fill('#encrypted-repeat','different only-test password');
 await click('Зашифровать и скачать','#modal');await page.waitForFunction(()=>document.querySelector('#encrypted-message').textContent.includes('не совпадают'));
 assert.equal(await page.$eval('#encrypted-password',e=>e.value),'');
 await fill('#encrypted-password',testPassword);await fill('#encrypted-repeat',testPassword);
 await click('Зашифровать и скачать','#modal');await page.waitForFunction(()=>!document.querySelector('#modal').open);
 const encryptedPath=path.join(dir,'FOCUS-web-backup.focusenc');
 for(let i=0;i<80;i++){if(await fs.stat(encryptedPath).then(()=>true).catch(()=>false))break;await new Promise(r=>setTimeout(r,100))}
 const encoded=await fs.readFile(encryptedPath);assert.equal(encoded.subarray(0,8).toString(),'FOCUSENC');assert.equal(encoded.includes(Buffer.from('Тестовая книга')),false);
 const {decryptBackup}=await import('../encrypted-backup.js');
 const decoded=await decryptBackup(encoded,testPassword);assert.ok(decoded.library.history.length>0);assert.ok(decoded.library.history.every(x=>typeof x.sessionId==='string'));assert.equal(new Set(decoded.library.history.map(x=>x.sessionId)).size,decoded.library.history.length);assert.equal(decoded.profiles.fiction.wpm,325);assert.equal(Object.keys(decoded.coachMeta).length,3);assert.ok(decoded.library.books.some(b=>b.title==='Test PDF'));
 await click('Библиотека','header');await click('Вставить текст');await fill('#modal input','After encrypted backup');await fill('#modal textarea','Новая книга для проверки отмены.');await click('Сохранить','#modal');await contains('After encrypted backup');
 await click('Сервис','header');
 const getRevision=()=>page.evaluate(async()=>{const {openStorage,readSnapshot}=await import('./storage.js');const db=await openStorage();try{return (await readSnapshot(db)).revision}finally{db.close()}});
 const rev=await getRevision();
 const encryptedUpload=async file=>{await (await page.waitForSelector('main input[accept=".focusenc"]')).uploadFile(file);await page.waitForFunction(()=>document.querySelector('#modal').open&&document.querySelector('#encrypted-password')&&!document.querySelector('#modal-close').disabled)};
 await encryptedUpload(encryptedPath);await fill('#encrypted-password','wrong only-test password');await click('Расшифровать и проверить','#modal');await page.waitForFunction(()=>document.querySelector('#encrypted-message').textContent.includes('Неверный пароль'));
 assert.equal(await getRevision(),rev);assert.equal(await page.$eval('#encrypted-password',e=>e.value),'');
 await click('Закрыть','#modal');await page.waitForFunction(()=>!document.querySelector('#modal').open);
 const tampered=path.join(dir,'tampered.focusenc'),bad=Buffer.from(encoded);bad[bad.length-1]^=1;await fs.writeFile(tampered,bad);
 await encryptedUpload(tampered);await fill('#encrypted-password',testPassword);await click('Расшифровать и проверить','#modal');await page.waitForFunction(()=>document.querySelector('#encrypted-message').textContent.includes('файл повреждён'));
 assert.equal(await getRevision(),rev);await click('Закрыть','#modal');await page.waitForFunction(()=>!document.querySelector('#modal').open);
 await encryptedUpload(encryptedPath);dismissNextConfirm=true;await fill('#encrypted-password',testPassword);await click('Расшифровать и проверить','#modal');await page.waitForFunction(()=>document.querySelector('#encrypted-message').textContent.includes('Восстановление отменено'));assert.equal(await getRevision(),rev);
 await fill('#encrypted-password',testPassword);await click('Расшифровать и проверить','#modal');await page.waitForFunction(()=>!document.querySelector('#modal').open&&document.querySelector('#status').textContent.includes('Копия восстановлена'));
 assert.equal(await getRevision(),rev+1);
 const restoredHistory=await page.evaluate(async()=>{const {openStorage,readSnapshot}=await import('./storage.js');const db=await openStorage();try{return (await readSnapshot(db)).value.history}finally{db.close()}});
 assert.deepEqual(restoredHistory,decoded.library.history);console.log('PASS stable session UUID and measured fields survive encrypted restore');
 await click('Библиотека','header');await contains('Test PDF');assert.equal(await page.$eval('main',e=>e.textContent.includes('After encrypted backup')),false);
 console.log('PASS offline encrypted backup export, independent decrypt, wrong-password/tamper rejection, canceled and confirmed restore');

 // Native archive shape: current Android package UUID, question state and partial flag.
 await click('Reading Lab','header');await contains('Обмен с Android');
 const nativeKey='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',attempt='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
 const nativeTask={format:'focus-lab',version:1,id:'native-smoke',title:'Android draft smoke',text:'',recallPolicy:'none',questions:[{id:'q',type:'open',prompt:'Восстанови ответ'}]};
 const nativeDraft={phase:'questions',attemptId:attempt,startedAt:Date.now()-10000,answers:[],reading:{},index:0};
 const nativeArchive={format:'focus-lab-backup',version:1,packages:{[nativeKey]:nativeTask},state:{['lab-draft:'+nativeKey]:JSON.stringify(nativeDraft),['lab-input:'+nativeKey+':0']:'Черновик Android',['lab-partial:'+nativeKey+':0']:true},results:[],coachMeta:{}};
 const nativePath=path.join(dir,'native-backup.json');await fs.writeFile(nativePath,JSON.stringify(nativeArchive));
 const nativeUpload=async(file)=>{await page.waitForFunction(()=>document.querySelectorAll('main input[type=file]').length>=3);await (await page.$$('main input[type=file]'))[2].uploadFile(file)};
 await nativeUpload(nativePath);await contains('Android draft smoke');await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Архив Reading Lab объединён'));
 await click('Копия Reading Lab (Android)');
 const nativeOut=path.join(dir,'FOCUS-lab-backup.json');for(let i=0;i<50;i++){if(await fs.stat(nativeOut).then(()=>true).catch(()=>false))break;await new Promise(r=>setTimeout(r,100))}
 const archive=JSON.parse(await fs.readFile(nativeOut,'utf8'));assert.deepEqual(archive.packages[nativeKey],nativeTask);assert.equal(archive.state['lab-input:'+nativeKey+':0'],'Черновик Android');assert.equal(archive.state['lab-partial:'+nativeKey+':0'],true);assert.equal(JSON.parse(archive.state['lab-draft:'+nativeKey]).attemptId,attempt);
 await page.reload({waitUntil:'domcontentloaded'});await contains('Android draft smoke');await bookClick('Android draft smoke','Продолжить');await contains('Восстанови ответ');assert.equal(await page.$eval('main textarea',x=>x.value),'Черновик Android');assert.equal(await page.$eval('main input[type=checkbox]',x=>x.checked),true);
 await click('Завершить');await contains('Результат');await contains('Черновик Android');console.log('PASS native archive offline import, export, persistence and resumed partial answer');
 await click('← Reading Lab');await contains('Обмен с Android');await click('Копия Reading Lab (Android)');
 // Chromium may suffix duplicate download names; first download remains available.
 await page.waitForFunction(()=>document.querySelector('main').textContent.includes('Android draft smoke'));
 await click('Библиотека','header');await contains('Test PDF');
 // Real IndexedDB compare-and-swap, including the Alpha main-only schema.
 const durability=await page.evaluate(async()=>{
  const {openStorage,readSnapshot,writeSnapshot}=await import('./storage.js');
  const dbName='focus-test-revision-'+crypto.randomUUID(),a=await openStorage(dbName),b=await openStorage(dbName);
  try{
   await new Promise((resolve,reject)=>{const tx=a.transaction('state','readwrite');tx.objectStore('state').put({title:'legacy'},'main');tx.oncomplete=resolve;tx.onabort=reject});
   const before=await readSnapshot(a);if(before.revision!==0||before.value.title!=='legacy')throw Error('Legacy read failed');
   const [x,y]=await Promise.allSettled([writeSnapshot(a,{title:'A'},0),writeSnapshot(b,{title:'B'},0)]);
   const winner=x.status==='fulfilled'?'A':'B',loser=x.status==='fulfilled'?y:x;
   if(loser.status!=='rejected'||loser.reason.name!=='RevisionConflict')throw Error('CAS failed');
   const after=await readSnapshot(b);if(after.revision!==1||after.value.title!==winner)throw Error('Lost committed data');
   await writeSnapshot(b,{title:'next'},1);const next=await readSnapshot(a);
   if(next.revision!==2||next.value.title!=='next')throw Error('Revision did not advance');
   return true;
  }finally{a.close();b.close();indexedDB.deleteDatabase(dbName)}
 });
 assert.equal(durability,true);console.log('PASS real IndexedDB legacy migration and competing transaction fencing');
 await page.waitForFunction(()=>document.querySelector('#save-status')?.textContent==='Сохранено локально');
 console.log('PASS durable save indicator');
 // Navigation flushes a not-yet-submitted question draft before the debounce timer.
 await click('Reading Lab','header');await click('Вставить JSON');
 const flushTask={format:'focus-lab',version:1,id:'flush-smoke',title:'Flush smoke',text:'',recallPolicy:'none',questions:[{id:'q',type:'open',prompt:'Введи ответ'}]};
 await fill('#modal textarea',JSON.stringify(flushTask));await click('Импортировать','#modal');await contains('Flush smoke');await bookClick('Flush smoke','Начать');await contains('Введи ответ');
 await page.evaluate(()=>{const t=document.querySelector('main textarea');t.value='Сохранено при переходе';t.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('header [data-nav=library]').click()});
 await contains('Test PDF');await page.reload({waitUntil:'domcontentloaded'});await contains('Test PDF');await click('Reading Lab','header');await bookClick('Flush smoke','Продолжить');await contains('Введи ответ');
 assert.equal(await page.$eval('main textarea',x=>x.value),'Сохранено при переходе');await click('← Сохранить и выйти');await contains('Flush smoke');
 console.log('PASS draft persisted on immediate navigation and reload');
 // Merge portable snapshots without replacing unrelated local records.
 await click('Библиотека','header');await click('Вставить текст');await fill('#modal input','Local only merge book');await fill('#modal textarea','Локальная книга для объединения.');await click('Сохранить','#modal');await contains('Local only merge book');
 const other=structuredClone(decoded);
 const existingBook=other.library.books.find(b=>b.title==='Test PDF');existingBook.notes='Заметка с другого устройства';
 other.library.books.push({id:'c4c54098-14b6-4bdb-8301-14394f9bc874',title:'Incoming only merge book',text:'Текст с другого устройства.',words:4,pos:0,mode:'Immersion',notes:'',bookmarks:[]});
 const mergePath=path.join(dir,'merge.json');await fs.writeFile(mergePath,JSON.stringify(other));
 await click('Сервис','header');
 const mergeUpload=async file=>{const sel=file.endsWith('.focusenc')?'main input[accept=".focusenc"]':'main input[accept=".json"]';const inputs=await page.$$(sel);assert.ok(inputs.length>=2);await inputs.at(-1).uploadFile(file)};
 const mergeRev=await getRevision();await mergeUpload(mergePath);
 await page.waitForFunction(()=>document.querySelector('#modal').open&&document.querySelector('#modal-content').textContent.includes('Предпросмотр объединения'));
 const chooseAll=async()=>{const sels=await page.$$('#modal select');assert.ok(sels.length>0);for(const select of sels)await select.select('incoming')};
 assert.equal(await page.$eval('#modal button.primary',b=>b.disabled),true);
 await chooseAll();dismissNextConfirm=true;await click('Объединить данные','#modal');await page.waitForFunction(()=>document.querySelector('#merge-message').textContent.includes('отменено'));assert.equal(await getRevision(),mergeRev);
 await click('Закрыть','#modal');await page.waitForFunction(()=>!document.querySelector('#modal').open);
 await mergeUpload(mergePath);await page.waitForFunction(()=>document.querySelector('#modal').open&&document.querySelector('#modal-content').textContent.includes('Предпросмотр объединения'));await chooseAll();await click('Объединить данные','#modal');await page.waitForFunction(()=>!document.querySelector('#modal').open&&document.querySelector('#status').textContent.includes('Копии объединены'));
 assert.equal(await getRevision(),mergeRev+1);
 const mergedState=await page.evaluate(async()=>{const {openStorage,readSnapshot}=await import('./storage.js');const db=await openStorage();try{return (await readSnapshot(db)).value}finally{db.close()}});
 assert.ok(mergedState.books.some(b=>b.title==='Local only merge book'));assert.ok(mergedState.books.some(b=>b.title==='Incoming only merge book'));assert.equal(mergedState.books.find(b=>b.title==='Test PDF').notes,'Заметка с другого устройства');
 assert.ok(mergedState.tasks.some(t=>t.id==='native-smoke'));assert.equal(mergedState.profiles.fiction.wpm,325);
 // The same snapshot in encrypted form: all selected versions now match; no repeated additions.
 const {encryptBackup}=await import('../encrypted-backup.js');
 const encMergePath=path.join(dir,'merge.focusenc');await fs.writeFile(encMergePath,await encryptBackup(other,testPassword));
 await mergeUpload(encMergePath);await page.waitForSelector('#encrypted-password');await fill('#encrypted-password',testPassword);await click('Расшифровать и проверить','#modal');await page.waitForFunction(()=>document.querySelector('#modal').open&&document.querySelector('#modal-content').textContent.includes('Предпросмотр объединения'));
 assert.ok(await page.$eval('#modal-content',e=>e.textContent.includes('Конфликты: 0')));assert.equal(await page.$$eval('#modal .metric',es=>es.every(e=>e.textContent==='+0')),true);
 await click('Объединить данные','#modal');await page.waitForFunction(()=>!document.querySelector('#modal').open&&document.querySelector('#status').textContent.includes('Копии объединены'));
 const repeated=await page.evaluate(async()=>{const {openStorage,readSnapshot}=await import('./storage.js');const db=await openStorage();try{return (await readSnapshot(db)).value}finally{db.close()}});
 assert.equal(repeated.books.length,mergedState.books.length);assert.equal(repeated.results.length,mergedState.results.length);assert.equal(repeated.history.length,mergedState.history.length);
 console.log('PASS offline plain/encrypted merge preview, explicit choice, canceled commit and repeated merge');

 await click('Библиотека','header');await contains('Test PDF');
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
 // Update lifecycle: second scoped client prevents manual activation, even if it is read-only.
 await page.setOfflineMode(false);
 await page.evaluate(async()=>{await caches.open('atlas-foreign-test');await caches.open('focus-web-beta-04e');await navigator.serviceWorker.ready});
 const second=await browser.newPage();await second.goto(base,{waitUntil:'domcontentloaded'});
 await second.waitForFunction(()=>document.querySelector('main').textContent.includes('FOCUS уже открыт'));
 nextRelease=true;
 await page.evaluate(async()=>{const reg=await navigator.serviceWorker.getRegistration();await reg.update()});
 await page.waitForFunction(async()=>!!(await navigator.serviceWorker.getRegistration())?.waiting);
 const refused=await page.evaluate(async()=>{
  const reg=await navigator.serviceWorker.getRegistration(),ch=new MessageChannel();
  const response=new Promise(resolve=>ch.port1.onmessage=e=>resolve(e.data.ok));
  reg.waiting.postMessage({type:'FOCUS_ACTIVATE'},[ch.port2]);return await response;
 });
 assert.equal(refused,false);await second.close();
 await click('Сервис','header');await click('Проверить обновления');
 await page.waitForFunction(()=>document.querySelector('.version')?.textContent==='WEB / 1.0.1');
 await page.waitForFunction(()=>document.querySelector('#save-status')?.textContent==='Сохранено локально');
 const keys=await page.evaluate(()=>caches.keys());
 assert.ok(keys.includes('focus-web-release-1.0.1'));assert.ok(!keys.includes('focus-web-release-1.0'));assert.ok(!keys.includes('focus-web-beta-04e'));assert.ok(keys.includes('atlas-foreign-test'));
 await page.setOfflineMode(true);await page.reload({waitUntil:'domcontentloaded'});await click('Библиотека','header');await contains('Test PDF');
 console.log('PASS scoped service worker activation guard, saved update, foreign cache preservation and offline data');
 // Simulate a browser without Web Locks. A stale UI is fenced at the DB, not merely by navigation.
 const stale=await browser.newPage();await stale.evaluateOnNewDocument(()=>Object.defineProperty(navigator,'locks',{value:undefined,configurable:true}));
 await stale.goto(base+'#library',{waitUntil:'domcontentloaded'});
 await stale.waitForFunction(()=>document.querySelector('#save-status')?.textContent==='Сохранено локально');
 await click('Вставить текст');await fill('#modal input','Committed newer book');await fill('#modal textarea','Новый текст из первой вкладки.');await click('Сохранить','#modal');await contains('Committed newer book');
 await stale.evaluate(()=>[...document.querySelectorAll('main button')].find(x=>x.textContent==='Вставить текст').click());
 await stale.waitForSelector('#modal input');await stale.$eval('#modal input',x=>{x.value='Stale book';x.dispatchEvent(new Event('input',{bubbles:true}))});
 await stale.$eval('#modal textarea',x=>{x.value='Устаревший текст.';x.dispatchEvent(new Event('input',{bubbles:true}))});
 await stale.evaluate(()=>[...document.querySelectorAll('#modal button')].find(x=>x.textContent==='Сохранить').click());
 await stale.waitForFunction(()=>document.querySelector('#save-status')?.textContent==='Запись заблокирована');
 assert.equal(await stale.$eval('#recover-save',x=>x.hidden),false);
 const staleCdp=await stale.createCDPSession();await staleCdp.send('Page.setDownloadBehavior',{behavior:'allow',downloadPath:dir});
 await stale.click('#recover-save');await stale.waitForFunction(()=>document.querySelector('#modal').open&&document.querySelector('#modal-content').textContent.includes('Защита локальных данных'));
 await stale.evaluate(()=>[...document.querySelectorAll('#modal button')].find(x=>x.textContent==='Скачать копию Web').click());
 const recovery=path.join(dir,'FOCUS-recovery.json');for(let i=0;i<50;i++){if(await fs.stat(recovery).then(()=>true).catch(()=>false))break;await new Promise(r=>setTimeout(r,100))}
 const recovered=JSON.parse(await fs.readFile(recovery,'utf8'));assert.ok(recovered.library.books.some(b=>b.title==='Stale book'));

 const committed=await page.evaluate(async()=>{const {openStorage,readSnapshot}=await import('./storage.js');const db=await openStorage();try{return (await readSnapshot(db)).value.books.map(b=>b.title)}finally{db.close()}});
 assert.ok(committed.includes('Committed newer book'));assert.ok(!committed.includes('Stale book'));
 // Close the isolated test tab without triggering a pending unload confirmation.
 await stale.close({runBeforeUnload:false});
 console.log('PASS stale application tab without Web Locks blocked; committed book retained and rejected snapshot exported');
 // Book ledger pilot: real UI enrollment, edit, deletion, old archive rejection and explicit replacement.
 await page.setViewport({width:1280,height:900});
 const stored=()=>page.evaluate(async()=>{const {openStorage,readSnapshot}=await import('./storage.js');const db=await openStorage();try{return await readSnapshot(db)}finally{db.close()}});
 await click('Сервис','header');await page.waitForSelector('#book-ledger-status');assert.equal(await page.$eval('#book-ledger-status',x=>x.textContent),'Журнал версий книг выключен.');
 assert.equal((await stored()).bookLedger,undefined);
 await click('Включить журнал версий');await page.waitForFunction(()=>document.querySelector('#book-ledger-status').textContent.includes('включён'));
 const enrolled=await stored(),deviceId=enrolled.bookLedger.deviceId,bookId=enrolled.value.books.find(b=>b.title==='Test PDF').id;
 const findEntry=(snap,id)=>snap.bookLedger.entries.find(e=>e.id===id);
 assert.equal(enrolled.bookLedger.revision,enrolled.revision);assert.equal(findEntry(enrolled,bookId).clock[deviceId],1);
 await click('Библиотека','header');await bookClick('Test PDF','Подробнее');await fill('#modal textarea','Версия после включения журнала');await click('Сохранить','#modal');await page.waitForFunction(()=>!document.querySelector('#modal').open);
 const edited=await stored();assert.equal(edited.value.books.find(b=>b.id===bookId).notes,'Версия после включения журнала');assert.equal(findEntry(edited,bookId).clock[deviceId],2);
 await bookClick('Test PDF','Подробнее');await click('Удалить книгу','#modal');await page.waitForFunction(()=>!document.querySelector('#modal').open&&!document.querySelector('main').textContent.includes('Test PDF'));
 const deleted=await stored();assert.equal(deleted.bookLedger.revision,deleted.revision);assert.equal(findEntry(deleted,bookId).deleted,true);assert.equal(findEntry(deleted,bookId).clock[deviceId],3);
 await click('Сервис','header');await mergeUpload(mergePath);await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Архив содержит удалённую книгу'));
 assert.equal((await stored()).revision,deleted.revision);assert.equal(await page.$eval('#modal',e=>e.open),false);
 await page.reload({waitUntil:'domcontentloaded'});await page.waitForSelector('#book-ledger-status');assert.equal((await stored()).bookLedger.deviceId,deviceId);
 const restoreInput=await page.waitForSelector('main input[accept=".json"]');await restoreInput.uploadFile(mergePath);
 await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Копия восстановлена'));
 const restored=await stored();assert.ok(restored.value.books.some(b=>b.id===bookId));assert.equal(restored.bookLedger.deviceId,deviceId);assert.equal(findEntry(restored,bookId).deleted,false);assert.equal(findEntry(restored,bookId).clock[deviceId],4);
 assert.equal(restored.bookLedger.revision,restored.revision);
 // Independent real IDB transactions, including an old writer changing only main/revision.
 const atomic=await page.evaluate(async()=>{
  const {openStorage,readSnapshot,writeSnapshot}=await import('./storage.js');
  const name='focus-test-ledger-'+crypto.randomUUID(),a=await openStorage(name),b=await openStorage(name),book={id:'a',title:'A',text:'Synthetic'};
  try{
   const r1=await writeSnapshot(a,{books:[book]},0);
   const r2=await writeSnapshot(a,{books:[book]},r1,{enableBookLedger:true,deviceId:crypto.randomUUID()});
   const first=await readSnapshot(a);
   const jobs=await Promise.allSettled([writeSnapshot(a,{books:[]},r2,{deleteBookId:'a'}),writeSnapshot(b,{books:[{...book,title:'B'}]},r2)]);
   if(jobs.filter(j=>j.status==='fulfilled').length!==1||jobs.filter(j=>j.status==='rejected'&&j.reason.name==='RevisionConflict').length!==1)throw Error('Ledger CAS failed');
   const last=await readSnapshot(b),entry=last.bookLedger.entries[0];if(last.revision!==r2+1||last.bookLedger.revision!==last.revision||entry.deleted!==(last.value.books.length===0)||entry.clock[first.bookLedger.deviceId]!==2)throw Error('Ledger atomicity failed');
   // The next unauthorized change is the opposite of the committed state.
   const wrong=entry.deleted?[book]:[];
   const reject=await writeSnapshot(a,{books:wrong},last.revision).then(()=>false,()=>true);
   if(!reject)throw Error('Implicit delete/restore accepted');
   const intact=await readSnapshot(a);if(JSON.stringify(intact)!==JSON.stringify(last))throw Error('Aborted transaction changed state');
   await new Promise((resolve,reject)=>{const tx=a.transaction('state','readwrite');tx.objectStore('state').put(last.revision+1,'revision');tx.oncomplete=resolve;tx.onabort=reject});
   const mismatch=await readSnapshot(b);if(!mismatch.bookLedgerError||!mismatch.value)throw Error('Old writer mismatch not detected');
   if(await writeSnapshot(b,last.value,mismatch.revision).then(()=>true,()=>false))throw Error('Corrupt ledger reset');
   return true;
  }finally{a.close();b.close();indexedDB.deleteDatabase(name)}
 });
 assert.equal(atomic,true);console.log('PASS opt-in UI book ledger, edit/delete, stale archive refusal, explicit restore, atomic competing transactions and old-writer detection');
 // Export from the actual application, apply to a second isolated browser context,
 // and return a deletion from that context. No remote storage or real personal data.
 await (await page.createCDPSession()).send('Page.setDownloadBehavior',{behavior:'allow',downloadPath:dir});
 await click('Скачать версии книг');await fill('#encrypted-password',testPassword);await fill('#encrypted-repeat',testPassword);await click('Зашифровать и скачать','#modal');await page.waitForFunction(()=>!document.querySelector('#modal').open);
 const syncFile=path.join(dir,'FOCUS-books.focussync');for(let i=0;i<80;i++){if(await fs.stat(syncFile).then(()=>true).catch(()=>false))break;await new Promise(r=>setTimeout(r,100))}
 const {decryptFullExchange,encryptFullExchange,encryptReadingExchange,encryptBookExchange}=await import('../encrypted-backup.js');
 assert.ok(await fs.stat(syncFile).then(()=>true).catch(()=>false),'Missing version archive; downloads: '+(await fs.readdir(dir)).join(', '));
 const fullExport=await decryptFullExchange(await fs.readFile(syncFile),testPassword),exported=fullExport.reading;assert.ok(fullExport.domains.tasks.length>0);assert.ok(exported.books.records.some(r=>r.id===bookId&&!r.deleted));assert.ok(exported.sessions.length>0);
 const peerContext=await browser.createBrowserContext();const peerPage=await peerContext.newPage();await peerPage.setViewport({width:1280,height:900});peerPage.on('dialog',d=>d.accept());
 try{
  await peerPage.goto(base+'#settings',{waitUntil:'networkidle0'});
  const peerClick=async(label,scope='main')=>{await peerPage.waitForFunction((l,s)=>[...document.querySelectorAll(s+' button')].some(b=>b.textContent.trim()===l&&!b.disabled),{},label,scope);for(const b of await peerPage.$$(scope+' button'))if(await b.evaluate(x=>x.textContent.trim())===label){await b.click();return}throw Error(label)};
  const peerFill=async(sel,v)=>{await peerPage.waitForSelector(sel);await peerPage.$eval(sel,(e,x)=>{e.value=x;e.dispatchEvent(new Event('input',{bubbles:true}))},v)};
  const peerStored=()=>peerPage.evaluate(async()=>{const {openStorage,readSnapshot}=await import('./storage.js');const db=await openStorage();try{return await readSnapshot(db)}finally{db.close()}});
  await peerClick('Включить журнал версий');await peerPage.waitForFunction(()=>document.querySelector('#book-ledger-status').textContent.includes('включён'));
  await peerPage.evaluate(async()=>{await navigator.serviceWorker.ready});await peerPage.waitForFunction(()=>!!navigator.serviceWorker.controller);await peerPage.setOfflineMode(true);
  await (await peerPage.waitForSelector('input[accept=".focussync"]')).uploadFile(syncFile);await peerFill('#encrypted-password','wrong only-test password');await peerClick('Расшифровать и проверить','#modal');await peerPage.waitForFunction(()=>document.querySelector('#encrypted-message').textContent.includes('Неверный пароль'));
  const empty=await peerStored();assert.equal(empty.value.books.length,0);
  await peerFill('#encrypted-password',testPassword);await peerClick('Расшифровать и проверить','#modal');await peerPage.waitForFunction(()=>document.querySelector('#modal-content').textContent.includes('Предпросмотр версий книг'));
  for(const sel of await peerPage.$$('#modal select'))await sel.select('incoming');
  await peerClick('Применить версии книг','#modal');await peerPage.waitForFunction(()=>!document.querySelector('#modal').open&&document.querySelector('#status').textContent.includes('Версии книг объединены'));
  const peerImported=await peerStored();assert.notEqual(peerImported.bookLedger.deviceId,deviceId);assert.ok(peerImported.value.books.some(b=>b.id===bookId));assert.equal(peerImported.revision,empty.revision+1);assert.deepEqual(peerImported.value.history,exported.sessions);assert.deepEqual(peerImported.value.tasks,fullExport.domains.tasks);assert.deepEqual(peerImported.value.results,fullExport.domains.results);assert.deepEqual(peerImported.value.drafts,fullExport.domains.drafts);assert.deepEqual(peerImported.value.profiles,fullExport.domains.profiles);
  // A new reading session in the peer is produced by the real reader.
  await peerClick('Библиотека','header');await peerClick('Вставить текст');
  await peerFill('#modal input','Peer new session');await peerFill('#modal textarea','One two three four five.');await peerClick('Сохранить','#modal');
  await peerPage.waitForFunction(()=>[...document.querySelectorAll('main .card h3')].some(e=>e.textContent==='Peer new session'));
  await peerPage.evaluate(()=>{const card=[...document.querySelectorAll('main .card')].find(c=>c.querySelector('h3')?.textContent==='Peer new session');[...card.querySelectorAll('button')].find(b=>b.textContent==='Читать').click()});
  await peerClick('Завершить');await peerPage.waitForFunction(()=>document.querySelector('main').textContent.includes('Peer new session')&&document.querySelector('main').textContent.includes('100%'));
  const peerRead=await peerStored();assert.equal(peerRead.value.history.length,exported.sessions.length+1);assert.ok(peerRead.value.history.at(-1).sessionId);
  // Delete in the independent UI, then encrypt exact committed projection.
  await peerClick('Библиотека','header');
  await peerPage.waitForFunction(()=>[...document.querySelectorAll('main .card h3')].some(e=>e.textContent==='Test PDF'));
  await peerPage.evaluate(()=>{const card=[...document.querySelectorAll('main .card')].find(c=>c.querySelector('h3')?.textContent==='Test PDF');[...card.querySelectorAll('button')].find(b=>b.textContent==='Подробнее').click()});
  await peerPage.waitForFunction(()=>document.querySelector('#modal').open&&document.querySelector('#modal-content').textContent.includes('Удалить книгу'));
  await peerClick('Удалить книгу','#modal');await peerPage.waitForFunction(()=>!document.querySelector('#modal').open);
  const peerDeleted=await peerStored();assert.ok(peerDeleted.bookLedger.entries.find(e=>e.id===bookId).deleted);
  const remoteSnapshot=await peerPage.evaluate(async()=>{const {openStorage,readSnapshot}=await import('./storage.js');const {projectFullExchange}=await import('./full-exchange.js');const db=await openStorage();try{const s=await readSnapshot(db);return projectFullExchange(s.bookLedger,s.value,s.revision)}finally{db.close()}});
  const returnFile=path.join(dir,'peer-return.focussync');remoteSnapshot.domains.profiles.classic.wpm=425;await fs.writeFile(returnFile,await encryptFullExchange(remoteSnapshot,testPassword));
  const openSync=async file=>{await (await page.waitForSelector('input[accept=".focussync"]')).uploadFile(file);await fill('#encrypted-password',testPassword);await click('Расшифровать и проверить','#modal');await page.waitForFunction(()=>document.querySelector('#modal-content').textContent.includes('Предпросмотр версий книг'))};
  const before=await stored();await openSync(returnFile);await page.waitForFunction(()=>document.querySelector('#modal-content').textContent.includes('Удаление')&&document.querySelector('#modal-content').textContent.includes('Новые сеансы: 1'));
  for(const sel of await page.$$('#modal select'))await sel.select('incoming');
  dismissNextConfirm=true;await click('Применить версии книг','#modal');await page.waitForFunction(()=>document.querySelector('#book-exchange-message').textContent.includes('отменён'));assert.equal((await stored()).revision,before.revision);
  await click('Применить версии книг','#modal');await page.waitForFunction(()=>!document.querySelector('#modal').open&&document.querySelector('#status').textContent.includes('Версии книг объединены'));
  const received=await stored();assert.equal(received.revision,before.revision+1);assert.equal(received.bookLedger.deviceId,deviceId);assert.ok(!received.value.books.some(b=>b.id===bookId));assert.ok(received.bookLedger.entries.find(e=>e.id===bookId).deleted);assert.deepEqual(received.value.history,[...before.value.history,peerRead.value.history.at(-1)]);assert.deepEqual(received.value.results,before.value.results);assert.equal(received.value.profiles.classic.wpm,425);
  const v2File=path.join(dir,'legacy-v2.focussync');await fs.writeFile(v2File,await encryptReadingExchange(exported,testPassword));
  await openSync(v2File);await page.waitForFunction(()=>document.querySelector('#modal-content').textContent.includes('Изменения: 0')&&document.querySelector('#modal-content').textContent.includes('Конфликты: 0'));await click('Готово','#modal');assert.equal((await stored()).revision,received.revision);
  const legacySync=path.join(dir,'legacy-v1.focussync');await fs.writeFile(legacySync,await encryptBookExchange(exported.books,testPassword));
  await openSync(legacySync);await page.waitForFunction(()=>document.querySelector('#modal-content').textContent.includes('Изменения: 0')&&document.querySelector('#modal-content').textContent.includes('Новые сеансы: 0'));await click('Готово','#modal');assert.equal((await stored()).revision,received.revision);
  console.log('PASS encrypted v3 full-domain exchange across isolated browser contexts, v1/v2 compatibility, profile choice, deletion, canceled commit and stale replay');
  // Load the source-only adapter from the local test server, not the public offline cache.
  await page.setOfflineMode(false);
  const exact=await page.evaluate(async()=>{
   const {openStorage,readSnapshot,writeSnapshot}=await import('./storage.js');
   const {createBookLedger,projectBookRecords,planBookExchange}=await import('./book-ledger.js');
   const name='focus-sync-cas-'+crypto.randomUUID(),a=await openStorage(name),b=await openStorage(name);
   const item={id:'synthetic',title:'Synthetic',text:'One two.',words:2,pos:0,mode:'Immersion',notes:'',bookmarks:[]};
   try{
    await writeSnapshot(a,{books:[],history:[]},0);
    await writeSnapshot(a,{books:[],history:[]},1,{enableBookLedger:true,deviceId:crypto.randomUUID()});
    const base=await readSnapshot(a),remote=projectBookRecords(createBookLedger([item],1,crypto.randomUUID()),[item],1);
    const plan=planBookExchange(base.bookLedger,[],2,remote).resolve([]),options={bookExchange:{incoming:remote,choices:[]}};
    const wrong=await writeSnapshot(a,{books:plan.books,history:[{bad:true}]},2,options).then(()=>false,()=>true);
    if(!wrong||(await readSnapshot(a)).revision!==2)throw Error('Non-book mutation accepted');
    const bad=await writeSnapshot(a,{books:[],history:[]},2,options).then(()=>false,()=>true);
    if(!bad||(await readSnapshot(a)).revision!==2)throw Error('Unreviewed book mutation accepted');
    await writeSnapshot(b,{books:[],history:[]},2);
    const stale=await writeSnapshot(a,{books:plan.books,history:[]},2,options).then(()=>false,e=>e.name==='RevisionConflict');
    const latest=await readSnapshot(a);if(!stale||latest.revision!==3||latest.value.books.length!==0||latest.bookLedger.entries.length!==0)throw Error('Stale exchange committed');
    const {planReadingExchange}=await import('./reading-exchange.js');
    const session={sessionId:crypto.randomUUID(),title:'Synthetic session',mode:'Focus',totalWords:100,words:100,active:20000,wall:21000,pauses:0,rewinds:0,rests:0,initialWpm:300,finalWpm:300,speedChanged:false,actualWpm:300,date:1};
    const incoming={format:'focus-reading-exchange',version:2,books:remote,sessions:[session]};
    const reading=planReadingExchange(latest.bookLedger,[],[],3,incoming).resolve([]),readOptions={readingExchange:{incoming,choices:[]}};
    if(await writeSnapshot(a,{books:reading.books,history:[]},3,readOptions).then(()=>true,()=>false))throw Error('Unreviewed session mutation accepted');
    if(await writeSnapshot(a,{books:reading.books,history:reading.history,results:[{}]},3,readOptions).then(()=>true,()=>false))throw Error('Other domain mutation accepted');
    if((await readSnapshot(a)).revision!==3)throw Error('Failed reading exchange changed revision');
    await writeSnapshot(a,{books:reading.books,history:reading.history},3,readOptions);
    const final=await readSnapshot(b);
    if(final.revision!==4||final.bookLedger.revision!==4||final.value.history[0].sessionId!==session.sessionId||final.value.books[0].id!==item.id)throw Error('Reading exchange not atomic');
    if(await writeSnapshot(b,{books:reading.books,history:reading.history},3,readOptions).then(()=>true,e=>e.name!=='RevisionConflict'))throw Error('Stale reading exchange accepted');
    const {projectFullExchange,planFullExchange}=await import('./full-exchange.js');
    const profile={wpm:350,font:19,strength:100,theme:'dark',rest:true,pageSize:100};
    const domains={tasks:[],drafts:{},results:[],coachMeta:{},packageMap:{},dictionary:[],profiles:{classic:{...profile},fiction:{...profile},study:{...profile}},profile:'classic'};
    await writeSnapshot(a,{...final.value,...domains},4);
    const v3base=await readSnapshot(a);
    const incomingV3=projectFullExchange(v3base.bookLedger,v3base.value,5);
    incomingV3.domains.dictionary=[{term:'Word',label:'Word',definition:'Definition'}];
    incomingV3.domains.profiles.classic.wpm=375;
    const v3plan=planFullExchange(v3base.bookLedger,v3base.value,5,incomingV3),domainChoices=Object.fromEntries(v3plan.domainConflicts.map(c=>[c.id,'incoming']));
    const v3result=v3plan.resolve([],domainChoices),v3opts={fullExchange:{incoming:incomingV3,choices:[],domainChoices}};
    if(await writeSnapshot(a,{...v3result.state,dictionary:[]},5,v3opts).then(()=>true,()=>false))throw Error('Unreviewed dictionary mutation accepted');
    if(await writeSnapshot(a,{...v3result.state,profile:'study'},5,v3opts).then(()=>true,()=>false))throw Error('Unreviewed profile mutation accepted');
    if((await readSnapshot(a)).revision!==5)throw Error('Failed full exchange changed revision');
    await writeSnapshot(a,v3result.state,5,v3opts);
    const v3final=await readSnapshot(b);
    if(v3final.revision!==6||v3final.bookLedger.revision!==6||v3final.value.dictionary[0].term!=='Word'||v3final.value.profiles.classic.wpm!==375)throw Error('Full exchange not atomic');
    if(await writeSnapshot(b,v3result.state,5,v3opts).then(()=>true,e=>e.name!=='RevisionConflict'))throw Error('Stale full exchange accepted');
    const {createSyncCycle,indexedDbSyncAdapter}=await import('./relay/sync-cycle.js');
    const {encryptFullExchange}=await import('./encrypted-backup.js');
    const remotePacket=projectFullExchange(v3final.bookLedger,v3final.value,6);
    remotePacket.domains.dictionary.push({term:'Second',label:'Second',definition:'Synthetic'});
    const pw='synthetic IndexedDB sync passphrase',bytes=await encryptFullExchange(remotePacket,pw);
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
    const pin={epoch:crypto.randomUUID(),revision:1,digest};
    let writes=0;
    const syncRemote={read:async()=>({pin,bytes}),write:async()=>{writes++;throw Error('Unexpected publication')}};
    const coordinator=createSyncCycle({local:indexedDbSyncAdapter(a),remote:syncRemote});
    const preview=await coordinator.prepare(pw);
    if(preview.domainAdded.dictionary!==1)throw Error('Missing dictionary preview');
    const result=await coordinator.apply(preview.ticket,{confirm:true,password:pw});
    const synced=await readSnapshot(b);
    if(result.status!=='unchanged'||!result.localApplied||synced.revision!==7||synced.bookLedger.revision!==7||synced.value.dictionary.length!==2||writes!==0)throw Error('IndexedDB sync adapter not atomic');
    const stalePreview=await coordinator.prepare(pw);
    await writeSnapshot(b,synced.value,7);
    if(await coordinator.apply(stalePreview.ticket,{confirm:true,password:pw}).then(()=>true,e=>!e.message.includes('Local review is stale')))throw Error('Stale reviewed sync accepted');



    return true;
   }finally{a.close();b.close();indexedDB.deleteDatabase(name)}
  });
  await page.setOfflineMode(true);
  assert.equal(exact,true);console.log('PASS v1/v2/v3 exchange and reviewed sync IndexedDB adapter: atomic commits, stale review refusal');

 }finally{await peerContext.close()}




}finally{await browser?.close();await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true})}
