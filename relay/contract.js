// Shared wire-format checks. No access to plaintext or passwords.
import {ENCRYPTED_SYNC_LIMIT,parseAnySyncHeader} from '../encrypted-backup.js';
export const MAX_SNAPSHOT=ENCRYPTED_SYNC_LIMIT;
export const ZERO_DIGEST='0'.repeat(64);
export const isToken=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export const isId=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
export function validateCiphertext(bytes){
 if(!(bytes instanceof Uint8Array)||bytes.length>MAX_SNAPSHOT||new TextDecoder().decode(bytes.subarray(0,8))!=='FOCUSSY3')throw Error('Expected bounded FOCUSSY3 envelope');
 parseAnySyncHeader(bytes);
}
export function validatePin(pin){
 if(!pin||!isId(pin.epoch)||!Number.isSafeInteger(pin.revision)||pin.revision<0||!isToken(pin.digest)||(pin.revision===0&&pin.digest!==ZERO_DIGEST))throw Error('Invalid relay pin');
 return {epoch:pin.epoch,revision:pin.revision,digest:pin.digest};
}
export function etag(pin){
 const p=validatePin(pin);return '"'+p.revision+'-'+p.digest+'"';
}
export function verifyAdvance(previous,next){
 const n=validatePin(next);
 if(previous){
  const p=validatePin(previous);
  if(p.epoch!==n.epoch||n.revision<p.revision||(n.revision===p.revision&&n.digest!==p.digest))throw Error('Relay rollback or identity mismatch');
 }
 return n;
}
