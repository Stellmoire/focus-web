// In-memory, single-vault, loopback-only reference. Not a deployable service.
import {createServer} from 'node:http';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {MAX_SNAPSHOT,ZERO_DIGEST,isToken,isId,validateCiphertext,etag} from './contract.js';
const secret=()=>randomBytes(32).toString('hex');
const digest=b=>createHash('sha256').update(b).digest('hex');
const error=(status,code)=>Object.assign(Error(code),{status,code});
const fail=(ok,status,code)=>{if(!ok)throw error(status,code)};
const MAX_DEVICES=32,MAX_INVITES=16,INVITE_TTL=5*60*1000;
export async function startReferenceRelay({now=Date.now}={}){
 const epoch=randomUUID(),ownerId=randomUUID(),ownerToken=secret();
 const devices=new Map([[ownerId,{id:ownerId,role:'owner',hash:digest(ownerToken)}]]);
 const credentials=new Map([[digest(ownerToken),ownerId]]),invites=new Map();
 let pin={epoch,revision:0,digest:ZERO_DIGEST},ciphertext=null,uploads=0;
 const auth=req=>{
  const token=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization??'')?.[1];
  const d=token&&devices.get(credentials.get(digest(token)));
  fail(d,401,'unauthorized');return d;
 };
 const owner=req=>{const d=auth(req);fail(d.role==='owner',403,'owner_required');return d};
 const noBody=req=>fail(!req.headers['transfer-encoding']&&(req.headers['content-length']===undefined||req.headers['content-length']==='0'),400,'unexpected_body');
 const json=(res,status,value)=>{const data=Buffer.from(JSON.stringify(value));res.writeHead(status,{'content-type':'application/json','content-length':data.length});res.end(data)};
 const stamp=res=>{res.setHeader('etag',etag(pin));res.setHeader('x-focus-epoch',epoch);res.setHeader('x-focus-sha256',pin.digest)};
 const prune=()=>{for(const [h,expires] of invites)if(expires<=now())invites.delete(h)};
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
   fail(req.headers.host==='127.0.0.1:'+server.address().port&&!req.headers.origin,403,'loopback_only');
   const method=req.method,path=req.url;
   if(method==='POST'&&path==='/v1/invites'){
    owner(req);noBody(req);prune();fail(invites.size<MAX_INVITES,429,'invite_limit');
    const invitation=secret(),expiresAt=now()+INVITE_TTL;invites.set(digest(invitation),expiresAt);
    return json(res,201,{invitation,expiresAt});
   }
   if(method==='POST'&&path==='/v1/enroll'){
    noBody(req);prune();
    const invitation=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization??'')?.[1];
    fail(isToken(invitation)&&invites.has(digest(invitation)),401,'invalid_invitation');
    fail(devices.size<MAX_DEVICES,429,'device_limit');
    invites.delete(digest(invitation));const token=secret(),id=randomUUID(),hash=digest(token);
    devices.set(id,{id,role:'device',hash});credentials.set(hash,id);
    return json(res,201,{deviceId:id,token});
   }
   if(method==='GET'&&path==='/v1/devices'){
    owner(req);noBody(req);return json(res,200,{devices:[...devices.values()].map(({id,role})=>({id,role}))});
   }
   if(method==='DELETE'&&path?.startsWith('/v1/devices/')){
    owner(req);noBody(req);const id=path.slice('/v1/devices/'.length);fail(isId(id)&&id!==ownerId,400,'invalid_device');
    const target=devices.get(id);fail(target,404,'unknown_device');
    credentials.delete(target.hash);devices.delete(id);res.writeHead(204);return res.end();
   }
   if(path==='/v1/snapshot'&&method==='GET'){
    auth(req);noBody(req);stamp(res);
    if(!ciphertext){res.writeHead(204);return res.end()}
    res.writeHead(200,{'content-type':'application/octet-stream','content-length':ciphertext.length});return res.end(ciphertext);
   }
   if(path==='/v1/snapshot'&&method==='PUT'){
    auth(req);fail(req.headers['if-match']!==undefined,428,'precondition_required');
    fail(req.headers['x-focus-epoch']===epoch&&req.headers['if-match']===etag(pin),412,'revision_conflict');
    fail(uploads<2,429,'busy');uploads++;
    try{
     const bytes=await readBody(req);
     try{validateCiphertext(bytes)}catch{throw error(400,'invalid_envelope')}
     // Recheck both the credential and CAS after the asynchronous read.
     auth(req);fail(req.headers['x-focus-epoch']===epoch&&req.headers['if-match']===etag(pin),412,'revision_conflict');
     fail(pin.revision<Number.MAX_SAFE_INTEGER,409,'revision_limit');
     const next={epoch,revision:pin.revision+1,digest:digest(bytes)};
     ciphertext=bytes;pin=next;stamp(res);res.writeHead(204);return res.end();
    }finally{uploads--}
   }
   throw error(404,'unknown_route');
  }catch(e){
   if(!res.headersSent&&!res.destroyed){json(res,e.status??500,{error:e.code??'internal_error'})}
   else res.destroy();
  }
 };
 const server=createServer({requestTimeout:15000,headersTimeout:5000,maxHeaderSize:8192},handler);
 server.maxConnections=8;server.setTimeout(15000,socket=>socket.destroy());
 // No CLI, no configuration to bind an external address, random port only.
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
 return {url:'http://127.0.0.1:'+server.address().port,owner:{deviceId:ownerId,token:ownerToken},close:()=>new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()))};
}
