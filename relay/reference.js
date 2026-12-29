// Single-vault, loopback-only reference. Not a deployable service.
import {createServer} from 'node:http';
import {createServer as createTlsServer} from 'node:https';
import {readFileSync} from 'node:fs';
import {MAX_SNAPSHOT,validateCiphertext,etag} from './contract.js';
import {openRelayStore,fail} from './store.js';
import {focusTestAssets} from './focus-test-assets.js';
const error=(status,code)=>Object.assign(Error(code),{status,code});
export async function startReferenceRelay({now=Date.now,file=null,initialize=false,consoleUI=false,focusUI=false,tls=null,port=0}={}){
 if(!Number.isInteger(port)||port<0||port>65535||(!tls&&port!==0))throw Error('Invalid loopback port');
 if(tls&&(file===null||initialize||!tls.key||!tls.cert))throw Error('TLS requires existing private vault and certificate');
 const scheme=tls?'https':'http';
 if(typeof consoleUI!=='boolean'||typeof focusUI!=='boolean')throw Error('Invalid console option');
 const assets=consoleUI?new Map([['/console/',['index.html','text/html; charset=utf-8']],['/console/app.js',['app.js','text/javascript; charset=utf-8']],['/console/style.css',['style.css','text/css; charset=utf-8']]].map(([path,[name,type]])=>[path,{type,bytes:readFileSync(new URL('./console/'+name,import.meta.url))}])):new Map();
 if(focusUI)for(const [k,v] of focusTestAssets())assets.set(k,v);
 const browserUI=consoleUI||focusUI;let dropReceipt=false;
 const store=openRelayStore({file,initialize,now});let uploads=0;
 const token=req=>/^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization??'')?.[1];
 const noBody=req=>fail(!req.headers['transfer-encoding']&&(req.headers['content-length']===undefined||req.headers['content-length']==='0'),400,'unexpected_body');
 const json=(res,status,value)=>{const data=Buffer.from(JSON.stringify(value));res.writeHead(status,{'content-type':'application/json','content-length':data.length});res.end(data)};
 const stamp=(res,pin)=>{res.setHeader('etag',etag(pin));res.setHeader('x-focus-epoch',pin.epoch);res.setHeader('x-focus-sha256',pin.digest)};
 const readBody=async req=>{
  fail(req.headers['content-type']==='application/octet-stream'&&!req.headers['transfer-encoding'],415,'binary_length_required');
  const raw=req.headers['content-length'];
  fail(typeof raw==='string'&&/^[1-9][0-9]{0,8}$/.test(raw),411,'length_required');
  const size=Number(raw);fail(size<=MAX_SNAPSHOT,413,'snapshot_too_large');
  const bytes=Buffer.alloc(size);let offset=0;
  for await(const chunk of req){fail(offset+chunk.length<=size,400,'invalid_length');chunk.copy(bytes,offset);offset+=chunk.length}
  fail(offset===size,400,'invalid_length');return bytes;
 };
 const handler=async(req,res)=>{
  res.setHeader('cache-control','no-store');res.setHeader('x-content-type-options','nosniff');res.setHeader('connection','close');
  try{
   // No browser CORS, proxies or non-loopback hosts in this reference.
   const host='127.0.0.1:'+server.address().port;
   fail(req.headers.host===host&&(!req.headers.origin||browserUI&&req.headers.origin===scheme+'://'+host),403,'loopback_only');
   if(browserUI)fail(!req.headers['sec-fetch-site']||['same-origin','none'].includes(req.headers['sec-fetch-site']),403,'cross_origin');
   res.setHeader('content-security-policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
   res.setHeader('referrer-policy','no-referrer');res.setHeader('x-frame-options','DENY');
   const method=req.method,path=req.url;
   if(method==='GET'&&assets.has(path)){
    noBody(req);const {type,bytes}=assets.get(path);res.writeHead(200,{'content-type':type,'content-length':bytes.length});return res.end(bytes);
   }
   if(method==='GET'&&path==='/v1/status'){
    noBody(req);return json(res,200,store.status(token(req)));
   }
   if(method==='POST'&&path==='/v1/invites'){
    noBody(req);return json(res,201,store.invite(token(req)));
   }
   if(method==='POST'&&path==='/v1/enroll'){
    noBody(req);return json(res,201,store.enroll(token(req)));
   }
   if(method==='GET'&&path==='/v1/devices'){
    noBody(req);return json(res,200,store.devices(token(req)));
   }
   if(method==='DELETE'&&path?.startsWith('/v1/devices/')){
    noBody(req);store.revoke(token(req),path.slice('/v1/devices/'.length));res.writeHead(204);return res.end();
   }
   if(path==='/v1/snapshot'&&method==='GET'){
    noBody(req);const {pin,bytes}=store.read(token(req));stamp(res,pin);
    if(bytes===null){res.writeHead(204);return res.end()}
    res.writeHead(200,{'content-type':'application/octet-stream','content-length':bytes.length});return res.end(bytes);
   }
   if(path==='/v1/snapshot'&&method==='PUT'){
    const credential=token(req),epoch=req.headers['x-focus-epoch'],tag=req.headers['if-match'];
    store.preflight(credential,epoch,tag);fail(uploads<2,429,'busy');uploads++;
    try{
     const bytes=await readBody(req);
     try{validateCiphertext(bytes)}catch{throw error(400,'invalid_envelope')}
     // SQLite transaction rechecks authorization and CAS after reading.
     const next=store.write(credential,epoch,tag,bytes);if(dropReceipt){dropReceipt=false;return res.destroy()}stamp(res,next);res.writeHead(204);return res.end();
    }finally{uploads--}
   }
   throw error(404,'unknown_route');
  }catch(e){
   if(!res.headersSent&&!res.destroyed){json(res,e.status??500,{error:e.status?e.code:'internal_error'})}
   else res.destroy();
  }
 };
 const options={requestTimeout:15000,headersTimeout:5000,maxHeaderSize:8192};
 let server;
 try{server=tls?createTlsServer({...options,key:tls.key,cert:tls.cert,minVersion:'TLSv1.2',handshakeTimeout:5000},handler):createServer(options,handler)}catch(e){store.close();throw e}
 server.maxConnections=8;server.setTimeout(15000,socket=>socket.destroy());
 // Always IPv4 loopback; explicit fixed port allowed only with TLS.
 try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve)})}
 catch(e){store.close();throw e}
 return {url:scheme+'://127.0.0.1:'+server.address().port,owner:store.owner,...(focusUI&&!tls?{dropNextReceipt:()=>{dropReceipt=true}}:{}),close:()=>new Promise((resolve,reject)=>server.close(e=>{try{store.close();if(e)reject(e);else resolve()}catch(err){reject(err)}}))};
}
