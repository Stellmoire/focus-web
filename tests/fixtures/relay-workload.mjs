// Synthetic bounded workload against an already-running local TLS fixture.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import {relayClient} from '../../relay/client.js';
import {createBookLedger} from '../../book-ledger.js';
import {projectFullExchange} from '../../full-exchange.js';
import {encryptFullExchange,decryptFullExchange} from '../../encrypted-backup.js';

const [url,receipt]=process.argv.slice(2);
assert.match(url,/^https:\/\/127\.0\.0\.1:\d+$/);
const owner=JSON.parse(readFileSync(receipt,'utf8')),a=relayClient(url,owner.token);
const profile={wpm:350,font:19,strength:100,theme:'dark',rest:true,pageSize:100};
const books=Array.from({length:4},(_,i)=>({id:'synthetic-'+i,title:'Synthetic '+i,text:'word '.repeat(200000).trim(),words:200000,pos:0,mode:'Immersion',notes:'',bookmarks:[]}));
const state={books,history:[],tasks:[],drafts:{},results:[],coachMeta:{},packageMap:{},dictionary:[],profiles:{classic:{...profile},fiction:{...profile},study:{...profile}},profile:'classic'};
const pw='synthetic bounded workload passphrase',ledger=createBookLedger(books,1,crypto.randomUUID());
let start=performance.now();
const bytes=await encryptFullExchange(projectFullExchange(ledger,state,1),pw);
const encodeMs=performance.now()-start;
let pin=(await a.read()).pin;
const writes=[],reads=[];
for(let i=0;i<4;i++){
 start=performance.now();pin=await a.write(pin,bytes);writes.push(performance.now()-start);
 for(let j=0;j<2;j++){
  start=performance.now();const got=await a.read(pin);reads.push(performance.now()-start);
  assert.deepEqual(got.pin,pin);assert.deepEqual(got.bytes,bytes);
 }
}
start=performance.now();const decoded=await decryptFullExchange((await a.read(pin)).bytes,pw);const decodeReadMs=performance.now()-start;
assert.equal(decoded.reading.books.records.length,4);
assert.ok(decoded.reading.books.records.every(r=>r.value.words===200000));
const metric=a=>({medianMs:Math.round([...a].sort((a,b)=>a-b)[Math.floor(a.length/2)]),maxMs:Math.round(Math.max(...a))});
console.log(JSON.stringify({bytes:bytes.length,books:4,writes:writes.length,reads:reads.length,encodeMs:Math.round(encodeMs),decodeReadMs:Math.round(decodeReadMs),write:metric(writes),read:metric(reads),clientPeakRssKiB:process.resourceUsage().maxRSS,revision:pin.revision,digest:pin.digest}));
