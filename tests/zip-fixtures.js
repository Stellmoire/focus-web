import {deflateRawSync} from 'node:zlib';
const crc=(bytes)=>{let c=0xffffffff;for(const b of bytes){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0)}return (c^0xffffffff)>>>0};
export function zip(entries){
 const local=[],central=[];let offset=0;
 for(const entry of entries){
  const [name,content,options={}]=entry,raw=Buffer.from(content),n=Buffer.from(name),method=options.method??8,packed=method===0?raw:deflateRawSync(raw);
  const flags=0x800|(options.flags??0),crc32=options.crc??crc(raw),declared=options.size??raw.length;
  const l=Buffer.alloc(30),c=Buffer.alloc(46);l.writeUInt32LE(0x04034b50,0);l.writeUInt16LE(20,4);l.writeUInt16LE(flags,6);l.writeUInt16LE(method,8);l.writeUInt32LE(crc32,14);l.writeUInt32LE(packed.length,18);l.writeUInt32LE(declared,22);l.writeUInt16LE(n.length,26);
  c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(flags,8);c.writeUInt16LE(method,10);c.writeUInt32LE(crc32,16);c.writeUInt32LE(packed.length,20);c.writeUInt32LE(declared,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(offset,42);
  local.push(l,n,packed);central.push(c,n);offset+=l.length+n.length+packed.length;
 }
 const directory=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...local,directory,end]);
}
const xhtml=(heading,body)=>'<html xmlns="http://www.w3.org/1999/xhtml"><head><title>'+heading+'</title></head><body><h1>'+heading+'</h1><p>'+body+'</p><script>NO_SCRIPT</script><img src="https://invalid.example/never"/></body></html>';
export function epubFixture(){
 return zip([
 ['mimetype','application/epub+zip',{method:0}],
 ['META-INF/container.xml','<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
 ['OEBPS/content.opf','<package xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Тест EPUB</dc:title><dc:creator>Автор EPUB</dc:creator></metadata><manifest><item id="b" href="Text/two.xhtml" media-type="application/xhtml+xml"/><item id="a" href="Text/one%20part.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>'],
 ['OEBPS/Text/two.xhtml',xhtml('Глава вторая','Другая строка.')],
 ['OEBPS/Text/one part.xhtml',xhtml('Глава первая','Первый абзац.')],
 ]);
}
export function docxFixture(){
 const w='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
 return zip([
 ['[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'],
 ['docProps/core.xml','<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Тест DOCX</dc:title><dc:creator>Автор DOCX</dc:creator></cp:coreProperties>'],
 ['word/document.xml','<w:document xmlns:w="'+w+'"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Начало</w:t></w:r></w:p><w:p><w:r><w:t>Обычный текст.</w:t><w:br/><w:t>Следующая строка.</w:t></w:r><w:del><w:r><w:delText>NO_DELETED</w:delText></w:r></w:del></w:p><w:p><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:r><w:t>Конец</w:t></w:r></w:p><w:p><w:r><w:t>Последний абзац.</w:t></w:r></w:p></w:body></w:document>'],
 ]);
}
