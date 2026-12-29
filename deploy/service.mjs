// Explicit single-vault TLS candidate. No external bind or automatic initialization.
import {openSync,closeSync,fsyncSync,writeFileSync,lstatSync,readFileSync} from 'node:fs';
import {dirname,isAbsolute,resolve} from 'node:path';
import {createPrivateKey,X509Certificate} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {openRelayStore} from '../relay/store.js';
import {startReferenceRelay} from '../relay/reference.js';
const check=(x,m)=>{if(!x)throw Error(m)};
const owned=s=>typeof process.getuid!=='function'||s.uid===process.getuid();
function privateParent(path){
 check(typeof path==='string'&&isAbsolute(path),'Absolute path required');
 const p=lstatSync(dirname(path));
 check(p.isDirectory()&&!p.isSymbolicLink()&&owned(p)&&!(p.mode&0o077),'Private owned directory required');
}
function readPrivate(path,max){
 privateParent(path);const s=lstatSync(path);
 check(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&owned(s)&&!(s.mode&0o077)&&s.size>0&&s.size<=max,'Invalid private file');
 return readFileSync(path);
}
function syncDir(path){const fd=openSync(path,'r');try{fsyncSync(fd)}finally{closeSync(fd)}}
export function initializeVault(file,receipt){
 privateParent(file);privateParent(receipt);
 check(resolve(file)!==resolve(receipt),'Receipt must be separate');
 // Reserve receipt first; do not overwrite or automatically remove evidence on failure.
 const fd=openSync(receipt,'wx',0o600);
 let store;
 try{
  store=openRelayStore({file,initialize:true});
  const owner=store.owner,status=store.status(owner.token);
  writeFileSync(fd,JSON.stringify({format:'focus-owner-receipt',version:1,epoch:status.epoch,...owner})+'\n');
  fsyncSync(fd);syncDir(dirname(receipt));syncDir(dirname(file));
  return {epoch:status.epoch};
 }finally{store?.close();closeSync(fd)}
}
export async function serveVault({file,keyFile,certFile,port}){
 check(Number.isInteger(port)&&port>=1024&&port<=65535,'Explicit unprivileged port required');
 const key=readPrivate(keyFile,65536),cert=readPrivate(certFile,262144);
 const leaf=new X509Certificate(cert),now=Date.now();
 check(leaf.checkIP('127.0.0.1')&&leaf.checkPrivateKey(createPrivateKey(key))&&now>=Date.parse(leaf.validFrom)&&now<Date.parse(leaf.validTo),'Invalid loopback TLS identity or validity');
 // Trust chain validation remains the client's responsibility; never bypass it.
 return startReferenceRelay({file,port,tls:{key,cert},focusUI:true,consoleUI:true});
}
async function main(args){
 if(args[0]==='init'&&args.length===3){
  initializeVault(args[1],args[2]);process.stdout.write('INITIALIZED: owner receipt written to private file\n');return;
 }
 if(args[0]==='serve'&&args.length===5&&/^[1-9][0-9]{3,4}$/.test(args[4])){
  const relay=await serveVault({file:args[1],keyFile:args[2],certFile:args[3],port:Number(args[4])});
  process.stdout.write('LISTENING '+relay.url+'\n');
  let closing=false;
  const stop=async()=>{if(closing)return;closing=true;try{await relay.close()}catch{process.exitCode=1}};
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
  return;
 }
 throw Error('Usage: service.mjs init ABS_DB ABS_RECEIPT | serve ABS_DB ABS_KEY ABS_CERT PORT');
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 main(process.argv.slice(2)).catch(()=>{process.stderr.write('FOCUS operation refused or failed; inspect private files locally. No automatic retry.\n');process.exitCode=1});
}
