import test from 'node:test';
import assert from 'node:assert/strict';
import {openZip,resolveArchivePath,assembleSections,parseXml} from '../book-import.js';
import {zip,epubFixture,docxFixture} from './zip-fixtures.js';
test('stored and deflate ZIP32 entries round-trip',async()=>{
 const z=openZip(zip([['a','hello',{method:0}],['b','Привет']]));assert.equal(await z.text('a'),'hello');assert.equal(await z.text('b'),'Привет');assert.equal(z.has('missing'),false);await assert.rejects(z.text('missing'));
});
test('archive path traversal, duplicate names, encryption and unsupported methods fail closed',()=>{
 for(const entries of [[['../x','a']],[['/x','a']],[['x\\y','a']],[['x','1'],['x','2']],[['a','x',{flags:1}]],[['a','x',{method:99}]]])assert.throws(()=>openZip(zip(entries)));
});
test('declared expansion limits are enforced before extraction',()=>{
 assert.throws(()=>openZip(zip([['big','x',{size:16*1024*1024+1}]])));
 assert.throws(()=>openZip(zip(Array.from({length:5},(_,i)=>['x'+i,'a',{size:15*1024*1024}]))));
});
test('corrupt CRC and decompression overrun reject extraction',async()=>{
 await assert.rejects(openZip(zip([['a','x',{crc:0}]])).text('a'),/CRC/);
 await assert.rejects(openZip(zip([['a','long text',{size:1}]])).text('a'),/размер/i);
});
test('local and central identity mismatch and truncated archive reject',()=>{
 const b=zip([['a','x']]);b[30]=98;assert.throws(()=>openZip(b));assert.throws(()=>openZip(b.subarray(0,-1)));
});
test('relative EPUB resource resolution stays within archive',()=>{
 assert.equal(resolveArchivePath('OEBPS/pkg.opf','Text/one%20part.xhtml'),'OEBPS/Text/one part.xhtml');assert.equal(resolveArchivePath('OEBPS/pkg.opf','../chapter.xhtml'),'chapter.xhtml');
 for(const href of ['../../x','https://host/a','/x','%2e%2e/%2e%2e/x','a%2fb','a?x=1'])assert.throws(()=>resolveArchivePath('OEBPS/pkg.opf',href));
});
test('chapter positions are computed from combined word offsets',()=>{
 const b=assembleSections([{title:'A',text:'Один два.'},{title:'B',text:'Три четыре.'}]);assert.equal(b.text,'Один два.\n\nТри четыре.');assert.deepEqual(b.chapters.map(x=>[x.title,x.pos]),[['A',0],['B',2]]);
});
test('DTD and entity declarations rejected before DOM parsing',()=>assert.throws(()=>parseXml('<!DOCTYPE x [<!ENTITY x SYSTEM "https://invalid.example/x">]><x>&x;</x>'),/DTD/));
test('synthetic EPUB and DOCX fixtures are independently readable ZIPs',async()=>{
 assert.match(await openZip(epubFixture()).text('OEBPS/content.opf'),/Тест EPUB/);
 assert.match(await openZip(docxFixture()).text('word/document.xml'),/Начало/);
});
test('repeated decompression reads consume one shared archive budget',async()=>{
 const raw=Buffer.alloc(1024*1024,65),z=openZip(zip([['text',raw]]));
 for(let i=0;i<64;i++)await z.read('text');
 await assert.rejects(z.read('text'),/общий лимит/);
});
