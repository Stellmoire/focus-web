import test from 'node:test';
import assert from 'node:assert/strict';
import {createBookLedger,advanceBookLedger,validateBookLedger,projectBookRecords} from '../book-ledger.js';
import {reconcileSnapshots} from '../sync-records.js';
const device='00000000-0000-4000-8000-000000000001';
const book=(id,extra={})=>({id,title:'Книга '+id,text:'Текст',pos:0,notes:'',...extra});
const a=book('a'),b=book('b');
const entry=(ledger,id)=>ledger.entries.find(e=>e.id===id);
test('explicit enrollment seeds stable clocks without copying book contents',()=>{
 const ledger=createBookLedger([a,b],5,device);
 assert.equal(ledger.revision,5);assert.equal(entry(ledger,'a').clock[device],1);
 assert.equal(JSON.stringify(ledger).includes(a.text),false);
 assert.deepEqual(validateBookLedger(ledger,[a,b],5),ledger);
 assert.throws(()=>createBookLedger([a,a],5,device),/повторный ID/);
});
test('unrelated save advances revision only; book edit and addition advance individual clocks',()=>{
 const old=createBookLedger([a],1,device),unchanged=advanceBookLedger(old,[a],[{...a}],1);
 assert.equal(unchanged.revision,2);assert.equal(entry(unchanged,'a').clock[device],1);
 const changed={...a,pos:1,notes:'Заметка'};
 const next=advanceBookLedger(unchanged,[a],[changed,b],2);
 assert.equal(entry(next,'a').clock[device],2);assert.equal(entry(next,'b').clock[device],1);
 assert.equal(entry(old,'a').clock[device],1);
 assert.throws(()=>advanceBookLedger(old,[a],[{...a,text:'другой'}],1),/Разный текст/);
});
test('only explicit removal creates tombstone; stale archive cannot restore it',()=>{
 const old=createBookLedger([a,b],2,device);
 assert.throws(()=>advanceBookLedger(old,[a,b],[b],2),/подтверждения/);
 assert.throws(()=>advanceBookLedger(old,[a,b],[b],2,{deleteBookId:'b'}),/подтверждения/);
 const dead=advanceBookLedger(old,[a,b],[b],2,{deleteBookId:'a'});
 assert.equal(entry(dead,'a').deleted,true);assert.equal(entry(dead,'a').clock[device],2);
 assert.throws(()=>advanceBookLedger(dead,[b],[a,b],3),/удалённую книгу/);
 const restored=advanceBookLedger(dead,[b],[a,b],3,{replaceLibrary:true});
 assert.equal(entry(restored,'a').deleted,false);assert.equal(entry(restored,'a').clock[device],3);
});
test('projected committed snapshot suppresses replay of stale book',()=>{
 const old=createBookLedger([a,b],1,device),next=advanceBookLedger(old,[a,b],[b],1,{deleteBookId:'a'});
 const stale=projectBookRecords(old,[a,b],1),current=projectBookRecords(next,[b],2);
 assert.equal(current.records.find(r=>r.id==='a').value,null);
 assert.deepEqual(reconcileSnapshots(current,stale).snapshot,current);
});
test('mismatched revision, identity, clock and state fail closed',()=>{
 const ledger=createBookLedger([a],2,device);
 assert.throws(()=>validateBookLedger(ledger,[a],3),/ревизии/);
 assert.throws(()=>validateBookLedger(ledger,[],2),/не соответствует/);
 assert.throws(()=>validateBookLedger({...ledger,entries:[]},[a],2),/отсутствует/);
 assert.throws(()=>validateBookLedger({...ledger,entries:[{...entry(ledger,'a'),clock:{}}]},[a],2));
 assert.throws(()=>validateBookLedger({...ledger,entries:[{...entry(ledger,'a'),value:a}]},[a],2),/Некорректная запись/);
});

import {planBookExchange,validateBookExchange} from '../book-ledger.js';
import {encryptBookExchange,decryptBookExchange,encryptBackup,decryptBackup,parseSyncHeader} from '../encrypted-backup.js';
const peer='00000000-0000-4000-8000-000000000002';
const completeBook={id:'shared',title:'Shared',text:'One two three.',words:3,pos:0,mode:'Immersion',notes:'',bookmarks:[]};
test('two ledgers exchange, edit and delete with preserved causal versions',()=>{
 const A=createBookLedger([completeBook],1,device),B=createBookLedger([],1,peer);
 const packet=projectBookRecords(A,[completeBook],1);
 const received=planBookExchange(B,[],1,packet).resolve([]);
 assert.equal(received.ledger.deviceId,peer);
 assert.deepEqual(received.ledger.entries[0].clock,{[device]:1});
 const edited={...completeBook,notes:'remote'};
 const editedLedger=advanceBookLedger(received.ledger,[completeBook],[edited],2);
 const remote=projectBookRecords(editedLedger,[edited],3);
 const updated=planBookExchange(A,[completeBook],1,remote).resolve([]);
 assert.equal(updated.books[0].notes,'remote');
 const deleted=advanceBookLedger(updated.ledger,[edited],[],2,{deleteBookId:'shared'});
 const tomb=projectBookRecords(deleted,[],3);
 const merged=planBookExchange(editedLedger,[edited],3,tomb).resolve([]);
 assert.equal(merged.books.length,0);assert.equal(merged.ledger.entries[0].deleted,true);
 assert.equal(planBookExchange(merged.ledger,[],4,packet).changes.length,0);
 assert.equal(planBookExchange(merged.ledger,[],4,remote).conflicts.length,0);
});
test('concurrent deletion and edit require explicit choices; merged version suppresses old branches',()=>{
 const A=createBookLedger([completeBook],1,device),B=createBookLedger([],1,peer);
 const base=planBookExchange(B,[],1,projectBookRecords(A,[completeBook],1)).resolve([]);
 const edited={...completeBook,notes:'peer'};
 const edit=advanceBookLedger(base.ledger,[completeBook],[edited],2);
 const deleted=advanceBookLedger(A,[completeBook],[],1,{deleteBookId:'shared'});
 const packet=projectBookRecords(edit,[edited],3);
 const p=planBookExchange(deleted,[],2,packet);
 assert.equal(p.conflicts.length,1);assert.throws(()=>p.resolve([]),/каждый конфликт/);
 const resolved=p.resolve([{kind:'book',id:'shared',choice:'local'}]);
 assert.equal(resolved.ledger.entries[0].deleted,true);
 assert.equal(planBookExchange(resolved.ledger,[],3,packet).changes.length,0);
 const restored=p.resolve([{kind:'book',id:'shared',choice:'incoming'}]);assert.equal(restored.books[0].notes,'peer');
});
test('exchange rejects forged future local clock, invalid identity and malformed book',()=>{
 const A=createBookLedger([completeBook],1,device);
 const packet=projectBookRecords(A,[completeBook],1);
 const mutate=fn=>{const x=structuredClone(packet);fn(x.records[0]);return x};
 assert.throws(()=>planBookExchange(A,[completeBook],1,mutate(r=>r.clock[device]=2)),/неизвестную локальную версию/);
 assert.throws(()=>validateBookExchange(mutate(r=>r.value.id='other')),/ID/);
 assert.throws(()=>validateBookExchange(mutate(r=>r.value.pos=999)),/позиция/);
 assert.throws(()=>validateBookExchange(mutate(r=>r.kind='task')),/только книги/);
 assert.throws(()=>planBookExchange(A,[completeBook],1,mutate(r=>{r.clock[peer]=1;r.value.text='New two three.'})),/Разный текст/);
});
test('encrypted book exchange authenticates independent envelope and rejects other format',async()=>{
 const A=createBookLedger([completeBook],1,device),packet=projectBookRecords(A,[completeBook],1),password='synthetic exchange only';
 const encoded=await encryptBookExchange(packet,password);
 assert.equal(Buffer.from(encoded.slice(0,8)).toString(),'FOCUSSY1');
 assert.deepEqual(await decryptBookExchange(encoded,password),packet);
 await assert.rejects(decryptBackup(encoded,password),/формат/);
 await assert.rejects(decryptBookExchange(encoded,'wrong password only'),/Неверный пароль/);
 const bad=encoded.slice();bad[bad.length-1]^=1;await assert.rejects(decryptBookExchange(bad,password),/повреждён/);
 const changed=encoded.slice();changed.set(new TextEncoder().encode('FOCUSENC'));await assert.rejects(decryptBackup(changed,password),/повреждён/);
});
