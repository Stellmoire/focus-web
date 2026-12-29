// Local operator primitives only; no scheduled job or automatic restore.
import {DatabaseSync,backup} from 'node:sqlite';
import {lstatSync,mkdtempSync,openSync,closeSync,fsyncSync,readFileSync,linkSync,unlinkSync,rmSync,chmodSync,copyFileSync,constants} from 'node:fs';
import {dirname,join,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {openRelayStore} from '../relay/store.js';
const check=(x,m)=>{if(!x)throw Error(m)};
const privateMode=s=>(s.mode&0o077)===0&&(typeof process.getuid!=='function'||s.uid===process.getuid());
function parent(file){
 check(typeof file==='string'&&isAbsolute(file),'Absolute path required');
 const p=lstatSync(dirname(file));check(p.isDirectory()&&!p.isSymbolicLink()&&privateMode(p),'Private owned directory required');
}
function regular(file){
 parent(file);const s=lstatSync(file);
 check(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&privateMode(s)&&s.size<=128*1024*1024,'Invalid private database file');
}
function hash(file){regular(file);return createHash('sha256').update(readFileSync(file)).digest('hex')}
function validate(file){regular(file);const s=openRelayStore({file});s.close()}
function sync(file){const fd=openSync(file,'r');try{fsyncSync(fd)}finally{closeSync(fd)}}
function publish(staged,target){
 sync(staged);
 // Atomic no-overwrite publication within the target directory/filesystem.
 linkSync(staged,target);unlinkSync(staged);sync(dirname(target));
}
export async function backupVault(source,target){
 regular(source);parent(target);validate(source);
 const dir=mkdtempSync(join(dirname(target),'.focus-backup-')),temp=join(dir,'vault.db');
 let db;
 try{
  db=new DatabaseSync(source,{readOnly:true});
  await backup(db,temp);db.close();db=null;
  chmodSync(temp,0o600);validate(temp);const sha256=hash(temp);
  publish(temp,target);return {sha256};
 }finally{db?.close();rmSync(dir,{recursive:true,force:true})}
}
export function restoreVault(source,target,expectedSha256){
 regular(source);parent(target);
 check(/^[0-9a-f]{64}$/.test(expectedSha256),'Expected trusted SHA256 required');
 const dir=mkdtempSync(join(dirname(target),'.focus-restore-')),temp=join(dir,'vault.db');
 try{
  copyFileSync(source,temp,constants.COPYFILE_EXCL);chmodSync(temp,0o600);
  check(hash(temp)===expectedSha256,'Backup digest mismatch');validate(temp);
  check(hash(temp)===expectedSha256,'Backup changed during validation');
  publish(temp,target);return {sha256:expectedSha256};
 }finally{rmSync(dir,{recursive:true,force:true})}
}
