import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyReceipt,validateReceipt,nextReceipt} from '../relay/receipt-journal.js';
const binding={deviceId:'00000000-0000-4000-8000-000000000001',epoch:'00000000-0000-4000-8000-000000000002'};
const zero={epoch:binding.epoch,revision:0,digest:'0'.repeat(64)},one={...zero,revision:1,digest:'a'.repeat(64)};
const pending={base:zero,digest:one.digest,localRevision:2};
test('receipt journal validates monotonic pins and reserves only metadata',()=>{
 const empty=emptyReceipt(binding),seen=nextReceipt(empty,binding,zero,null),reserved=nextReceipt(seen,binding,zero,pending),done=nextReceipt(reserved,binding,one,null);
 assert.equal(done.generation,3);assert.deepEqual(done.pin,one);assert.equal(done.pending,null);
 assert.deepEqual(Object.keys(reserved.pending).sort(),['base','digest','localRevision']);
 assert.throws(()=>nextReceipt(done,binding,zero,null),/rollback/);
 assert.throws(()=>nextReceipt(reserved,binding,zero,{...pending,digest:'b'.repeat(64)}),/cannot be replaced/);
});
test('receipt journal rejects malformed, mismatched and secret-bearing records',()=>{
 const seen=nextReceipt(emptyReceipt(binding),binding,zero,null);
 for(const raw of [{...seen,pin:null},{...seen,generation:0},{...seen,token:'secret'},{...seen,pending:{...pending,password:'secret'}},{...seen,pending:{...pending,base:one}},{...seen,deviceId:binding.epoch},{...seen,pin:{...zero,extra:1}}])assert.throws(()=>validateReceipt(raw,binding));
 assert.throws(()=>validateReceipt(seen,{...binding,epoch:'00000000-0000-4000-8000-000000000003'}));
});
