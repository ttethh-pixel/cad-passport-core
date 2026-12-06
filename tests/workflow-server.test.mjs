import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { mkdtemp, mkdir, writeFile, rm, appendFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { McpClient, payload } from './mcp-client.mjs';
import { saveCandidate, promoteCandidate } from '../mcp/recipes.mjs';

const serverPath = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
const block = (key, value = 5) => ({ key, id: 'create_block', args: { x_mm: value, y_mm: value, z_mm: value, name: key } });

async function fixture(t, steps, { timeout = 1000, versions, typed=false,
    inputSchema={type:'object',properties:{},additionalProperties:false} } = {}) {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'tflex-workflow-test-'));
  const data = path.join(folder, 'data');
  const recipeRoot = path.join(folder, 'TflexAssistant', 'recipes');
  const state = { revision: 0, operations: [], requests: [], mutations: [], owner: null, delay: 0, firstStarted: null };
  const rows = new Map();
  const context = () => ({ status: 'succeeded', document: { document_id: 'pinned-doc', revision: state.revision },
    operations: state.operations.map(item => ({ name: item.name, ref: { document_id: 'pinned-doc', revision: state.revision, kind: 'operation', id: item.id } })), profiles: [] });
  const bridge = http.createServer(async (req, res) => {
    let raw = ''; for await (const part of req) raw += part;
    const { args } = JSON.parse(raw); state.requests.push(args);
    let value;
    if (args.action === 'connect') {
      state.owner = args.session_id;
      value = { status: 'succeeded', pid: process.pid, instance_id: 'workflow-instance', session_id: state.owner, versions, documents: [{ document_id: 'pinned-doc', revision: state.revision, active: true }] };
    } else if (args.action === 'bind' || args.action === 'context') value = context();
    else if (args.action === 'disconnect') value = { status: 'succeeded' };
    else if (args.action === 'operation_status') value = rows.get(args.operation_id) || { status: 'not_found' };
    else if (args.action === 'reconcile') value = { status: 'succeeded', operation: rows.get(args.operation_id), context: context() };
    else if (args.action === 'run') {
      assert.equal(args.document_id, 'pinned-doc', 'workflow switched pinned document');
      assert.equal(args.expected_revision, state.revision, 'workflow used stale revision');
      for (const key of ['target_ref', 'tool_ref']) if (args.args[key]) assert.equal(args.args[key].revision, state.revision, `${key} not refreshed`);
      state.mutations.push(args); state.revision++;
      const id = state.operations.length + 1;
      state.operations.push({ id, name: args.args.name || args.id });
      value = { id: args.id, status: state.childStatus || 'succeeded', operation_id: args.operation_id, request_hash: args.request_hash, created_ref: { document_id: 'pinned-doc', revision: state.revision, kind: 'operation', id }, context: context() };
      if(state.measurements&&args.id==='create_block'){
        value.result_evidence={verified:true};
        const ref={...value.created_ref,revision:state.measurementRevision??state.revision};
        value.measurements={result:{after:{bounds_valid:true,ref,
          size_mm:[args.args.x_mm,args.args.y_mm,args.args.z_mm]}}};
      }
      rows.set(args.operation_id, value);
      state.firstStarted?.();
      if (state.delay) await new Promise(resolve => setTimeout(resolve, state.delay));
    } else throw new Error('Unexpected mock action: ' + args.action);
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(value));
  });
  bridge.listen(0, '127.0.0.1'); await once(bridge, 'listening');
  await mkdir(path.join(data, 'instances'), { recursive: true });
  await writeFile(path.join(data, 'instances', `${process.pid}.json`), JSON.stringify({ pid: process.pid, instance_id: 'workflow-instance', secret: 'test', url: `http://127.0.0.1:${bridge.address().port}/command` }));
  const source = JSON.stringify(typed?{version:2,inputSchema,steps}:{version:1,steps});
  // Synthetic evidence is confined to temporary unit-test fixtures; it is not CAD validation.
  const candidate = await saveCandidate({ name: 'unit_workflow', code: source, metadata: { kind: 'workflow', title: 'Unit fixture', inputSchema } }, recipeRoot);
  const evidencePath = path.join(folder, 'synthetic-evidence.json');
  await writeFile(evidencePath, JSON.stringify({ status: 'passed', source_sha256: candidate.source_sha256, tflex_version: 'unit-mock-only', run_id: 'synthetic-test', checks: [{ passed: true }] }));
  await promoteCandidate('unit_workflow', { reviewer: 'unit-test-fixture', evidencePath }, recipeRoot);
  const makeClient=async()=>{
    const client=new McpClient(serverPath,{env:{
      TFLEX_ASSISTANT_DATA:data,LOCALAPPDATA:folder,TFLEX_TIMEOUT_MS:String(timeout),
    }});
    t.after(()=>client.close());
    await client.initialize();
    await client.tool('tflex_connect',{process_id:process.pid});
    await client.tool('tflex_bind_document',{document_id:'pinned-doc'});
    return client;
  };
  const c=await makeClient();
  t.after(async () => { bridge.closeAllConnections(); await new Promise(resolve => bridge.close(resolve)); await rm(folder, { recursive: true, force: true }); });
  const request = { id: 'recipe:unit_workflow', args: {}, operation_id: randomUUID(), document_id: 'pinned-doc', expected_revision: 0 };
  return { c, state, request, makeClient, recipeFolder: path.join(recipeRoot, 'verified', 'unit_workflow') };
}

test('reviewed workflow keeps one pinned document and refreshes refs between combined operations', async t => {
  const f = await fixture(t, [block('base'), block('tool', 2), { key: 'cut', id: 'boolean', args: { target_ref: { $step: 'base' }, tool_ref: { $step: 'tool' }, type: 'Subtract' } }]);
  const result = await f.c.tool('tflex_run', f.request);
  assert.equal(result.status, 'succeeded'); assert.equal(result.context.document.document_id, 'pinned-doc');
  assert.deepEqual(f.state.mutations.map(row => row.id), ['create_block', 'create_block', 'boolean']);
  assert.equal(f.state.mutations[2].args.target_ref.revision, 2);
  assert.equal(f.state.mutations[2].args.tool_ref.revision, 2);
  assert.equal(new Set(f.state.mutations.map(row => row.operation_id)).size, 3);
});

test('workflow and child UUID replays do not rebuild completed steps', async t => {
  const f = await fixture(t, [block('first'), block('second')]);
  const first = await f.c.tool('tflex_run', f.request);
  const replay = await f.c.tool('tflex_run', f.request);
  assert.equal(replay.operation_id, first.operation_id); assert.equal(f.state.mutations.length, 2);
  const child = f.state.mutations[0];
  const childReplay = await f.c.tool('tflex_run', { id: child.id, args: child.args, operation_id: child.operation_id, document_id: child.document_id, expected_revision: child.expected_revision });
  assert.equal(childReplay.operation_id, child.operation_id); assert.equal(f.state.mutations.length, 2);
});

test('workflow validates every later step before the first CAD mutation', async t => {
  const f = await fixture(t, [block('good'), block('invalid', -1)]);
  const result = await f.c.request('tools/call', { name: 'tflex_run', arguments: f.request });
  assert.equal(result.isError, true); assert.equal(payload(result).status, 'failed');
  assert.equal(f.state.mutations.length, 0);
});

test('missing CAD mass properties reject a later numeric or native metric step before any mutation', async t => {
  const later = block('needs_volume');
  later.args.expected={volume_mm3:125};
  for(const [step, requirements] of [[later, []], [block('native_metric'), ['create_block']]]){
    const f=await fixture(t,[block('first'),step],{versions:{native_mass_properties:false,mass_properties_required_operations:requirements}});
    const result=await f.c.request('tools/call',{name:'tflex_run',arguments:f.request});
    assert.equal(result.isError,true);
    assert.match(payload(result).error.message,/CAD_API_MASS_PROPERTIES_UNAVAILABLE/);
    assert.equal(f.state.mutations.length,0);
    assert.equal(f.state.revision,0);
    assert.deepEqual(await f.c.tool('tflex_match_passport_recipe'),
      {status:'succeeded',available:false,reason:'cad_api_mass_properties_unavailable'});
  }
});

test('a direct operation skips mutation when the attached CAD lacks required mass properties', async t => {
  const f=await fixture(t,[block('first')],{
    versions:{native_mass_properties:false,mass_properties_required_operations:['create_cylinder']},
  });
  const requests=[
    {id:'create_block',args:{x_mm:5,y_mm:5,z_mm:5,expected:{volume_mm3:125}}},
    {id:'create_cylinder',args:{diameter_mm:5,height_mm:5}},
  ];
  for(const tool of requests){
    const result=await f.c.request('tools/call',{name:'tflex_run',
      arguments:{...f.request,...tool,operation_id:randomUUID()}});
    const data=payload(result);
    assert.equal(result.isError,true);
    assert.equal(data.error.code,'CAD_API_MASS_PROPERTIES_UNAVAILABLE');
    assert.equal(data.mutation_started,false);
  }
  assert.equal(f.state.mutations.length,0);
  const built=await f.c.tool('tflex_run',{...f.request,id:'create_block',
    args:{x_mm:5,y_mm:5,z_mm:5,expected:{body_count:1,size_mm:[5,5,5]}}});
  assert.equal(built.status,'succeeded');
  assert.equal(f.state.revision,1);
});

test('a workflow using only dimensions can run without native mass properties',async t=>{
  const f=await fixture(t,[block('first'),block('second')],{versions:{native_mass_properties:false}});
  assert.equal((await f.c.tool('tflex_run',f.request)).status,'succeeded');
  assert.equal(f.state.mutations.length,2);
});

test('workflow cancellation waits for current CAD step and preserves completed step', async t => {
  const f = await fixture(t, [block('first'), block('second')]);
  f.state.delay = 150;
  const started = new Promise(resolve => { f.state.firstStarted = resolve; });
  const running = f.c.request('tools/call', { name: 'tflex_run', arguments: f.request });
  await started;
  await f.c.tool('tflex_operation_cancel', { operation_id: f.request.operation_id });
  const result = payload(await running);
  assert.equal(result.status, 'partial'); assert.equal(f.state.mutations.length, 1);
  assert.equal(result.results[0].status, 'succeeded');
  assert.equal(result.context.document.revision, 1);
});

for (const target of ['source.cs', 'evidence.json']) {
  test(`tampered workflow ${target} never reaches CAD`, async t => {
    const f = await fixture(t, [block('first')]);
    await appendFile(path.join(f.recipeFolder, target), '\nchanged');
    const result = await f.c.request('tools/call', { name: 'tflex_run', arguments: f.request });
    assert.equal(result.isError, true); assert.equal(f.state.mutations.length, 0);
  });
}
test('unknown child recovery reports partial workflow without resuming remaining steps', async t => {
  const f = await fixture(t, [block('first'), block('second')], { timeout: 80 });
  f.state.delay = 200;
  const initial = payload(await f.c.request('tools/call', { name: 'tflex_run', arguments: f.request }));
  assert.equal(initial.status, 'outcome_unknown');
  const pending = payload(await f.c.request('tools/call', { name: 'tflex_operation_status', arguments: { operation_id: f.request.operation_id } }));
  assert.equal(pending.status, 'outcome_unknown');
  const recovered = payload(await f.c.request('tools/call', { name: 'tflex_operation_reconcile', arguments: { operation_id: f.request.operation_id } }));
  assert.equal(recovered.status, 'partial');
  assert.equal(f.state.mutations.length, 1, 'recovery must not execute remaining workflow steps');
  assert.ok(recovered.children.every(child => typeof child === 'string'), 'children must remain UUIDs after reconciliation');
  assert.equal(recovered.children.length, 1);
  const replay = payload(await f.c.request('tools/call', { name: 'tflex_run', arguments: f.request }));
  assert.equal(replay.status, 'partial'); assert.equal(f.state.mutations.length, 1);
});

test('explicit resume runs only the remaining steps using confirmed output refs', async t => {
  const cut = { key:'cut', id:'boolean', args:{ target_ref:{ $step:'base' },tool_ref:{ $step:'tool' },type:'Subtract' } };
  const f = await fixture(t,[block('base'),block('tool',2),cut]);
  const started = new Promise(resolve => { f.state.firstStarted = resolve; });
  f.state.delay = 100;
  const running = f.c.request('tools/call',{name:'tflex_run',arguments:f.request});
  await started;
  await f.c.tool('tflex_operation_cancel',{operation_id:f.request.operation_id});
  assert.equal(payload(await running).status,'partial');
  f.state.delay = 0;
  const firstAlreadyApplied=f.state.mutations[0].operation_id;
  const resumed={...f.request,operation_id:randomUUID(),expected_revision:1,resume_from:f.request.operation_id};
  const response=await f.c.tool('tflex_run',resumed);
  assert.equal(response.status,'succeeded');
  assert.equal(response.children[0],firstAlreadyApplied);
  assert.deepEqual(f.state.mutations.map(row=>row.id),['create_block','create_block','boolean']);
  assert.equal(f.state.mutations.at(-1).args.target_ref.id,1);
  assert.equal(f.state.mutations.at(-1).args.target_ref.revision,2);
  await f.c.tool('tflex_run',resumed);
  await assert.rejects(f.c.tool('tflex_run',{...resumed,operation_id:randomUUID(),expected_revision:3}),
    /WORKFLOW_RESUME_ALREADY_STARTED/);
  assert.equal(f.state.mutations.length,3);
});

test('resume rejects an intervening revision, even if the original completed object still exists', async t => {
  const f=await fixture(t,[block('first'),block('second')]);
  const started=new Promise(resolve=>{f.state.firstStarted=resolve;});
  f.state.delay=100;
  const running=f.c.request('tools/call',{name:'tflex_run',arguments:f.request});
  await started;
  await f.c.tool('tflex_operation_cancel',{operation_id:f.request.operation_id});
  assert.equal(payload(await running).status,'partial');
  f.state.revision++;
  const resume={...f.request,operation_id:randomUUID(),expected_revision:2,resume_from:f.request.operation_id};
  await assert.rejects(f.c.tool('tflex_run',resume),/WORKFLOW_RESUME_REVISION_CHANGED/);
  assert.equal(f.state.mutations.length,1);
});

test('a timed-out step must reconcile before an explicit resume', async t => {
  const f=await fixture(t,[block('first'),block('second')],{timeout:80});
  f.state.delay=200;
  const initial=payload(await f.c.request('tools/call',{name:'tflex_run',arguments:f.request}));
  assert.equal(initial.status,'outcome_unknown');
  const resume={...f.request,operation_id:randomUUID(),expected_revision:1,resume_from:f.request.operation_id};
  await assert.rejects(f.c.tool('tflex_run',resume),/OUTCOME_UNKNOWN/);
  assert.equal(f.state.mutations.length,1);
  const {operation_id,...expected_request}=f.request;
  await assert.rejects(f.c.tool('tflex_operation_reconcile',{
    operation_id,expected_request:{...expected_request,expected_revision:5},
  }),/RECONCILE_REQUEST_MISMATCH/);
  const reconciled=payload(await f.c.request('tools/call',{name:'tflex_operation_reconcile',
    arguments:{operation_id,expected_request}}));
  assert.equal(reconciled.status,'partial');
  assert.equal(reconciled.checkpoint_confirmed,true);
  assert.equal(reconciled.auto_resume,true);
  assert.equal(reconciled.child_statuses[0].operation_id,f.state.mutations[0].operation_id);
  f.state.delay=0;
  const receipt=await f.c.tool('tflex_run',resume);
  assert.equal(receipt.status,'succeeded');
  const {operation_id:resumedId,...resumedRequest}=resume;
  const complete=await f.c.tool('tflex_operation_reconcile',{
    operation_id:resumedId,expected_request:resumedRequest,
  });
  assert.equal(complete.request_matches,true);
  assert.equal(complete.checkpoint_confirmed,true);
  assert.equal(complete.child_statuses.length,2);
  assert.equal(complete.auto_resume,false);
  assert.deepEqual(f.state.mutations.map(row=>row.args.name),['first','second']);
});

const measuredCylinder={key:'cylinder',id:'create_cylinder',
  args:{diameter_mm:3,height_mm:{$step:'first',path:'/measurements/result/after/size_mm/2'}}};

test('typed workflow reads the source measurement only from a matching native receipt',async t=>{
  const f=await fixture(t,[block('first',7),measuredCylinder],{typed:true});
  f.state.measurements=true;
  const result=await f.c.tool('tflex_run',f.request);
  assert.equal(result.status,'succeeded');
  assert.equal(f.state.mutations[1].args.height_mm,7);
});

test('typed workflow resumes with the original native measurement after cancellation',{timeout:5000},async t=>{
  const f=await fixture(t,[block('first',9),measuredCylinder],{typed:true});
  f.state.measurements=true;
  const started=new Promise(resolve=>{f.state.firstStarted=resolve;});
  f.state.delay=100;
  const running=f.c.request('tools/call',{name:'tflex_run',arguments:f.request});
  await started;
  await f.c.tool('tflex_operation_cancel',{operation_id:f.request.operation_id});
  const partial=payload(await running);
  assert.equal(partial.status,'partial');
  f.state.delay=0;
  const result=await f.c.tool('tflex_run',{...f.request,operation_id:randomUUID(),
    expected_revision:1,resume_from:f.request.operation_id});
  assert.equal(result.status,'succeeded');
  assert.equal(result.children[0],partial.children[0]);
  assert.equal(f.state.mutations.length,2);
  assert.equal(f.state.mutations[1].args.height_mm,9);
});

test('an unconfirmed measurement stops before allocating or sending a child mutation',async t=>{
  const f=await fixture(t,[block('first'),measuredCylinder],{typed:true});
  f.state.measurements=true;
  f.state.measurementRevision=0;
  const result=payload(await f.c.request('tools/call',{name:'tflex_run',arguments:f.request}));
  assert.equal(result.status,'partial');
  assert.equal(result.failed_step,'cylinder');
  assert.match(result.error.message,/BUILD_PLAN_STEP_MEASUREMENT_UNCONFIRMED/);
  assert.equal(result.children.length,1);
  assert.equal(f.state.mutations.length,1);
  const current=payload(await f.c.request('tools/call',{name:'tflex_operation_status',arguments:{operation_id:f.request.operation_id}}));
  assert.equal(current.status,'partial');
});

test('committed but unverified child is not reported as a safely resumable checkpoint', async t => {
  const f = await fixture(t, [block('first'), block('second')]);
  f.state.childStatus = 'committed_unverified';
  const failed = payload(await f.c.request('tools/call', { name: 'tflex_run', arguments: f.request }));
  assert.equal(failed.status, 'committed_unverified');
  assert.equal(failed.failed_operation_id, f.state.mutations[0].operation_id);
  assert.equal(f.state.mutations.length, 1);
});
test('Auto CAD runs reviewed recipes and ordinary MCP steps in one journaled sequence',async t=>{
  const f=await fixture(t,[block('recipe_step')]);
  const steps=[
    {key:'start',id:f.request.id,args:{}},block('direct'),
    {key:'finish',id:f.request.id,args:{}},
  ];
  const {document_id,expected_revision,operation_id}=f.request;
  const args={document_id,expected_revision,operation_id,steps};
  const result=await f.c.tool('tflex_run_auto_sequence',args);
  assert.deepEqual(result.results.map(row=>row.route),['codemode','mcp','codemode']);
  assert.deepEqual(f.state.mutations.map(row=>row.expected_revision),[0,1,2]);
  assert.equal(new Set(f.state.mutations.map(row=>row.operation_id)).size,3);
  assert.equal((await f.c.tool('tflex_run_auto_sequence',args)).operation_id,operation_id);
  assert.equal(f.state.mutations.length,3);
  const status=await f.c.tool('tflex_operation_status',{operation_id});
  assert.equal(status.status,'succeeded');
});

test('Auto CAD validates later actions and recipe admission before the first write',async t=>{
  const f=await fixture(t,[block('recipe_step')]);
  const {document_id,expected_revision,operation_id}=f.request;
  const request=steps=>f.c.request('tools/call',{name:'tflex_run_auto_sequence',
    arguments:{document_id,expected_revision,operation_id,steps}});
  for(const step of [block('negative',-1),{key:'absent',id:'recipe:missing',args:{}},
                     {key:'close',id:'close_test_document',args:{}}]){
    const rejected=await request([block('valid'),step]);
    assert.equal(rejected.isError,true);
    if(step.id==='recipe:missing'){
      const rejectedPacket=payload(rejected);
      assert.equal(rejectedPacket.error.code,'WORKFLOW_NOT_VERIFIED');
      assert.equal(rejectedPacket.mutation_started,false);
      assert.equal(rejectedPacket.failed_step,'absent');
    }
    assert.equal(f.state.mutations.length,0);
  }
});

test('Auto CAD stops inside a recipe and resumes after its last native write',async t=>{
  const f=await fixture(t,[block('first'),block('second')]);
  const {document_id,expected_revision,operation_id}=f.request;
  const args={document_id,expected_revision,operation_id,steps:[
    {key:'recipe',id:f.request.id,args:{}},block('direct'),
  ]};
  f.state.delay=125;
  const started=new Promise(resolve=>{f.state.firstStarted=resolve;});
  const running=f.c.request('tools/call',{name:'tflex_run_auto_sequence',arguments:args});
  await started;
  await f.c.tool('tflex_operation_cancel',{operation_id});
  const stopped=payload(await running);
  assert.equal(stopped.status,'partial');
  assert.equal(stopped.results[0].status,'partial');
  assert.equal(f.state.mutations.length,1);
  f.state.delay=0;
  const resumedArgs={...args,operation_id:randomUUID(),expected_revision:1,resume_from:operation_id};
  const resumed=await f.c.tool('tflex_run_auto_sequence',resumedArgs);
  assert.equal(resumed.status,'succeeded');
  assert.deepEqual(f.state.mutations.map(row=>row.args.name),['first','second','direct']);
  assert.deepEqual(f.state.mutations.map(row=>row.expected_revision),[0,1,2]);
  const resumedRecipe=await f.c.tool('tflex_operation_status',{operation_id:resumed.children[0]});
  assert.equal(resumedRecipe.children[0],f.state.mutations[0].operation_id);
  assert.equal(resumedRecipe.resume_from,stopped.children[0]);
  assert.equal((await f.c.tool('tflex_run_auto_sequence',resumedArgs)).status,'succeeded');
  assert.equal(f.state.mutations.length,3);
});

for(const route of ['mcp','codemode']){
  test(`Auto CAD reconciles a lost ${route} reply and resumes without repeating its write`,async t=>{
    const f=await fixture(t,[block('first'),block('second')],{timeout:90});
    const {document_id,expected_revision,operation_id}=f.request;
    const args={document_id,expected_revision,operation_id,steps:[
      route==='mcp'?block('first'):{key:'recipe',id:f.request.id,args:{}},block('direct'),
    ]};
    f.state.delay=225;
    const initial=payload(await f.c.request('tools/call',{name:'tflex_run_auto_sequence',arguments:args}));
    assert.equal(initial.status,'outcome_unknown');
    assert.equal(f.state.mutations.length,1);
    await assert.rejects(f.c.tool('tflex_run_auto_sequence',{...args,operation_id:randomUUID(),
      expected_revision:1,resume_from:operation_id}),/OUTCOME_UNKNOWN/);
    const exited=once(f.c.proc,'exit');
    f.c.close();
    await exited;
    const reconnected=await f.makeClient();
    const recovered=payload(await reconnected.request('tools/call',{
      name:'tflex_operation_reconcile',arguments:{operation_id},
    }));
    assert.equal(recovered.status,'partial');
    assert.equal(recovered.results[0].status,route==='mcp'?'succeeded':'partial');
    assert.equal(f.state.mutations.length,1);
    f.state.delay=0;
    const resumed=await reconnected.tool('tflex_run_auto_sequence',{...args,operation_id:randomUUID(),
      expected_revision:1,resume_from:operation_id});
    assert.equal(resumed.status,'succeeded');
    assert.deepEqual(f.state.mutations.map(row=>row.args.name),
      route==='mcp'?['first','direct']:['first','second','direct']);
  });
}

test('Auto CAD passes a confirmed MCP measurement into a recipe and uses its selected native output',async t=>{
  const inputSchema={type:'object',additionalProperties:false,
    required:['height'],properties:{height:{type:'number',exclusiveMinimum:0}}};
  const f=await fixture(t,[block('other',2),{
    ...block('cutter'),args:{...block('cutter').args,z_mm:{$param:'height'}},
  }],{typed:true,inputSchema});
  f.state.measurements=true;
  const {document_id,expected_revision,operation_id}=f.request;
  const result=await f.c.tool('tflex_run_auto_sequence',{document_id,expected_revision,operation_id,steps:[
    block('stock',12),
    {key:'recipe',id:f.request.id,output_step:'cutter',
      args:{height:{$step:'stock',path:'/measurements/result/after/size_mm/2'}}},
    {key:'cut',id:'boolean',args:{target_ref:{$step:'stock'},tool_ref:{$step:'recipe'},type:'Subtract'}},
  ]});
  assert.equal(result.status,'succeeded');
  assert.equal(f.state.mutations[2].args.z_mm,12);
  assert.deepEqual(f.state.mutations[3].args.tool_ref,{
    document_id:'pinned-doc',revision:3,kind:'operation',id:3,
  });
  assert.equal(f.state.mutations[3].args.target_ref.id,1);
});

test('Auto CAD restores the selected recipe measurement from the journal after a lost reply',async t=>{
  const f=await fixture(t,[block('first',11)],{timeout:90});
  f.state.measurements=true;
  f.state.delay=225;
  const {document_id,expected_revision,operation_id}=f.request;
  const args={document_id,expected_revision,operation_id,steps:[
    {key:'recipe',id:f.request.id,output_step:'first',args:{}},
    {...measuredCylinder,args:{...measuredCylinder.args,height_mm:{
      $step:'recipe',path:'/measurements/result/after/size_mm/2',
    }}},
  ]};
  const packet=parameters=>({name:'tflex_run_auto_sequence',arguments:parameters});
  const result=payload(await f.c.request('tools/call',packet(args)));
  assert.equal(result.status,'outcome_unknown');
  const exited=once(f.c.proc,'exit');
  f.c.close();
  await exited;
  const reconnected=await f.makeClient();
  const recovered=payload(await reconnected.request('tools/call',{
    name:'tflex_operation_reconcile',arguments:{operation_id},
  }));
  assert.equal(recovered.status,'partial');
  assert.equal(recovered.results[0].status,'succeeded');
  f.state.delay=0;
  const resumed=await reconnected.tool('tflex_run_auto_sequence',{...args,operation_id:randomUUID(),
    expected_revision:1,resume_from:operation_id});
  assert.equal(resumed.status,'succeeded');
  assert.equal(f.state.mutations.length,2);
  assert.equal(f.state.mutations[1].args.height_mm,11);
});

test('Auto CAD checks binding types before the first write and stops on an unconfirmed measurement',async t=>{
  const f=await fixture(t,[block('first',8)]);
  const {document_id,expected_revision,operation_id}=f.request;
  const source={key:'recipe',id:f.request.id,output_step:'first',args:{}};
  const packet=steps=>f.c.request('tools/call',{name:'tflex_run_auto_sequence',
    arguments:{document_id,expected_revision,operation_id,steps}});
  const binds=(value)=>({...measuredCylinder,args:{diameter_mm:3,height_mm:value}});
  for(const [step,pattern] of [
    [binds({$step:'recipe'}),/finite number required/],
    [binds({$step:'future',path:'/measurements/result/after/size_mm/2'}),/does not create an object/],
    [binds({$step:'recipe',path:'/measurements/result/after/volume_mm3'}),/OUTPUT_PATH_UNAVAILABLE/],
    [binds({$step:'recipe',path:'/measurements/result/after/size_mm'}),/OUTPUT_TYPE_MISMATCH/],
  ]){
    const result=await packet([source,step]);
    assert.equal(result.isError,true);
    assert.match(JSON.stringify(payload(result)),pattern);
    assert.equal(f.state.mutations.length,0);
  }
  const result=payload(await packet([source,binds({$step:'recipe',path:'/measurements/result/after/size_mm/2'})]));
  assert.equal(result.status,'partial');
  assert.match(result.error.message,/MEASUREMENT_UNCONFIRMED/);
  assert.equal(f.state.mutations.length,1);
});
test('Auto CAD imports confirmed outputs from the preceding packet without replaying it',async t=>{
  const f=await fixture(t,[block('recipe_output',11)]);
  f.state.measurements=true;
  const {document_id,operation_id}=f.request;
  const source=await f.c.tool('tflex_run_auto_sequence',{
    document_id,operation_id,expected_revision:0,steps:[block('stock',12),
      {key:'recipe',id:f.request.id,output_step:'recipe_output',args:{}}],
  });
  assert.equal(source.status,'succeeded');
  const exited=once(f.c.proc,'exit');
  f.c.close();
  await exited;
  const client=await f.makeClient();
  const continuation={document_id,operation_id:randomUUID(),expected_revision:2,bindings_from:operation_id,steps:[
    {...measuredCylinder,args:{...measuredCylinder.args,height_mm:{
      $step:'recipe',path:'/measurements/result/after/size_mm/2',
    }}},
    {key:'cut',id:'boolean',args:{target_ref:{$step:'stock'},tool_ref:{$step:'cylinder'},type:'Subtract'}},
  ]};
  await assert.rejects(client.tool('tflex_run_auto_sequence',{...continuation,document_id:'other'}),
    /AUTO_SEQUENCE_BINDINGS_SOURCE_NOT_CURRENT/);
  await assert.rejects(client.tool('tflex_run_auto_sequence',{...continuation,expected_revision:1}),
    /AUTO_SEQUENCE_BINDINGS_SOURCE_NOT_CURRENT/);
  await assert.rejects(client.tool('tflex_run_auto_sequence',{...continuation,bindings_from:randomUUID()}),
    /AUTO_SEQUENCE_BINDINGS_SOURCE_NOT_CURRENT/);
  assert.equal(f.state.mutations.length,2);
  const result=await client.tool('tflex_run_auto_sequence',continuation);
  assert.equal(result.status,'succeeded');
  assert.equal(result.bindings_from,source.operation_id);
  assert.equal(f.state.mutations[2].args.height_mm,11);
  assert.equal(f.state.mutations[3].args.target_ref.id,1);
  assert.equal(f.state.mutations[3].args.target_ref.revision,3);
  assert.equal(f.state.mutations.length,4);
  await assert.rejects(client.tool('tflex_run_auto_sequence',{
    ...continuation,operation_id:randomUUID(),expected_revision:4,
  }),/AUTO_SEQUENCE_BINDINGS_SOURCE_NOT_CURRENT/);
  assert.equal(f.state.mutations.length,4);
});
