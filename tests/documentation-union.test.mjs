import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {parseChmMetadata,classifyHelpId,buildDocumentationUnion,generateDocumentationUnion} from '../scripts/documentation-union.mjs';

const fixture=(id,code='public void Run()',assembly='ExampleAPI',version='17.1.30.0')=>Buffer.from(`<html><head><meta content='${id}' name='Microsoft.Help.Id'></head><body><strong>Сборка:</strong>&nbsp;${assembly} (в x.dll) Версия: ${version}<div id="x_code_Div1"><pre>${code}</pre></div><div id="x_code_Div2"><pre>Public Sub Run()</pre></div><p>Secret vendor prose must never appear in output</p></body></html>`);
const page=(id,code,assembly)=>parseChmMetadata(fixture(id,code,assembly),'sample.htm');
const xml=(id,assembly='ExampleAPI')=>({id,assembly,source_file:'Example.xml',summary:'XML prose must never appear'});

test('extracts canonical metadata, exact version, signature and raw-byte provenance without prose',()=>{
 const bytes=fixture('M:Example.Box.Run(System.Int32)','[ObsoleteAttribute("message")]\n<span>public</span> void Run(int count)');
 const p=parseChmMetadata(bytes,'member.htm');
 assert.equal(p.id,'M:Example.Box.Run(System.Int32)');assert.equal(p.signature,p.id);assert.equal(p.visibility,'public');assert.equal(p.version,'17.1.30.0');assert.equal(p.assembly,'ExampleAPI');assert.equal(p.sha256,createHash('sha256').update(bytes).digest('hex'));
 assert.ok(!JSON.stringify(p).includes('message'));assert.ok(!JSON.stringify(p).includes('vendor prose'));
});
test('language tabs, overload lists and member lists never inflate symbol union',()=>{
 const pages=[page('M:Example.Box.Run'),page('Overload:Example.Box.Run'),page('Methods.T:Example.Box'),page('Properties.T:Example.Box'),page('N:Example'),page('R:Example'),page('sample-guid')];
 const r=buildDocumentationUnion([],pages);assert.equal(r.records.length,1);assert.equal(r.summary.chm.pages,7);assert.equal(r.summary.chm.api_leaf_pages,1);assert.equal(r.summary.chm.page_categories.member_list,2);assert.equal(classifyHelpId('Operators.T:Example.Box'),'member_list');assert.equal(classifyHelpId('Fields.T:Example.Box'),'member_list');assert.equal(classifyHelpId('Events.T:Example.Box'),'member_list');
});
test('keeps assemblies and overload signatures separate while folding conservative spelling aliases',()=>{
 const r=buildDocumentationUnion([xml('M:Example.Box+Nested.Run()'),xml('M:Example.Box.Nested.Run','OtherAPI')],[page('M:Example.Box.Nested.Run'),page('M:Example.Box.Nested.Run(System.Int32)'),page('M:Example.Box.Nested.Run(System.Double)')]);
 assert.equal(r.summary.xml.assembly_qualified_symbols,2);assert.equal(r.summary.union.assembly_qualified_symbols,4);assert.equal(r.summary.chm.matched_by_spelling_alias_pages,1);assert.equal(r.summary.chm.additional_symbols,2);assert.equal(r.records.find(r=>r.key==='ExampleAPI|M:Example.Box.Nested.Run').provenance.length,2);
});
test('duplicate pages and XML evidence retain provenance but add no extra symbols',()=>{
 const p=page('T:Example.Box','public class Box');const r=buildDocumentationUnion([xml(p.id),xml(p.id)],[p,{...p,page:'duplicate.htm'}]);
 assert.equal(r.summary.xml.source_records,2);assert.equal(r.summary.xml.assembly_qualified_symbols,1);assert.equal(r.summary.chm.unique_leaf_keys,1);assert.equal(r.records.length,1);assert.equal(r.records[0].provenance.length,4);
 const missing=buildDocumentationUnion([],[p,{...p,page:'duplicate.htm'}]);assert.equal(missing.summary.chm.additional_leaf_pages,2);assert.equal(missing.summary.chm.additional_symbols,1);assert.deepEqual(missing.summary.chm.additional_by_kind,{T:1});
});
test('protected and implicit declarations remain classified without capability or verification promotion',()=>{
 const r=buildDocumentationUnion([],[page('M:Example.Box.Run','protected internal void Run()'),page('M:Example.IFoo.Run','void Run()')]);
 assert.equal(r.summary.chm.additional_leaf_pages_by_visibility['protected internal'],1);assert.equal(r.summary.chm.additional_leaf_pages_by_visibility.unspecified,1);assert.ok(!r.records.some(r=>'status' in r||'engineering_capability' in r||'verified' in r));
});
test('missing assembly leaves are explicitly unresolved and excluded from union',()=>{
 const p={...page('T:Example.Box'),assembly:null};const r=buildDocumentationUnion([],[p]);assert.equal(r.records.length,0);assert.deepEqual(r.summary.chm.unresolved_leaf_pages,['sample.htm']);assert.throws(()=>buildDocumentationUnion([{id:'T:X'}],[]),/lacks assembly/);
});
test('CLI generator produces a compact hash-bound summary and optional local provenance index',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'documentation-union-'));
 try{
  const symbolsFile=path.join(dir,'symbols.jsonl'),summaryFile=path.join(dir,'summary.json'),localIndexFile=path.join(dir,'local.jsonl');
  await writeFile(symbolsFile,JSON.stringify(xml('T:Example.Box'))+'\n');await writeFile(path.join(dir,'member.htm'),fixture('M:Example.Box.Run'));
  const first=await generateDocumentationUnion({htmlDirectory:dir,symbolsFile,summaryFile,localIndexFile});const second=await generateDocumentationUnion({htmlDirectory:dir,symbolsFile,summaryFile});
  assert.deepEqual(first,second);assert.equal(first.union.assembly_qualified_symbols,2);assert.match(first.provenance.html_manifest_sha256,/^[a-f0-9]{64}$/);assert.ok((await readFile(summaryFile,'utf8')).length<5000);assert.ok(!(await readFile(localIndexFile,'utf8')).includes('prose'));assert.equal((await readFile(localIndexFile,'utf8')).trim().split('\n').length,2);
 }finally{await rm(dir,{recursive:true,force:true});}
});
