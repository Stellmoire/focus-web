import {validatePin,verifyAdvance,isId,isToken} from './contract.js';
import {same} from '../lab-backup.js';
const KEY='relay-receipt-v1',check=(x,m)=>{if(!x)throw Error(m)};
const revision=n=>Number.isSafeInteger(n)&&n>=0&&n<Number.MAX_SAFE_INTEGER;
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(x);
const fields=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const exactPin=p=>{check(fields(p,['epoch','revision','digest']),'Invalid receipt pin');return validatePin(p)};
export function validateReceipt(raw,{deviceId,epoch}){
 check(uuid(deviceId)&&isId(epoch),'Invalid receipt binding');
 check(fields(raw,['format','version','deviceId','epoch','generation','pin','pending'])&&raw.format==='focus-relay-receipt'&&raw.version===1&&raw.deviceId===deviceId&&raw.epoch===epoch&&revision(raw.generation),'Invalid or mismatched receipt journal');
 const pin=raw.pin===null?null:exactPin(raw.pin);
 check((raw.generation===0)===(pin===null)&&(!pin||pin.epoch===epoch),'Receipt epoch or generation mismatch');
 let pending=null;
 if(raw.pending!==null){
  const p=raw.pending;
  check(fields(p,['base','digest','localRevision'])&&isToken(p.digest)&&revision(p.localRevision)&&pin&&pin.revision<Number.MAX_SAFE_INTEGER&&same(exactPin(p.base),pin),'Invalid pending publication');
  pending={base:pin,digest:p.digest,localRevision:p.localRevision};
 }
 return {...raw,pin,pending};
}
export function emptyReceipt(binding){
 return validateReceipt({format:'focus-relay-receipt',version:1,...binding,generation:0,pin:null,pending:null},binding);
}
export function nextReceipt(current,binding,pin,pending){
 const old=validateReceipt(current,binding);
 check(pin!==null,'Receipt pin cannot be cleared');
 const next=validateReceipt({...old,generation:old.generation+1,pin,pending},binding);
 verifyAdvance(old.pin,next.pin);
 if(old.pending&&next.pending)check(same(old.pending,next.pending),'Pending publication cannot be replaced');
 return next;
}
// Same database as the enrolled library; a distinct record, never in Web backup.
// Web Locks are mandatory for the complete network cycle (not just the DB CAS).
export function indexedDbReceiptJournal(db,binding){
 binding=Object.freeze({...binding});emptyReceipt(binding);
 check(globalThis.navigator?.locks?.request,'Web Locks required for durable sync');
 const access=(expected,next)=>new Promise((resolve,reject)=>{
  const writing=next!==undefined,tx=db.transaction('state',writing?'readwrite':'readonly'),store=tx.objectStore('state'),receipt=store.get(KEY),ledger=store.get('book-ledger'),rev=store.get('revision');
  let result,failure;
  rev.onsuccess=()=>{
   try{
    check(ledger.result?.deviceId===binding.deviceId&&ledger.result.revision===rev.result,'Local ledger binding changed');
    const old=receipt.result===undefined?emptyReceipt(binding):validateReceipt(receipt.result,binding);
    check(receipt.result===undefined||old.generation>0,'Invalid persisted empty receipt');
    result=old;
    if(writing){
     check(same(old,expected),'Receipt journal changed');
     result=nextReceipt(old,binding,next.pin,next.pending);
     if(!old.pending&&result.pending)check(result.pending.localRevision===rev.result,'Local publication revision changed');
     store.put(result,KEY);
    }
   }catch(e){failure=e;tx.abort()}
  };
  tx.oncomplete=()=>resolve(result);
  tx.onabort=()=>reject(failure??tx.error??Error('Receipt transaction aborted'));
 });
 return {binding,read:()=>access(),commit:(expected,pin,pending)=>access(expected,{pin,pending}),exclusive:fn=>navigator.locks.request('focus-web-relay-cycle-v1',{mode:'exclusive'},fn)};
}
