import test from 'node:test';
import assert from 'node:assert/strict';
import {backupJson,RevisionConflict} from '../storage.js';
test('backup bounds measure UTF-8 rather than code units',()=>{
 assert.equal(backupJson({a:'я'},10),'{"a":"я"}');
 assert.throws(()=>backupJson({a:'я'},9),/размер/);
});
test('backup serialization is compact and round-trips exactly',()=>{
 const data={books:[{text:'abc\nя',pos:3}],results:[]};assert.deepEqual(JSON.parse(backupJson(data)),data);
 assert.equal(new RevisionConflict().name,'RevisionConflict');
});
