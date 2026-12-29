import test from 'node:test';
import assert from 'node:assert/strict';
import {createRecord,updateRecord,deleteRecord,restoreRecord,reconcileRecord,resolveConflict,compareClocks,validateSnapshot,reconcileSnapshots,resolveSnapshots,validateRecord} from '../sync-records.js';
const device=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const A=device(1),B=device(2),C=device(3),id='book-1';
const first=()=>createRecord('book',id,A,{pos:0,notes:''});
const snapshot=(...records)=>({format:'focus-sync-records',version:1,records});
test('causal updates converge, replay of an old record is ignored',()=>{
 const original=first(),next=updateRecord(original,B,{pos:10,notes:''});
 assert.equal(compareClocks(next.clock,original.clock),'after');
 assert.equal(reconcileRecord(original,next).status,'incoming');
 assert.deepEqual(reconcileRecord(next,original),{status:'local',record:next});
 assert.deepEqual(reconcileRecord(next,next),{status:'unchanged',record:next});
 assert.equal(original.value.pos,0);
});
test('concurrent changes require an explicit choice and resolution dominates both',()=>{
 const origin=first(),left=updateRecord(origin,A,{pos:4,notes:'left'}),right=updateRecord(origin,B,{pos:9,notes:'right'});
 assert.equal(reconcileRecord(left,right).status,'conflict');
 assert.throws(()=>resolveConflict(left,right,'newest',C),/выбор/);
 const resolved=resolveConflict(left,right,'incoming',C);
 assert.deepEqual(resolved.value,right.value);assert.deepEqual(resolved.clock,{[A]:2,[B]:1,[C]:1});
 assert.equal(reconcileRecord(resolved,left).status,'local');assert.equal(reconcileRecord(resolved,right).status,'local');
 assert.equal(left.value.pos,4);
});
test('tombstones cannot be resurrected by stale records; explicit restore advances clock',()=>{
 const origin=first(),dead=deleteRecord(origin,B);
 assert.equal(dead.deleted,true);assert.equal(dead.value,null);
 assert.deepEqual(reconcileRecord(dead,origin),{status:'local',record:dead});
 assert.throws(()=>updateRecord(dead,A,{pos:1}),/восстановления/);
 assert.throws(()=>deleteRecord(dead,A),/уже удалена/);
 const restored=restoreRecord(dead,A,{pos:3});assert.equal(restored.deleted,false);
 assert.equal(reconcileRecord(restored,dead).status,'local');
});
test('concurrent delete and edit are not resolved by wall clock or implicit resurrection',()=>{
 const origin=first(),dead=deleteRecord(origin,A),edit=updateRecord(origin,B,{pos:7});
 assert.equal(reconcileRecord(dead,edit).status,'conflict');
 const keepDeletion=resolveConflict(dead,edit,'local',A);
 const keepEdit=resolveConflict(dead,edit,'incoming',A);
 assert.equal(keepDeletion.deleted,true);assert.equal(keepEdit.deleted,false);
 assert.equal(reconcileRecord(keepDeletion,edit).status,'local');
});
test('equal clocks with different values or deletion flags fail closed',()=>{
 const a=first();
 assert.throws(()=>reconcileRecord(a,{...a,value:{pos:99}}),/Одинаковая версия/);
 assert.throws(()=>reconcileRecord(a,{...a,deleted:true,value:null}),/Одинаковая версия/);
 assert.throws(()=>reconcileRecord(a,{...a,id:'another'}),/Разные идентификаторы/);
 assert.equal(reconcileRecord(a,{...a,value:{notes:'',pos:0}}).status,'unchanged');
});
test('snapshot union preserves missing records and tombstones; no partial candidate on conflict',()=>{
 const a=first(),b=createRecord('task','task-2',B,{title:'Test'}),dead=deleteRecord(a,B);
 const merged=reconcileSnapshots(snapshot(a,b),snapshot(dead));
 assert.equal(merged.status,'ready');assert.deepEqual(merged.snapshot.records,[dead,b]);
 assert.deepEqual(reconcileSnapshots(merged.snapshot,snapshot(a,b)).snapshot,merged.snapshot);
 const conflict=reconcileSnapshots(snapshot(updateRecord(a,A,{pos:1}),b),snapshot(dead));
 assert.equal(conflict.status,'conflict');assert.equal(conflict.snapshot,null);assert.equal(conflict.conflicts.length,1);
});
test('strict validation rejects duplicate keys, malformed counters and tombstone payload',()=>{
 const a=first();
 assert.throws(()=>validateSnapshot(snapshot(a,a)),/Повтор ID/);
 for(const clock of [{},{[A]:0},{[A]:1.5},{[A]:Number.MAX_SAFE_INTEGER},{invalid:1},Object.fromEntries(Array.from({length:33},(_,i)=>[device(i+1),1]))])assert.throws(()=>validateRecord({...a,clock}));
 assert.throws(()=>validateRecord({...a,deleted:true}),/Удаление/);
 assert.throws(()=>validateRecord({...a,kind:'session'}),/UUID/);
 assert.throws(()=>validateRecord({...a,value:JSON.parse('{"__proto__":{"bad":true}}')}),/поле/);
 assert.throws(()=>validateRecord({...a,value:{x:Infinity}}),/число/);
 assert.throws(()=>validateRecord({...a,value:{x:'a'.repeat(6*1024*1024)}}),/большая/);
 assert.throws(()=>validateSnapshot({...snapshot(a),version:2}),/пакет/);
});

test('batch resolution requires every reviewed conflict and preserves unrelated records',()=>{
 const a=first(),d=createRecord('dictionary','term',A,{definition:'old'}),e=createRecord('task','new',B,{title:'New'});
 const left=snapshot(updateRecord(a,A,{pos:5}),deleteRecord(d,A));
 const right=snapshot(updateRecord(a,B,{pos:8}),updateRecord(d,B,{definition:'edited'}),e);
 const choices=[{kind:'book',id,choice:'incoming'},{kind:'dictionary',id:'term',choice:'local'}];
 assert.throws(()=>resolveSnapshots(left,right,choices.slice(0,1),C),/каждый конфликт/);
 assert.throws(()=>resolveSnapshots(left,right,[choices[0],choices[0]],C),/Повтор выбора/);
 const resolved=resolveSnapshots(left,right,choices,C);
 assert.equal(resolved.records.find(r=>r.kind==='book').value.pos,8);
 assert.equal(resolved.records.find(r=>r.kind==='dictionary').deleted,true);
 assert.ok(resolved.records.some(r=>r.kind==='task'));
 assert.deepEqual(reconcileSnapshots(resolved,left).snapshot,resolved);
 assert.deepEqual(reconcileSnapshots(resolved,right).snapshot,resolved);
});
