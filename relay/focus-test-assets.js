// Fixed allowlist for a synthetic, isolated same-origin FOCUS test build.
import {readFileSync,readdirSync} from 'node:fs';
const root=new URL('../',import.meta.url);
const modules=['app.js','core.js','book-import.js','pdf-import.js','coach.js','lab-backup.js','storage.js','backup-limits.js','encrypted-backup.js','portable-merge.js','sync-records.js','book-ledger.js','reading-exchange.js','full-exchange.js','relay/client.js','relay/contract.js','relay/sync-cycle.js','relay/receipt-journal.js','relay/focus-ui.js'];
const mime={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',mjs:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',svg:'image/svg+xml',png:'image/png',bcmap:'application/octet-stream'};
const replace=(s,a,b)=>{if(s.split(a).length!==2)throw Error('Test build anchor changed: '+a.slice(0,60));return s.replace(a,b)};
export function focusTestAssets(){
 const files=['index.html','style.css','icon.svg','icon-192.png','icon-512.png','vendor/pdfjs/pdf.min.mjs','vendor/pdfjs/pdf.worker.min.mjs',...modules,...readdirSync(new URL('vendor/pdfjs/cmaps/',root)).filter(n=>/^[A-Za-z0-9_-]+\.bcmap$/.test(n)).map(n=>'vendor/pdfjs/cmaps/'+n)];
 const assets=new Map();
 for(const name of files){
  let bytes=readFileSync(new URL(name,root));
  if(name==='index.html'){
   let s=bytes.toString();
   s=replace(s,'WEB / β04e','TEST / β06b');
   s=replace(s,'Личные данные остаются в браузере','Тестовый контур · только синтетические данные');
   s=replace(s,'<link rel="manifest" href="./manifest.webmanifest">','');
   bytes=Buffer.from(s);
  }
  if(name==='app.js'){
   let s=bytes.toString();
   s="import {openNetworkTestDialog} from './relay/focus-ui.js';\nlet networkFrozen=false;\n"+s;
   s=replace(s,"function save(options={}){","function save(options={}){\n if(networkFrozen)return Promise.reject(Error('Сетевой тест блокирует локальную запись'));");
   s=replace(s,"async function go(where){if(readOnly||!db)return;","async function go(where){if(networkFrozen||readOnly||!db)return;");
   s=replace(s,"bookLedgerCard(),card(h('h2',{},'Словарь')","bookLedgerCard(),card(h('h2',{},'Сетевая синхронизация · тест'),p('Только синтетические данные. Передача зашифрованного снимка требует явного подтверждения.'),btn('Открыть сетевой тест',networkTest,'primary',!bookLedgerEnabled)),card(h('h2',{},'Словарь')");
   const anchor="const dkey=t=>'task:'+t.id;";
   s=replace(s,anchor,readFileSync(new URL('./focus-test-hook.js',import.meta.url),'utf8')+'\n'+anchor);
   s=replace(s,"if('serviceWorker'in navigator&&location.protocol!=='file:')navigator.serviceWorker.register('./sw.js').catch(e=>{console.warn(e);notice('Офлайн-кэш недоступен. Чтение работает онлайн.')});","// Test mount deliberately does not install a service worker.");
   bytes=Buffer.from(s);
  }
  assets.set('/focus-web/'+name,{bytes,type:mime[name.split('.').at(-1)]});
 }
 assets.set('/focus-web/',assets.get('/focus-web/index.html'));
 return assets;
}
