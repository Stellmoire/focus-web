import test from 'node:test';
import assert from 'node:assert/strict';
import {pageText,collectPdf,MAX_PDF_PAGES} from '../pdf-import.js';
const stream=items=>new ReadableStream({start(c){c.enqueue({items});c.close()}});
const page=items=>({streamTextContent:()=>stream(items),cleanup(){}});
const item=(str,hasEOL=false)=>({str,hasEOL});
test('PDF text segments preserve line boundaries and omit marked content',()=>{
 assert.equal(pageText([item('Hello'),item('world',true),{type:'beginMarkedContent'},item('Next line')]),'Hello world\nNext line');
});
test('PDF extraction preserves page numbers and reports missing text pages',async()=>{
 const pages=[page([item('Page one')]),page([]),page([item('Page three')])];
 const result=await collectPdf({numPages:3,getPermissions:async()=>null,getPage:async n=>pages[n-1],getMetadata:async()=>({info:{Title:'Book',Author:'Author'}})},'file.pdf');
 assert.equal(result.title,'Book');assert.equal(result.author,'Author');assert.equal(result.text,'Page one\n\nPage three');assert.deepEqual(result.chapters.map(x=>[x.title,x.pos]),[['Страница 1',0],['Страница 3',2]]);assert.equal(result.skippedPages,1);
});
test('PDF limits and encryption are rejected before page extraction',async()=>{
 for(const doc of [{numPages:MAX_PDF_PAGES+1,getPermissions:async()=>null},{numPages:1,getPermissions:async()=>new Set([4])}])await assert.rejects(collectPdf({...doc,getPage:()=>assert.fail('unexpected page extraction')},'a.pdf'));
});
test('textless PDF is not imported as a book',async()=>{
 await assert.rejects(collectPdf({numPages:1,getPermissions:async()=>null,getPage:async()=>page([])},'scan.pdf'),/текстов/i);
});
test('PDF extracted text size is bounded',async()=>{
 const value='a'.repeat(5*1024*1024+1);
 await assert.rejects(collectPdf({numPages:1,getPermissions:async()=>null,getPage:async()=>page([item(value)])},'large.pdf'),/5 МиБ/);
});
