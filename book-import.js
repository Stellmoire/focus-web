import {scan} from './core.js';

const MiB=1024*1024;
export const MAX_SOURCE=32*MiB;
const MAX_ENTRY=16*MiB, MAX_EXPANSION=64*MiB, MAX_TEXT=5*MiB, MAX_FILES=4096, MAX_CHAPTERS=2000;
const utf8=new TextDecoder('utf-8',{fatal:true});
const encoder=new TextEncoder();
const fail=message=>{throw new Error(message)};
const check=(condition,message)=>{if(!condition)fail(message)};
const badZip='Повреждён или не поддерживается ZIP-архив.';
const safeName=name=>typeof name==='string'&&name.length>0&&name.length<=1024&&!/[\x00-\x1f\x7f\\:]/.test(name)&&!name.startsWith('/')&&name.replace(/\/$/,'').split('/').every(part=>part&&part!=='.'&&part!=='..');
function decode(bytes){try{return utf8.decode(bytes)}catch{fail('Поддерживается только текст UTF-8.');}}
const crcTable=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=(c>>>1)^((c&1)?0xedb88320:0);return c>>>0});
function crc32(bytes){let c=0xffffffff;for(const b of bytes)c=(c>>>8)^crcTable[(c^b)&255];return (c^0xffffffff)>>>0;}

/** Single-volume ZIP32. No paths are ever written to disk or requested over HTTP. */
export function openZip(source){
 const bytes=source instanceof Uint8Array?source:new Uint8Array(source);
 check(bytes.length>=22&&bytes.length<=MAX_SOURCE,badZip);
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),u16=p=>view.getUint16(p,true),u32=p=>view.getUint32(p,true);
 let end=-1;
 for(let p=bytes.length-22;p>=Math.max(0,bytes.length-65557);p--)if(u32(p)===0x06054b50&&p+22+u16(p+20)===bytes.length){end=p;break}
 check(end>=0,badZip);
 const n=u16(end+10),size=u32(end+12),start=u32(end+16);
 check(u16(end+4)===0&&u16(end+6)===0&&u16(end+8)===n&&n>0&&n<=MAX_FILES&&start+size===end,badZip);
 const entries=new Map(),ranges=[];let total=0,p=start;
 for(let i=0;i<n;i++){
  check(p+46<=end&&u32(p)===0x02014b50,badZip);
  const flags=u16(p+8),method=u16(p+10),crc=u32(p+16),packed=u32(p+20),length=u32(p+24),nameSize=u16(p+28),extra=u16(p+30),comment=u16(p+32),disk=u16(p+34),offset=u32(p+42),next=p+46+nameSize+extra+comment;
  check(next<=end&&disk===0&&[0,8].includes(method)&&(flags&~0x080e)===0,badZip);
  check(length<=MAX_ENTRY&&packed<=MAX_SOURCE&&total+length<=MAX_EXPANSION,'Архив превышает лимит распаковки.');
  if(method===0)check(packed===length,badZip);
  const name=decode(bytes.subarray(p+46,p+46+nameSize));
  check(safeName(name)&&!entries.has(name),'Небезопасный или повторный путь в архиве.');
  check(offset+30<=start&&u32(offset)===0x04034b50&&u16(offset+6)===flags&&u16(offset+8)===method,badZip);
  const localName=u16(offset+26),localExtra=u16(offset+28),data=offset+30+localName+localExtra,finish=data+packed;
  check(data<=start&&finish<=start&&localName===nameSize&&decode(bytes.subarray(offset+30,offset+30+localName))===name,badZip);
  let regionEnd=finish;
  if(flags&8){
   // Data descriptors may have an optional signature. Match central sizes/CRC.
   const descriptor=(d)=>d+12<=start&&u32(d)===crc&&u32(d+4)===packed&&u32(d+8)===length;
   if(descriptor(finish))regionEnd=finish+12;
   else if(finish+16<=start&&u32(finish)===0x08074b50&&descriptor(finish+4))regionEnd=finish+16;
   else fail(badZip);
  }else check(u32(offset+14)===crc&&u32(offset+18)===packed&&u32(offset+22)===length,badZip);
  ranges.push([offset,regionEnd]);entries.set(name,{data,packed,length,method,crc});total+=length;p=next;
 }
 check(p===end,badZip);
 ranges.sort((a,b)=>a[0]-b[0]);for(let i=1;i<ranges.length;i++)check(ranges[i-1][1]<=ranges[i][0],badZip);
 let consumed=0;
 async function read(name){
  const entry=entries.get(name);check(entry&&!name.endsWith('/'),'В архиве отсутствует файл: '+name);
  check(consumed+entry.length<=MAX_EXPANSION,'Превышен общий лимит распаковки.');consumed+=entry.length;
  const packed=bytes.subarray(entry.data,entry.data+entry.packed);let result;
  if(entry.method===0)result=packed;
  else{
   let stream;
   try{stream=new DecompressionStream('deflate-raw')}catch{fail('Браузер не поддерживает распаковку EPUB/DOCX. Обнови браузер.')}
   const reader=new Blob([packed]).stream().pipeThrough(stream).getReader();
   result=new Uint8Array(entry.length);let written=0;
   try{
    while(true){
     const {done,value}=await reader.read();if(done)break;
     if(written+value.byteLength>result.length){await reader.cancel();fail('Размер распакованных данных не совпадает.')}
     result.set(value,written);written+=value.byteLength;
    }
    check(written===entry.length,'Размер распакованных данных не совпадает.');
   }finally{reader.releaseLock()}
  }
  check(crc32(result)===entry.crc,'Контрольная сумма CRC файла не совпадает.');
  return result;
 }
 return {has:name=>entries.has(name),read,text:async name=>decode(await read(name))};
}
export function resolveArchivePath(base,href){
 check(safeName(base)&&typeof href==='string'&&href.length>0&&href.length<=2048&&!/^[a-z][a-z0-9+.-]*:/i.test(href)&&!/[?#\\]/.test(href)&&!href.startsWith('/'),'Неподдерживаемая ссылка EPUB.');
 const path=base.split('/').slice(0,-1);
 for(const part of href.split('/')){
  let decoded;try{decoded=decodeURIComponent(part)}catch{fail('Некорректная ссылка EPUB.')}
  check(decoded&&!/[/\\:\x00-\x1f\x7f]/.test(decoded),'Небезопасная ссылка EPUB.');
  if(decoded==='.')continue;
  if(decoded==='..'){check(path.length>0,'Ссылка выходит за границы архива.');path.pop()}
  else path.push(decoded);
 }
 const result=path.join('/');check(safeName(result),'Небезопасная ссылка EPUB.');return result;
}
export function parseXml(text){
 // A bare HTML5 doctype is harmless; external/internal DTDs and entities are not needed.
 const clean=text.replace(/<!DOCTYPE\s+html\s*>/i,'');
 check(!/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(clean)&&!/<\?xml-stylesheet\b/i.test(clean),'DTD и внешние XML-сущности не поддерживаются.');
 const doc=new DOMParser().parseFromString(clean,'application/xml');
 check(doc.documentElement&&!doc.getElementsByTagNameNS('*','parsererror').length,'Повреждён XML-документ.');
 return doc;
}
const all=(node,local)=>Array.from(node?.getElementsByTagNameNS('*',local)??[]);
const first=(node,local)=>all(node,local)[0];
const value=(node,local)=>first(node,local)?.textContent?.trim()??'';
const compact=s=>s.replace(/\s+/gu,' ').trim();
const name=(s,fallback)=>compact(s??'').slice(0,500)||fallback;
const filename=s=>s.replace(/\.[^.]+$/,'').slice(0,500)||'Без названия';
export function assembleSections(sections){
 check(Array.isArray(sections)&&sections.length<=MAX_CHAPTERS,'Слишком много разделов.');
 let text='',bytes=0;const marks=[];
 for(const item of sections){
  const content=item.text.trim();if(!content)continue;
  const sep=text?'\n\n':'',extra=encoder.encode(content).length+sep.length;
  check(bytes+extra<=MAX_TEXT,'Текст книги больше 5 МиБ.');
  text+=sep;marks.push({offset:text.length,title:name(item.title,'Раздел '+(marks.length+1))});text+=content;bytes+=extra;
 }
 const words=scan(text);check(words.length>0,'В книге нет читаемого текста.');
 let pos=0;const chapters=[];
 for(const mark of marks){while(pos<words.length&&words[pos].end<=mark.offset)pos++;if(pos<words.length&&chapters.at(-1)?.pos!==pos)chapters.push({pos,title:mark.title,quote:'',note:''})}
 return {text,chapters};
}
const blocks=new Set(['p','h1','h2','h3','h4','h5','h6','li','blockquote','div','section','article','pre','td','th','tr','figcaption','dt','dd','hr']);
const ignoreHtml=new Set(['script','style','svg','math','template','noscript','head','iframe','object','audio','video','img']);
function xhtmlText(doc){
 const body=first(doc,'body');check(body,'В EPUB отсутствует тело главы.');
 const lines=[];let parts=[];
 const flush=()=>{const line=compact(parts.join(''));if(line)lines.push(line);parts=[]};
 // Iterative traversal avoids stack exhaustion in an untrusted XML tree.
 const stack=[[body,false]];
 while(stack.length){
  const [node,exit]=stack.pop();
  if(node.nodeType===3||node.nodeType===4){parts.push(node.nodeValue??'');continue}
  if(node.nodeType!==1)continue;
  const tag=node.localName.toLowerCase();if(ignoreHtml.has(tag))continue;
  if(exit){if(blocks.has(tag))flush();continue}
  if(tag==='br'){flush();continue}
  if(blocks.has(tag)){flush();stack.push([node,true])}
  for(let child=node.lastChild;child;child=child.previousSibling)stack.push([child,false]);
 }
 flush();return lines.join('\n\n');
}
export async function importEpub(bytes,fileName='book.epub'){
 const z=openZip(bytes);
 check(z.has('mimetype')&&(await z.text('mimetype'))==='application/epub+zip','Это не EPUB.');
 check(!z.has('META-INF/encryption.xml')&&!z.has('META-INF/rights.xml'),'DRM и зашифрованные EPUB не поддерживаются.');
 const container=parseXml(await z.text('META-INF/container.xml')),root=all(container,'rootfile').find(x=>x.getAttribute('media-type')==='application/oebps-package+xml')??first(container,'rootfile');
 const opf=root?.getAttribute('full-path');check(safeName(opf),'Некорректный путь к EPUB-пакету.');
 const doc=parseXml(await z.text(opf)),manifest=first(doc,'manifest'),spine=first(doc,'spine'),metadata=first(doc,'metadata');
 check(manifest&&spine,'В EPUB нет списка глав.');
 const items=new Map();for(const item of all(manifest,'item')){const id=item.getAttribute('id');check(id&&!items.has(id),'Повторный идентификатор EPUB.');items.set(id,item)}
 const refs=all(spine,'itemref');check(refs.length>0&&refs.length<=MAX_CHAPTERS,'Некорректный список глав EPUB.');
 const sections=[];let extracted=0;
 for(const ref of refs){
  if(ref.getAttribute('linear')==='no')continue;
  const item=items.get(ref.getAttribute('idref'));check(item,'Глава EPUB отсутствует в manifest.');
  check(['application/xhtml+xml','text/html'].includes(item.getAttribute('media-type')),'Поддерживаются только текстовые главы EPUB.');
  const href=resolveArchivePath(opf,item.getAttribute('href')),chapter=parseXml(await z.text(href)),text=xhtmlText(chapter);
  extracted+=encoder.encode(text).length+2;check(extracted<=MAX_TEXT,'Текст книги больше 5 МиБ.');
  sections.push({title:value(chapter,'h1')||value(chapter,'h2')||value(chapter,'title')||'Глава '+(sections.length+1),text});
 }
 return {...assembleSections(sections),title:name(value(metadata,'title'),filename(fileName)),author:name(value(metadata,'creator'),''),format:'EPUB'};
}
const wordNs=new Set(['http://schemas.openxmlformats.org/wordprocessingml/2006/main','http://purl.oclc.org/ooxml/wordprocessingml/main']);
const wordTag=(node,tag)=>node?.nodeType===1&&node.localName===tag&&wordNs.has(node.namespaceURI);
const wordAttr=(node,tag)=>{for(const ns of wordNs){const v=node?.getAttributeNS(ns,tag);if(v!==null&&v!==undefined)return v}return ''};
function paragraphText(p){
 const parts=[],stack=[];for(let child=p.lastChild;child;child=child.previousSibling)stack.push(child);
 while(stack.length){
  const node=stack.pop();if(node.nodeType!==1)continue;
  if(['del','moveFrom','p','txbxContent','instrText','delText'].some(tag=>wordTag(node,tag)))continue;
  if(wordTag(node,'t')){parts.push(node.textContent??'');continue}
  if(wordTag(node,'tab')){parts.push('\t');continue}
  if(wordTag(node,'br')||wordTag(node,'cr')){parts.push('\n');continue}
  for(let child=node.lastChild;child;child=child.previousSibling)stack.push(child);
 }
 return parts.join('').trim();
}
function heading(p){
 const pr=Array.from(p.children).find(x=>wordTag(x,'pPr'));if(!pr)return false;
 const style=Array.from(pr.children).find(x=>wordTag(x,'pStyle')),level=Array.from(pr.children).find(x=>wordTag(x,'outlineLvl'));
 return /^(heading[1-9]|заголовок[1-9])$/i.test(wordAttr(style,'val'))||/^[0-8]$/.test(wordAttr(level,'val'));
}
export async function importDocx(bytes,fileName='book.docx'){
 const z=openZip(bytes);
 check(z.has('[Content_Types].xml')&&z.has('word/document.xml'),'Это не поддерживаемый DOCX.');
 const types=parseXml(await z.text('[Content_Types].xml'));
 check(all(types,'Override').some(x=>x.getAttribute('PartName')==='/word/document.xml'&&x.getAttribute('ContentType')==='application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'),'Поддерживается обычный DOCX без макросов.');
 const doc=parseXml(await z.text('word/document.xml')),body=all(doc,'body').find(x=>wordTag(x,'body'));check(body,'В DOCX нет основного текста.');
 const sections=[];let title='Начало',lines=[],total=0;
 const flush=()=>{if(lines.length){sections.push({title,text:lines.join('\n\n')});lines=[];check(sections.length<=MAX_CHAPTERS,'Слишком много разделов.')}};
 const stack=[];for(let child=body.lastChild;child;child=child.previousSibling)stack.push(child);
 while(stack.length){
  const node=stack.pop();if(node.nodeType!==1)continue;
  if(['del','moveFrom','txbxContent','altChunk'].some(tag=>wordTag(node,tag)))continue;
  if(wordTag(node,'p')){
   const text=paragraphText(node);if(!text)continue;
   if(heading(node)){flush();title=text}
   total+=encoder.encode(text).length+2;check(total<=MAX_TEXT,'Текст книги больше 5 МиБ.');lines.push(text);continue;
  }
  for(let child=node.lastChild;child;child=child.previousSibling)stack.push(child);
 }
 flush();
 const metadata=z.has('docProps/core.xml')?parseXml(await z.text('docProps/core.xml')):null;
 return {...assembleSections(sections),title:name(value(metadata,'title'),filename(fileName)),author:name(value(metadata,'creator'),''),format:'DOCX'};
}
