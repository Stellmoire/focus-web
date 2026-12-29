import {projectFullExchange,planFullExchange} from './full-exchange.js';
import {projectReadingExchange,planReadingExchange} from './reading-exchange.js';
import {projectBookRecords,planBookExchange} from './book-ledger.js';
import {planMerge} from './portable-merge.js';
import {encryptBackup,decryptBackup,parseHeader,ENCRYPTED_LIMIT,encryptFullExchange,decryptAnySync,parseAnySyncHeader,ENCRYPTED_SYNC_LIMIT} from './encrypted-backup.js';
import {scan,countWords,duration,pageEnd,previousSentence,validateTask,makeResult,validateBackup,delayedTask,uuid} from './core.js';
import {importEpub,importDocx,parseXml,MAX_SOURCE} from './book-import.js';
import {importPdf} from './pdf-import.js';
import {advise,eligible,tempo,cleanMeta,GENRES,genreLabel} from './coach.js';
import {importLabBackup,exportLabBackup,validatePackageMap,mergeResults,same,ensurePackageMapping} from './lab-backup.js';
import {openStorage,readSnapshot,writeSnapshot,backupJson,BACKUP_LIMIT,WEB_BACKUP_LIMIT} from './storage.js';
const $=s=>document.querySelector(s), main=$('#main'), status=$('#status');
const h=(tag,attrs={},...children)=>{const e=document.createElement(tag);for(const [k,v] of Object.entries(attrs)){if(v==null)continue;if(k==='class')e.className=v;else if(k.startsWith('on'))e.addEventListener(k.slice(2),v);else if(k==='checked'||k==='disabled'||k==='hidden')e[k]=!!v;else if(k==='value')e.value=v;else e.setAttribute(k,v)}for(const c of children.flat(Infinity))if(c!=null)e.append(c instanceof Node?c:document.createTextNode(String(c)));return e};
const btn=(label,fn,cls='',disabled=false)=>h('button',{type:'button',class:cls,disabled,onclick:()=>Promise.resolve().then(fn).catch(err)},label);
const p=(t,cls='muted')=>h('p',{class:cls},t), row=(...c)=>h('div',{class:'row'},...c), card=(...c)=>h('section',{class:'card'},...c), title=(label,sub)=>[h('p',{class:'eyebrow'},'FOCUS / WEB'),h('h1',{},label),sub?p(sub,'lead'):null];
const field=(label,control)=>h('label',{},label,control);
const area=(value='',placeholder='')=>h('textarea',{placeholder,value});
const input=(value='',placeholder='')=>h('input',{type:'text',value,placeholder});
const select=(values,value)=>{const el=h('select',{},values.map(([id,label])=>h('option',{value:id},label)));el.value=String(value);return el};
const num=(n)=>Number(n||0), time=(n)=>{const sec=Math.max(0,Math.floor(num(n)/1000));return Math.floor(sec/60)+' мин '+sec%60+' с'};
let noticeTimer;function notice(t,persistent=false){clearTimeout(noticeTimer);status.textContent=t;if(!persistent)noticeTimer=setTimeout(()=>status.textContent='',4500)}
function err(e){console.error(e);notice(e?.message||String(e),true)}
const defaults=()=>({books:[],history:[],tasks:[],drafts:{},results:[],coachMeta:{},packageMap:{},dictionary:[],profile:'classic',profiles:{classic:{wpm:350,font:19,strength:100,theme:'dark',rest:true,pageSize:100},fiction:{wpm:400,font:19,strength:100,theme:'dark',rest:true,pageSize:100},study:{wpm:250,font:20,strength:100,theme:'paper',rest:true,pageSize:80}}});
let state=defaults(),db,reader=null,screen='home',activeTask=null,writeQueue=Promise.resolve(),saveTimer,lockRelease,readOnly=false,submitting=false;
let revision=0,dirty=false,writeGeneration=0,saveError=null,recoveryState=null,updating=false,bookLedgerEnabled=false;
const saveStatus=$('#save-status'),recover=$('#recover-save');
function storageStatus(){
 saveStatus.textContent=readOnly?'Запись заблокирована':saveError?'Ошибка сохранения':dirty?'Сохранение…':'Сохранено локально';
 recover.hidden=!(saveError||readOnly);
}
function setDirty(){dirty=true;storageStatus()}
function save(options={}){
 clearTimeout(saveTimer);saveTimer=null;
 if(readOnly)return Promise.reject(Error('Вкладка только для чтения'));
 setDirty();const generation=++writeGeneration,snapshot=structuredClone(state);
 const operation=writeQueue.catch(()=>{}).then(async()=>{
  if(readOnly)throw Error('Запись заблокирована');
  revision=await writeSnapshot(db,snapshot,revision,options);
 });
 writeQueue=operation;
 operation.then(()=>{if(generation===writeGeneration&&!saveTimer){dirty=false;saveError=null;recoveryState=null;storageStatus()}},e=>{
  if(!readOnly){saveError=e;recoveryState=snapshot}dirty=true;
  if(e.name==='RevisionConflict'){readOnly=true;clearTimeout(saveTimer);saveTimer=null;if(reader)stop(reader,true);main.inert=true;document.querySelector('header').inert=true;if(modal.open)modal.close()}
  storageStatus();notice(e.name==='RevisionConflict'?e.message:'Не удалось сохранить данные. Скачай резервную копию или повтори запись.',true);
 });
 return operation;
}
function deferSave(){setDirty();clearTimeout(saveTimer);saveTimer=setTimeout(()=>save().catch(err),300)}
async function flush(){if(saveTimer||dirty&&saveError&&!readOnly)await save();else await writeQueue}
function flushOnExit(){if(readOnly||!db)return;if(reader){stop(reader,true);checkpoint(reader).catch(()=>{})}else if(saveTimer)save().catch(()=>{})}
recover.onclick=()=>showModal(h('h2',{},'Защита локальных данных'),p(readOnly?'Эта вкладка больше не может записывать данные. Скачай её отдельную копию перед обновлением.':'Запись не завершена. Скачай копию либо повтори сохранение.'),btn('Скачать копию Web',()=>download('FOCUS-recovery.json',webBackup(recoveryState??state))),!readOnly?btn('Повторить сохранение',async()=>{await save();modal.close()}):null,btn('Перезагрузить',()=>{if(confirm('Перезагрузка отбросит несохранённые изменения этой вкладки. Продолжить?'))location.reload()}));
window.addEventListener('beforeunload',e=>{if(dirty&&!updating){e.preventDefault();e.returnValue=''}});
const profile=()=>state.profiles[state.profile]||state.profiles.classic;
const modal=$('#modal'),mc=$('#modal-content');$('#modal-close').onclick=()=>modal.close();
function showModal(...content){mc.replaceChildren(...content.flat().filter(Boolean));if(!modal.open)modal.showModal()}
function download(name,data){const limit=data?.format==='focus-web-backup'?WEB_BACKUP_LIMIT:BACKUP_LIMIT;if(data?.format==='focus-web-backup'){backupJson(data.library);backupJson({tasks:data.tasks,drafts:data.drafts,results:data.results,coachMeta:data.coachMeta,packageMap:data.packageMap})}downloadBlob(name,new Blob([backupJson(data,limit)],{type:'application/json'}))}
function downloadBlob(name,blob){const url=URL.createObjectURL(blob);const a=h('a',{href:url,download:name});a.click();setTimeout(()=>URL.revokeObjectURL(url),2000)}
async function copy(data){await navigator.clipboard.writeText(typeof data==='string'?data:JSON.stringify(data,null,2));notice('Скопировано')}
function filePicker(label,accept,action,max=24*1024*1024,binary=false){
 const pick=btn(label,()=>f.click()),f=h('input',{type:'file',accept,hidden:true,onchange:async()=>{
  if(pick.disabled)return;pick.disabled=true;
  try{const file=f.files[0];if(file){if(file.size>max)throw Error('Файл слишком большой');await action(binary?await file.arrayBuffer():await file.text(),file)}}
  catch(e){err(e)}finally{f.value='';pick.disabled=false}
 }});return row(pick,f)
}
function paint(...content){main.replaceChildren(...content.flat(Infinity).filter(x=>x!=null));document.querySelectorAll('[data-nav]').forEach(x=>{if(x.dataset.nav===screen)x.setAttribute('aria-current','page');else x.removeAttribute('aria-current')})}
async function go(where){if(readOnly||!db)return;if(reader)await leaveReader();await flush();activeTask=null;screen=where;location.hash=where;render();main.focus({preventScroll:true});window.scrollTo(0,0)}
function render(){({home,library,lab,coach,stats,settings}[screen]||home)()}
$('.brand').addEventListener('click',e=>{e.preventDefault();go('home').catch(err)});
document.querySelectorAll('[data-nav]').forEach(x=>x.addEventListener('click',()=>go(x.dataset.nav).catch(err)));
window.addEventListener('hashchange',()=>{const v=location.hash.slice(1);if(['home','library','lab','coach','stats','settings'].includes(v)&&v!==screen)go(v).catch(err)});
const modes=[['Immersion','Immersion · страницы'],['Focus','Focus · по одному слову'],['Hybrid','Hybrid · оба режима']];
function bookCard(b){const pct=Math.min(100,Math.floor(b.pos/Math.max(1,b.words)*100)),mode=select(modes,b.mode==='Study'?'Immersion':b.mode);mode.setAttribute('aria-label','Режим чтения');
 return card(h('div',{class:'book'},h('div',{class:'cover'},'F'),h('div',{},h('h3',{},b.title),p((b.author?b.author+' · ':'')+(b.format||'TXT')+' · '+b.words+' слов'),h('progress',{value:pct,max:100,'aria-label':'Прочитано '+pct+'%'}),p(pct+'% · позиция '+b.pos)),row(mode,btn(pct===100?'Перечитать':'Читать',()=>openBook(b,mode.value),'primary'),btn('Подробнее',()=>bookDetails(b)))));}
function home(){const last=state.books.find(b=>b.id===state.lastBook)||state.books.at(-1),due=state.tasks.filter(t=>t.parentResultId&&t.dueAt<=Date.now()&&!state.results.some(r=>t.parentResultId?r.parentResultId===t.parentResultId:r.taskId===t.id)).length;paint(h('section',{class:'hero'},h('p',{class:'eyebrow'},'PERSONAL READING SPACE'),h('h1',{},'Читай в своём ритме.'),p('Одна библиотека. Три режима чтения. Твоя личная лаборатория памяти.','lead'),row(btn(last?'Продолжить чтение':'Добавить книгу',()=>last?openBook(last,last.mode):go('library'),'primary'),btn('Reading Lab',()=>go('lab')))),h('div',{class:'grid'},card(h('p',{class:'eyebrow'},'IMMERSION'),h('h2',{},'Погружение'),p('Спокойное чтение страниц с сохранением позиции.'),btn('К библиотеке',()=>go('library'))),card(h('p',{class:'eyebrow'},'FOCUS'),h('h2',{},'Один фокус'),p('RSVP, красная точка распознавания, адаптивный темп.'),btn('К библиотеке',()=>go('library'))),card(h('p',{class:'eyebrow'},'HYBRID'),h('h2',{},'Свободный ритм'),p('Меняй формат чтения без потери позиции.'),btn('К библиотеке',()=>go('library')))),last?h('section',{class:'section'},h('h2',{},'Последняя книга'),bookCard(last)):null,h('div',{class:'grid'},card(h('div',{class:'metric'},state.books.length),p('Книг в библиотеке')),card(h('div',{class:'metric'},state.results.length),p('Отчётов Reading Lab')),card(h('div',{class:'metric'},due),p('Повторений доступно'))));}
async function addBook(text,name,extra={}){if(new TextEncoder().encode(text).length>5*1024*1024)throw Error('Текст больше 5 МБ');const words=countWords(text);if(!words)throw Error('В тексте нет слов');if(state.books.length>=1000)throw Error('Лимит библиотеки');const b={id:uuid(),title:name.trim().slice(0,500)||'Без названия',text,words,pos:0,mode:'Immersion',notes:'',bookmarks:[],format:'TXT',...extra};if(screen!=='library'||reader)throw Error('Вернись в библиотеку и повтори импорт');state.books.push(b);try{await save()}catch(e){state.books=state.books.filter(x=>x.id!==b.id);throw e}modal.close();if(screen==='library'&&!reader)render();notice('Книга добавлена')}
async function importBook(buffer,file){
 const ext=file.name.split('.').at(-1).toLowerCase();
 if(ext==='pdf'){
  notice('Читаю PDF…',true);
  const {text,title,author,format,chapters,skippedPages,totalPages}=await importPdf(buffer,file.name,(i,n)=>notice('PDF: '+i+' / '+n+' страниц',true));
  if(skippedPages&&!confirm('Без текста: '+skippedPages+' из '+totalPages+' страниц. Импортировать только страницы с текстом?')){notice('Импорт отменён');return}
  return addBook(text,title,{author,format,chapters,skippedPages,totalPages});
 }
 if(ext==='epub'||ext==='docx'){
  notice('Читаю книгу…',true);
  const {text,title,author,format,chapters}=await (ext==='epub'?importEpub:importDocx)(buffer,file.name);
  return addBook(text,title,{author,format,chapters});
 }
 if(!['txt','fb2'].includes(ext))throw Error('Поддерживаются TXT, FB2, EPUB, DOCX и PDF');
 if(buffer.byteLength>5*1024*1024)throw Error('Текстовый файл больше 5 МиБ');
 const text=new TextDecoder('utf-8',{fatal:true}).decode(buffer);
 if(ext==='fb2'){
  const d=parseXml(text),body=d.getElementsByTagNameNS('*','body')[0];if(!body)throw Error('Нет основного текста FB2');
  const lines=Array.from(body.getElementsByTagNameNS('*','p')).map(e=>e.textContent).join('\n\n');
  const name=d.getElementsByTagNameNS('*','book-title')[0]?.textContent||file.name;
  return addBook(lines,name,{format:'FB2'});
 }
 return addBook(text,file.name.replace(/\.[^.]+$/,''));
}
function library(){const search=input('','Название или автор');const list=h('div',{class:'grid'});const update=()=>{const q=search.value.toLowerCase();list.replaceChildren(...state.books.filter(b=>(b.title+' '+(b.author||'')).toLowerCase().includes(q)).map(bookCard));if(!list.children.length)list.append(p('Книг пока нет или ничего не найдено'))};search.addEventListener('input',update);update();paint(...title('Библиотека','TXT, FB2, EPUB, DOCX и PDF. Файлы остаются на устройстве.'),row(filePicker('Импорт книги','.txt,.fb2,.epub,.docx,.pdf',importBook,MAX_SOURCE,true),btn('Вставить текст',()=>{const name=input('','Название'),text=area('','Вставь текст книги');showModal(h('h2',{},'Новая книга'),field('Название',name),field('Текст',text),btn('Сохранить',()=>addBook(text.value,name.value),'primary'))})),field('Поиск',search),list)}
function bookDetails(b){const name=input(b.title),author=input(b.author||''),notes=area(b.notes||''),bookmarks=h('div',{class:'stack'},(b.bookmarks||[]).map(x=>row(btn((x.title||x.label||'Закладка')+' · '+x.pos,async()=>{b.pos=x.pos;await save();modal.close();await openBook(b,b.mode)}),btn('Удалить',async()=>{b.bookmarks=b.bookmarks.filter(y=>y!==x);await save();bookDetails(b)}))));showModal(h('h2',{},'Книга'),field('Название',name),field('Автор',author),b.format==='PDF'&&b.totalPages?p('Страниц в PDF: '+b.totalPages+' · без текста: '+(b.skippedPages||0),'warning'):null,field('Заметки',notes),b.chapters?.length?h('h3',{},'Оглавление'):null,b.chapters?.length?chapterList(b):null,h('h3',{},'Закладки'),bookmarks,row(btn('Сохранить',async()=>{b.title=name.value.trim().slice(0,500)||b.title;b.author=author.value.slice(0,200);b.notes=notes.value.slice(0,200000);await save();modal.close();render()},'primary'),btn('Удалить книгу',async()=>{if(!confirm('Удалить книгу и её закладки?'))return;const before=state.books;state.books=before.filter(x=>x!==b);try{await save({deleteBookId:b.id})}catch(e){state.books=before;throw e}modal.close();render()},'danger')))}
function chapterList(b,r=null){
 return h('div',{class:'stack'},(b.chapters||[]).filter(x=>Number.isInteger(x.pos)&&x.pos>=0&&x.pos<b.words).map(x=>btn(x.title||'Раздел',async()=>{
  if(r&&reader!==r)return;
  if(reader)await leaveReader();
  b.pos=x.pos;await save();modal.close();await openBook(b,b.mode);
 })));
}
function readerChapters(r){
 if(reader!==r||!r.book?.chapters?.length)return;
 stop(r,true);updateReader(r);checkpoint(r).catch(err);
 showModal(h('h2',{},'Оглавление'),chapterList(r.book,r));
 modal.addEventListener('close',()=>{if(reader===r&&!r.focus)clockOn(r)},{once:true});
}
function taskDraft(t){return state.drafts[dkey(t)]}
async function startTask(t){if(t.dueAt&&t.dueAt>Date.now())throw Error('Повторение ещё недоступно');if(t.parentResultId&&state.results.some(r=>r.parentResultId===t.parentResultId))throw Error('Повторение уже завершено');activeTask=t;let d=taskDraft(t);if(!d){d={attemptId:uuid(),startedAt:Date.now(),phase:t.text.trim()?'reading':'questions',position:0,answers:[],reading:{}};state.drafts[dkey(t)]=d;await save()}if(d.phase==='reading')await startReader(t.text,{task:t,draft:d,mode:t.reading.mode,pos:d.position||0});else showQuestion(t)}
async function openBook(b,mode){if(b.pos>=b.words){if(!confirm('Книга завершена. Начать сначала?'))return;b.pos=0}b.mode=mode==='Study'?'Immersion':mode;state.lastBook=b.id;await startReader(b.text,{book:b,mode:b.mode,pos:b.pos})}
function activeClock(r){return Math.round(r.active+(r.clock!==null?performance.now()-r.clock:0))}
function clockOn(r){if(r.clock===null&&!document.hidden&&!modal.open)r.clock=performance.now()}
function clockOff(r){if(r.clock!==null){r.active=activeClock(r);r.clock=null}}
function snapshot(r){const active=activeClock(r),wall=Math.max(active,Math.round(r.wall+performance.now()-r.wallStart),1);return {title:r.title,mode:r.mode,totalWords:r.words.length,words:Math.max(0,r.max-r.from),active,wall,pauses:r.pauses,rewinds:r.rewinds,rests:r.rests,initialWpm:r.initialWpm,finalWpm:r.wpm,speedChanged:r.speedChanged,actualWpm:active?Math.round(Math.max(0,r.max-r.from)*60000/active):0}}
function checkpoint(r,persist=true){if(r.book){r.book.pos=r.pos;r.book.mode=r.mode;r.book.hybridFocus=r.focus}else{const d=r.draft;d.position=r.pos;d.checkpoint={...snapshot(r),max:r.max,breakAt:r.breakAt};d.wpm=r.wpm;d.readerFont=r.pr.font;d.readerRest=r.pr.rest}if(persist)return save()}
async function startReader(text,opt){if(reader)await leaveReader();const words=scan(text);if(!words.length)throw Error('Текст не содержит слов');const pr=opt.task?{...defaults().profiles.classic,wpm:opt.task.reading.wpm,rest:opt.draft?.readerRest??opt.task.reading.autoBreaks,font:opt.draft?.readerFont??19}:profile(),prev=opt.draft?.checkpoint||{};reader={...opt,text,words,title:opt.book?.title||opt.task.title,pos:Math.min(words.length,opt.pos),from:opt.task?0:opt.pos,max:prev.max??opt.pos,mode:opt.mode,focus:opt.mode==='Focus'||(opt.mode==='Hybrid'&&!!opt.book?.hybridFocus),wpm:opt.draft?.wpm||pr.wpm,initialWpm:opt.task?.reading.wpm||pr.wpm,speedChanged:!!prev.speedChanged,pr,active:prev.active||0,wall:prev.wall||0,wallStart:performance.now(),clock:null,playing:false,timer:null,rests:prev.rests||0,pauses:prev.pauses||0,rewinds:prev.rewinds||0,breakAt:prev.breakAt??120000,resting:false};screen='reader';if(reader.pos>=words.length){await finishReading(reader);return}drawReader();if(!reader.focus)clockOn(reader);await checkpoint(reader)}
function stop(r,count=false){if(count&&r.playing)r.pauses++;r.playing=false;r.resting=false;clearTimeout(r.timer);r.timer=null;clockOff(r)}
function fitRSVP(r){
 const box=$('.rsvp');if(!box)return;
 if(!r.measure){const ctx=document.createElement('canvas').getContext('2d');ctx.font='40px Georgia';let side=1,pivot=1;
  for(const w of r.words){const c=[...w.text.slice(w.pivot)][0]||'';side=Math.max(side,ctx.measureText(w.text.slice(0,w.pivot)).width,ctx.measureText(w.text.slice(w.pivot+c.length)).width);pivot=Math.max(pivot,ctx.measureText(c).width)}
  r.measure={side,pivot};
 }
 const width=box.clientWidth;if(!width)return;
 box.style.fontSize=Math.max(9,Math.min(60,width*40/(2*r.measure.side+r.measure.pivot+12)))+'px';
}
function updateReader(r){if(reader!==r)return;const w=r.words[r.pos],pr=$('#read-progress'),label=$('#read-position'),surface=$('#reading-surface');if(!surface||!w)return;
 pr.value=r.pos;label.textContent=r.pos+' / '+r.words.length+' слов · '+Math.floor(r.pos/r.words.length*100)+'%';
 if(r.focus){const pivot=[...w.text.slice(w.pivot)][0]||'';$('.rsvp').setAttribute('aria-label',w.text);$('.rsvp').title=w.text;$('#word-left').textContent=w.text.slice(0,w.pivot);$('#word-pivot').textContent=pivot;$('#word-right').textContent=w.text.slice(w.pivot+pivot.length);const play=$('#play');if(play)play.textContent=r.resting?'Отдых · пропустить':r.playing?'Пауза':'Читать';}
 else{r.end=pageEnd(r.words,r.pos,r.pr.pageSize);$('#page').textContent=r.text.slice(w.start,r.words[r.end-1].end);$('#page-next').textContent=r.end===r.words.length?'Завершить':'Следующая →'}
}
function drawReader(){const r=reader;const speed=h('input',{type:'range',min:200,max:550,step:25,value:r.wpm,'aria-label':'Скорость чтения'}),wpmLabel=h('span',{},r.wpm+' слов/мин');
 speed.addEventListener('input',()=>{const was=r.playing;stop(r,was);r.wpm=+speed.value;r.speedChanged||=r.wpm!==r.initialWpm;wpmLabel.textContent=r.wpm+' слов/мин';if(!r.task)profile().wpm=r.wpm;updateReader(r);checkpoint(r).catch(err);if(!r.focus)clockOn(r)});
 const surface=h('div',{id:'reading-surface',class:'reader-surface','data-theme':r.pr.theme},r.focus?h('div',{class:'rsvp','aria-label':'Текущее слово'},h('span',{id:'word-left',class:'left'}),h('span',{id:'word-pivot',class:'pivot'}),h('span',{id:'word-right',class:'right'})):h('p',{id:'page',class:'page'}));
 if(!r.focus)surface.querySelector('.page').style.fontSize=r.pr.font+'px';
 const controls=r.focus?[btn('↶ Предложение',()=>rewind(r)),h('button',{id:'play',type:'button',class:'primary',onclick:()=>toggle(r)},'Читать')]:[btn('← Назад',()=>backPage(r)),h('button',{id:'page-next',class:'primary',type:'button',onclick:()=>nextPage(r)},'Следующая')];
 paint(h('section',{class:'reader'},row(btn('← Выйти',()=>go(r.task?'lab':'library')),h('span',{class:'tag'},r.mode.toUpperCase())),h('h1',{},r.title),h('p',{id:'read-position',class:'muted'}),h('progress',{id:'read-progress',max:r.words.length,value:r.pos,'aria-label':'Позиция чтения'}),surface,h('div',{class:'reader-tools'},controls,r.mode==='Hybrid'?btn(r.focus?'Страницы':'Focus',async()=>{stop(r);r.focus=!r.focus;drawReader();if(!r.focus)clockOn(r);await checkpoint(r)}):null,btn('Словарь',()=>dictionary(r)),r.book?.chapters?.length?btn('Оглавление',()=>readerChapters(r)):null,r.book?btn('Закладка',async()=>{r.book.bookmarks??=[];r.book.bookmarks.push({pos:r.pos,title:'Позиция '+r.pos,quote:r.words[r.pos]?.text||'',note:''});await save();notice('Закладка сохранена')}):null,btn('Во весь экран',()=>{if(document.fullscreenElement)return document.exitFullscreen();return main.requestFullscreen?.()})),r.focus?card(field(wpmLabel,speed),p('Пробел — запуск и пауза · ← — предыдущее предложение')):p('Прогресс сохраняется при переходе страницы. Время чтения учитывается, пока страница открыта.')));updateReader(r);if(r.focus)fitRSVP(r)}
window.addEventListener('resize',()=>{if(reader?.focus)fitRSVP(reader)});
function schedule(r){if(reader!==r||!r.playing)return;const ms=duration(r.words,r.pos,r.wpm,r.pr.strength);r.timer=setTimeout(()=>{if(reader!==r||!r.playing)return;const paragraph=r.words[r.pos].paragraph;r.pos++;r.max=Math.max(r.max,r.pos);if(r.pos>=r.words.length){finishReading(r).catch(err);return}if(r.pos%25===0)checkpoint(r).catch(err);if(r.pr.rest&&paragraph&&activeClock(r)>=r.breakAt){stop(r);r.resting=true;r.rests++;r.breakAt=r.active+120000;updateReader(r);checkpoint(r).catch(err);notice('Перерыв 15 секунд');r.timer=setTimeout(()=>{if(reader===r&&r.resting){r.resting=false;toggle(r)}},15000);return}updateReader(r);schedule(r)},ms)}
function toggle(r){if(reader!==r)return;if(r.playing){stop(r,true);updateReader(r);checkpoint(r).catch(err);return}if(r.resting){clearTimeout(r.timer);r.resting=false}if(document.hidden)return;r.playing=true;clockOn(r);updateReader(r);schedule(r)}
async function rewind(r){stop(r,true);r.pos=previousSentence(r.words,r.pos);r.rewinds++;updateReader(r);await checkpoint(r)}
async function nextPage(r){clockOff(r);r.pos=r.end;r.max=Math.max(r.max,r.pos);if(r.pos===r.words.length)return finishReading(r);updateReader(r);clockOn(r);await checkpoint(r)}
async function backPage(r){clockOff(r);let p=0,prev=0;while(p<r.pos){prev=p;p=pageEnd(r.words,p,r.pr.pageSize)}r.pos=prev;r.rewinds++;updateReader(r);clockOn(r);await checkpoint(r)}
function recordSession(r){const snap=snapshot(r);if(snap.active>0||snap.words>0){state.history.push({...snap,date:Date.now(),sessionId:uuid()});state.history=state.history.slice(-500)}}
async function finishReading(r){if(reader!==r)return;stop(r);r.pos=r.words.length;r.max=r.pos;checkpoint(r,false);if(r.task){r.draft.reading=snapshot(r);r.draft.phase='questions';reader=null;await save();showQuestion(r.task)}else{recordSession(r);reader=null;await save();screen='library';location.hash='library';render();notice('Чтение завершено')}}
async function leaveReader(){const r=reader;if(!r)return;stop(r,true);checkpoint(r,false);if(r.book)recordSession(r);reader=null;await save()}
document.addEventListener('visibilitychange',()=>{if(document.hidden){flushOnExit();if(reader)updateReader(reader)}else if(reader&&!reader.focus&&!readOnly)clockOn(reader)});
window.addEventListener('pagehide',flushOnExit);
document.addEventListener('keydown',e=>{if(!reader||modal.open||e.repeat||e.target.closest('input,textarea,select,button,a'))return;if(reader.focus&&e.code==='Space'){e.preventDefault();toggle(reader)}else if(e.key==='ArrowLeft'){e.preventDefault();(reader.focus?rewind(reader):backPage(reader)).catch(err)}else if(!reader.focus&&e.key==='ArrowRight'){e.preventDefault();nextPage(reader).catch(err)}});
function dictionary(r=null){if(r){stop(r,true);updateReader(r);checkpoint(r).catch(err)}const selected=String(window.getSelection?.()||'').trim().slice(0,200),q=input(selected,'Слово или выражение'),meaning=area('','Значение'),list=h('div',{class:'stack'});const refresh=()=>{const term=q.value.trim().toLowerCase();const words=[...(r?.task?.glossary||[]),...state.dictionary];const filtered=words.filter(x=>!term||x.term.toLowerCase().includes(term)||x.label.toLowerCase().includes(term));list.replaceChildren(...filtered.slice(0,200).map(x=>btn(x.label+' — '+x.definition,()=>{q.value=x.term;meaning.value=x.definition})));if(!filtered.length)list.append(p('Нет готового объяснения'))};q.addEventListener('input',refresh);refresh();showModal(h('h2',{},r?'Словарь · чтение на паузе':'Личный словарь'),field('Слово',q),field('Значение',meaning),btn('Сохранить',async()=>{const term=q.value.trim().slice(0,200),definition=meaning.value.trim().slice(0,1000);if(!term||!definition)throw Error('Заполни слово и значение');state.dictionary=state.dictionary.filter(x=>x.term.toLowerCase()!==term.toLowerCase());state.dictionary.push({term,label:term,definition});state.dictionary=state.dictionary.slice(-500);await save();refresh();notice('Слово сохранено')},'primary'),btn('Удалить из моего словаря',async()=>{state.dictionary=state.dictionary.filter(x=>x.term.toLowerCase()!==q.value.trim().toLowerCase());await save();refresh()}),list);if(r)modal.addEventListener('close',()=>{if(reader===r&&!r.focus)clockOn(r)},{once:true})}
async function addTask(raw){const t=validateTask(raw);if(t.parentResultId)throw Error('Отложенные задания создаются внутри приложения');const old=state.tasks.find(x=>x.id===t.id);if(old&&!same(old,t))throw Error('Задание с таким ID уже существует; перезапись запрещена');if(!old){if(state.tasks.length>=1000)throw Error('Лимит заданий');state.tasks.push(t);await save()}modal.close();screen='lab';location.hash='lab';render();notice(old?'Задание уже импортировано':'Задание импортировано')}
const demo={format:'focus-lab',version:1,id:'focus-web-demo-1',title:'Демонстрация · Зимний сад',text:'Зимой в старой оранжерее было тихо. Анна пришла туда в субботу, чтобы пересадить лимонное дерево. На столе лежали синие перчатки и небольшая записная книжка.\n\nСадовник оставил ей записку: не поливать растение до понедельника. Анна прочитала совет и открыла окно на несколько минут, пока солнце освещало пустую дорожку.',reading:{mode:'Focus',wpm:250,autoBreaks:false},genre:'fiction',questions:[{id:'q1',type:'open',prompt:'Восстанови события своими словами.'},{id:'q2',type:'choice',category:'memory',prompt:'Какое растение пересаживала Анна?',options:['Розу','Лимонное дерево','Пальму'],correctIndex:1},{id:'q3',type:'choice',category:'understanding',prompt:'Почему она прочитала записку?',options:['Чтобы узнать, как ухаживать за растением','Чтобы найти перчатки','Чтобы узнать время'],correctIndex:0}]};
async function importNativeLab(raw){
 if(screen!=='lab'&&screen!=='settings')throw Error('Открой Reading Lab или Сервис');
 const staged=importLabBackup(state,raw);
 if(!confirm('Объединить задания, черновики, результаты и самооценки? Книги и обычная статистика останутся без изменений.'))return;
 const previous=state;state={...state,...staged};try{await save()}catch(e){state=previous;throw e}
 render();notice('Архив Reading Lab объединён');
}
async function exportNativeLab(){
 const {backup,packageMap}=exportLabBackup(state);
 if(!confirm('Копия содержит тексты и ответы без шифрования. Сохранить JSON?'))return;
 const old=state.packageMap;state.packageMap=packageMap;try{await save()}catch(e){state.packageMap=old;throw e}
 download('FOCUS-lab-backup.json',backup);
}
function nativeLabControls(){return row(btn('Копия Reading Lab (Android)',exportNativeLab),filePicker('Объединить архив Android','.json',txt=>importNativeLab(JSON.parse(txt)),24*1024*1024))}
function lab(){const pending=state.tasks.filter(t=>t.parentResultId&&!state.results.some(r=>t.parentResultId?r.parentResultId===t.parentResultId:r.taskId===t.id));const normal=state.tasks.filter(t=>!t.parentResultId);paint(...title('Reading Lab','Задания, память и понимание. Импортируй пакет из ATLAS или FOCUS Android.'),row(filePicker('Импорт задания JSON','.json',txt=>addTask(JSON.parse(txt)),2*1024*1024),btn('Вставить JSON',()=>{const text=area('','focus-lab v1');showModal(h('h2',{},'Импорт задания'),field('JSON',text),btn('Импортировать',()=>addTask(JSON.parse(text.value)),'primary'))}),btn('Демонстрация',()=>addTask(demo)),btn('Reading Coach',()=>go('coach'))),h('h2',{},'Задания'),normal.length?h('div',{class:'grid'},normal.map(taskCard)):p('Нет заданий. Импортируй файл или начни с демонстрации.'),h('section',{class:'section'},h('h2',{},'Отложенная память'),pending.length?h('div',{class:'grid'},pending.map(taskCard)):p('Нет ожидающих проверок. Задания ATLAS с recallPolicy=none не создают повторение.')),h('section',{class:'section'},h('h2',{},'Архив результатов'),row(btn('Экспорт истории',()=>download('FOCUS-history.json',{format:'focus-lab-history',version:1,results:state.results})),filePicker('Импорт отчёта / истории','.json',txt=>importResults(JSON.parse(txt)),24*1024*1024)),state.results.length?h('div',{class:'grid'},[...state.results].reverse().map(resultCard)):p('Результаты появятся после прохождения заданий.')),card(h('h2',{},'Обмен с Android'),p('Объединение заданий, черновиков, истории и самооценок; конфликты не перезаписываются.'),nativeLabControls()))}
function taskCard(t){const due=t.dueAt&&t.dueAt>Date.now(),d=taskDraft(t),completed=state.results.some(r=>t.parentResultId?r.parentResultId===t.parentResultId:r.taskId===t.id);return card(h('p',{class:'eyebrow'},t.parentResultId?'RECALL / 24H':t.reading.mode),h('h3',{},t.title),p(t.questions.length+' вопросов'+(t.text?' · с текстом':' · без текста')),due?p('Доступно '+new Date(t.dueAt).toLocaleString('ru-RU')):null,row(btn(d?'Продолжить':completed?'Пройти снова':'Начать',()=>startTask(t),'primary',!!due||!!(t.parentResultId&&completed)),d?btn('Сбросить черновик',async()=>{if(confirm('Удалить незавершённую попытку?')){delete state.drafts[dkey(t)];await save();render()}}):null))}
function showQuestion(t){activeTask=t;screen='question';const d=taskDraft(t),index=d.answers.length,q=t.questions[index];if(!q){finishTask(t).catch(err);return}const draft=d.current||{},controls=h('div',{class:'stack'});let collect;
 if(q.type==='open'){const a=area(draft.answer||'','Напиши ответ своими словами'),partial=h('input',{type:'checkbox',checked:draft.partial===true});a.maxLength=20000;const update=()=>{d.current={answer:a.value,partial:partial.checked};deferSave()};a.addEventListener('input',update);partial.addEventListener('change',update);controls.append(field('Ответ',a),h('label',{class:'row'},partial,'Помню частично'),btn('Не помню',()=>submitAnswer(t,{answer:'',recall:'unknown'})));collect=()=>{const answer=a.value.trim();if(!answer)throw Error('Введи ответ или выбери «Не помню»');return {answer,recall:partial.checked?'partial':'reported'}}}
 else{const name='choice',confidence=select([['','Выбери степень уверенности'],[0,'Точно помню'],[1,'Сомневаюсь'],[2,'По логике'],[3,'Просто угадала']],draft.confidence??'');const confField=field('Уверенность',confidence);const choiceRows=[...q.options.map((x,i)=>[i,x]),...(q.type==='choice'?[[-1,'Не помню / не уловила']]:[])];const current=()=>controls.querySelector('input:checked')?.value;
  const change=()=>{const v=current();confField.hidden=q.type!=='choice'||v==null||v==='-1';d.current={selected:v==null?null:Number(v),confidence:confidence.value===''?null:Number(confidence.value)};deferSave()};
  controls.append(...choiceRows.map(([i,x])=>h('label',{class:'choice'},h('input',{type:'radio',name,value:i,checked:draft.selected===i,onchange:()=>{confidence.value='';change()}}),x)),confField);confField.hidden=q.type!=='choice'||draft.selected==null||draft.selected===-1;confidence.addEventListener('change',change);
  collect=()=>{const v=current();if(v==null)throw Error('Выбери вариант');const selected=Number(v);if(q.type==='choice'&&selected!==-1&&confidence.value==='')throw Error('Укажи уверенность');return q.type==='choice'?{selected,confidence:selected===-1?-1:Number(confidence.value)}:{selected}};
 }
 const next=btn(index===t.questions.length-1?'Завершить':'Далее',async()=>{next.disabled=true;try{await submitAnswer(t,collect())}finally{next.disabled=false}},'primary');
 paint(h('section',{class:'reader'},row(btn('← Сохранить и выйти',()=>save().then(()=>go('lab'))),h('span',{class:'tag'},'ВОПРОС '+(index+1)+' / '+t.questions.length)),h('progress',{value:index,max:t.questions.length,'aria-label':'Прогресс задания'}),h('h1',{},t.title),card(h('h2',{},q.prompt),controls,row(next))));main.focus({preventScroll:true});window.scrollTo(0,0)}
async function submitAnswer(t,a){const d=taskDraft(t);if(!d||submitting||screen!=='question'||activeTask!==t)return;submitting=true;const current=d.current;try{d.answers.push(a);delete d.current;try{await save()}catch(e){d.answers.pop();if(current)d.current=current;throw e}if(d.answers.length===t.questions.length)await finishTask(t);else showQuestion(t)}finally{submitting=false}}
async function finishTask(t){const d=taskDraft(t);if(!d)return;const existing=state.results.find(r=>r.resultId===d.attemptId);if(existing){delete state.drafts[dkey(t)];await save();showResult(existing);return}const r=makeResult(t,d.answers,d.reading||{},{id:d.attemptId,startedAt:d.startedAt,completedAt:Date.now()});if(state.results.length>=1000)throw Error('Архив заполнен: экспортируй историю');const delay=delayedTask(t,r);if(delay&&state.tasks.length>=1000)throw Error('Лимит заданий');const oldMap=state.packageMap;let nextMap=oldMap;if(oldMap[dkey(t)]||Object.keys(oldMap).length<500)nextMap=ensurePackageMapping(oldMap,t,state.results);if(nextMap[dkey(t)])r.packageKey=nextMap[dkey(t)].uuid;state.packageMap=nextMap;state.results.push(r);if(delay)state.tasks.push(delay);delete state.drafts[dkey(t)];try{await save()}catch(e){state.packageMap=oldMap;state.results.pop();if(delay)state.tasks.pop();state.drafts[dkey(t)]=d;throw e}showResult(r)}
function resultCard(r){return card(h('h3',{},r.title),p(new Date(r.completedAt).toLocaleString('ru-RU')),p(r.score.total?r.score.correct+' / '+r.score.total+' · без угадывания '+r.score.withoutGuess:'Открытые ответы · ручная проверка'),row(btn('Отчёт',()=>showResult(r)),btn('Скачать JSON',()=>exportResult(r))))}
function pendingRecall(r){return state.tasks.some(t=>t.parentResultId===r.resultId&&!state.results.some(x=>x.parentResultId===t.parentResultId))}
function exportResult(r){if(pendingRecall(r)&&!confirm('Просмотр отчёта до повторения может повлиять на память. Экспортировать?'))return;download('FOCUS-result-'+r.resultId+'.json',r)}
function showResult(r){screen='result';const score=r.score,hide=pendingRecall(r),details=h('div',{class:'stack',hidden:hide},r.answers.map(a=>card(h('h3',{},a.prompt),p(a.answer||'Нет ответа'),a.type==='choice'?p(a.correct?'Верно':'Ключ: '+a.correctAnswer):null)));paint(...title('Результат',r.title),h('div',{class:'grid'},card(h('div',{class:'metric'},score.total?score.correct+' / '+score.total:'—'),p(score.total?'Верные ответы':'Открытые ответы')),card(h('div',{class:'metric'},score.total?score.withoutGuess:'—'),p('Без угадывания')),card(h('div',{class:'metric'},r.reading?.active?time(r.reading.active):'—'),p('Активное чтение'))),p('Открытые ответы не оцениваются автоматически. Отчёт совместим с ATLAS для соответствующей литературной главы.'),row(btn('Скачать JSON',()=>exportResult(r),'primary'),btn('Копировать JSON',()=>{if(!hide||confirm('Раскрыть отчёт до повторения?'))return copy(r)}),btn('← Reading Lab',()=>go('lab')),btn('Reading Coach',()=>go('coach'))),!r.parentResultId?ratingPanel(r):null,hide?btn('Показать ответы до повторения',()=>{if(confirm('Просмотр может исказить повторную проверку. Показать?'))details.hidden=false}):null,details)}
const coachProfiles={fiction:'fiction',study:'study',other:'classic'};
let coachGenre='fiction';
const labels={collect:'Сбор данных',hold:'Сохрани темп',trial:'Пробный шаг +25',reduce:'Попробуй медленнее'};
function ratingPanel(r){
 const old=state.coachMeta[r.resultId]??{};
 const g=select(GENRES.map(x=>[x,genreLabel(x)]),old.genre??(GENRES.includes(r.genre)?r.genre:'other'));
 const c=select([['','Не указано'],[1,'1 · очень неудобно'],[2,'2 · неудобно'],[3,'3 · нормально'],[4,'4 · комфортно'],[5,'5 · очень комфортно']],old.comfort??'');
 const f=select([['','Не указано'],[0,'0 · нет'],[1,'1 · лёгкая'],[2,'2 · умеренная'],[3,'3 · сильная'],[4,'4 · очень сильная']],old.fatigue??'');
 g.id='coach-genre';c.id='coach-comfort';f.id='coach-fatigue';
 return card(h('h2',{},'Самооценка чтения'),p(eligible(r)?'Этот результат подходит для сравнения темпа при наличии других сопоставимых текстов.':'Этот результат не подходит для расчёта темпа. Оценку можно сохранить для истории.'),field('Жанр',g),field('Комфорт',c),field('Усталость',f),btn('Сохранить самооценку',async()=>{
  const entry={genre:g.value};if(c.value!=='')entry.comfort=+c.value;if(f.value!=='')entry.fatigue=+f.value;
  const previous=state.coachMeta;state.coachMeta=cleanMeta({...previous,[r.resultId]:entry},state.results);
  try{await save()}catch(e){state.coachMeta=previous;throw e}
  if(screen==='result')showResult(r);notice('Самооценка сохранена');
 },'primary'));
}
function coach(){
 const g=select(GENRES.map(x=>[x,genreLabel(x)]),coachGenre);g.id='coach-filter';
 g.addEventListener('change',()=>{coachGenre=g.value;coach()});
 const id=coachProfiles[coachGenre],current=state.profiles[id].wpm,a=advise(state.results,state.coachMeta,coachGenre,current);
 const percent=(n,d)=>d?Math.round(n/d*100)+'%':'—';
 const evidence=a.attemptIds.map(x=>state.results.find(r=>r.resultId===x)).filter(Boolean);
 const metrics=h('div',{class:'grid'},
 card(h('div',{class:'metric'},a.runs+' / 3–5'),p('Разных сопоставимых текстов')),
 card(h('div',{class:'metric'},percent(a.right,a.total)),p('Верно без угадывания')),
 card(h('div',{class:'metric'},percent(a.memory,a.memoryTotal)),p('Память')),
 card(h('div',{class:'metric'},percent(a.meaning,a.meaningTotal)),p('Понимание')),
 card(h('div',{class:'metric'},percent(a.delayedRight,a.delayedTotal)),p('Отложенная проверка · '+a.delayedTotal+' вопросов')),
 card(h('div',{class:'metric'},a.comfortCount+' / '+a.runs),p('Оценки комфорта · усталость '+a.fatigueCount+' / '+a.runs)));
 const action=['trial','reduce'].includes(a.state)&&a.speed!==current?btn('Применить '+a.speed+' слов/мин',async()=>{
  const fresh=advise(state.results,state.coachMeta,coachGenre,state.profiles[id].wpm);
  if(fresh.state!==a.state||fresh.speed!==a.speed||fresh.baseline!==a.baseline)throw Error('Рекомендация изменилась. Обнови экран.');
  if(!confirm('Сохранить пробный темп '+fresh.speed+' слов/мин в профиле '+id+'? Темп заданий Lab не изменится.'))return;
  const previous=state.profiles[id].wpm;state.profiles[id].wpm=fresh.speed;
  try{await save()}catch(e){state.profiles[id].wpm=previous;throw e}
  coach();notice('Пробный темп сохранён в профиле');
 },'primary'):null;
 paint(...title('Reading Coach','Локальный тренер · рекомендации, а не доказанный оптимум.'),card(field('Жанр',g),h('p',{class:'eyebrow'},labels[a.state]),h('div',{class:'metric'},a.baseline+' → '+a.speed+' слов/мин'),p(a.reason),p('Текущий профиль: '+current+' слов/мин. Изменения только по твоему решению; импортированные задания сохраняют собственный темп.'),action),metrics,h('h2',{},'Сопоставимые результаты'),evidence.length?h('div',{class:'grid'},evidence.map(r=>card(h('h3',{},r.title),p(tempo(r)+' слов/мин · '+new Date(r.completedAt).toLocaleDateString('ru-RU')),p('Комфорт: '+(state.coachMeta[r.resultId]?.comfort??'—')+' · усталость: '+(state.coachMeta[r.resultId]?.fatigue??'—')),btn('Отчёт и самооценка',()=>showResult(r))))):p('Пока нет подходящих результатов. Нужны завершённые RSVP-задания с закрытыми вопросами.'),p('Открытые ответы, обычное чтение, изменённый темп, неполные замеры и повтор одного задания не увеличивают число сопоставимых текстов. Оценки памяти и понимания считают верные ответы по категориям, общий показатель исключает угадывание.','warning'),btn('← Reading Lab',()=>go('lab')));
}
async function importResults(raw){const arr=raw?.format==='focus-lab-history'&&raw.version===1?raw.results:[raw];if(!Array.isArray(arr)||arr.length>1000)throw Error('Некорректная история');state.results=mergeResults(state.results,arr);await save();render();notice('Результаты импортированы')}
function stats(){const totals=state.history.reduce((a,x)=>({words:a.words+num(x.words),active:a.active+num(x.active),wall:a.wall+num(x.wall)}),{words:0,active:0,wall:0});const measured=state.results.filter(x=>x.score.total>0);const labScore=measured.reduce((a,r)=>({correct:a.correct+r.score.correct,total:a.total+r.score.total}),{correct:0,total:0});paint(...title('Статистика','Обычное чтение и исследования учитываются отдельно.'),h('div',{class:'grid'},card(h('div',{class:'metric'},totals.words),p('Прочитано слов (по сеансам)')),card(h('div',{class:'metric'},time(totals.active)),p('Активное время')),card(h('div',{class:'metric'},state.history.length),p('Сеансов')),card(h('div',{class:'metric'},labScore.total?Math.round(labScore.correct/labScore.total*100)+'%':'—'),p('Верных закрытых ответов в Lab'))),h('h2',{},'История чтения'),state.history.length?h('div',{class:'stack'},[...state.history].reverse().slice(0,100).map(s=>card(h('h3',{},s.title),p(s.mode+' · '+s.words+' слов · '+time(s.active)+' · '+new Date(s.date).toLocaleString('ru-RU'))))):p('Пока нет завершённых сеансов'),h('h2',{},'Исследования'),p('Отдельная история результатов и рекомендации по темпу.'),row(btn('Открыть Reading Lab',()=>go('lab')),btn('Reading Coach',()=>go('coach'))))}
function libraryBackup(source=state){const current=source.profiles[source.profile]||source.profiles.classic;return {format:'focus-backup',version:1,books:source.books,history:source.history,wpm:current.wpm,font:current.font,rest:current.rest,readingGlossary:source.dictionary,readerProfile:source.profile,readerProfiles:Object.fromEntries(Object.entries(source.profiles).map(([id,p])=>[id,{speed:p.wpm,pageFont:p.font,rhythm:p.strength,theme:['dark','black','paper'].indexOf(p.theme),rests:p.rest,interval:120,restSeconds:15}]))}}
function webBackup(source=state){return {format:'focus-web-backup',version:1,library:libraryBackup(source),tasks:source.tasks,drafts:source.drafts,results:source.results,profiles:source.profiles,profile:source.profile,coachMeta:source.coachMeta,packageMap:source.packageMap}}
function cleanDictionary(raw){if(!Array.isArray(raw))return [];return raw.filter(x=>x&&typeof x.term==='string'&&x.term.length<=200&&typeof x.definition==='string'&&x.definition.length<=1000).slice(-500).map(x=>({term:x.term,label:typeof x.label==='string'?x.label.slice(0,200):x.term,definition:x.definition}))}
function cleanProfile(raw,fallback){const clamp=(v,min,max,d)=>Number.isInteger(v)&&v>=min&&v<=max?v:d;return {wpm:clamp(raw?.wpm,200,550,fallback.wpm)%25===0?clamp(raw?.wpm,200,550,fallback.wpm):fallback.wpm,font:clamp(raw?.font,15,28,fallback.font),strength:clamp(raw?.strength,0,200,fallback.strength),theme:['dark','black','paper'].includes(raw?.theme)?raw.theme:fallback.theme,rest:typeof raw?.rest==='boolean'?raw.rest:fallback.rest,pageSize:clamp(raw?.pageSize,40,200,fallback.pageSize)}}
async function restore(raw){const isWeb=raw?.format==='focus-web-backup'&&raw.version===1;backupJson(raw,isWeb?WEB_BACKUP_LIMIT:BACKUP_LIMIT);if(isWeb)backupJson({tasks:raw.tasks,drafts:raw.drafts,results:raw.results,coachMeta:raw.coachMeta,packageMap:raw.packageMap});const b=validateBackup(isWeb?raw.library:raw);const next=isWeb?defaults():structuredClone(state);next.books=b.books;next.history=b.history;next.dictionary=cleanDictionary(b.readingGlossary??next.dictionary);next.profile=['classic','fiction','study'].includes(b.readerProfile)?b.readerProfile:'classic';next.profiles[next.profile]={...next.profiles[next.profile],wpm:b.wpm,font:b.font,rest:b.rest};for(const id of Object.keys(next.profiles)){const x=b.readerProfiles?.[id];if(x)next.profiles[id]=cleanProfile({wpm:x.speed,font:x.pageFont,strength:x.rhythm,theme:['dark','black','paper','paper'][x.theme],rest:x.rests},next.profiles[id]);}
 if(isWeb){if(!Array.isArray(raw.tasks)||raw.tasks.length>1000||!Array.isArray(raw.results)||raw.results.length>1000)throw Error('Некорректный архив Lab');next.tasks=raw.tasks.map(validateTask);if(new Set(next.tasks.map(t=>t.id)).size!==next.tasks.length)throw Error('Повтор ID задания');next.results=mergeResults([],raw.results);next.coachMeta=cleanMeta(raw.coachMeta,next.results);next.packageMap=validatePackageMap(raw.packageMap,next.tasks);next.drafts={};for(const t of next.tasks){const d=raw.drafts?.[dkey(t)];if(!d)continue;if(!['reading','questions'].includes(d.phase)||!Array.isArray(d.answers)||d.answers.length>t.questions.length||typeof d.attemptId!=='string'||!Number.isSafeInteger(d.startedAt)||!Number.isInteger(d.position)||d.position<0||d.position>countWords(t.text))throw Error('Некорректный черновик');next.drafts[dkey(t)]=structuredClone(d)}for(const id of Object.keys(next.profiles))next.profiles[id]=cleanProfile(raw.profiles?.[id],next.profiles[id]);if(['classic','fiction','study'].includes(raw.profile))next.profile=raw.profile}
 const question=isWeb?'Заменить всю локальную библиотеку, задания и историю этой копией?':'Заменить локальную библиотеку и статистику этой копией? Reading Lab сохранится.';
 if(!confirm(question+(bookLedgerEnabled?' Журнал версий отметит отсутствующие книги как удалённые, а возвращённые из копии — как явно восстановленные. Это локальное действие, не передача данных.':'')))return false;const previous=state;state=next;try{await save({replaceLibrary:true})}catch(e){state=previous;throw e}render();notice('Копия восстановлена');return true}
async function checkUpdate(){
 const reg=await navigator.serviceWorker?.getRegistration();if(!reg)throw Error('Service Worker не активен');
 await reg.update();
 if(!reg.waiting){notice('Проверка обновлений выполнена. Если сборка ещё устанавливается, проверь повторно.');return}
 if(!confirm('Сохранить данные и применить обновление? Закрой остальные вкладки FOCUS.'))return;
 await flush();if(dirty||readOnly)throw Error('Сначала сохрани данные');
 const worker=reg.waiting;if(!worker){notice('Обновление уже активировано. Перезагрузи страницу.');return}
 updating=true;main.inert=true;document.querySelector('header').inert=true;const channel=new MessageChannel();
 const accepted=new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error('Не удалось подтвердить обновление. Закрой все вкладки FOCUS и открой снова.')),5000);
  channel.port1.onmessage=e=>{clearTimeout(timer);e.data?.ok?resolve():reject(Error('Закрой остальные вкладки FOCUS и повтори.'))};
 });
 worker.postMessage({type:'FOCUS_ACTIVATE'},[channel.port2]);
 try{await accepted;notice('Обновление активируется…',true)}catch(e){updating=false;main.inert=false;document.querySelector('header').inert=false;throw e}finally{channel.port1.close()}
}
navigator.serviceWorker?.addEventListener('controllerchange',()=>{if(updating){if(!dirty&&!readOnly)location.reload();else{updating=false;main.inert=false;document.querySelector('header').inert=false;notice('Обновление применено. Сохрани данные перед перезагрузкой.',true)}}});
async function portableMergeDialog(raw){
 if(screen!=='settings'||readOnly||updating||dirty||reader)throw Error('Сначала сохрани данные и открой Сервис.');
 if(bookLedgerEnabled){
  const current=await readSnapshot(db);
  if(current.revision!==revision||!current.bookLedger||current.bookLedgerError||screen!=='settings'||dirty||readOnly)throw Error('Локальные данные изменились. Открой архив заново.');
  const dead=new Set(current.bookLedger.entries.filter(e=>e.deleted).map(e=>e.id));
  if(Array.isArray(raw?.library?.books)&&raw.library.books.some(b=>dead.has(b?.id)))throw Error('Архив содержит удалённую книгу. Для явного восстановления используй полную замену библиотеки.');
 }
 const base=structuredClone(webBackup()),baseRevision=revision,baseGeneration=writeGeneration;
 const plan=planMerge(base,raw),choices=Object.create(null),controls=[];
 const labels={books:'Книги',history:'Сеансы',tasks:'Задания',results:'Отчёты',drafts:'Черновики',coachMeta:'Самооценки',packageMap:'Связи пакетов',dictionary:'Словарь'};
 const summary=h('div',{class:'grid'},Object.entries(plan.added).map(([k,n])=>card(h('div',{class:'metric'},'+'+n),p(labels[k]))));
 const message=h('p',{id:'merge-message',role:'status','aria-live':'polite',class:'muted'});
 const apply=btn('Объединить данные',async()=>{
  if(apply.disabled)return;
  apply.disabled=true;
  const close=$('#modal-close');close.disabled=true;const cancel=e=>e.preventDefault();modal.addEventListener('cancel',cancel);
  try{
   await flush();
   if(!modal.open||!mc.contains(apply)||screen!=='settings'||readOnly||updating||dirty||revision!==baseRevision||writeGeneration!==baseGeneration)throw Error('Локальные данные изменились. Открой архив заново.');
   const merged=plan.resolve(choices),next={...state,...merged};
   // Enforce all existing portable archive limits before committing.
   const portable=webBackup(next);
   backupJson(portable.library);backupJson({tasks:portable.tasks,drafts:portable.drafts,results:portable.results,coachMeta:portable.coachMeta,packageMap:portable.packageMap});backupJson(portable,WEB_BACKUP_LIMIT);
   if(!confirm('Применить объединение? Выбранные версии заменят только конфликтующие записи. Отсутствующие записи не удаляются.')){message.textContent='Объединение отменено.';return}
   const previous=state;state=next;try{await save()}catch(e){state=previous;throw e}
   modal.close();render();notice('Копии объединены');
  }catch(e){message.textContent=e?.message||'Не удалось объединить копии.'}
  finally{modal.removeEventListener('cancel',cancel);close.disabled=false;apply.disabled=controls.some(c=>!c.value)}
 },'primary',plan.conflicts.length>0);
 const conflictCards=plan.conflicts.map(c=>{
  const sel=select([['','Выбери версию'],['local','Оставить локальную'],['incoming','Взять из архива']],'');
  sel.id=c.id;controls.push(sel);
  sel.addEventListener('change',()=>{if(sel.value)choices[c.id]=sel.value;else delete choices[c.id];apply.disabled=controls.some(x=>!x.value)});
  const details=(title,data)=>h('details',{},h('summary',{},title),h('pre',{class:'merge-details'},JSON.stringify(data,null,2)));
  return card(h('h3',{},c.label),details('Локальная версия',c.local),details('Версия из архива',c.incoming),field('Какую запись сохранить?',sel));
 });
 showModal(h('h2',{},'Предпросмотр объединения'),p('Новые записи будут добавлены. Отсутствующие в архиве записи не удаляются. Для конфликтов выбери одну версию целиком; заметки и ответы внутри записи автоматически не склеиваются.'),summary,h('h3',{},'Конфликты: '+plan.conflicts.length),conflictCards.length?conflictCards:p('Нет конфликтов.'),p('Обычные сеансы старого формата не имеют ID: полностью совпадающие записи учитываются по максимальному числу повторений. При несовпадающих данных сеансы могут дублироваться.'),message,apply);
}
async function previewPortableMerge(raw){await flush();await portableMergeDialog(raw)}
async function committedBookLedger(){
 if(!bookLedgerEnabled||screen!=='settings'||readOnly||dirty||updating)throw Error('Сначала сохрани данные и включи журнал версий.');
 const current=await readSnapshot(db);
 if(!current.bookLedger||current.bookLedgerError||current.revision!==revision||screen!=='settings'||dirty||readOnly)throw Error('Локальные данные изменились. Открой обмен заново.');
 return current;
}
async function bookExchangePreview(incoming,guard){
 const current=await committedBookLedger();
 if(!guard())throw Error('Обмен отменён.');
 const full=incoming.format==='focus-full-exchange',reading=incoming.format==='focus-reading-exchange';
 const baseRevision=current.revision,baseGeneration=writeGeneration,plan=full?planFullExchange(current.bookLedger,current.value,baseRevision,incoming):reading?planReadingExchange(current.bookLedger,current.value.books,current.value.history,baseRevision,incoming):planBookExchange(current.bookLedger,current.value.books,baseRevision,incoming);
 const addedSessions=plan.addedSessions??[];
 const controls=[],domainControls=[],message=h('p',{id:'book-exchange-message',role:'status','aria-live':'polite',class:'muted'});
 const titles={add:'Добавление',update:'Изменение',delete:'Удаление',restore:'Восстановление',marker:'Отметка удаления'};
 const describe=r=>r.deleted?'Удалена · '+r.id:JSON.stringify(Object.fromEntries(Object.entries(r.value).filter(([k])=>k!=='text'&&k!=='cover')),null,2);
 const label=r=>r?.value?.title||r?.id||'';
 const apply=btn('Применить версии книг',async()=>{
  if(apply.disabled)return;
  apply.disabled=true;const close=$('#modal-close');close.disabled=true;
  const cancel=e=>e.preventDefault();modal.addEventListener('cancel',cancel);
  try{
   await flush();
   if(!modal.open||!mc.contains(apply)||screen!=='settings'||readOnly||updating||dirty||revision!==baseRevision||writeGeneration!==baseGeneration)throw Error('Локальные данные изменились. Открой файл заново.');
   const choices=controls.map(({id,sel})=>({kind:'book',id,choice:sel.value})),domainChoices=Object.fromEntries(domainControls.map(({id,sel})=>[id,sel.value])),result=plan.resolve(choices,domainChoices);
   if(!confirm('Применить показанные изменения и выбранные версии? Удаления будут сохранены в журнале. Новые сеансы будут добавлены без удаления истории. Исследования и настройки изменятся только согласно предпросмотру.')){message.textContent='Обмен отменён.';return}
   const previous=state;state=full?result.state:{...state,books:result.books,...(reading?{history:result.history}:{})};
   try{await save(full?{fullExchange:{incoming,choices,domainChoices}}:reading?{readingExchange:{incoming,choices}}:{bookExchange:{incoming,choices}})}catch(e){state=previous;throw e}
   modal.close();render();notice('Версии книг объединены');
  }catch(e){message.textContent=e?.message||'Обмен не выполнен.'}
  finally{modal.removeEventListener('cancel',cancel);close.disabled=false;apply.disabled=[...controls,...domainControls].some(c=>!c.sel.value)}
 },'primary',plan.conflicts.length>0||!!plan.domainConflicts?.length);
 const conflicts=plan.conflicts.map(c=>{
  const sel=select([['','Выбери версию'],['local','Оставить локальную'],['incoming','Взять из файла']],'');
  controls.push({id:c.local.id,sel});
  sel.addEventListener('change',()=>{apply.disabled=[...controls,...domainControls].some(c=>!c.sel.value)});
  const details=(title,r)=>h('details',{},h('summary',{},title),h('pre',{class:'merge-details'},describe(r)));
  return card(h('h3',{},label(c.local.deleted?c.incoming:c.local)),details('Локальная версия',c.local),details('Версия из файла',c.incoming),field('Какую версию сохранить?',sel));
 });
 const domainCards=(plan.domainConflicts??[]).map(c=>{
  const sel=select([['','Выбери версию'],['local','Оставить локальную'],['incoming','Взять из файла']],'');
  domainControls.push({id:c.id,sel});
  sel.addEventListener('change',()=>{apply.disabled=[...controls,...domainControls].some(c=>!c.sel.value)});
  const details=(title,data)=>h('details',{},h('summary',{},title),h('pre',{class:'merge-details'},JSON.stringify(data,null,2)));
  return card(h('h3',{},c.label),details('Локальная версия',c.local),details('Версия из файла',c.incoming),field('Какую версию сохранить?',sel));
 });
 const domainAdded=plan.domainAdded??{},domainCount=Object.values(domainAdded).reduce((a,b)=>a+b,0);
 const domainLabels={tasks:'Задания',results:'Отчёты',drafts:'Черновики',coachMeta:'Самооценки',packageMap:'Связи пакетов',dictionary:'Словарь'};
 const changes=plan.changes.map(c=>card(h('h3',{},titles[c.kind]),p(label(c.incoming.deleted&&c.local?c.local:c.incoming)),h('details',{},h('summary',{},'Версия из файла'),h('pre',{class:'merge-details'},describe(c.incoming)))));
 showModal(h('h2',{},'Предпросмотр версий книг'),p('Файл содержит версии книг, отметки удаления и (в новом формате) сеансы чтения с ID. Отсутствие книги в файле не означает удаление. Используй только файлы, которым доверяешь.'),h('h3',{},'Изменения: '+plan.changes.length),changes.length?changes:p('Нет новых изменений.'),h('h3',{},'Конфликты: '+plan.conflicts.length),conflicts.length?conflicts:p('Нет конфликтов.'),h('h3',{},'Новые сеансы: '+addedSessions.length),addedSessions.length?h('details',{},h('summary',{},'Показать сеансы'),...addedSessions.map(r=>p(r.title+' · '+new Date(r.date).toLocaleString('ru-RU')+' · '+r.words+' слов'))):null,full?h('div',{},h('h3',{},'Новые данные: '+domainCount),...Object.entries(domainAdded).map(([k,n])=>p(domainLabels[k]+': '+n)),h('h3',{},'Конфликты исследований и настроек: '+domainCards.length),domainCards):null,message,plan.changes.length||plan.conflicts.length||addedSessions.length||domainCount||domainCards.length?apply:btn('Готово',()=>modal.close(),'primary'));
}
function encryptedBackupDialog(mode,buffer=null){
 const sync=mode==='sync-export'||mode==='sync-import',importing=mode==='import'||mode==='merge'||mode==='sync-import',merging=mode==='merge';
 if(!globalThis.crypto?.subtle)throw Error('Для защищённых копий нужен HTTPS и Web Crypto.');
 if(importing)(sync?parseAnySyncHeader:parseHeader)(buffer);
 if(screen!=='settings'||readOnly||updating)throw Error('Открой Сервис в активной вкладке.');
 const password=h('input',{type:'password',id:'encrypted-password',autocomplete:'off',maxlength:1024,spellcheck:'false'});
 const repeat=importing?null:h('input',{type:'password',id:'encrypted-repeat',autocomplete:'off',maxlength:1024,spellcheck:'false'});
 const message=h('p',{id:'encrypted-message',role:'status','aria-live':'polite',class:'muted'});
 let busy=false;
 const close=$('#modal-close');
 const wipe=()=>{password.value='';if(repeat)repeat.value=''};
 const cancel=e=>{if(busy)e.preventDefault()};
 const cleanup=()=>{wipe();buffer=null;modal.removeEventListener('cancel',cancel);close.disabled=false};
 const action=btn(importing?'Расшифровать и проверить':'Зашифровать и скачать',async()=>{
  if(busy)return;
  if(screen!=='settings'||readOnly||updating){message.textContent='Действие отменено: изменилась активная вкладка.';wipe();return}
  if(repeat&&password.value!==repeat.value){message.textContent='Пароли не совпадают.';wipe();return}
  let secret=password.value;wipe();busy=true;action.disabled=true;close.disabled=true;
  message.textContent=importing?'Проверяю пароль и целостность…':'Шифрую копию на устройстве…';
  try{
   await flush();
   if(!modal.open||!mc.contains(action)||screen!=='settings'||readOnly)throw Error('Действие отменено.');
   if(importing){
    const value=await (sync?decryptAnySync:decryptBackup)(buffer,secret);secret='';
    if(!modal.open||!mc.contains(action)||screen!=='settings'||readOnly)throw Error('Действие отменено.');
    if(sync){await bookExchangePreview(value,()=>modal.open&&mc.contains(action));cleanup();modal.removeEventListener('close',cleanup);return}
    if(merging){
     // Validate and render the preview in the same modal; clean up this password dialog first.
     await portableMergeDialog(value);cleanup();modal.removeEventListener('close',cleanup);return;
    }
    const restored=await restore(value);
    if(restored){modal.close()}else{message.textContent='Восстановление отменено. Данные не изменены.'}
   }else{
    const current=sync?await committedBookLedger():null;
    const output=await (sync?encryptFullExchange(projectFullExchange(current.bookLedger,current.value,current.revision),secret):encryptBackup(webBackup(),secret));secret='';
    if(!modal.open||!mc.contains(action)||screen!=='settings'||readOnly)throw Error('Действие отменено.');
    downloadBlob(sync?'FOCUS-books.focussync':'FOCUS-web-backup.focusenc',new Blob([output],{type:'application/octet-stream'}));
    modal.close();notice(sync?'Файл версий книг скачан':'Зашифрованная копия скачана');
   }
  }catch(e){message.textContent=e?.message||'Не удалось обработать копию.'}
  finally{secret='';wipe();busy=false;action.disabled=false;close.disabled=false}
 },'primary');
 modal.addEventListener('cancel',cancel);modal.addEventListener('close',cleanup,{once:true});
 showModal(h('h2',{},sync?(importing?'Открыть версии книг':'Защищённый обмен книгами'):importing?'Открыть защищённую копию':'Защищённая копия Web'),
  p(sync?'Файл содержит книги, сеансы, исследования, словарь и настройки. Только ручной обмен между доверенными браузерами; пароль не удостоверяет личность отправителя.':merging?'После проверки пароля откроется предпросмотр объединения.':importing?'После проверки пароля и содержимого потребуется отдельное подтверждение замены локальных данных.':'Книги, задания, история, черновики и настройки шифруются на этом устройстве. Пароль не сохраняется. Без него восстановление невозможно.'),
  p('Используй длинную уникальную парольную фразу (минимум 12 символов). Сохрани её отдельно.'),
  field('Пароль',password),repeat?field('Повтори пароль',repeat):null,message,action);
 password.focus();
}
function bookLedgerCard(){
 const enable=btn('Включить журнал версий',async()=>{
  if(bookLedgerEnabled||readOnly||screen!=='settings')return;
  enable.disabled=true;
  try{
   await flush();
   if(screen!=='settings'||readOnly||dirty||bookLedgerEnabled)throw Error('Сначала сохрани данные и открой Сервис.');
   if(!confirm('Включить локальный журнал версий книг? Текущие книги станут исходной точкой. Журнал не отправляется в сеть и не переносится обычными архивами.'))return;
   await save({enableBookLedger:true,deviceId:uuid()});bookLedgerEnabled=true;render();notice('Локальный журнал версий включён');
  }finally{enable.disabled=false}
 },'primary');
 return card(h('h2',{},'Подготовка синхронизации'),h('p',{id:'book-ledger-status',class:'muted'},bookLedgerEnabled?'Журнал версий книг включён на этом устройстве.':'Журнал версий книг выключен.'),p('Экспериментальный локальный этап: обмен включает книги, сеансы, исследования, словарь и профили. Старые сеансы без ID не передаются. Автоматического обмена пока нет.'),bookLedgerEnabled?[btn('Скачать версии книг',()=>encryptedBackupDialog('sync-export'),'primary'),filePicker('Объединить версии книг','.focussync',buffer=>encryptedBackupDialog('sync-import',buffer),ENCRYPTED_SYNC_LIMIT,true)]:enable);
}
function settings(){const current=profile(),sel=select([['classic','Classic'],['fiction','Fiction'],['study','Study']],state.profile),speed=h('input',{type:'number',min:200,max:550,step:25,value:current.wpm}),font=h('input',{type:'number',min:15,max:28,value:current.font}),strength=h('input',{type:'number',min:0,max:200,value:current.strength}),pageSize=h('input',{type:'number',min:40,max:200,value:current.pageSize}),theme=select([['dark','Графит'],['black','Чёрный'],['paper','Бумага']],current.theme),rest=h('input',{type:'checkbox',checked:current.rest});
 sel.addEventListener('change',async()=>{state.profile=sel.value;await save();render()});const install=h('button',{type:'button',hidden:typeof navigator.install!=='function',onclick:async()=>{try{await navigator.install();notice('Приложение установлено или открыто')}catch(e){notice(e.name==='AbortError'?'Установка отменена':'Не удалось начать установку')}}},'Установить приложение');
 paint(...title('Сервис','Управление чтением, резервными копиями и офлайн-режимом.'),card(h('h2',{},'Профили чтения'),field('Профиль',sel),h('div',{class:'grid'},field('Темп, слов/мин',speed),field('Размер текста, px',font),field('Адаптация, 0–200%',strength),field('Слов на странице',pageSize),field('Тема',theme)),h('label',{class:'row'},rest,'Перерыв 15 секунд примерно каждые 2 минуты на границе абзаца'),btn('Сохранить профиль',async()=>{for(const x of [speed,font,strength,pageSize])if(!x.checkValidity()||x.value==='')throw Error('Проверь настройки');state.profiles[state.profile]=cleanProfile({wpm:+speed.value,font:+font.value,strength:+strength.value,pageSize:+pageSize.value,theme:theme.value,rest:rest.checked},current);await save();notice('Профиль сохранён')},'primary')),h('div',{class:'grid'},card(h('h2',{},'Резервная копия'),p('Скачивай регулярно: данные браузера могут быть удалены. JSON не зашифрован. Для приватного переноса выбери защищённую копию.'),btn('Полная копия Web',()=>download('FOCUS-web-backup.json',webBackup()),'primary'),btn('Копия библиотеки (Android v1)',()=>download('FOCUS-backup.json',libraryBackup())),filePicker('Восстановить копию','.json',txt=>restore(JSON.parse(txt)),WEB_BACKUP_LIMIT),nativeLabControls(),btn('Защищённая копия Web',()=>encryptedBackupDialog('export'),'primary'),filePicker('Открыть защищённую копию','.focusenc',buffer=>encryptedBackupDialog('import',buffer),ENCRYPTED_LIMIT,true),h('h3',{},'Перенос между устройствами'),p('Объединение не заменяет всю библиотеку. Сначала покажу новые записи и конфликты.'),filePicker('Объединить копию Web','.json',txt=>previewPortableMerge(JSON.parse(txt)),WEB_BACKUP_LIMIT),filePicker('Объединить защищённую копию','.focusenc',buffer=>encryptedBackupDialog('merge',buffer),ENCRYPTED_LIMIT,true)),bookLedgerCard(),card(h('h2',{},'Словарь'),p('Слова и определения хранятся на устройстве.'),btn('Открыть словарь',()=>dictionary())),card(h('h2',{},'Установка'),p('В Chrome или Edge открой меню браузера → Установить приложение. На iOS — Поделиться → На экран «Домой». Если установка недоступна, читай в обычной вкладке.'),install,btn('Запросить постоянное хранилище',async()=>{const ok=await navigator.storage?.persist?.();notice(ok?'Браузер разрешил постоянное хранилище':'Браузер не гарантирует хранение; делай копии')}),btn('Проверить обновления',checkUpdate))),p('Beta 04e: защищённый файловый обмен всеми основными данными. Автоматическая синхронизация, OCR и фоновые уведомления пока не поддержаны.','warning'))}
const dkey=t=>'task:'+t.id;
async function init(){
 if(navigator.locks){const acquired=await new Promise((resolve,reject)=>navigator.locks.request('focus-web-v1-write',{ifAvailable:true},lock=>{if(!lock){resolve(false);return}resolve(true);return new Promise(r=>lockRelease=r)}).catch(reject));if(!acquired){readOnly=true;saveStatus.textContent='Другая вкладка открыта';paint(...title('FOCUS уже открыт','Для защиты библиотеки закрой другую вкладку FOCUS, затем обнови эту.'),btn('Обновить',()=>location.reload()));return}}
 db=await openStorage();const loaded=await readSnapshot(db);revision=loaded.revision;if(loaded.value)state={...defaults(),...loaded.value};bookLedgerEnabled=!!loaded.bookLedger;
 if(loaded.bookLedgerError){readOnly=true;recoveryState=state;storageStatus();paint(...title('Журнал версий не согласован','Запись заблокирована. Скачай отдельную копию данных через «Защита данных». Не удаляй существующее хранилище.'),p(loaded.bookLedgerError,'warning'));document.querySelector('header').inert=true;return}
 storageStatus();const where=location.hash.slice(1);screen=['home','library','lab','coach','stats','settings'].includes(where)?where:'home';render();
 if('serviceWorker'in navigator&&location.protocol!=='file:')navigator.serviceWorker.register('./sw.js').catch(e=>{console.warn(e);notice('Офлайн-кэш недоступен. Чтение работает онлайн.')});
}
init().catch(e=>{err(e);paint(...title('Хранилище недоступно','Не удалось открыть локальные данные. Проверь разрешение браузера и не удаляй существующие данные.'),btn('Повторить',()=>location.reload()))});
