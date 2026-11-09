import test from'node:test';import assert from'node:assert/strict';import{readFile,mkdtemp,mkdir,copyFile,rm,writeFile}from'node:fs/promises';import path from'node:path';import{tmpdir}from'node:os';import{fileURLToPath}from'node:url';
import{findRecipeGuides,describeRecipeGuide}from'../mcp/recipe-guides.mjs';import{McpClient}from'./mcp-client.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
test('checked recipes contain only two full independent lifecycle observations and derived checks',async()=>{
 const index=JSON.parse(await readFile(path.join(root,'catalog/checked-recipes/index.json')));assert.ok(index.recipes.length>0);assert.equal(index.summary.original_completed_matrix_runs??index.summary.completed_matrix_runs,412);assert.equal(index.summary.completed_matrix_runs,(index.summary.original_completed_matrix_runs??412)+(index.summary.additional_confirmed_matrix_runs??0));
 for(const entry of index.recipes){const {result:r}=await describeRecipeGuide(entry.id);assert.equal(r.evidence.lifecycle_runs,2);assert.notEqual(r.evidence.document_cycles[0].created_document_id,r.evidence.document_cycles[1].created_document_id);for(const cycle of r.evidence.document_cycles){assert.equal(cycle.source_closed,true);assert.equal(cycle.reopened_closed,true);assert.notEqual(cycle.created_document_id,cycle.reopened_document_id);}assert.equal(r.direct_run_allowed,false);assert.equal(r.reviewed,false);assert.equal(r.checks.observations.length,2);assert.ok(r.checks.oracle_formula);assert.ok(r.parameters.length);assert.ok(r.steps.length);assert.ok(r.request_examples.length);assert.ok(r.limitations.length);for(const p of r.checks.observations){assert.equal(p.before_save.valid,true);assert.equal(p.after_open.valid,true);}}
});
test('complex-contour lookup ranks polygon construction and returns no detailed steps',async()=>{
 const r=await findRecipeGuides({query:'выдавливание сложного контура',limit:3});assert.ok(r.recipes.length);assert.ok(r.recipes[0].operation_ids.includes('create_polygon_profile'));for(const item of r.recipes){assert.equal(item.steps,undefined);assert.equal(item.parameters,undefined);}
});
test('engineering phrase aliases preserve the requested construction mode',async()=>{
 for(const [query,scene] of [
  ['сквозное отверстие','cube5-through-hole2'],
  ['through hole','cube5-through-hole2'],
  ['глухое отверстие','cube5-blind-hole2'],
  ['blind hole','cube5-blind-hole2'],
 ]){
  const result=await findRecipeGuides({query,operation_id:'hole'});
  assert.equal(result.match_kind,'all_terms');
  assert.equal(result.recipes.length,3);
  assert.ok(result.recipes.every(recipe=>recipe.id.startsWith(`guide:${scene}:`)));
 }
 const polygon=await findRecipeGuides({query:'custom profile',limit:1});
 assert.equal(polygon.match_kind,'all_terms');
 assert.ok(polygon.recipes[0].operation_ids.includes('create_polygon_profile'));
});
test('a shared term is flagged as a partial match for an absent recipe',async()=>{
 const result=await findRecipeGuides({query:'круговой массив',limit:1});
 assert.equal(result.match_kind,'partial');
 assert.ok(result.recipes[0].match_score<1);
});
test('summary search is independent of detail files; tampered detail fails closed',async t=>{
 const temp=await mkdtemp(path.join(tmpdir(),'tflex-guides-'));t.after(()=>rm(temp,{recursive:true,force:true}));await mkdir(path.join(temp,'catalog/checked-recipes/details'),{recursive:true});
 for(const f of ['catalog/checked-recipes/index.json','catalog/recipe-search-phrases.json'])await copyFile(path.join(root,f),path.join(temp,f));
 const found=await findRecipeGuides({query:'сложный контур',limit:1},temp);assert.ok(found.recipes.length);const id=found.recipes[0].id;await assert.rejects(describeRecipeGuide(id,temp),/ENOENT/);
 const index=JSON.parse(await readFile(path.join(temp,'catalog/checked-recipes/index.json'))),row=index.recipes.find(r=>r.id===id);await writeFile(path.join(temp,'catalog/checked-recipes',row.details_file),'{}');await assert.rejects(describeRecipeGuide(id,temp),/RECIPE_CONTENT_CHANGED/);
});
test('MCP exposes lazy recipe search and one-card details without CAD connection',async()=>{
 const c=new McpClient(path.join(root,'mcp/engineer-server.mjs'));try{await c.initialize();const found=await c.tool('tflex_find_recipes',{query:'сложный контур',limit:1});assert.equal(found.recipes.length,1);const detail=await c.tool('tflex_describe_recipe',{id:found.recipes[0].id});assert.equal(detail.result.id,found.recipes[0].id);assert.ok(detail.result.steps.length);}finally{c.close();}
});
test('MCP batch preserves stage order and single-query ranking, with an optional tool filter',async()=>{
 const c=new McpClient(path.join(root,'mcp/engineer-server.mjs'));
 try{
  await c.initialize();
  const stages=['вогнутый контур','сквозное отверстие','круговой массив','сквозное отверстие'];
  const batch=await c.tool('tflex_find_recipe_stages',{stages,limit:2});
  assert.deepEqual(batch.stages.map(row=>row.query),stages);
  for(const row of batch.stages){
   const single=await c.tool('tflex_find_recipes',{query:row.query,limit:2});
   assert.deepEqual(row,{query:row.query,total:single.total,match_kind:single.match_kind,recipes:single.recipes});
  }
  const filtered=await c.tool('tflex_find_recipe_stages',{stages:stages.slice(0,2),operation_ids:['create_block','hole']});
  assert.notEqual(filtered.stages[0].match_kind,'all_terms');
  assert.equal(filtered.stages[1].match_kind,'all_terms');
  assert.ok(filtered.stages[1].recipes.every(r=>r.operation_ids.every(id=>['create_block','hole'].includes(id))));
  const empty=await c.tool('tflex_find_recipe_stages',{stages,operation_ids:[]});
  assert.ok(empty.stages.every(row=>row.match_kind==='none'&&row.recipes.length===0));
  await assert.rejects(c.tool('tflex_find_recipe_stages',{stages:Array(9).fill('отверстие')}),/1–8/);
 }finally{c.close();}
});
test('external MCP client can fetch the playbook and compact recipe without CAD',async()=>{
 const c=new McpClient(path.join(root,'mcp/engineer-server.mjs'));
 try{
  const handshake=await c.initialize();
  const playbook=await c.tool('tflex_get_building_instructions');
  assert.equal(playbook.instructions,handshake.instructions);
  const id='guide:cube5-through-hole2:scale-0';
  const {result:full}=await c.tool('tflex_describe_recipe',{id});
  const {result:compact}=await c.tool('tflex_describe_recipe',{id,view:'planning'});
  for(const key of ['steps','parameters','limitations','reference_policy'])assert.deepEqual(compact[key],full[key]);
  assert.deepEqual(compact.checks.expected,full.checks.expected);
  assert.equal(compact.checks.oracle_formula,full.checks.oracle_formula);
  assert.equal(compact.evidence.lifecycle_runs,2);
  assert.equal(compact.evidence.document_cycles,undefined);
  assert.equal(compact.direct_run_allowed,false);
  await assert.rejects(c.tool('tflex_describe_recipe',{id,view:'invalid'}),/Recipe view/);
 }finally{c.close();}
});

