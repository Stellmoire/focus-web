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
