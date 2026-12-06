import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {saveCandidate,promoteCandidate} from '../mcp/recipes.mjs';
import {listWorkflows,describeWorkflow,loadWorkflow,saveWorkflowCandidate,previewWorkflowCandidate} from '../mcp/workflows.mjs';

const schema={type:'object',additionalProperties:false,required:['size'],properties:{size:{type:'number',exclusiveMinimum:0}}};
const steps=[{key:'cube',id:'create_block',args:{x_mm:{$param:'size'},y_mm:{$param:'size'},z_mm:{$param:'size'}}},{key:'hole',id:'hole',args:{target_ref:{$step:'cube'},diameter_mm:2,mode:'through'}}];
async function fixture(code=JSON.stringify({version:1,steps}),name='cube_hole') {
  const root=await mkdtemp(path.join(os.tmpdir(),'tflex-workflows-'));
  const recipe=await saveCandidate({name,code,metadata:{kind:'workflow',inputSchema:schema,title:'Куб и отверстие'}},root);
  const evidencePath=path.join(root,'proof.json');await writeFile(evidencePath,JSON.stringify({status:'passed',source_sha256:recipe.source_sha256,checks:[{passed:true}],tflex_version:'17.1.33',run_id:'workflow-test'}));
  await promoteCandidate(name,{reviewer:'test reviewer',evidencePath},root);return {root,name};
}
test('loads only reviewed declarative workflow, substitutes params and leaves explicit previous-step refs',async()=>{
  const {root,name}=await fixture();const listing=await listWorkflows(root);assert.equal(listing.workflows[0].status,'verified');
  const described=await describeWorkflow(name,root);assert.equal(described.steps.length,2);
  const loaded=await loadWorkflow(name,{size:5},root);assert.equal(loaded.steps[0].args.x_mm,5);assert.deepEqual(loaded.steps[1].args.target_ref,{$step:'cube'});
  await assert.rejects(()=>loadWorkflow(name,{size:-1},root),/range/);await assert.rejects(()=>loadWorkflow(name,{size:5,other:1},root),/unknown field/);
});
test('tampering source or evidence denies workflow execution data',async()=>{
  const a=await fixture();await writeFile(path.join(a.root,'verified',a.name,'source.cs'),'{}');await assert.rejects(()=>loadWorkflow(a.name,{size:5},a.root),/NOT_VERIFIED/);
  const b=await fixture();await writeFile(path.join(b.root,'verified',b.name,'evidence.json'),'{}');await assert.rejects(()=>loadWorkflow(b.name,{size:5},b.root),/EVIDENCE_CHANGED/);
});
test('denies unsupported operations, document switching, future refs and non-JSON executable source',async()=>{
  for(const code of [JSON.stringify({version:1,steps:[{key:'x',id:'create_document',args:{}}]}),JSON.stringify({version:1,steps:[{key:'x',id:'arbitrary_csharp',args:{}}]}),JSON.stringify({version:1,steps:[{key:'x',id:'hole',args:{target_ref:{$step:'future'},diameter_mm:2,mode:'through'}}]}),'System.IO.File.Delete("x");']) {
    const {root,name}=await fixture(code);await assert.rejects(()=>loadWorkflow(name,{size:5},root));
  }
});
test('preflights all operation arguments and rejects parameter placeholder injection',async()=>{
  const bad=await fixture(JSON.stringify({version:1,steps:[steps[0],{key:'later',id:'create_cylinder',args:{diameter_mm:-2,height_mm:5}}]}));
  await assert.rejects(()=>loadWorkflow(bad.name,{size:5},bad.root),/range/);
  const wrongKind=await fixture(JSON.stringify({version:1,steps:[steps[0],{key:'later',id:'extrude',args:{profile_ref:{$step:'cube'},depth_mm:5}}]}));
  await assert.rejects(()=>loadWorkflow(wrongKind.name,{size:5},wrongKind.root),/profile reference/);
});
test('a declarative candidate is validated on save and remains unavailable before review',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'tflex-workflows-'));
  const input={name:'cube_blind_candidate',title:'Куб и отверстие',inputSchema:schema,steps};
  const row=await saveWorkflowCandidate(input,root);
  assert.equal(row.status,'candidate');
  assert.equal(row.promotable,false);
  assert.equal((await listWorkflows(root)).workflows[0].status,'unavailable');
  const preview=await previewWorkflowCandidate(input.name,{size:5},root);
  assert.equal(preview.direct_run_allowed,false);
  assert.equal(preview.steps[0].args.x_mm,5);
  assert.deepEqual(preview.steps[1].args.target_ref,{$step:'cube'});
  await assert.rejects(previewWorkflowCandidate(input.name,{size:-1},root),/range/);
  await assert.rejects(loadWorkflow(input.name,{size:5},root),/NOT_VERIFIED/);
  await assert.rejects(saveWorkflowCandidate({...input,steps:[steps[1],steps[0]]},root),/earlier step/);
  await assert.rejects(saveWorkflowCandidate({...input,inputSchema:{...schema,properties:{}}},root),/Unknown workflow parameter/);
  await assert.rejects(saveWorkflowCandidate({...input,steps:[{key:'new_doc',id:'create_document',args:{}}]},root),/cannot create or switch/);
});
test('a version two candidate can preview a typed measurement and still requires review',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'tflex-workflows-'));
  try{
    const name='typed_extent';
    const binding={$step:'cube',path:'/measurements/result/after/size_mm/2'};
    const definition={name,title:'Согласованный габарит',inputSchema:schema,steps:[
      steps[0],{key:'linked',id:'create_cylinder',args:{diameter_mm:2,height_mm:binding}},
    ]};
    await saveWorkflowCandidate(definition,root);
    const preview=await previewWorkflowCandidate(name,{size:5},root);
    assert.deepEqual(preview.steps[1].args.height_mm,binding);
    assert.equal(preview.direct_run_allowed,false);
    await assert.rejects(loadWorkflow(name,{size:5},root),/WORKFLOW_NOT_VERIFIED/);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('candidate preview keeps construction reference kinds and rejects changed source',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'tflex-workflows-'));
  const name='plane_profile';
  await saveWorkflowCandidate({name,title:'Профиль на плоскости',
    inputSchema:{type:'object',additionalProperties:false,properties:{}},
    steps:[
      {key:'plane',id:'create_standard_plane',args:{plane:'Top'}},
      {key:'circle',id:'create_circle_profile',args:{diameter_mm:2,profile_workplane_ref:{$step:'plane'}}},
    ]},root);
  const preview=await previewWorkflowCandidate(name,{},root);
  assert.deepEqual(preview.steps[1].args.profile_workplane_ref,{$step:'plane'});
  await writeFile(path.join(root,'candidates',name,'source.cs'),'{}');
  await assert.rejects(previewWorkflowCandidate(name,{},root),/NOT_AVAILABLE/);
});
test('new workflow schema is covered by the source hash used for preview and review',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'tflex-workflows-'));
  const name='schema_integrity';
  const row=await saveWorkflowCandidate({name,title:'Куб и отверстие',inputSchema:schema,steps},root);
  const folder=path.join(root,'candidates',name);
  const sourcePath=path.join(folder,'source.cs');
  const source=JSON.parse(await readFile(sourcePath,'utf8'));
  assert.equal(source.version,2);
  assert.deepEqual(source.inputSchema,schema);
  const metadataPath=path.join(folder,'recipe.json');
  const metadata=JSON.parse(await readFile(metadataPath,'utf8'));
  metadata.metadata.inputSchema={type:'object',additionalProperties:true};
  await writeFile(metadataPath,JSON.stringify(metadata));
  await assert.rejects(previewWorkflowCandidate(name,{size:5,extra:1},root),/unknown field/);
  assert.equal((await previewWorkflowCandidate(name,{size:5},root)).source_sha256,row.source_sha256);
  const evidencePath=path.join(root,'proof.json');
  await writeFile(evidencePath,JSON.stringify({status:'passed',source_sha256:row.source_sha256,
    checks:[{passed:true}],tflex_version:'17.1.33',run_id:'unit-test'}));
  await promoteCandidate(name,{reviewer:'test reviewer',evidencePath},root);
  assert.equal((await loadWorkflow(name,{size:5},root)).steps[0].args.x_mm,5);
  await assert.rejects(loadWorkflow(name,{size:5,extra:1},root),/unknown field/);
  source.inputSchema.properties.size.exclusiveMinimum=1;
  await writeFile(sourcePath,JSON.stringify(source));
  await assert.rejects(previewWorkflowCandidate(name,{size:5},root),/NOT_AVAILABLE/);
  await assert.rejects(promoteCandidate(name,{reviewer:'reviewer',evidencePath:'unused.json'},root),/Source changed/);
});

test('unreviewed U-sheet candidate retains typed references and validates parameters',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'tflex-sheet-candidate-'));
  try {
    const {candidate}=JSON.parse(await readFile(new URL('../examples/u-sheet-development.candidate.json',import.meta.url)));
    await saveWorkflowCandidate(candidate,root);
    const target_ref={document_id:'fixture',revision:7,kind:'operation',id:18};
    const args={target_ref,k_factor:.4,thickness_mm:1.5};
    const preview=await previewWorkflowCandidate(candidate.name,args,root);
    assert.equal(preview.direct_run_allowed,false);
    assert.deepEqual(preview.steps.map(step=>step.id),[
      'create_sheet_neutral_surface','create_sheet_development_profile','create_sheet_flat_body']);
    assert.deepEqual(preview.steps[0].args.target_ref,target_ref);
    assert.deepEqual(preview.steps[1].args.target_ref,{$step:'neutral'});
    assert.deepEqual(preview.steps[2].args.profile_ref,{$step:'profile'});
    await assert.rejects(previewWorkflowCandidate(candidate.name,{...args,k_factor:2},root),/range/);
    await assert.rejects(loadWorkflow(candidate.name,args,root),/WORKFLOW_NOT_VERIFIED/);
  } finally {
    await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:50});
  }
});
