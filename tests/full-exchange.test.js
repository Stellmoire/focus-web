import test from 'node:test';
import assert from 'node:assert/strict';
import {validateTask} from '../core.js';
import {createBookLedger} from '../book-ledger.js';
import {projectFullExchange,planFullExchange,validateFullExchange} from '../full-exchange.js';
import {encryptFullExchange,decryptAnySync} from '../encrypted-backup.js';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const p={wpm:350,font:19,strength:100,theme:'dark',rest:true,pageSize:100};
const state=()=>({books:[],history:[],tasks:[],drafts:{},results:[],coachMeta:{},packageMap:{},dictionary:[],profiles:{classic:{...p},fiction:{...p},study:{...p}},profile:'classic'});
const task=validateTask({format:'focus-lab',version:1,id:'test',title:'Test',questions:[{id:'q',prompt:'Question',type:'open'}]});
const draft={phase:'questions',attemptId:id(10),startedAt:1,position:0,answers:[],reading:{},current:{answer:'draft'}};
const result={format:'focus-lab-result',version:1,resultId:id(11),taskId:'test',title:'Test',completedAt:1,score:{total:0,correct:0},answers:[]};
const filled=()=>({...state(),tasks:[task],drafts:{'task:test':draft},results:[result],coachMeta:{[id(11)]:{genre:'fiction',comfort:4}},dictionary:[{term:'Word',label:'Word',definition:'Definition'}]});
const ledger=n=>createBookLedger([],1,id(n));
test('full exchange preserves all domain records; explicit profile choice and repeated import',()=>{
 const local=state(),remote=filled();remote.profiles.classic.wpm=375;
 const packet=projectFullExchange(ledger(1),remote,1),plan=planFullExchange(ledger(2),local,1,packet);
 assert.equal(plan.domainAdded.tasks,1);assert.equal(plan.domainAdded.drafts,1);assert.equal(plan.domainAdded.results,1);assert.equal(plan.domainAdded.coachMeta,1);assert.equal(plan.domainAdded.dictionary,1);
 assert.equal(plan.domainConflicts.length,1);assert.throws(()=>plan.resolve([],{}),/каждый конфликт/);
 const n=plan.resolve([],Object.fromEntries(plan.domainConflicts.map(c=>[c.id,'incoming'])));
 assert.deepEqual(n.state,remote);assert.equal(n.ledger.deviceId,id(2));
 const again=planFullExchange(n.ledger,n.state,2,packet);
 assert.equal(again.domainConflicts.length,0);assert.ok(Object.values(again.domainAdded).every(n=>n===0));
});
test('mutable domain conflicts need explicit selection; immutable collisions fail',()=>{
 const a=filled(),b=filled();b.drafts['task:test']={...draft,current:{answer:'remote'}};b.dictionary[0].definition='remote';b.coachMeta[id(11)]={genre:'fiction',comfort:2};
 const packet=projectFullExchange(ledger(1),b,1),plan=planFullExchange(ledger(2),a,1,packet);
 assert.equal(plan.domainConflicts.length,3);
 const n=plan.resolve([],Object.fromEntries(plan.domainConflicts.map(c=>[c.id,'incoming'])));
 assert.deepEqual(n.state,b);
 b.tasks=[{...task,title:'Different'}];assert.throws(()=>planFullExchange(ledger(2),a,1,projectFullExchange(ledger(1),b,1)),/неизменяемого задания/);
});
test('lossy normalization and orphan ratings reject',()=>{
 const a=filled();a.coachMeta[id(99)]={genre:'fiction',comfort:4};assert.throws(()=>projectFullExchange(ledger(1),a,1),/Некорректная оценка тренера/);
});
test('encrypted full exchange authenticates type and payload',async()=>{
 const packet=projectFullExchange(ledger(1),filled(),1),password='synthetic passphrase test';
 const file=await encryptFullExchange(packet,password);assert.equal(Buffer.from(file.slice(0,8)).toString(),'FOCUSSY3');
 assert.deepEqual(await decryptAnySync(file,password),packet);
 const bad=file.slice();bad[bad.length-1]^=1;await assert.rejects(decryptAnySync(bad,password),/повреждён/);
});
