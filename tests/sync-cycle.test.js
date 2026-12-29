import test from 'node:test';
import assert from 'node:assert/strict';
import {startReferenceRelay} from '../relay/reference.js';
import {relayClient} from '../relay/client.js';
import {createSyncCycle} from '../relay/sync-cycle.js';
import {createBookLedger,advanceBookLedger} from '../book-ledger.js';
import {planFullExchange,projectFullExchange} from '../full-exchange.js';
import {decryptFullExchange,encryptFullExchange} from '../encrypted-backup.js';
const password='synthetic cycle passphrase';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const p={wpm:350,font:19,strength:100,theme:'dark',rest:true,pageSize:100};
const book={id:'shared',title:'Shared',text:'One two three.',words:3,pos:0,mode:'Immersion',notes:'',bookmarks:[]};
const initial=(books=[])=>({books,history:[],tasks:[],drafts:{},results:[],coachMeta:{},packageMap:{},dictionary:[],profiles:{classic:{...p},fiction:{...p},study:{...p}},profile:'classic'});
function adapter(n,books=[]){
 let s={value:initial(books),revision:1,bookLedger:createBookLedger(books,1,id(n))};
 return {read:async()=>structuredClone(s),apply:async(expected,value,incoming,choices,domainChoices)=>{
  assert.equal(expected,s.revision);const result=planFullExchange(s.bookLedger,s.value,s.revision,incoming).resolve(choices,domainChoices);
  assert.deepEqual(result.state,value);s={value,revision:expected+1,bookLedger:result.ledger};return s.revision;
 },edit:fn=>{const value=structuredClone(s.value);fn(value);const bookLedger=advanceBookLedger(s.bookLedger,s.value.books,value.books,s.revision);s={value,revision:s.revision+1,bookLedger}}};
}
const withRelay=async fn=>{const relay=await startReferenceRelay();try{const a=relayClient(relay.url,relay.owner.token),enrollment=await relayClient(relay.url,(await a.invite()).invitation).enroll(),b=relayClient(relay.url,enrollment.token);return await fn(a,b)}finally{await relay.close()}};
const accept=(cycle,preview,extra={})=>cycle.apply(preview.ticket,{confirm:true,password,...extra});
test('reviewed cycle: initial publication, second client import, concurrent conflict and convergence',async()=>withRelay(async(a,b)=>{
 const la=adapter(1,[book]),lb=adapter(2),A=createSyncCycle({local:la,remote:a}),B=createSyncCycle({local:lb,remote:b});
 const first=await A.prepare(password);
 assert.equal(first.remoteEmpty,true);await assert.rejects(A.apply(first.ticket,{password}),/Explicit/);
 assert.equal((await accept(A,first)).status,'published');await assert.rejects(accept(A,first),/Explicit/);
 const second=await B.prepare(password);assert.equal(second.changes.length,1);
 const received=await accept(B,second);assert.equal(received.status,'unchanged');assert.equal(received.localApplied,true);assert.equal((await lb.read()).value.books[0].id,book.id);assert.equal((await b.read()).pin.revision,1);
 la.edit(s=>s.books[0].notes='A');lb.edit(s=>s.books[0].notes='B');
 assert.equal((await accept(A,await A.prepare(password))).status,'published');
 const conflict=await B.prepare(password);assert.equal(conflict.conflicts.length,1);
 // Changes to the visible preview cannot mutate the stored candidate.
 conflict.conflicts[0].incoming.value.notes='tampered preview';
 const resolved=await accept(B,conflict,{choices:[{kind:'book',id:book.id,choice:'incoming'}]});
 assert.equal(resolved.status,'published');assert.equal((await lb.read()).value.books[0].notes,'A');
 const remote=await b.read();assert.equal((await decryptFullExchange(remote.bytes,password)).reading.books.records[0].value.notes,'A');
 assert.equal((await accept(A,await A.prepare(password))).status,'unchanged');assert.equal((await a.read()).pin.revision,3);
}));
test('stale local/remote reviews and cancellation cannot publish',async()=>withRelay(async(a,b)=>{
 const la=adapter(1,[book]),A=createSyncCycle({local:la,remote:a});
 const p=await A.prepare(password);A.cancel();await assert.rejects(accept(A,p),/Explicit/);
 const localStale=await A.prepare(password);la.edit(s=>s.books[0].notes='new');await assert.rejects(accept(A,localStale),/Local review is stale/);
 assert.equal((await a.read()).pin.revision,0);
 const remoteStale=await A.prepare(password),lb=adapter(2),B=createSyncCycle({local:lb,remote:b});
 assert.equal((await accept(B,await B.prepare(password))).status,'published');
 const before=await la.read();await assert.rejects(accept(A,remoteStale),/Remote review is stale/);
 assert.deepEqual(await la.read(),before);assert.equal((await a.read()).pin.revision,1);
}));
test('lost acknowledgment after commit blocks publication until exact digest readback',async()=>withRelay(async(a)=>{
 const local=adapter(1,[book]);let writes=0;
 const remote={read:p=>a.read(p),write:async(p,bytes)=>{writes++;await a.write(p,bytes);throw Error('simulated lost response')}};
 const A=createSyncCycle({local,remote});
 const result=await accept(A,await A.prepare(password));assert.equal(result.status,'uncertain');assert.equal(writes,1);
 const pending=A.inspect().pending;assert.ok(pending);await assert.rejects(A.prepare(password),/Resolve uncertain/);
 await assert.rejects(A.recover('incorrect passphrase only'));assert.ok(A.inspect().pending);
 const recovered=await A.recover(password);assert.equal(recovered.status,'observed-commit');assert.equal(recovered.pin.digest,pending.digest);
 assert.equal(A.inspect().pending,null);assert.equal((await accept(A,await A.prepare(password))).status,'unchanged');assert.equal(writes,1);
}));
test('failed write not observed: fresh explicit review required; no retry on readback',async()=>withRelay(async(a)=>{
 const local=adapter(1,[book]);let writes=0;
 const remote={read:p=>a.read(p),write:async(p,bytes)=>{if(++writes===1)throw Error('simulated connection failure');return a.write(p,bytes)}};
 const A=createSyncCycle({local,remote}),preview=await A.prepare(password);
 assert.equal((await accept(A,preview)).status,'uncertain');assert.equal((await A.recover(password)).status,'not-observed');assert.equal(writes,1);
 await assert.rejects(accept(A,preview),/Explicit/);assert.equal((await accept(A,await A.prepare(password))).status,'published');assert.equal(writes,2);
}));
test('CAS race after local apply is uncertain; remote readback requires new review, local import remains',async()=>withRelay(async(a,b)=>{
 const lb=adapter(2,[book]),B=createSyncCycle({local:lb,remote:b});await accept(B,await B.prepare(password));
 const la=adapter(1),race={read:p=>a.read(p),write:async(p,bytes)=>{const s=await lb.read();const next=projectFullExchange(s.bookLedger,s.value,s.revision);await b.write(p,await encryptFullExchange(next,password));return a.write(p,bytes)}};
 // Local-only settings force a publication after importing the remote book.
 la.edit(s=>s.dictionary.push({term:'Word',label:'Word',definition:'Definition'}));
 const A=createSyncCycle({local:la,remote:race});const result=await accept(A,await A.prepare(password));
 assert.equal(result.status,'uncertain');assert.equal(result.localApplied,true);assert.equal((await la.read()).value.books.length,1);
 assert.equal((await A.recover(password)).status,'advanced-unknown');assert.equal((await a.read()).pin.revision,2);
}));
test('concurrent local edit during publication is not reported as synchronized',async()=>withRelay(async(a)=>{
 const local=adapter(1,[book]);const remote={read:p=>a.read(p),write:async(p,bytes)=>{local.edit(s=>s.books[0].notes='edited during upload');return a.write(p,bytes)}};
 const A=createSyncCycle({local,remote}),result=await accept(A,await A.prepare(password));
 assert.equal(result.status,'published-local-changed');assert.equal(result.requiresReview,true);assert.equal((await local.read()).value.books[0].notes,'edited during upload');
 assert.equal((await decryptFullExchange((await a.read()).bytes,password)).reading.books.records[0].value.notes,'');
}));

import {emptyReceipt,nextReceipt} from '../relay/receipt-journal.js';
function memoryJournal(binding){
 let value=emptyReceipt(binding),tail=Promise.resolve(),failure=null;
 return {
  binding,read:async()=>structuredClone(value),
  exclusive:fn=>{const task=tail.then(fn);tail=task.catch(()=>{});return task},
  commit:async(expected,pin,pending)=>{
   assert.deepEqual(expected,value);
   if(failure?.(pin,pending)){failure=null;throw Error('simulated receipt persistence failure')}
   value=nextReceipt(value,binding,pin,pending);return structuredClone(value);
  },
  fail:fn=>{failure=fn}
 };
}
test('durable intent precedes PUT; lost response recovered by a new coordinator without retry',async()=>withRelay(async(a)=>{
 const local=adapter(1,[book]),epoch=(await a.read()).pin.epoch,journal=memoryJournal({deviceId:id(1),epoch});let writes=0;
 const remote={read:p=>a.read(p),write:async(p,bytes)=>{writes++;assert.ok((await journal.read()).pending);await a.write(p,bytes);throw Error('lost response')}};
 const first=createSyncCycle({local,remote,journal});
 assert.equal((await accept(first,await first.prepare(password))).status,'uncertain');
 const next=createSyncCycle({local,remote,journal});assert.ok((await next.restore()).pending);
 await assert.rejects(next.prepare(password),/Resolve uncertain/);
 assert.equal((await next.recover(password)).status,'observed-commit');
 assert.equal((await accept(next,await next.prepare(password))).status,'unchanged');assert.equal(writes,1);
}));
test('journal persistence failure prevents PUT; failed final receipt leaves recoverable intent',async()=>withRelay(async(a)=>{
 const local=adapter(1,[book]),journal=memoryJournal({deviceId:id(1),epoch:(await a.read()).pin.epoch});let writes=0;
 const remote={read:p=>a.read(p),write:async(p,bytes)=>{writes++;return a.write(p,bytes)}};
 const A=createSyncCycle({local,remote,journal}),p=await A.prepare(password);
 journal.fail((pin,pending)=>!!pending);
 await assert.rejects(accept(A,p),/persistence failure/);assert.equal(writes,0);assert.equal((await journal.read()).pending,null);
 const p2=await A.prepare(password);journal.fail((pin,pending)=>pin.revision===1&&!pending);
 assert.equal((await accept(A,p2)).status,'uncertain');assert.equal(writes,1);assert.ok((await journal.read()).pending);
 const B=createSyncCycle({local,remote,journal});assert.equal((await B.recover(password)).status,'observed-commit');assert.equal(writes,1);
}));
test('another instance invalidates reviewed generation even with unchanged remote revision',async()=>withRelay(async(a)=>{
 const local=adapter(1,[book]),journal=memoryJournal({deviceId:id(1),epoch:(await a.read()).pin.epoch});
 const A=createSyncCycle({local,remote:a,journal}),B=createSyncCycle({local,remote:a,journal}),p=await A.prepare(password);
 await B.prepare(password);await assert.rejects(accept(A,p),/Receipt review is stale/);assert.equal((await a.read()).pin.revision,0);
}));
