// Explicit caller-driven reference client. Not imported by the PWA.
import {MAX_SNAPSHOT,ZERO_DIGEST,isToken,isId,validateCiphertext,validatePin,etag,verifyAdvance} from './contract.js';
const check=(x,m)=>{if(!x)throw Error(m)};
const sha=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('');
export class RelayError extends Error{
 constructor(status){super('Relay HTTP '+status);this.status=status;this.name='RelayError'}
}
function readPin(res){
 const tag=/^"((?:0|[1-9][0-9]*))-([a-f0-9]{64})"$/.exec(res.headers.get('etag')??'');
 check(tag&&tag[2]===res.headers.get('x-focus-sha256'),'Invalid relay receipt');
 return validatePin({epoch:res.headers.get('x-focus-epoch'),revision:Number(tag[1]),digest:tag[2]});
}
async function boundedBody(res,limit){
 const raw=res.headers.get('content-length');
 check(raw!==null&&/^(0|[1-9][0-9]{0,8})$/.test(raw)&&Number(raw)<=limit,'Invalid response length');
 const expected=Number(raw),reader=res.body?.getReader(),bytes=new Uint8Array(expected);let pos=0;
 check(reader,'Missing response body');
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;check(pos+value.length<=expected,'Oversized response');bytes.set(value,pos);pos+=value.length}
  check(pos===expected,'Truncated response');return bytes;
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
}
export function relayClient(endpoint,token){
 const url=new URL(endpoint);
 check(['http:','https:'].includes(url.protocol)&&url.hostname==='127.0.0.1'&&url.port&&url.pathname==='/'&&!url.search&&!url.hash&&!url.username&&!url.password,'Only explicit loopback reference endpoint supported');
 check(isToken(token),'Invalid relay credential');
 const request=async(path,{method='GET',headers={},body,status}={})=>{
  const res=await fetch(url.origin+path,{method,headers:{authorization:'Bearer '+token,...headers},body,redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(20000)});
  if(!status.includes(res.status)){await res.body?.cancel();throw new RelayError(res.status)}
  return res;
 };
 const json=async res=>{try{check(res.headers.get('content-type')==='application/json','Invalid JSON response');return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await boundedBody(res,16384)))}catch(e){if(res.body&&!res.body.locked)await res.body.cancel().catch(()=>{});throw e}};
 return {
  async status(){const d=await json(await request('/v1/status',{status:[200]}));check(isId(d.deviceId)&&isId(d.epoch)&&['owner','device'].includes(d.role)&&Number.isSafeInteger(d.revision)&&d.revision>=0,'Invalid relay status');return d},
  async invite(){const data=await json(await request('/v1/invites',{method:'POST',status:[201]}));check(isToken(data.invitation)&&Number.isSafeInteger(data.expiresAt),'Invalid invitation');return data},
  async enroll(){const data=await json(await request('/v1/enroll',{method:'POST',status:[201]}));check(isId(data.deviceId)&&isToken(data.token),'Invalid enrollment');return data},
  async devices(){return json(await request('/v1/devices',{status:[200]}))},
  async revoke(id){check(isId(id),'Invalid device ID');await request('/v1/devices/'+id,{method:'DELETE',status:[204]})},
  async read(previous=null){
   const res=await request('/v1/snapshot',{status:[200,204]});
   try{
    const pin=verifyAdvance(previous,readPin(res));
    if(res.status===204){check(pin.revision===0&&pin.digest===ZERO_DIGEST,'Invalid empty receipt');return {pin,bytes:null}}
    check(pin.revision>0&&res.headers.get('content-type')==='application/octet-stream','Invalid snapshot receipt');
    const bytes=await boundedBody(res,MAX_SNAPSHOT);validateCiphertext(bytes);check(await sha(bytes)===pin.digest,'Snapshot digest mismatch');
    return {pin,bytes};
   }catch(e){if(res.body&&!res.body.locked)await res.body.cancel().catch(()=>{});throw e}
  },
  async write(previous,input){
   const pin=validatePin(previous);validateCiphertext(input);const bytes=new Uint8Array(input),expectedDigest=await sha(bytes);
   const res=await request('/v1/snapshot',{method:'PUT',headers:{'content-type':'application/octet-stream','if-match':etag(pin),'x-focus-epoch':pin.epoch},body:bytes,status:[204]});
   const next=verifyAdvance(pin,readPin(res));
   check(next.revision===pin.revision+1&&next.digest===expectedDigest,'Write receipt mismatch; outcome uncertain');
   return next;
  }
 };
}
