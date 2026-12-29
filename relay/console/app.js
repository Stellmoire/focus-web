// Isolated device-management UI. No library, snapshot upload or durable credentials.
const $=id=>document.getElementById(id);
const isToken=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const isId=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const check=(x,m)=>{if(!x)throw Error(m)};
let credential=null,busy=false,controller=null,generation=0,inviteTimer=null;
const status=s=>{$('status').textContent=s};
function wipe(id){$(id).value='';$(id).type='password'}
function clearInvite(){clearTimeout(inviteTimer);inviteTimer=null;wipe('invite-code');$('expiry').textContent='';$('invitation').hidden=true;$('show-invite').textContent='Показать код'}
function clearReceipt(){wipe('issued');$('receipt').hidden=true;$('reveal').textContent='Показать ключ'}
function disconnect(message='Сеанс завершён. Серверный ключ не отозван.'){
 generation++;controller?.abort();credential=null;wipe('credential');clearInvite();clearReceipt();
 $('owner').hidden=true;$('session').hidden=true;$('login').hidden=false;$('identity').textContent='';$('remote').textContent='';$('devices').replaceChildren();status(message);
}
class HttpError extends Error{constructor(status){super('HTTP '+status);this.status=status}}
async function request(path,token,{method='GET',expected=200}={}){
 check(isToken(token),'Неверный формат ключа');
 const res=await fetch(path,{method,headers:{authorization:'Bearer '+token},cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])});
 if(res.status!==expected){await res.body?.cancel();throw new HttpError(res.status)}
 if(expected===204)return null;
 try{
  check(res.headers.get('content-type')==='application/json','Некорректный ответ');
  const raw=res.headers.get('content-length');check(raw&&/^[1-9][0-9]{0,4}$/.test(raw)&&Number(raw)<=16384,'Некорректная длина ответа');
  const bytes=new Uint8Array(Number(raw)),reader=res.body.getReader();let n=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;check(n+value.length<=bytes.length,'Слишком большой ответ');bytes.set(value,n);n+=value.length}check(n===bytes.length,'Неполный ответ')}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 }catch(e){if(res.body&&!res.body.locked)await res.body.cancel().catch(()=>{});throw e}
}
function validStatus(x){
 check(x&&isId(x.deviceId)&&['owner','device'].includes(x.role)&&isId(x.epoch)&&Number.isSafeInteger(x.revision)&&x.revision>=0,'Некорректный статус');return x;
}
function renderDevices(rows,own){
 check(Array.isArray(rows)&&rows.length<=32&&rows.every(d=>isId(d.id)&&['owner','device'].includes(d.role))&&new Set(rows.map(d=>d.id)).size===rows.length&&rows.filter(d=>d.role==='owner').length===1&&rows.some(d=>d.id===own&&d.role==='owner'),'Некорректный список устройств');
 const nodes=rows.map(d=>{
  const row=document.createElement('div');row.className='device';
  const label=document.createElement('div'),title=document.createElement('strong'),meta=document.createElement('p');
  title.textContent=d.role==='owner'?'Владелец · это подключение':'Устройство';meta.textContent=d.id;label.append(title,meta);row.append(label);
  if(d.role==='device'){const b=document.createElement('button');b.className='secondary';b.textContent='Отозвать доступ';b.dataset.device=d.id;
   b.addEventListener('click',()=>{if(confirm('Отозвать доступ устройства '+d.id+'? Уже скачанные копии не будут удалены.'))run(async active=>{await request('/v1/devices/'+d.id,credential,{method:'DELETE',expected:204});if(active())await refresh(active,'Доступ отозван')})});row.append(b)}
  return row;
 });
 $('devices').replaceChildren(...nodes);
}
async function refresh(active,message='Доступ подтверждён'){
 const s=validStatus(await request('/v1/status',credential));
 if(!active())return;
 $('identity').textContent=(s.role==='owner'?'Владелец':'Устройство')+' · '+s.deviceId;
 $('remote').textContent='Ревизия хранилища: '+s.revision;
 $('owner').hidden=s.role!=='owner';$('login').hidden=true;$('session').hidden=false;
 if(s.role==='owner'){
  const list=await request('/v1/devices',credential);if(!active())return;renderDevices(list.devices,s.deviceId);
 }else{clearInvite();$('devices').replaceChildren()}
 status(message);
}
function controls(){for(const b of document.querySelectorAll('button'))b.disabled=busy&&b.id!=='disconnect'}
async function run(fn){
 if(busy)return;busy=true;controls();const g=++generation;controller=new AbortController();const active=()=>g===generation;
 try{await fn(active)}
 catch(e){if(active()){
  if(e.status===401){disconnect('Ключ недействителен, истёк или отозван.')}
  else status(e.status===403?'Недостаточно прав.':e.status?'Операция отклонена (HTTP '+e.status+').':'Не удалось подтвердить операцию. Проверь подключение. Не повторяй изменяющие операции вслепую.');
 }}
 finally{busy=false;controller=null;controls()}
}
$('connect').addEventListener('click',()=>run(async active=>{
 const key=$('credential').value;wipe('credential');if(!isToken(key)){status('Нужны 64 строчных шестнадцатеричных символа.');return}
 credential=key;await refresh(active);
 if(active()&&$('login').hidden===false)credential=null;
}));
$('enroll').addEventListener('click',()=>run(async active=>{
 const key=$('credential').value;wipe('credential');if(!isToken(key)){status('Некорректное приглашение.');return}
 const data=await request('/v1/enroll',key,{method:'POST',expected:201});check(isId(data.deviceId)&&isToken(data.token),'Некорректный ответ');
 if(!active())return;credential=data.token;$('issued').value=data.token;$('receipt').hidden=false;await refresh(active,'Устройство подключено');
}));
$('refresh').addEventListener('click',()=>run(active=>refresh(active)));
$('disconnect').addEventListener('click',()=>disconnect());
$('invite').addEventListener('click',()=>run(async active=>{
 clearInvite();const data=await request('/v1/invites',credential,{method:'POST',expected:201});check(isToken(data.invitation)&&Number.isSafeInteger(data.expiresAt)&&data.expiresAt>0,'Некорректное приглашение');
 if(!active())return;$('invite-code').value=data.invitation;$('expiry').textContent='Действует до '+new Date(data.expiresAt).toLocaleTimeString('ru-RU');$('invitation').hidden=false;inviteTimer=setTimeout(clearInvite,Math.max(0,Math.min(300000,data.expiresAt-Date.now())));status('Приглашение создано.');
}));
$('reveal').addEventListener('click',()=>{$('issued').type=$('issued').type==='password'?'text':'password';$('reveal').textContent=$('issued').type==='password'?'Показать ключ':'Скрыть ключ'});
$('show-invite').addEventListener('click',()=>{$('invite-code').type=$('invite-code').type==='password'?'text':'password';$('show-invite').textContent=$('invite-code').type==='password'?'Показать код':'Спрятать код'});
$('hide-receipt').addEventListener('click',clearReceipt);$('hide-invite').addEventListener('click',clearInvite);
addEventListener('pagehide',()=>disconnect('Сеанс завершён.'));
