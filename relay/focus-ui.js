// Loaded only by the explicit loopback test build, never by the static PWA.
import {relayClient} from './client.js';
import {createSyncCycle,indexedDbSyncAdapter} from './sync-cycle.js';
import {indexedDbReceiptJournal} from './receipt-journal.js';
export function openNetworkTestDialog({db,deviceId,ui,onClose}){
 const {h,p,btn,card,field,select,showModal,modal}=ui;
 let cycle=null,secret='',preview=null,busy=false,closed=false;
 const close=document.querySelector('#modal-close');
 const msg=h('p',{id:'network-status',role:'status','aria-live':'polite',class:'muted'});
 const content=h('div',{id:'network-content'});
 const credential=h('input',{id:'network-key',type:'password',maxlength:64,autocomplete:'off',spellcheck:'false'});
 const password=h('input',{id:'network-password',type:'password',maxlength:1024,autocomplete:'off',spellcheck:'false'});
 const cancel=e=>{if(busy)e.preventDefault()};
 modal.addEventListener('cancel',cancel);
 const clear=()=>{credential.value='';password.value='';secret='';preview=null;cycle=null;content.replaceChildren();closed=true;modal.removeEventListener('cancel',cancel);onClose()};
 modal.addEventListener('close',clear,{once:true});
 const status=t=>{msg.textContent=t};
 const run=fn=>async()=>{
  if(busy||closed)return;
  busy=true;close.disabled=true;content.inert=true;
  try{await fn()}catch(e){secret='';preview=null;status(e?.message||'Операция не выполнена.');if(cycle)await session().catch(()=>{cycle=null;login()})}
  finally{busy=false;close.disabled=false;content.inert=false}
 };
 function login(){
  content.replaceChildren(p('Введи ключ, полученный в локальной консоли устройств. Не используй реальные данные.'),field('Ключ доступа',credential),btn('Подключиться',run(async()=>{
   const key=credential.value;credential.value='';
   const remote=relayClient(location.origin,key),info=await remote.status();
   if(!confirm('Подключиться к тестовому хранилищу '+info.epoch+'? Пока данные не отправляются.'))return;
   cycle=createSyncCycle({local:indexedDbSyncAdapter(db),remote,journal:indexedDbReceiptJournal(db,{deviceId,epoch:info.epoch})});
   await session();status('Подключение подтверждено');
  }),'primary'));
 }
 async function session(){
  const restored=await cycle.restore();
  content.replaceChildren(p('Хранилище: '+(restored.pin?.epoch??'ещё не проверено')),p(restored.pending?'Незавершённая отправка требует проверки результата.':'Ревизия relay: '+(restored.pin?.revision??'не проверена')),field('Пароль архива',password),
   restored.pending?btn('Проверить отправку',run(async()=>{
    const pw=password.value;password.value='';const r=await cycle.recover(pw);
    await session();status('Результат: '+({ 'observed-commit':'Запись подтверждена','not-observed':'Запись не наблюдается','advanced-unknown':'Ревизия изменилась, результат неизвестен'}[r.status])+'. Нужен новый предпросмотр.');
   }),'primary'):btn('Предпросмотр синхронизации',run(async()=>{
    secret=password.value;password.value='';preview=await cycle.prepare(secret);renderPreview();status('Проверь изменения до отправки.');
   }),'primary'),
   btn('Отключиться',()=>{cycle=null;secret='';password.value='';login();status('Сеанс завершён. Ключ не отозван.')}));
 }
 function renderPreview(){
  const plan=preview,book=[],domain=[];
  const describe=r=>r.deleted?'Удалена · '+r.id:JSON.stringify(Object.fromEntries(Object.entries(r.value).filter(([k])=>k!=='text'&&k!=='cover')),null,2);
  const detail=(name,value)=>h('details',{},h('summary',{},name),h('pre',{class:'merge-details'},value));
  const selectVersion=()=>select([['','Выбери версию'],['local','Оставить локальную'],['incoming','Взять удалённую']],'');
  const apply=btn('Подтвердить синхронизацию',run(async()=>{
   if(!confirm('Применить выбранные версии и при необходимости отправить зашифрованный снимок всех поддерживаемых данных в этот тестовый relay?')){status('Синхронизация отменена.');return}
   const pw=secret;secret='';
   const result=await cycle.apply(plan.ticket,{confirm:true,password:pw,choices:book.map(({id,sel})=>({kind:'book',id,choice:sel.value})),domainChoices:Object.fromEntries(domain.map(({id,sel})=>[id,sel.value]))});
   preview=null;
   await session();
   status({published:'Снимок опубликован',unchanged:'Данные согласованы',uncertain:'Результат отправки неизвестен. Проверь отправку.', 'local-only':'Изменения сохранены локально. Нужен новый предпросмотр.', 'published-local-changed':'Снимок опубликован, но локальные данные изменились.'}[result.status]??'Нужен новый предпросмотр');
  }),'primary',plan.conflicts.length>0||plan.domainConflicts.length>0);
  const update=()=>{apply.disabled=[...book,...domain].some(x=>!x.sel.value)};
  const conflicts=plan.conflicts.map(c=>{
   const sel=selectVersion();book.push({id:c.local.id,sel});sel.addEventListener('change',update);
   return card(h('h3',{},c.local.value?.title??c.incoming.value?.title??c.local.id),detail('Локальная версия',describe(c.local)),detail('Удалённая версия',describe(c.incoming)),field('Версия',sel));
  });
  const domains=plan.domainConflicts.map(c=>{
   const sel=selectVersion();domain.push({id:c.id,sel});sel.addEventListener('change',update);
   return card(h('h3',{},c.label),detail('Локальная версия',JSON.stringify(c.local,null,2)),detail('Удалённая версия',JSON.stringify(c.incoming,null,2)),field('Версия',sel));
  });
  const names={add:'Добавление',update:'Изменение',delete:'Удаление',restore:'Восстановление',marker:'Отметка удаления'};
  content.replaceChildren(h('h3',{},'Предпросмотр синхронизации'),p('Удалённая ревизия: '+plan.remotePin.revision),p(plan.remoteEmpty?'Хранилище пусто. Первая отправка передаст все поддерживаемые данные.':'После объединения возможна отправка полного зашифрованного снимка.'),h('h3',{},'Изменения книг: '+plan.changes.length),...plan.changes.map(c=>card(h('h3',{},names[c.kind]),p(c.incoming.value?.title??c.local?.value?.title??c.id),detail('Версия',describe(c.incoming)))),h('h3',{},'Конфликты книг: '+conflicts.length),...conflicts,h('h3',{},'Новые сеансы: '+plan.addedSessions.length),...plan.addedSessions.map(r=>p(r.title+' · '+r.words+' слов')),h('h3',{},'Новые данные исследований и настроек'),...Object.entries(plan.domainAdded).map(([k,n])=>p(k+': '+n)),h('h3',{},'Конфликты исследований и настроек: '+domains.length),...domains,apply,btn('Отменить предпросмотр',run(async()=>{cycle.cancel();secret='';preview=null;await session();status('Синхронизация отменена.')})));
 }
 login();showModal(h('h2',{},'Сетевая синхронизация · тест'),p('Ручной режим. Ключ и пароль не записываются в хранилище.'),content,msg);
}
