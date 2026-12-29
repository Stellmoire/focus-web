import {assembleSections,MAX_SOURCE} from './book-import.js';

export const MAX_PDF_PAGES=1000;
const MAX_TEXT=5*1024*1024, DEADLINE=45000;
const encoder=new TextEncoder();
const local=path=>new URL(path,import.meta.url).href;
function check(condition,message){if(!condition)throw Error(message)}
function textBuilder(limit=MAX_TEXT){
 let parts=[],bytes=0,last='',lineStart=true;
 return {
  append(items){
   for(const item of items){
    if(typeof item?.str!=='string')continue;
    const value=item.str.replace(/\0/g,'').replace(/[\r\n\t]+/g,' ');
    const sep=value&&!lineStart&&last&&!/\s$/.test(last)&&!/^\s/.test(value)?' ':'';
    const next=sep+value+(item.hasEOL?'\n':'');
    bytes+=encoder.encode(next).length;check(bytes<=limit,'Текст PDF больше 5 МиБ.');
    if(next){parts.push(next);last=next;lineStart=next.endsWith('\n')}
   }
  },
  finish(){return parts.join('').replace(/[ \t]+\n/g,'\n').trim()}
 };
}
export function pageText(items){const b=textBuilder();b.append(items);return b.finish()}
async function extractPage(page,limit){
 const b=textBuilder(limit),reader=page.streamTextContent().getReader();
 let done=false;
 try{
  while(true){const result=await reader.read();if(result.done){done=true;break}b.append(result.value.items)}
  return b.finish();
 }finally{if(!done)reader.cancel().catch(()=>{});reader.releaseLock();page.cleanup()}
}
const metadataValue=(s,fallback='')=>typeof s==='string'&&s.trim()?s.replace(/\0/g,'').trim().slice(0,500):fallback;
export async function collectPdf(doc,fileName,progress=()=>{}){
 check(Number.isInteger(doc.numPages)&&doc.numPages>0&&doc.numPages<=MAX_PDF_PAGES,'PDF должен содержать от 1 до 1000 страниц.');
 check(await doc.getPermissions()===null,'Защищённые и зашифрованные PDF не поддерживаются.');
 const sections=[];let remaining=MAX_TEXT,skippedPages=0;
 for(let i=1;i<=doc.numPages;i++){
  const page=await doc.getPage(i),text=await extractPage(page,remaining);
  if(!/[\p{L}\p{Nd}]/u.test(text))skippedPages++;
  else{remaining-=encoder.encode(text).length+(sections.length?2:0);check(remaining>=0,'Текст PDF больше 5 МиБ.');sections.push({title:'Страница '+i,text})}
  progress(i,doc.numPages);
 }
 check(sections.length>0,'В PDF нет читаемого текстового слоя. Сканам требуется OCR.');
 const fallback=fileName.replace(/\.pdf$/i,'').slice(0,500)||'PDF';
 let info={};try{info=(await doc.getMetadata()).info??{}}catch{/* metadata is optional */}
 return {...assembleSections(sections),title:metadataValue(info.Title,fallback),author:metadataValue(info.Author),format:'PDF',skippedPages,totalPages:doc.numPages};
}
export async function importPdf(buffer,fileName='book.pdf',progress=()=>{}){
 check(buffer.byteLength>0&&buffer.byteLength<=MAX_SOURCE,'PDF больше 32 МиБ или пуст.');
 const data=new Uint8Array(buffer);
 check(new TextDecoder().decode(data.subarray(0,1024)).includes('%PDF-'),'Это не PDF.');
 check(typeof Worker==='function','Браузер не поддерживает отдельный PDF worker.');
 const pdfjs=await import('./vendor/pdfjs/pdf.min.mjs');
 let port,worker,task,timer;
 try{
  port=new Worker(local('./vendor/pdfjs/pdf.worker.min.mjs'),{type:'module',name:'focus-pdf'});
  const deadline=new Promise((_,reject)=>{
   timer=setTimeout(()=>reject(Error('PDF не обработан за 45 секунд. Попробуй разделить документ.')),DEADLINE);
   port.addEventListener('error',()=>reject(Error('PDF worker не запустился или завершился с ошибкой.')),{once:true});
  });
  const operation=(async()=>{
   worker=pdfjs.PDFWorker.create({port});
   task=pdfjs.getDocument({data,worker,cMapUrl:local('./vendor/pdfjs/cmaps/'),cMapPacked:true,
    useWorkerFetch:false,useWasm:false,useSystemFonts:true,disableFontFace:true,enableXfa:false,
    disableRange:true,disableStream:true,disableAutoFetch:true,stopAtErrors:true,
    isOffscreenCanvasSupported:false,isImageDecoderSupported:false,maxImageSize:1});
   return collectPdf(await task.promise,fileName,progress);
  })();
  return await Promise.race([operation,deadline]);
 }catch(e){
  if(e?.name==='PasswordException')throw Error('PDF защищён паролем. Защищённые PDF не поддерживаются.');
  throw e;
 }finally{
  clearTimeout(timer);
  // Never wait indefinitely for a failed or hostile worker to acknowledge destruction.
  try{task?.destroy().catch(()=>{})}catch{}
  try{worker?.destroy()}catch{}
  port?.terminate();
 }
}
