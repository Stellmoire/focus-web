import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {importLabBackup,exportLabBackup,nativeDelayedKey,mergeResults,validatePackageMap,same} from '../lab-backup.js';
const id=n=>'12345678-1234-4234-8234-'+String(n).padStart(12,'0');
const now=1700000000000;
const task={format:'focus-lab',version:1,id:'native-task',title:'Тест',text:'Один два три четыре.',questions:[{id:'a',type:'open',prompt:'Воспоминание'},{id:'b',type:'choice',prompt:'?',category:'memory',options:['a','b'],correctIndex:0}]};
const result={format:'focus-lab-result',version:1,resultId:id(9),taskId:task.id,title:task.title,completedAt:now,startedAt:now-1000,reading:{},score:{total:0,correct:0},answers:[],source:'android',packageKey:id(1)};
const empty=()=>({tasks:[],drafts:{},results:[],coachMeta:{},packageMap:{}});
const backup=(state={},packages={[id(1)]:task})=>({format:'focus-lab-backup',version:1,packages,state,results:[result],coachMeta:{[id(9)]:{genre:'fiction',comfort:4,fatigue:1}}});
const questionDraft={phase:'questions',attemptId:id(2),startedAt:now,answers:[],reading:{},index:0};
test('native package UUID, raw shape, results and partial current answer survive round trip',()=>{
 const raw=backup({['lab-draft:'+id(1)]:JSON.stringify(questionDraft)}); // populated below
 raw.state['lab-input:'+id(1)+':0']='Частично помню';
 raw.state['lab-partial:'+id(1)+':0']=true;
 const next=importLabBackup(empty(),raw),out=exportLabBackup(next);
 assert.deepEqual(next.drafts['task:native-task'].current,{answer:'Частично помню',partial:true});
 assert.deepEqual(out.backup,raw);
 assert.deepEqual(importLabBackup(next,out.backup),next);
});
test('reading draft keeps position, timing, WPM, font, rests and attempt ID',()=>{
 const d={phase:'reading',attemptId:id(2),startedAt:now,position:2,maxPosition:3,wpm:300,font:21,autoRest:false,active:1000,wall:1500,breakAt:123000,pauses:1,rewinds:1,rests:0,speedChanged:true};
 const raw=backup({['lab-draft:'+id(1)]:JSON.stringify(d)}),next=importLabBackup(empty(),raw);
 const draft=next.drafts['task:native-task'];assert.equal(draft.position,2);assert.equal(draft.checkpoint.max,3);assert.equal(draft.readerFont,21);assert.equal(draft.readerRest,false);
 assert.deepEqual(JSON.parse(exportLabBackup(next).backup.state['lab-draft:'+id(1)]),d);
});
test('Android unknown option maps to Web -1; submitted recall remains unchanged',()=>{
 const d={...questionDraft,index:1,answers:[{answer:'abc',recall:'partial'}]};
 const raw=backup({['lab-draft:'+id(1)]:JSON.stringify(d),['lab-choice:'+id(1)+':1']:2});
 const next=importLabBackup(empty(),raw);assert.equal(next.drafts['task:native-task'].current.selected,-1);
 assert.deepEqual(exportLabBackup(next).backup,raw);
});
test('conflicts reject atomically; duplicate task IDs and orphan state reject',()=>{
 const local=importLabBackup(empty(),backup()),before=JSON.stringify(local);
 for(const raw of [backup({}, {[id(1)]:{...task,title:'Other'}}),backup({}, {[id(1)]:task,[id(3)]:task}),backup({['lab-input:'+id(5)+':0']:'orphan'}),{...backup(),results:[{...result,title:'Conflict'}]},{...backup(),coachMeta:{[id(9)]:{genre:'study'}}}])assert.throws(()=>importLabBackup(local,raw));
 assert.equal(JSON.stringify(local),before);
});
test('conflicting draft, incomplete legacy ID and invalid score fail closed',()=>{
 const local=importLabBackup(empty(),backup({['lab-draft:'+id(1)]:JSON.stringify(questionDraft)}));
 assert.throws(()=>importLabBackup(local,backup({['lab-draft:'+id(1)]:JSON.stringify({...questionDraft,attemptId:id(3)})})),/Конфликт черновика/);
 assert.throws(()=>mergeResults([],[{...result,resultId:undefined}]));
 assert.throws(()=>mergeResults([],[{...result,score:{total:1,correct:0,withoutGuess:1}}]));
});
test('native delayed UUID matches Java MD5 name UUID; new mappings are stable after export',()=>{
 const hex=createHash('md5').update('focus-delay:'+id(9)).digest();hex[6]=(hex[6]&15)|48;hex[8]=(hex[8]&63)|128;
 const h=hex.toString('hex'),expected=[h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
 assert.equal(nativeDelayedKey(id(9)),expected);
 const local=importLabBackup(empty(),backup());const t={...local.tasks[0],id:'delay-test',text:'',parentResultId:id(9),dueAt:now+86400000};
 local.tasks.push(t);
 const first=exportLabBackup(local);assert.ok(first.backup.packages[expected]);local.packageMap=first.packageMap;
 assert.deepEqual(exportLabBackup(local),first);
 assert.throws(()=>validatePackageMap({...local.packageMap,'task:missing':{uuid:id(4),raw:task}},local.tasks));
});
test('same ignores JSON property order but not value differences',()=>{assert.equal(same({a:1,b:2},{b:2,a:1}),true);assert.equal(same({a:1},{a:2}),false)});
test('export rejects orphan drafts and wrong result package bindings',()=>{
 const local=importLabBackup(empty(),backup());
 assert.throws(()=>exportLabBackup({...local,drafts:{'task:missing':{attemptId:id(2)}}}));
 assert.throws(()=>exportLabBackup({...local,results:[{...result,taskId:'different-task'}]}));
});
