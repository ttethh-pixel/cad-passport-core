import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {attachDocumentationUnion} from '../scripts/build-coverage.mjs';
import {getCoverage} from '../mcp/coverage.mjs';
import {validateDocumentationAccounting} from '../mcp/documentation-accounting.mjs';
const digest=x=>createHash('sha256').update(x).digest('hex'),xmlHash='a'.repeat(64),unionHash='b'.repeat(64);
async function fixture(){
 const old={key:'A|T:TFlex.Model.Document',id:'T:TFlex.Model.Document',assembly:'A',kind:'type',domain:'document',status:'candidate',reason:'Original XML classification',operation_ids:[],evidence:[]};
 const registry={schema_version:1,symbols:[old],capability_groups:[{role:'engineering_operation',engineering_capability:true,status:'candidate',domain:'document'}],summary:{total_symbols:1},provenance:{inputs:[{path:'symbols.jsonl',sha256:xmlHash}]}};
 const record=(id)=>({key:`A|${id}`,id,assembly:'A',provenance:[{kind:'chm_leaf',id,signature:id,assembly:'A',page:'synthetic.htm',sha256:'c'.repeat(64),version:'17.1.30.0',visibility:'public'}]});
 await attachDocumentationUnion(registry,[record(old.id),record('M:TFlex.Model.Document.Read')],{union_sha256:unionHash,xml_symbols_sha256:xmlHash});
 const report={schema_version:1,xml:{assembly_qualified_symbols:1},union:{assembly_qualified_symbols:2},chm:{additional_symbols:1,pages:2,api_leaf_pages:2,unresolved_leaf_pages:[],leaf_versions:{'17.1.30.0':2}},provenance:{symbols_sha256:xmlHash,union_sha256:unionHash}};
 return {registry,report,old};
}
test('optional attachment preserves XML records and capabilities while exposing full searchable union',async()=>{
 const {registry,report,old}=await fixture(),dir=await mkdtemp(path.join(tmpdir(),'documentation-integrated-'));
 try{
  assert.strictEqual(registry.symbols[0],old);assert.equal(registry.symbols.length,1);assert.equal(registry.capability_groups.length,1);assert.equal(registry.documentation_symbols.length,1);
  const file=path.join(dir,'registry.json'),documentationSummaryFile=path.join(dir,'summary.json');await writeFile(file,JSON.stringify(registry));await writeFile(documentationSummaryFile,JSON.stringify(report));
  const out=await getCoverage({domain:'document',status:'documented'},{file,documentationSummaryFile});assert.equal(out.matched,1);assert.equal(out.results[0].id,'M:TFlex.Model.Document.Read');assert.equal(out.xml_summary.total_symbols,0);assert.equal(out.documentation_accounting.union_classification_ratio,1);assert.equal(out.documentation_accounting.pending_union_classification,0);
  const all=await getCoverage({summary:true},{file,documentationSummaryFile});assert.equal(all.summary.total_symbols,2);assert.equal(all.xml_summary.total_symbols,1);assert.equal(all.summary.full_engineering_capability_coverage.total,1);assert.equal(all.summary.full_engineering_capability_coverage.verified,0);assert.equal(all.global_summary.total_symbols,1);
  registry.documentation_symbols[0].status='verified';await writeFile(file,JSON.stringify(registry));const invalid=await getCoverage({summary:true},{file,documentationSummaryFile});assert.equal(invalid.documentation_accounting.status,'invalid');assert.equal(invalid.summary.total_symbols,1);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('attachment validation rejects stale bindings, duplicates, promotions and malformed triage even with refreshed content hash',async()=>{
 const {registry,report}=await fixture();assert.equal(validateDocumentationAccounting(registry,report).classified_union_symbols,2);
 const mutations=[r=>r.documentation_union.provenance.xml_symbols_sha256='d'.repeat(64),r=>r.documentation_union.provenance.union_sha256='d'.repeat(64),r=>r.documentation_symbols[0].key=r.symbols[0].key,r=>r.documentation_symbols[0].domain='unknown',r=>r.documentation_symbols[0].reason='',r=>r.documentation_symbols[0].status='verified',r=>r.documentation_symbols[0].operation_ids=['run'],r=>r.documentation_symbols[0].installed_member_reconciliation='available',r=>r.documentation_symbols[0].evidence=[],r=>r.documentation_union.additional_symbols_classified=0,r=>r.documentation_symbols[0].accessibility_uncertain=true];
 for(const mutate of mutations){const r=structuredClone(registry);mutate(r);r.documentation_union.provenance.documentation_symbols_sha256=digest(JSON.stringify(r.documentation_symbols));assert.throws(()=>validateDocumentationAccounting(r,report));}
 const changed=structuredClone(registry);changed.documentation_symbols[0].reason='changed';assert.throws(()=>validateDocumentationAccounting(changed,report),/fingerprint/);
});
test('optional real isolated attachment exposes all 23213 symbols with 281 capabilities unchanged',{skip:!process.env.TFLEX_DOCUMENTATION_INTEGRATED_REGISTRY},async()=>{
 const file=process.env.TFLEX_DOCUMENTATION_INTEGRATED_REGISTRY,registry=JSON.parse(await readFile(file,'utf8'));const out=await getCoverage({summary:true},{file});
 assert.equal(registry.symbols.length,17929);assert.equal(registry.documentation_symbols.length,5284);assert.equal(out.matched,23213);assert.equal(out.documentation_accounting.union_classification_ratio,1);assert.equal(out.summary.full_engineering_capability_coverage.total,281);assert.equal(out.summary.full_engineering_capability_coverage.verified,0);assert.equal(out.xml_summary.total_symbols,17929);
 for(const domain of new Set(registry.documentation_symbols.map(s=>s.domain))){const result=await getCoverage({domain,summary:true},{file});assert.equal(result.matched,[...registry.symbols,...registry.documentation_symbols].filter(s=>s.domain===domain).length);}
});
