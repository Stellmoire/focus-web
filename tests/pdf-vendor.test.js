import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
test('PDF.js vendored file identity and offline asset inventory',async()=>{
 const root=fileURLToPath(new URL('../vendor/pdfjs/',import.meta.url));
 const provenance=JSON.parse(await readFile(path.join(root,'provenance.json'),'utf8'));
 assert.equal(provenance.version,'6.5.438');
 const files=(await readdir(root,{recursive:true,withFileTypes:true})).filter(x=>x.isFile()).map(x=>path.relative(root,path.join(x.parentPath??x.path,x.name))).filter(x=>x!=='provenance.json').sort();
 assert.deepEqual(files,Object.keys(provenance.files).sort());
 const manifest=await readFile(new URL('../sw.js',import.meta.url),'utf8');
 for(const [name,sha] of Object.entries(provenance.files)){
  assert.equal(createHash('sha256').update(await readFile(path.join(root,name))).digest('hex'),sha,name);
  if(name.endsWith('.mjs')||name.endsWith('.bcmap'))assert.ok(manifest.includes('./vendor/pdfjs/'+name),name);
 }
});
