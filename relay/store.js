// SQLite adapter for the single-vault loopback prototype only.
// File initialization is explicit; never silently recreate/reset a lost vault.
import {DatabaseSync} from 'node:sqlite';
import {openSync,closeSync,lstatSync} from 'node:fs';
import {isAbsolute,dirname} from 'node:path';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {MAX_SNAPSHOT,ZERO_DIGEST,isToken,isId,validatePin,validateCiphertext,etag} from './contract.js';

export const secret=()=>randomBytes(32).toString('hex');
export const digest=b=>createHash('sha256').update(b).digest('hex');
export const fail=(ok,status,code)=>{if(!ok)throw Object.assign(Error(code),{status,code})};
const MAX_DEVICES=32,MAX_INVITES=16,INVITE_TTL=5*60*1000;
const SCHEMA=1,APPLICATION_ID=0x464f4355;
const check=(x,m)=>{if(!x)throw Error(m)};
const privateMode=s=>(s.mode&0o077)===0&&(typeof process.getuid!=='function'||s.uid===process.getuid());
function prepareFile(file,initialize){
 check(typeof file==='string'&&isAbsolute(file),'Absolute private database path required');
 const parent=lstatSync(dirname(file));
 check(parent.isDirectory()&&!parent.isSymbolicLink()&&privateMode(parent),'Database directory must be private and owned by current user');
 if(initialize){const fd=openSync(file,'wx',0o600);closeSync(fd)}
 const stat=lstatSync(file);
 check(stat.isFile()&&!stat.isSymbolicLink()&&privateMode(stat)&&stat.nlink===1,'Database file must be private and regular');
}
export function openRelayStore({file=null,initialize=false,now=Date.now}={}){
 check(typeof initialize==='boolean'&&typeof now==='function','Invalid store options');
 if(file!==null)prepareFile(file,initialize);
 else check(!initialize,'Memory store initializes automatically');
 const db=new DatabaseSync(file??':memory:');
 let owner=null;
 const tx=fn=>{
  db.exec('BEGIN IMMEDIATE');
  try{const result=fn();db.exec('COMMIT');return result}
  catch(e){try{db.exec('ROLLBACK')}catch{}throw e}
 };
 const one=(sql,...args)=>db.prepare(sql).get(...args);
 const all=(sql,...args)=>db.prepare(sql).all(...args);
 const run=(sql,...args)=>db.prepare(sql).run(...args);
 const pin=()=>{
  const row=one('SELECT epoch,revision,digest FROM snapshot WHERE id=1');
  return validatePin(row);
 };
 const snapshot=()=>{
  const row=one('SELECT epoch,revision,digest,bytes FROM snapshot WHERE id=1');
  const p=validatePin(row);
  if(p.revision===0)check(row.bytes===null,'Invalid empty snapshot');
  else{validateCiphertext(row.bytes);check(digest(row.bytes)===p.digest,'Stored ciphertext digest mismatch')}
  return {pin:p,bytes:row.bytes};
 };
 const auth=token=>{
  const d=isToken(token)&&one('SELECT id,role FROM devices WHERE hash=?',digest(token));
  fail(d,401,'unauthorized');return d;
 };
 const requireOwner=token=>{const d=auth(token);fail(d.role==='owner',403,'owner_required');return d};
 const clock=()=>{const t=now();check(Number.isSafeInteger(t)&&t>=0&&t<=Number.MAX_SAFE_INTEGER-INVITE_TTL,'Invalid clock');return t};
 const prune=t=>run('DELETE FROM invites WHERE expires_at<=?',t);
 const cas=(epoch,tag)=>{const p=pin();fail(tag!==undefined,428,'precondition_required');fail(epoch===p.epoch&&tag===etag(p),412,'revision_conflict');return p};
 try{
  db.exec('PRAGMA busy_timeout=3000; PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL;');
  if(file!==null&&initialize)db.exec('PRAGMA journal_mode=DELETE');
  check(one('PRAGMA synchronous').synchronous===2,'FULL synchronous mode required');
  check(one('PRAGMA journal_mode').journal_mode===(file===null?'memory':'delete'),'Unsupported relay journal mode');
  if(file===null||initialize){
   owner=tx(()=>{
    db.exec('CREATE TABLE snapshot(id INTEGER PRIMARY KEY CHECK(id=1),epoch TEXT NOT NULL,revision INTEGER NOT NULL CHECK(revision>=0 AND revision<=9007199254740991),digest TEXT NOT NULL,bytes BLOB,CHECK((revision=0 AND bytes IS NULL) OR (revision>0 AND bytes IS NOT NULL)),CHECK(bytes IS NULL OR length(bytes)<='+MAX_SNAPSHOT+')) STRICT; CREATE TABLE devices(id TEXT PRIMARY KEY,role TEXT NOT NULL CHECK(role IN (\'owner\',\'device\')),hash TEXT NOT NULL UNIQUE) STRICT; CREATE UNIQUE INDEX single_owner ON devices(role) WHERE role=\'owner\'; CREATE TABLE invites(hash TEXT PRIMARY KEY,expires_at INTEGER NOT NULL CHECK(expires_at>=0)) STRICT; PRAGMA application_id='+APPLICATION_ID+'; PRAGMA user_version='+SCHEMA+';');
    const deviceId=randomUUID(),token=secret();
    run('INSERT INTO snapshot VALUES(1,?,0,?,NULL)',randomUUID(),ZERO_DIGEST);
    run('INSERT INTO devices VALUES(?,\'owner\',?)',deviceId,digest(token));
    return {deviceId,token};
   });
  }
  tx(()=>{
   check(one('PRAGMA application_id').application_id===APPLICATION_ID&&one('PRAGMA user_version').user_version===SCHEMA,'Unsupported relay database');
   check(one('PRAGMA quick_check').quick_check==='ok','Corrupt relay database');
   check(one('SELECT count(*) AS n FROM snapshot').n===1,'Missing or duplicate snapshot');
   snapshot();
   const devices=all('SELECT id,role,hash FROM devices'),invitations=all('SELECT hash,expires_at FROM invites');
   check(devices.length<=MAX_DEVICES&&devices.filter(x=>x.role==='owner').length===1&&devices.every(x=>isId(x.id)&&isToken(x.hash)&&['owner','device'].includes(x.role)),'Invalid stored devices');
   check(invitations.length<=MAX_INVITES&&invitations.every(x=>isToken(x.hash)&&Number.isSafeInteger(x.expires_at)&&x.expires_at>=0),'Invalid stored invitations');
  });
  return {
   owner,
   invite:token=>tx(()=>{
    requireOwner(token);const t=clock();prune(t);
    fail(one('SELECT count(*) AS n FROM invites').n<MAX_INVITES,429,'invite_limit');
    const invitation=secret(),expiresAt=t+INVITE_TTL;
    run('INSERT INTO invites VALUES(?,?)',digest(invitation),expiresAt);return {invitation,expiresAt};
   }),
   enroll:invitation=>tx(()=>{
    const t=clock();prune(t);
    const hash=isToken(invitation)&&digest(invitation);
    fail(hash&&one('SELECT hash FROM invites WHERE hash=? AND expires_at>?',hash,t),401,'invalid_invitation');
    fail(one('SELECT count(*) AS n FROM devices').n<MAX_DEVICES,429,'device_limit');
    run('DELETE FROM invites WHERE hash=?',hash);
    const token=secret(),deviceId=randomUUID();run('INSERT INTO devices VALUES(?,\'device\',?)',deviceId,digest(token));return {deviceId,token};
   }),
   devices:token=>tx(()=>{requireOwner(token);return {devices:all('SELECT id,role FROM devices ORDER BY role DESC,id')}}),
   revoke:(token,id)=>tx(()=>{
    const d=requireOwner(token);fail(isId(id)&&id!==d.id,400,'invalid_device');
    fail(run('DELETE FROM devices WHERE id=? AND role=\'device\'',id).changes===1,404,'unknown_device');
   }),
   status:token=>tx(()=>{const d=auth(token),p=pin();return {deviceId:d.id,role:d.role,epoch:p.epoch,revision:p.revision}}),
   read:token=>tx(()=>{auth(token);return snapshot()}),
   preflight:(token,epoch,tag)=>tx(()=>{auth(token);cas(epoch,tag)}),
   write:(token,epoch,tag,bytes)=>tx(()=>{
    auth(token);const p=cas(epoch,tag);snapshot();fail(p.revision<Number.MAX_SAFE_INTEGER,409,'revision_limit');
    const next={epoch:p.epoch,revision:p.revision+1,digest:digest(bytes)};
    validateCiphertext(bytes);
    check(run('UPDATE snapshot SET revision=?,digest=?,bytes=? WHERE id=1 AND revision=?',next.revision,next.digest,bytes,p.revision).changes===1,'Snapshot CAS failed');
    return next;
   }),
   close:()=>db.close()
  };
 }catch(e){db.close();throw e}
}
