// Reviewed, caller-driven reference coordinator. Not a scheduler or live PWA feature.
import {projectFullExchange,planFullExchange} from '../full-exchange.js';
import {encryptFullExchange,decryptFullExchange} from '../encrypted-backup.js';
import {same} from '../lab-backup.js';
import {readSnapshot,writeSnapshot} from '../storage.js';
import {validatePin,verifyAdvance} from './contract.js';
const check=(x,m)=>{if(!x)throw Error(m)};
const copy=structuredClone;
const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
export function indexedDbSyncAdapter(db){
 return {read:()=>readSnapshot(db),apply:(expected,value,incoming,choices,domainChoices)=>writeSnapshot(db,value,expected,{fullExchange:{incoming,choices,domainChoices}})};
}
function localSnapshot(s){
 check(s?.bookLedger&&!s.bookLedgerError&&s.value&&Number.isSafeInteger(s.revision),'Local book ledger is unavailable');
 return {revision:s.revision,value:copy(s.value),bookLedger:copy(s.bookLedger)};
}
function projection(s){return projectFullExchange(s.bookLedger,s.value,s.revision)}
function samePin(a,b){return a.epoch===b.epoch&&a.revision===b.revision&&a.digest===b.digest}
function unchangedPlan(p){return !p.changes.length&&!p.conflicts.length&&!p.addedSessions.length&&!p.domainConflicts.length&&!Object.values(p.domainAdded).some(Boolean)}
export function createSyncCycle({local,remote,previousPin=null}){
 let pin=previousPin===null?null:validatePin(previousPin),pending=null,review=null,busy=false;
 const run=async fn=>{check(!busy,'Sync cycle is busy');busy=true;try{return await fn()}finally{busy=false}};
 const readLocal=async()=>localSnapshot(await local.read());
 const requireLocal=async expected=>{
  const current=await readLocal();check(current.revision===expected.revision&&same(current.value,expected.value)&&same(current.bookLedger,expected.bookLedger),'Local review is stale');return current;
 };
 const readRemote=async password=>{
  const got=await remote.read(pin),next=verifyAdvance(pin,got.pin);
  check((next.revision===0)===(got.bytes===null),'Invalid remote snapshot');
  let incoming=null;
  if(got.bytes!==null){check(await digest(got.bytes)===next.digest,'Remote digest mismatch');incoming=await decryptFullExchange(got.bytes,password)}
  pin=next;
  return {pin:copy(next),incoming};
 };
 const inspect=()=>({pin:copy(pin),pending:copy(pending),hasReview:!!review,busy});
 return {
  inspect,
  cancel(){check(!busy,'Sync cycle is busy');review=null},
  prepare:password=>run(async()=>{
   check(!pending,'Resolve uncertain publication first');review=null;
   const base=await readLocal(),localData=projection(base),remoteData=await readRemote(password);
   await requireLocal(base);
   const plan=remoteData.incoming?planFullExchange(base.bookLedger,base.value,base.revision,remoteData.incoming):null;
   const ticket=Object.freeze({id:crypto.randomUUID()});
   review={ticket,base,localData,remoteData,plan};
   return {ticket,localRevision:base.revision,remotePin:copy(remoteData.pin),changes:copy(plan?.changes??[]),conflicts:copy(plan?.conflicts??[]),addedSessions:copy(plan?.addedSessions??[]),domainConflicts:copy(plan?.domainConflicts??[]),domainAdded:copy(plan?.domainAdded??{}),remoteEmpty:remoteData.incoming===null};
  }),
  apply:(ticket,{choices=[],domainChoices={},password,confirm=false}={})=>run(async()=>{
   check(!pending,'Resolve uncertain publication first');
   check(review&&review.ticket===ticket&&confirm===true,'Explicit current review required');
   const r=review;review=null; // single-use even after failure
   choices=copy(choices);domainChoices=copy(domainChoices);
   await requireLocal(r.base);
   const current=await readRemote(password);
   check(samePin(current.pin,r.remoteData.pin),'Remote review is stale');
   const plan=r.plan;
   let expected=r.base,candidate=r.localData,localApplied=false;
   if(plan){
    const resolved=plan.resolve(choices,domainChoices);
    if(!unchangedPlan(plan)){
     candidate=projectFullExchange(resolved.ledger,resolved.state,resolved.ledger.revision);
     // Validate encryption before committing locally, then recheck exact local revision.
     const bytes=await encryptFullExchange(candidate,password);
     await requireLocal(r.base);
     const rev=await local.apply(r.base.revision,copy(resolved.state),copy(r.remoteData.incoming),choices,domainChoices);
     check(rev===resolved.ledger.revision,'Unexpected local commit receipt');
     expected={revision:rev,value:resolved.state,bookLedger:resolved.ledger};localApplied=true;
     return publish(bytes,candidate,expected,current,localApplied);
    }
   }else check(!choices.length&&!Object.keys(domainChoices).length,'Unexpected conflict choices');
   const bytes=same(candidate,current.incoming)?null:await encryptFullExchange(candidate,password);
   return publish(bytes,candidate,expected,current,localApplied);
  }),
  recover:password=>run(async()=>{
   check(pending,'No uncertain publication');review=null;
   const attempted=copy(pending),got=await readRemote(password);
   // Only the exact next revision with the exact digest confirms this write.
   const outcome=got.pin.revision===attempted.base.revision+1&&got.pin.digest===attempted.digest?'observed-commit':samePin(got.pin,attempted.base)?'not-observed':'advanced-unknown';
   pending=null;
   return {status:outcome,pin:copy(got.pin),requiresReview:true};
  })
 };
 async function publish(bytes,candidate,expected,current,localApplied){
  // If a concurrent local edit happened after apply, do not send the old projection.
  try{await requireLocal(expected)}catch(e){if(localApplied)return {status:'local-only',reason:'local-changed',requiresReview:true};throw e}
  if(same(candidate,current.incoming))return {status:'unchanged',pin:copy(pin),localApplied,localRevision:expected.revision};
  const hash=await digest(bytes);
  try{await requireLocal(expected)}catch(e){if(localApplied)return {status:'local-only',reason:'local-changed',requiresReview:true};throw e}
  pending={base:copy(current.pin),digest:hash,localRevision:expected.revision};
  let receipt;
  try{
   receipt=verifyAdvance(current.pin,await remote.write(current.pin,bytes));
   check(receipt.revision===current.pin.revision+1&&receipt.digest===hash,'Unexpected write receipt');
  }catch(e){
   // Even a transport error can hide a committed write. No retry.
   return {status:'uncertain',localApplied,requiresRecovery:true};
  }
  pin=receipt;pending=null;
  let localCurrent=false;
  try{await requireLocal(expected);localCurrent=true}catch{}
  return {status:localCurrent?'published':'published-local-changed',pin:copy(pin),localApplied,localRevision:expected.revision,requiresReview:!localCurrent};
 }
}
