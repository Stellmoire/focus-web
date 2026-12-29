import test from 'node:test';
import assert from 'node:assert/strict';
import {planMerge} from '../portable-merge.js';
import {validateTask} from '../core.js';
const pid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const profile={wpm:350,font:19,strength:100,theme:'dark',rest:true,pageSize:100};
const book=(id,extra={})=>({id,title:'Книга '+id,text:'Один два три.',words:3,pos:0,mode:'Immersion',notes:'',bookmarks:[],...extra});
const task=validateTask({format:'focus-lab',version:1,id:'t1',title:'Тест',questions:[{id:'q',prompt:'Вопрос',type:'open'}]});
const result={format:'focus-lab-result',version:1,resultId:pid(5),taskId:'t1',title:'Тест',completedAt:1,score:{total:0,correct:0},answers:[]};
const draft={phase:'questions',attemptId:pid(6),startedAt:1,position:0,answers:[],reading:{},current:{answer:'Ответ'}};
const session={title:'Книга',mode:'Focus',date:1,words:3,active:100,wall:120,pauses:0,rewinds:0,rests:0};
const archive=()=>({format:'focus-web-backup',version:1,library:{format:'focus-backup',version:1,books:[book('a')],history:[session],readingGlossary:[]},tasks:[task],drafts:{},results:[],coachMeta:{},packageMap:{},profiles:{classic:{...profile},fiction:{...profile},study:{...profile}},profile:'classic'});
const choices=(plan,selection)=>Object.fromEntries(plan.conflicts.map(c=>[c.id,selection]));
test('union preserves both distinct records, ignores missing records, stable repeated merge',()=>{
 const a=archive(),b=archive();b.library.books=[book('b')];b.library.history=[session,{...session,date:2}];b.results=[result];
 const p=planMerge(a,b);assert.equal(p.conflicts.length,0);assert.equal(p.added.books,1);assert.equal(p.added.history,1);assert.equal(p.added.results,1);
 const next=p.resolve({});assert.deepEqual(next.books.map(x=>x.id),['a','b']);assert.equal(next.history.length,2);
 const again=archive();Object.assign(again,{tasks:next.tasks,results:next.results});again.library.books=next.books;again.library.history=next.history;
 const q=planMerge(again,b);assert.equal(q.conflicts.length,0);assert.equal(q.added.books,0);assert.equal(q.added.history,0);assert.equal(q.added.results,0);
});
test('mutable conflicts require all explicit choices, resolve independently without mutating input',()=>{
 const a=archive(),b=archive();a.drafts['task:t1']=draft;b.drafts['task:t1']={...draft,current:{answer:'Другой ответ'}};b.library.books[0].pos=2;b.library.books[0].notes='Заметка';b.profiles.classic.wpm=375;
 const before=JSON.stringify(a),p=planMerge(a,b);assert.equal(p.conflicts.length,3);assert.throws(()=>p.resolve({}),/каждый конфликт/);
 const incoming=p.resolve(choices(p,'incoming')),local=p.resolve(choices(p,'local'));
 assert.equal(incoming.books[0].pos,2);assert.equal(incoming.profiles.classic.wpm,375);assert.equal(incoming.drafts['task:t1'].current.answer,'Другой ответ');
 assert.equal(local.books[0].pos,0);assert.equal(local.profiles.classic.wpm,350);assert.equal(local.drafts['task:t1'].current.answer,'Ответ');assert.equal(JSON.stringify(a),before);
});
test('immutable identity collision and duplicate records block',()=>{
 const a=archive(),b=archive();b.library.books[0].text='Другой два три.';assert.throws(()=>planMerge(a,b),/различный текст/);
 b.library.books=[book('a')];b.tasks=[{...task,title:'Другой тест'}];assert.throws(()=>planMerge(a,b),/неизменяемого задания/);
 b.tasks=[task];a.results=[result];b.results=[{...result,title:'Другое'}];assert.throws(()=>planMerge(a,b),/Конфликт ID/);
 b.results=[];b.library.books.push(book('a'));assert.throws(()=>planMerge(a,b),/Повтор идентификатора/);
});
test('draft references and attempt collision checked after resolving',()=>{
 const a=archive(),b=archive();a.drafts['task:t1']=draft;b.results=[{...result,resultId:draft.attemptId}];
 assert.throws(()=>planMerge(a,b).resolve({}),/уже завершена/);
 b.results=[];b.drafts['task:unknown']=draft;assert.throws(()=>planMerge(a,b),/без задания/);
 delete b.drafts['task:unknown'];b.drafts['task:t1']={...draft,current:{answer:3}};assert.throws(()=>planMerge(a,b),/открытый ответ/);
});
test('legacy history multiset union keeps largest multiplicity without duplicating repeats',()=>{
 const a=archive(),b=archive();a.library.history=[session,session];b.library.history=[session,session,session];const p=planMerge(a,b);assert.equal(p.resolve({}).history.length,3);assert.equal(p.added.history,1);
});
test('ratings and dictionary conflicts use explicit choices, package identity conflicts block',()=>{
 const a=archive(),b=archive();a.results=[result];b.results=[result];a.coachMeta[result.resultId]={comfort:4,genre:'fiction'};b.coachMeta[result.resultId]={comfort:3,genre:'fiction'};
 a.library.readingGlossary=[{term:'Слово',label:'Слово',definition:'Первое'}];b.library.readingGlossary=[{term:'слово',label:'слово',definition:'Второе'}];
 const p=planMerge(a,b);assert.equal(p.conflicts.length,2);const n=p.resolve(choices(p,'incoming'));assert.equal(n.dictionary[0].definition,'Второе');assert.equal(n.coachMeta[result.resultId].comfort,3);
 a.packageMap['task:t1']={uuid:pid(1),raw:task};b.packageMap['task:t1']={uuid:pid(2),raw:task};assert.throws(()=>planMerge(a,b),/Конфликт UUID/);
});
test('no-op merge preserves raw local book metadata and full history fields',()=>{
 const a=archive(),b=archive();a.library.books[0].custom='keep';b.library.books[0].custom='keep';a.library.history[0]={...session,actualWpm:1800};b.library.history[0]={...session,actualWpm:1800};
 const p=planMerge(a,b);assert.equal(p.conflicts.length,0);const n=p.resolve({});assert.deepEqual(n.books,a.library.books);assert.deepEqual(n.history,a.library.history);
});
test('stable session IDs survive reconciliation and block divergent immutable history',()=>{
 const a=archive(),b=archive(),row={...session,sessionId:pid(90),totalWords:3,initialWpm:350,finalWpm:350,actualWpm:1800,speedChanged:false};
 a.library.history=[row];b.library.history=[row,{...row,sessionId:pid(91)}];
 const p=planMerge(a,b);assert.equal(p.added.history,1);assert.deepEqual(p.resolve({}).history,b.library.history);
 b.library.history=[{...row,actualWpm:1900}];assert.throws(()=>planMerge(a,b),/Конфликт ID сеанса/);
 b.library.history=[row,row];assert.throws(()=>planMerge(a,b),/повторный ID сеанса/);
 b.library.history=[{...row,sessionId:'invalid'}];assert.throws(()=>planMerge(a,b),/ID сеанса/);
});
