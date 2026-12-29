import test from 'node:test';
import assert from 'node:assert/strict';
import {advise,eligible,tempo,cleanMeta} from '../coach.js';
const day=86400000,now=day*20;
const id=n=>'12345678-1234-4234-8234-'+String(n).padStart(12,'0');
export const result=(n,extra={})=>({format:'focus-lab-result',version:1,resultId:id(n),taskId:'text-'+n,title:'Text '+n,genre:'fiction',startedAt:now-day*2+n-1000,completedAt:now-day*2+n,reading:{mode:'Focus',initialWpm:300,finalWpm:300,actualWpm:300,speedChanged:false,words:100,totalWords:100,active:20000,wall:21000},score:{total:10,correct:9,withoutGuess:9,memoryTotal:5,memoryCorrect:4,understandingTotal:5,understandingCorrect:5},...extra});
const rows=[result(1),result(2),result(3)];
const meta=Object.fromEntries(rows.map(r=>[r.resultId,{genre:'fiction',comfort:4,fatigue:1}]));
test('collect before three distinct comparable tasks',()=>{
 assert.equal(advise(rows.slice(0,2),meta,'fiction',350,now).state,'collect');
 assert.equal(advise([rows[0],{...rows[1],taskId:rows[0].taskId},rows[2]],meta,'fiction',350,now).runs,2);
});
test('trial increases by 25 only with sufficient accuracy and complete ratings',()=>{
 const a=advise(rows,meta,'fiction',350,now);assert.equal(a.state,'trial');assert.equal(a.baseline,300);assert.equal(a.speed,325);assert.equal(a.runs,3);
 assert.equal(advise(rows,{},'fiction',350,now).state,'hold');
});
test('different genres and tempos excluded; latest eligible speed anchors comparison',()=>{
 const data=[...rows,result(4,{genre:'study'}),result(5,{reading:{...rows[0].reading,initialWpm:325,finalWpm:325,actualWpm:325,active:18462}})];
 const a=advise(data,meta,'fiction',350,now);assert.equal(a.baseline,325);assert.equal(a.runs,1);assert.equal(a.state,'collect');
});
test('low memory, comfort or high fatigue reduce tempo',()=>{
 const weak=rows.map(r=>({...r,score:{...r.score,correct:6,withoutGuess:6,memoryCorrect:2,understandingCorrect:4}}));
 assert.equal(advise(weak,meta,'fiction',350,now).speed,275);
 assert.equal(advise(rows,{...meta,[id(1)]:{genre:'fiction',comfort:2,fatigue:1}},'fiction',350,now).state,'reduce');
 assert.equal(advise(rows,{...meta,[id(1)]:{genre:'fiction',comfort:5,fatigue:3}},'fiction',350,now).state,'reduce');
});
test('study threshold is higher, delayed checks require linkage and timing',()=>{
 const study=rows.map(r=>({...r,genre:'study'}));
 const m=Object.fromEntries(study.map(r=>[r.resultId,{genre:'study',comfort:4,fatigue:0}]));
 assert.equal(advise(study,m,'study',350,now).state,'hold');
 const late=result(4,{parentResultId:id(1),startedAt:rows[0].completedAt+day,completedAt:rows[0].completedAt+day+1,score:{total:4,correct:1,withoutGuess:1}});
 const early={...late,resultId:id(5),completedAt:rows[0].completedAt+day-1};
 const a=advise([...rows,early,late,{...late,resultId:id(6)}],meta,'fiction',350,now);
 assert.equal(a.delayedTotal,4);assert.equal(a.state,'reduce');
});
test('malformed, incomplete, changed, open and guessed data cannot produce false trial',()=>{
 for(const r of [
  result(1,{reading:{...rows[0].reading,speedChanged:true}}),
  result(1,{reading:{...rows[0].reading,actualWpm:500}}),
  result(1,{reading:{...rows[0].reading,words:10}}),
  result(1,{score:{...rows[0].score,withoutGuess:99}}),
  result(1,{score:{...rows[0].score,memoryCorrect:8}}),
  result(1,{score:{total:0,correct:0}}),
  result(1,{completedAt:now+1}),
 ])assert.equal(eligible(r,now),false);
 assert.equal(tempo(result(1)),300);
 const guessed=rows.map(r=>({...r,score:{...r.score,withoutGuess:3}}));assert.equal(advise(guessed,meta,'fiction',350,now).state,'reduce');
});
test('ratings are bounded and tied to known result UUIDs',()=>{
 assert.deepEqual(cleanMeta(meta,rows),meta);
 for(const bad of [{[id(1)]:{genre:'fiction',comfort:6}},{[id(1)]:{genre:'unknown'}},{[id(9)]:{genre:'fiction'}},{'__proto__x':{genre:'fiction'}}])assert.throws(()=>cleanMeta(bad,rows));
 assert.deepEqual(cleanMeta(undefined,rows),{});
});
test('speed floor and ceiling never leave RSVP range',()=>{
 for(const [speed,weak] of [[200,true],[550,false]]){
  const data=rows.map(r=>({...r,reading:{...r.reading,initialWpm:speed,finalWpm:speed,actualWpm:speed,active:Math.round(6000000/speed),wall:40000},score:weak?{...r.score,withoutGuess:2}:r.score}));
  const a=advise(data,meta,'fiction',350,now);assert.equal(a.state,'hold');assert.equal(a.speed,speed);
 }
});
