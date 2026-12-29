import test from 'node:test';
import assert from 'node:assert/strict';
import { scan, countWords, duration, pageEnd, previousSentence, validateTask, makeResult, validateBackup, delayedTask } from '../core.js';
const task={format:'focus-lab',version:1,id:'atlas-lit-test',title:'Книга · I',text:'Привет, мир!',recallPolicy:'none',reading:{mode:'Focus',wpm:250,autoBreaks:false},questions:[{id:'q1',type:'open',prompt:'Почему?'}]};
test('scanner retains UTF-16 offsets, punctuation, paragraph and pivot',()=>{
 const w=scan('— Привет, мир!\r\n\r\nДалее. ...');
 assert.deepEqual(w.map(x=>x.text),['— Привет,','мир!','Далее.']);
 assert.equal(w[0].pivot,4); assert.equal(w[1].paragraph,true);
 assert.equal(w[2].start,18); assert.equal(w[2].sentence,true);
});
test('adaptive durations have same mean at every strength',()=>{
 const w=scan('Один. Два длиннейших слова!');for(const s of [0,50,100,150,200])assert.ok(Math.abs(w.reduce((a,_,i)=>a+duration(w,i,300,s),0)-800)<1e-8);
});
test('rewind and page end use sentence boundaries',()=>{
 const w=scan('Один два. Три четыре. Пять шесть.');assert.equal(previousSentence(w,3),2);assert.equal(previousSentence(w,2),0);assert.equal(pageEnd(w,0,3),2);
});
test('task validation rejects duplicate ids and invalid choice keys',()=>{
 assert.throws(()=>validateTask({...task,questions:[...task.questions,...task.questions]}));
 assert.throws(()=>validateTask({...task,questions:[{id:'q',prompt:'?',type:'choice',category:'memory',options:['a','b'],correctIndex:2}]}));
 assert.throws(()=>validateTask({...task,recallPolicy:'none',delayedQuestions:task.questions}));
});
test('result preserves exact ATLAS questions and zero keyed score',()=>{
 const r=makeResult(validateTask(task),[{answer:'Ответ'}],{}, {id:'12345678-1234-4234-8234-123456789abc',startedAt:1,completedAt:2});
 assert.equal(r.taskId,task.id);assert.equal(r.title,task.title);assert.deepEqual(r.answers,[{...task.questions[0],answer:'Ответ'}]);assert.equal(r.score.total,0);assert.equal(r.score.correct,0);assert.equal(delayedTask(task,r),null);
});
test('confidence, unknown and guessing remain distinct',()=>{
 const t=validateTask({...task,questions:[{id:'q',prompt:'?',type:'choice',category:'memory',options:['a','b'],correctIndex:1},{id:'r',prompt:'?',type:'choice',category:'understanding',options:['a','b'],correctIndex:0}]});
 const r=makeResult(t,[{selected:1,confidence:3},{selected:-1,confidence:-1}],{}, {id:'12345678-1234-4234-8234-123456789abc',startedAt:1,completedAt:2});
 assert.equal(r.score.correct,1);assert.equal(r.score.withoutGuess,0);assert.equal(r.score.unknown,1);assert.equal(r.score.guessed,1);
});
test('backup bounds and position',()=>{
 const b=validateBackup({format:'focus-backup',version:1,books:[{id:'x',title:'A',text:'one two',pos:99}],history:[]});assert.equal(b.books[0].pos,2);assert.throws(()=>validateBackup({...b,books:[{title:'x',text:'...'}]}));
});
test('delayed task is tied to parent and unlocks after 24h',()=>{
 const t=validateTask({...task,recallPolicy:'standard'});const r=makeResult(t,[{answer:'a'}],{}, {id:'12345678-1234-4234-8234-123456789abc',startedAt:1,completedAt:2});const d=delayedTask(t,r);assert.equal(d.dueAt,86400002);assert.equal(d.parentResultId,r.resultId);assert.equal(d.text,'');assert.equal(d.recallPolicy,'none');
});
test('Android bookmark metadata retained through library import',()=>{
 const b=validateBackup({format:'focus-backup',version:1,books:[{id:'a',title:'A',text:'one two',bookmarks:[{pos:1,title:'Second',quote:'two',note:'remember'}]}],history:[]});
 assert.equal(b.books[0].bookmarks[0].title,'Second');assert.equal(b.books[0].bookmarks[0].note,'remember');
});
test('book backup validates and preserves chapter navigation',()=>{
 const b=validateBackup({format:'focus-backup',version:1,books:[{id:'a',title:'A',text:'one two three',chapters:[{pos:0,title:'Start'},{pos:2,title:'End'},{pos:3,title:'Outside'},{pos:-1,title:'Negative'}]}],history:[]});
 assert.deepEqual(b.books[0].chapters.map(x=>[x.title,x.pos]),[['Start',0],['End',2]]);
});

test('allocation-light count matches reader scanner for multilingual punctuation and whitespace',()=>{
 const fixtures=[['',0],['... — -',0],['— Привет, мир!\r\n\r\nДалее. ...',3],['a—b c-d',2],['中文 日本語 ١٢٣',3],['😀 🐈\u2029𝟙 — 𐐀',2],['a\u001cb\u001dc\u001ed\u001fe\u00a0f\u202fg',7],['a\u200bb c\u0301',2]];
 for(const [text,n] of fixtures){assert.equal(countWords(text),n);assert.equal(countWords(text),scan(text).length)}
 // Deterministic generated cases exercise Unicode boundaries, standalone dash attachment, and offsets.
 let seed=23;const symbols=['a','Б','9','𐐀','𝟙','中','🙂','\u0301','—','-','.',',',' ','\r','\n','\u2029','\u001c','\u00a0','\u200b','\ud800'];
 for(let i=0;i<500;i++){
  let text='';for(let j=0;j<90;j++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;text+=symbols[seed%symbols.length]}
  assert.equal(countWords(text),scan(text).length);
 }
 assert.equal(countWords('word '.repeat(200000)),200000);
});
