import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,copyFile,readFile,writeFile,rm,readdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import os from 'node:os';
import path from 'node:path';

const root=fileURLToPath(new URL('..',import.meta.url));
const files=['mcp/vision/passport-core/geometry.mjs','mcp/vision/passport-core/v1.mjs','docs/examples/passport-core/check.mjs','docs/examples/passport-core/four-holes.json'];
const clone=structuredClone;
async function isolated(t){
 const dir=await mkdtemp(path.join(os.tmpdir(),'portable-passport-core-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 for(const file of files)await copyFile(path.join(root,file),path.join(dir,path.basename(file)));
 assert.deepEqual((await readdir(dir)).sort(),['check.mjs','four-holes.json','geometry.mjs','v1.mjs']);
 return {dir,fixture:JSON.parse(await readFile(path.join(dir,'four-holes.json'),'utf8'))};
}
function run(dir,file='four-holes.json'){
 const r=spawnSync(process.execPath,['check.mjs',file],{cwd:dir,encoding:'utf8'});
 assert.equal(r.error,undefined);assert(!r.stderr,r.stderr);const output=JSON.parse(r.stdout);
 assert.equal(output.ready_for_construction,false);assert.equal(r.status,output.contract_ok?0:1);return output;
}

test('standalone JSON contract works outside Harness, missing or ambiguous references fail closed',async t=>{
 const {dir,fixture}=await isolated(t);
 assert.deepEqual(run(dir),{contract_ok:true,ready_for_construction:false,versions:{geometry:'1.1.0',scope:'1.2.0'},issues:[]});
 const cases=[
  ['lost contour',f=>f.observations.pop(),'CONTOUR_VIEW_COUNT'],
  ['lost view IDs',f=>f.observations.forEach(o=>delete o.view_id),'CONTOUR_OBSERVATION_INVALID'],
  ['unknown view',f=>f.observations[3].view_id='foreign','CONTOUR_MAPPING_UNPROVED'],
  ['duplicate contour ID',f=>f.observations[3].id=f.observations[0].id,'CONTOUR_OBSERVATION_REFERENCE_INVALID'],
  ['unknown feature',f=>f.observations[3].feature_id='foreign','CONTOUR_MAPPING_UNPROVED'],
  ['lost group',f=>f.groups=[],'GROUP_MAPPING_UNPROVED'],
  ['collapsed anchors',f=>f.support_options[0].anchors_px=[[10,100],[10,100]],'SUPPORT_PAIR_INCOMPLETE'],
  ['missing extension',f=>delete f.support_options[0].extension_ids,'SUPPORT_PAIR_INCOMPLETE'],
  ['duplicate support ID',f=>f.support_options.push({...f.support_options[0],ref:'foreign'}),'SUPPORT_AMBIGUOUS'],
  ['lost binding',f=>f.bindings=[],'BINDING_MAPPING_UNPROVED'],
  ['wrong support',f=>f.bindings[0].support_id='foreign','SUPPORT_NOT_FOUND'],
  ['lost provenance',f=>delete f.body.features[1].parameters.diameter.provenance,'PROVENANCE_REQUIRED'],
  ['lost source reference',f=>delete f.body.features[1].parameters.diameter.source_ref,'READING_REFERENCE_UNPROVED'],
  ['lost dependency reference',f=>delete f.body.features[0].parameters.half.provenance.from,'FORMULA_OR_SOURCE_UNPROVED'],
  ['discarded parameter and requirement',f=>{delete f.body.features[1].parameters.diameter;f.body.features[1].required=f.body.features[1].required.filter(k=>k!=='diameter');},'PARAMETER_MAPPING_UNPROVED'],
  ['foreign but known reading',f=>{const p=f.body.features[1].parameters.diameter;p.candidate_ids=['m-width'];p.source_ref='m-width';},'PARAMETER_MAPPING_UNPROVED'],
  ['wrong group feature',f=>{f.groups[0].feature_ids=['stock'];f.observations.forEach(o=>o.feature_id='stock');},'GROUP_MAPPING_UNPROVED'],
  ['changed size',f=>f.body.features[0].parameters.width.value=44,'FORMULA_OR_SOURCE_UNPROVED'],
  ['stale revision',f=>f.request_scope.revision--,'REVISION_STALE'],
  ['foreign drawing',f=>f.request_scope.drawing_id='other','DRAWING_MISMATCH'],
  ['foreign source',f=>f.request_scope.source_sha256='other','SOURCE_MISMATCH']
 ];
 for(const [name,mutate,reason] of cases){
  const input=clone(fixture);mutate(input);await writeFile(path.join(dir,'case.json'),JSON.stringify(input));
  const output=run(dir,'case.json');assert.equal(output.contract_ok,false,name);assert(output.issues.some(i=>i.code===reason||i.reason===reason),name+': '+JSON.stringify(output));
 }
});

test('external revision guard precedes invalidation; independent readings and stale support evidence stay separate',async t=>{
 const {dir}=await isolated(t);
 const script=`import {readFile} from 'node:fs/promises';
 import assert from 'node:assert/strict';
 import {invalidateDependentFacts,provenanceIssues} from './geometry.mjs';
 import {checkRevision,sameSupportEvidence} from './v1.mjs';
 const f=JSON.parse(await readFile('four-holes.json','utf8'));
 assert(!sameSupportEvidence({status:'candidate'},{status:'candidate'}));
 const body=structuredClone(f.body);body.features[0].parameters.width.value=44;
 assert.equal(checkRevision(f.scope,{...f.scope,revision:6}).reason,'REVISION_STALE');
 assert.equal(body.features[0].parameters.half.status,'derived');
 assert(checkRevision(f.scope,f.request_scope).ok);
 const result=invalidateDependentFacts(f.body,body,{revision:8});
 assert.deepEqual(result.invalidated.sort(),['holes.offset','stock.half']);
 assert.deepEqual(result.steps,['stock-step','holes-step']);
 assert.deepEqual(body.features[1].parameters.diameter,f.body.features[1].parameters.diameter);
 assert(provenanceIssues(body,{requireProvenance:true}).length);
 for(const [idx,key] of [[0,'half'],[1,'offset']]){const p=body.features[idx].parameters[key];p.value=22;p.status='derived';delete p.provenance.invalidated_by;delete p.provenance.invalidated_revision;}
 assert.deepEqual(provenanceIssues(body,{requireProvenance:true}),[]);`;
 const r=spawnSync(process.execPath,['--input-type=module','-e',script],{cwd:dir,encoding:'utf8'});
 assert.equal(r.status,0,r.stderr);assert.equal(r.error,undefined);
});
