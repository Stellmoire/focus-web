import test from 'node:test';
import assert from 'node:assert/strict';
import {createBookLedger,projectBookRecords} from '../book-ledger.js';
import {projectReadingExchange,planReadingExchange,validateReadingExchange} from '../reading-exchange.js';
import {encryptReadingExchange,decryptReadingExchange,encryptBookExchange,decryptBookExchange,decryptAnySync,parseAnySyncHeader} from '../encrypted-backup.js';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const A=id(1),B=id(2);
const row=n=>({sessionId:id(n),title:'Book',mode:'Focus',totalWords:100,words:100,active:20000,wall:21000,pauses:1,rewinds:0,rests:0,initialWpm:300,finalWpm:300,speedChanged:false,actualWpm:300,date:1000+n});
const packet=history=>projectReadingExchange(createBookLedger([],1,A),[],history,1);
test('UUID session exchange preserves independent records and legacy local history; replay adds nothing',()=>{
 const local=[{title:'legacy',words:3},row(10)],remote=packet([row(10),row(11),{title:'legacy remote'}]);
 assert.equal(remote.sessions.length,2);
 const ledger=createBookLedger([],1,B),plan=planReadingExchange(ledger,[],local,1,remote);
 assert.deepEqual(plan.addedSessions,[row(11)]);
 const next=plan.resolve([]);assert.deepEqual(next.history,[...local,row(11)]);assert.equal(next.ledger.deviceId,B);
 const again=planReadingExchange(next.ledger,[],next.history,2,remote);assert.equal(again.addedSessions.length,0);assert.deepEqual(again.resolve([]).history,next.history);
});
test('same UUID with divergent content, duplicate or invalid sessions reject',()=>{
 const ledger=createBookLedger([],1,B);
 assert.throws(()=>planReadingExchange(ledger,[],[row(10)],1,packet([{...row(10),words:99}])),/Конфликт неизменяемого сеанса/);
 assert.throws(()=>packet([row(10),row(10)]),/повторный ID/);
 assert.throws(()=>packet([{...row(10),pos:1}]),/Некорректная запись/);
 assert.throws(()=>packet([{...row(10),wall:1}]),/Некорректный сеанс/);
 assert.throws(()=>validateReadingExchange({...packet([]),sessions:[{title:'legacy'}]}),/Некорректная запись/);
});
test('history limits reject union without eviction or mutation',()=>{
 const local=Array.from({length:500},(_,i)=>row(100+i)),ledger=createBookLedger([],1,B);
 assert.throws(()=>planReadingExchange(ledger,[],local,1,packet([row(10)])),/превышает 500/);
 assert.equal(local.length,500);
 assert.throws(()=>packet([...local,row(10)]),/история/);
});
test('encrypted v2 is authenticated and v1 remains readable; formats cannot be relabeled',async()=>{
 const p='test passphrase only',v2=packet([row(10)]),v1=projectBookRecords(createBookLedger([],1,A),[],1);
 const a=await encryptReadingExchange(v2,p),b=await encryptBookExchange(v1,p);
 assert.equal(Buffer.from(a.slice(0,8)).toString(),'FOCUSSY2');
 assert.deepEqual(await decryptAnySync(a,p),v2);assert.deepEqual(await decryptAnySync(b,p),v1);
 assert.ok(parseAnySyncHeader(a));assert.ok(parseAnySyncHeader(b));
 await assert.rejects(decryptBookExchange(a,p),/формат/);
 await assert.rejects(decryptReadingExchange(a,'wrong test passphrase'),/Неверный пароль/);
 const bad=a.slice();bad.set(new TextEncoder().encode('FOCUSSY1'));
 await assert.rejects(decryptAnySync(bad,p),/повреждён/);
});
