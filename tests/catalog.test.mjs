import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {operations,findOperations,describeOperation,validateOperation} from '../mcp/catalog.mjs';
import {saveCandidate,listCandidates,promoteCandidate} from '../mcp/recipes.mjs';
const ref={document_id:'doc',revision:1,kind:'operation',id:1};
test('catalog search recovers schema spellings without interpreting mutations',()=>{
  assert.equal(findOperations({query:'PrismaticBlock',limit:1}).operations[0].id,'create_block');
  assert.equal(findOperations({query:'Скруглить',group:'Feature',limit:1}).operations[0].group,'feature');
  const help=findOperations({group:'Geometry'});
  assert.equal(help.invalid_filters.group,'Geometry');
  assert.ok(help.available_groups.includes('primitive'));
  assert.deepEqual(help.operations,[]);
  assert.throws(()=>describeOperation('PrismaticBlock'),/UNKNOWN_OPERATION/);
});

test('one catalogue describes every runnable operation with strict schema and vendor sources',()=>{
  assert.equal(new Set(operations.map(o=>o.id)).size,operations.length);
  for(const o of operations){assert.deepEqual(describeOperation(o.id),o);assert.ok(o.sources.length);assert.equal(o.inputSchema.additionalProperties,false);for(const e of o.examples)assert.deepEqual(validateOperation(o.id,e.args),e.args);}
  assert.ok(findOperations({query:'куб'}).operations.some(o=>o.id==='create_block'));
  assert.throws(()=>describeOperation('not-an-operation'),/UNKNOWN_OPERATION/);
});
test('task search returns the matching construction path without loading unrelated paths',()=>{
  for(const query of ['counterbore','ступенчатая расточка']){
    const row=findOperations({query}).operations.find(o=>o.id==='boolean');
    assert.deepEqual(row.matching_patterns.map(p=>p.id),['stepped_bore']);
    assert.deepEqual(row.matching_patterns[0].steps,['create_cylinder','boolean','create_cylinder','boolean']);
    assert.equal(row.matching_patterns[0].rules,undefined);
  }
  assert.equal(findOperations({limit:100}).operations.find(o=>o.id==='boolean').matching_patterns,undefined);
});
test('rejects ambiguous or physically invalid mutation input before CAD execution',()=>{
  assert.throws(()=>validateOperation('create_block',{x_mm:5,y_mm:5,z_mm:NaN}),/finite/);
  assert.throws(()=>validateOperation('create_cylinder',{diameter_mm:-1,height_mm:5}),/range/);
  assert.throws(()=>validateOperation('hole',{target_ref:ref,diameter_mm:2,mode:'blind'}),/depth_mm/);
  assert.throws(()=>validateOperation('hole',{target_ref:ref,diameter_mm:2,mode:'through',depth_mm:5}),/forbidden/);
  const face={...ref,kind:'face',body_index:0,face_index:3};
  const blind={target_ref:ref,diameter_mm:2,mode:'blind',depth_mm:3};
  assert.deepEqual(validateOperation('hole',{...blind,entry_face_ref:face}).entry_face_ref,face);
  assert.throws(()=>validateOperation('hole',{...blind,entry_face_ref:{...face,face_index:undefined}}),/face_index|indexed face/);
  assert.throws(()=>validateOperation('hole',{target_ref:ref,diameter_mm:2,mode:'through',entry_face_ref:face}),/blind mode/);
  assert.throws(()=>validateOperation('boolean',{target_ref:ref,tool_ref:ref,type:'Subtract'}),/differ/);
  assert.throws(()=>validateOperation('extrude',{profile_ref:ref,depth_mm:5}),/profile reference/);
  assert.throws(()=>validateOperation('create_document',{surprise:true}),/unknown field/);
});
test('observed construction paths agree with native evidence and remain separate from general steps',async()=>{
  for(const [operation,patternId,query] of [
    ['boolean','stepped_bore','counterbore'],
    ['transform_operation','vertical_triangular_rib','наклонное ребро'],
  ]){
    const pattern=describeOperation(operation).construction_patterns.find(p=>p.id===patternId);
    const example=pattern.observed_example;
    const report=JSON.parse(await readFile(new URL('../'+example.evidence,import.meta.url),'utf8'));
    assert.ok(report.mutations.every(m=>m.status==='succeeded'));
    assert.deepEqual(example.steps,report.mutations.map(m=>m.id));
    assert.notDeepEqual(example.steps,pattern.steps);
    const short=findOperations({query}).operations.find(o=>o.id===operation).matching_patterns.find(p=>p.id===patternId);
    assert.deepEqual(short.observed_example,{scope:example.scope,steps:example.steps});
  }
});
test('candidate promotion requires matching source, live evidence and named review; changed source becomes stale',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'tflex-recipes-'));
  const candidate=await saveCandidate({name:'block_test',code:'// visible C# source'},root);
  assert.equal((await listCandidates(root)).recipes[0].status,'candidate');
  await assert.rejects(()=>saveCandidate({name:'../escape',code:'x'},root),/identifier/);
  await assert.rejects(()=>promoteCandidate('block_test',{},root),/reviewer/);
  const evidence=path.join(root,'evidence.json');await writeFile(evidence,JSON.stringify({status:'passed',source_sha256:candidate.source_sha256,checks:[{passed:true}],tflex_version:'17.1.33',run_id:'test-run'}));
  const promoted=await promoteCandidate('block_test',{reviewer:'test reviewer',evidencePath:evidence},root);assert.equal(promoted.status,'verified');
  await writeFile(path.join(root,'verified','block_test','source.cs'),'changed');
  assert.ok((await listCandidates(root)).recipes.some(r=>r.status==='stale'));
  const stored=JSON.parse(await readFile(path.join(root,'verified','block_test','recipe.json'),'utf8'));assert.equal(stored.source_sha256,candidate.source_sha256);
});
test('helper modifications invalidate candidate and prevent promotion',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'tflex-helper-recipes-'));const helper=path.join(root,'helper.cs');await writeFile(helper,'// helper v1');
  const candidate=await saveCandidate({name:'with_helper',code:'// source',metadata:{helper_paths:[helper]}},root);
  assert.equal(candidate.dependencies.length,1);
  await writeFile(helper,'// helper v2');assert.equal((await listCandidates(root)).recipes[0].status,'stale');
  await assert.rejects(()=>promoteCandidate('with_helper',{reviewer:'reviewer',evidencePath:'unused'},root),/dependencies changed/);
});

test('diagonal edges require a named planar contour', () => {
  const points_mm=[[0,0],[-50,0],[-55,-20],[-20,-20],[-20,-35],[0,-35]];
  const args={points_mm,allow_diagonal_edges:true,bind_planar_coordinates:true};
  assert.deepEqual(validateOperation('create_polygon_profile',args),args);
  assert.throws(()=>validateOperation('create_polygon_profile',{points_mm,allow_diagonal_edges:true}),
    /DIAGONAL_EDGES_REQUIRE_NAMED_PLANAR_PROFILE/);
  assert.throws(()=>validateOperation('create_polygon_profile',{...args,plane:'Front'}),
    /ORTHOGONAL_PROFILE_REQUIRES_TOP/);
});
