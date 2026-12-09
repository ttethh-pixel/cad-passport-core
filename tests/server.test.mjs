import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { access, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { McpClient, payload } from './mcp-client.mjs';
import { stockFirstSheetName } from '../mcp/drawing-frame-template.mjs';

const serverPath = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));

async function fixture(t, timeout = 1000) {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'tflex-mcp-test-'));
  const rows = new Map();
  const state = { mutations: 0, owner: null, delay: 0, returned: 'succeeded', requests: [] };
  const bridge = http.createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    const { command, args } = JSON.parse(body); state.requests.push(args);
    assert.equal(command, 'engineering');
    let result;
    if (args.action === 'connect') {
      if (state.owner && state.owner !== args.session_id) {
        res.writeHead(409); res.end(JSON.stringify({ error: 'SESSION_BUSY' })); return;
      }
      state.owner = args.session_id;
      result = { status: 'succeeded', pid: process.pid, instance_id: state.connectInstanceId ?? 'test-instance', session_id: state.owner, documents: [], versions: state.versions, drawing_annotations_version: state.drawingAnnotationsVersion, drawing_end_diameter_candidate: state.drawingEndDiameterCandidate, test_resize_through_bore_candidate: state.testResizeThroughBoreCandidate, test_resize_plate_bore_candidate: state.testResizePlateBoreCandidate, drill_side_blind_bore_candidate: state.drillSideBlindBoreCandidate, technical_annotations_inspection_candidate: state.technicalAnnotationsInspectionCandidate, roughness_absolute_candidate:state.roughnessAbsoluteCandidate, subsequent_drawing_sheet_candidate:state.subsequentDrawingSheetCandidate, flange_dimension_layout_diagnostic: state.flangeDimensionLayoutDiagnostic };
    } else if (args.action === 'disconnect') {
      state.owner = null; result = { status: 'succeeded' };
    } else if (args.action === 'run' && args.id !== 'create_document' &&
      (args.document_id !== 'doc-1' || args.expected_revision !== state.mutations)) {
      result = { status: 'failed', phase: 'prepare', operation_id: args.operation_id,
        request_hash: args.request_hash, error: { code: 'REVISION_MISMATCH', message: 'wrong target or stale revision' } };
      rows.set(args.operation_id, result);
    } else if (args.action === 'run') {
      state.mutations++;
      result = { status: state.returned, operation_id: args.operation_id, request_hash: args.request_hash, context: { document: { document_id: 'doc-1', revision: state.mutations } }, ...state.runEvidence };
      rows.set(args.operation_id, result);
      if (state.delay) await new Promise(resolve => setTimeout(resolve, state.delay));
    } else if (args.action === 'edges') result = {status:'succeeded',edges:state.edges};
    else if (args.action === 'faces') result = {status:'succeeded',faces:state.faces};
    else if (args.action === 'inspect_technical_annotations') result = {status:'succeeded',page:{name:args.page_name},verification_status:'unverified',unverified:['attachment_targets_and_scope']};
    else if (args.action === 'inspect_flange_dimension_layout') result = state.flangeLayout;
    else if (args.action === 'export_drawing_png'&&state.previewPng) {
      await writeFile(args.path,state.previewPng);
      if(state.previewRevisionChange)state.mutations++;
      result = {status:'succeeded',bytes:state.previewPng.length};
    }
    else if (args.action === 'preview_model'&&state.previewPng) {
      if(args.document_id!=='doc-1'||args.expected_revision!==state.mutations){
        res.writeHead(400);res.end(JSON.stringify({error:'MODEL_PREVIEW_REVISION_MISMATCH'}));return;
      }
      await writeFile(args.path,state.previewPng);
      if(state.previewRevisionChange)state.mutations++;
      result={status:'succeeded',document_id:args.document_id,revision:args.expected_revision,
              view:args.view,width:1,height:1,bytes:state.previewPng.length,path:args.path};
    }
    else if (args.action === 'operation_status') result = rows.get(args.operation_id) || { status: 'not_found' };
    else if (args.action === 'reconcile') result = { status: 'succeeded', operation: rows.get(args.operation_id), context: { document: { document_id: state.reconcileDocumentId ?? 'doc-1', revision: state.mutations } } };
    else result = { status: 'succeeded', documents: [], document: { document_id: 'doc-1', revision: state.mutations } };
    if (!res.destroyed) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(result)); }
  });
  bridge.listen(0, '127.0.0.1'); await once(bridge, 'listening');
  await mkdir(path.join(folder, 'instances'), { recursive: true });
  await writeFile(path.join(folder, 'instances', `${process.pid}.json`), JSON.stringify({ pid: process.pid, instance_id: 'test-instance', secret: 'test-secret', url: `http://127.0.0.1:${bridge.address().port}/command` }));
  const clients = [];
  const create = async (extraEnv = {}) => {
    const client = new McpClient(serverPath, { env: { TFLEX_ASSISTANT_DATA: folder, TFLEX_TIMEOUT_MS: String(timeout), ...extraEnv } });
    clients.push(client); await client.initialize(); return client;
  };
  t.after(async () => {
    clients.forEach(client => client.close());
    bridge.closeAllConnections(); await new Promise(resolve => bridge.close(resolve));
    await rm(folder, { recursive: true, force: true });
  });
  return { create, state, rows, folder };
}

test('relative GRB paths are rejected before reaching the native operation',async t=>{
  const {create,state}=await fixture(t);
  const c=await create();
  const connect=await c.request('tools/call',{name:'tflex_connect',arguments:{process_id:process.pid}});
  assert.equal(payload(connect).status,'succeeded');
  for(const [id,file] of [['save_document','results/part.grb'],['save_document','C:part.grb'],
    ['open_document','..\\part.grb'],['open_document','\\part.grb']]){
    const r=await c.request('tools/call',{name:'tflex_run',arguments:{
      id,args:{path:file},document_id:'doc-1',expected_revision:0,operation_id:randomUUID(),
    }});
    assert.equal(r.isError,true);
    assert.match(payload(r).error.message,/INVALID_PATH/);
  }
  assert.equal(state.requests.some(row=>row.action==='run'),false);
  const r=await c.request('tools/call',{name:'tflex_run',arguments:{
    id:'save_document',args:{path:'C:/results/part.grb'},document_id:'doc-1',expected_revision:0,operation_id:randomUUID(),
  }});
  assert.equal(payload(r).status,'succeeded');
  assert.equal(state.mutations,1);
});

test('preview returns the pinned sheet as an image and removes its temporary file', async t => {
  const f=await fixture(t), client=await f.create();
  f.state.previewPng=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=','base64');
  const args={page_name:'Лист',document_id:'doc-1',expected_revision:0};
  const preview=await client.request('tools/call',{name:'tflex_preview_drawing',arguments:args});
  assert.equal(preview.isError,true);
  await client.tool('tflex_connect',{process_id:process.pid});
  const view=await client.request('tools/call',{name:'tflex_preview_drawing',arguments:args});
  assert.equal(view.isError,false);
  assert.deepEqual(view.content[1],{type:'image',mimeType:'image/png',data:f.state.previewPng.toString('base64')});
  assert.equal(view.structuredContent.revision,0);
  assert.equal(f.state.mutations,0);
  await assert.rejects(access(f.state.requests.at(-2).path),{code:'ENOENT'});
  f.state.previewRevisionChange=true;
  await assert.rejects(client.tool('tflex_preview_drawing',args),/DRAWING_PREVIEW_REVISION_MISMATCH/);
  await assert.rejects(access(f.state.requests.at(-2).path),{code:'ENOENT'});
});

test('model preview returns only the scoped PNG and discards a stale read', async t => {
  const f=await fixture(t),client=await f.create();
  f.state.previewPng=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=','base64');
  await client.tool('tflex_connect',{process_id:process.pid});
  const args={document_id:'doc-1',expected_revision:0,view:'top'};
  const view=await client.request('tools/call',{name:'tflex_preview_model',arguments:args});
  assert.equal(view.isError,false);
  assert.equal(view.structuredContent.view,'top');
  assert.equal(view.structuredContent.path,undefined);
  assert.deepEqual(view.content[1],{type:'image',mimeType:'image/png',data:f.state.previewPng.toString('base64')});
  await assert.rejects(access(f.state.requests.at(-2).path),{code:'ENOENT'});
  await assert.rejects(client.tool('tflex_preview_model',{...args,document_id:'foreign'}),/MODEL_PREVIEW_REVISION_MISMATCH/);
  f.state.previewRevisionChange=true;
  await assert.rejects(client.tool('tflex_preview_model',args),/MODEL_PREVIEW_REVISION_MISMATCH/);
  await assert.rejects(access(f.state.requests.at(-2).path),{code:'ENOENT'});
});

async function installStockFrame(fixture, ...bridgeDirectory) {
  const root = path.join(fixture.folder, 'installed CAD');
  const directory = path.join(root, 'Библиотеки', 'Служебные', 'Форматки');
  const frame = path.join(directory, stockFirstSheetName);
  fixture.state.versions = {bridge_loaded_path: path.join(root, ...bridgeDirectory, 'TflexAssistantBridge.dll')};
  await mkdir(directory, {recursive: true});
  await writeFile(frame, 'test frame');
  return frame;
}

test('drawing routes insert the stock first-sheet frame from the authenticated installation', async t => {
  const f = await fixture(t);
  f.state.drawingAnnotationsVersion = 22;
  const frame = await installStockFrame(f, 'Program');
  const regular = await f.create({TFLEX_RESEARCH_OMIT_DRAWING_FRAME: '1'});
  await regular.tool('tflex_connect', {process_id: process.pid});
  const resolved = await regular.tool('tflex_resolve_drawing_frame', {});
  assert.equal(resolved.path, frame);
  assert.equal(resolved.status, 'draft');
  assert.equal(resolved.available, true);
  assert.equal(resolved.standard_conformity, 'unverified');
  const unavailable = await regular.tool('tflex_resolve_drawing_frame', {required_standard:'ГОСТ Р 2.104-2023'});
  assert.equal(unavailable.status, 'draft');
  assert.equal(unavailable.available, false);
  assert.equal(unavailable.code, 'DRAWING_FRAME_TEMPLATE_UNAVAILABLE');
  assert.equal(unavailable.installed_candidate.path,frame);
  assert.equal(unavailable.installed_candidate.standard_conformity,'unverified');
  const frame_fields = {sheet_number: 1, sheet_count: 1, suppress_auto_mass: true};
  const request = {id: 'create_flange_drawing', operation_id: randomUUID(), document_id: 'doc-1',
    expected_revision: 0, args: {frame_fields}};
  assert.equal((await regular.tool('tflex_run', request)).status, 'succeeded');
  assert.deepEqual(f.state.requests.at(-1).args, {frame_fields, frame_template_path: frame});
  await rm(frame);
  assert.equal((await regular.tool('tflex_run', request)).status, 'succeeded');
  assert.equal(f.state.mutations, 1);
  await regular.tool('tflex_disconnect');

  const apiFrame = await installStockFrame(f, 'API', 'TflexAssistantBridge');
  const research = await f.create({TFLEX_RESEARCH_MODE: '1'});
  await research.tool('tflex_connect', {process_id: process.pid});
  const shaft = {...request, id: 'create_shaft_drawing', operation_id: randomUUID(), expected_revision: 1,
    args: {sheet_format: 'A4', frame_fields: {format: 'A4'}}};
  assert.equal((await research.tool('tflex_run', shaft)).status, 'succeeded');
  assert.equal(f.state.requests.at(-1).args.frame_template_path, apiFrame);
  assert.deepEqual(f.state.requests.at(-1).args.frame_fields, shaft.args.frame_fields);
});

test('no detected frame stops drawing creation before the bridge receives a mutation', async t => {
  const f = await fixture(t);
  f.state.drawingAnnotationsVersion = 22;
  const frame = await installStockFrame(f, 'Program');
  await rm(frame);
  const client = await f.create({TFLEX_RESEARCH_MODE: '1'});
  await client.tool('tflex_connect', {process_id: process.pid});
  for (const id of ['create_flange_drawing', 'create_shaft_drawing']) {
    const input = {id, operation_id: randomUUID(), document_id: 'doc-1', expected_revision: 0};
    await assert.rejects(client.tool('tflex_run', input), /DRAWING_FRAME_TEMPLATE_UNAVAILABLE/);
    await assert.rejects(client.tool('tflex_run', {...input, args: {omit_frame: true}}), /omit_frame/);
  }
  assert.equal(f.state.requests.filter(row => row.action === 'run').length, 0);
  assert.equal(f.state.mutations, 0);
});

test('subsequent sheet candidate resolves the installed role before entering CAD', async t => {
  const f=await fixture(t);
  const first=await installStockFrame(f,'Program');
  const subsequent=path.join(path.dirname(first),'Конструкторский чертеж. Последующие листы. ГОСТ 2.104-2006.grb');
  const parameters={first_page_name:'Лист 1',page_name:'Лист 2',sheet_format:'A4',test_mode:true};
  const makeRequest=(args=parameters)=>({id:'add_subsequent_drawing_sheet',operation_id:randomUUID(),
    document_id:'doc-1',expected_revision:0,args});
  const regular=await f.create();
  await assert.rejects(regular.tool('tflex_run',makeRequest()),/RESEARCH_MODE_REQUIRED/);
  const older=await f.create({TFLEX_RESEARCH_MODE:'1'});
  await older.tool('tflex_connect',{process_id:process.pid});
  await assert.rejects(older.tool('tflex_run',makeRequest()),/BRIDGE_UPDATE_REQUIRED/);
  await older.tool('tflex_disconnect');

  f.state.subsequentDrawingSheetCandidate=true;
  const research=await f.create({TFLEX_RESEARCH_MODE:'1'});
  await research.tool('tflex_connect',{process_id:process.pid});
  await assert.rejects(research.tool('tflex_run',makeRequest()),/DRAWING_FRAME_TEMPLATE_UNAVAILABLE/);
  await assert.rejects(research.tool('tflex_run',makeRequest({...parameters,frame_template_path:first})),/unknown field/);
  assert.equal(f.state.mutations,0);

  await writeFile(subsequent,'subsequent template');
  const resolved=await research.tool('tflex_resolve_drawing_frame',{sheet_role:'subsequent'});
  assert.equal(resolved.available,false);
  assert.equal(resolved.research_operation,'add_subsequent_drawing_sheet');
  const conflict=await research.tool('tflex_resolve_drawing_frame',{sheet_role:'subsequent',required_standard:'ГОСТ Р 2.104-2023'});
  assert.equal(conflict.research_operation,undefined);
  const request=makeRequest();
  assert.equal((await research.tool('tflex_run',request)).status,'succeeded');
  assert.deepEqual(f.state.requests.find(row=>row.action==='run').args,{...parameters,frame_template_path:subsequent});
  await rm(subsequent);
  assert.equal((await research.tool('tflex_run',request)).status,'succeeded');
  assert.equal(f.state.mutations,1);
});

test('absolute roughness mutation requires a source, test mode and a capable bridge', async t => {
  const f=await fixture(t);
  const createInput=(args={})=>({id:'add_roughness_absolute',operation_id:randomUUID(),document_id:'doc-1',expected_revision:0,
    args:{page_name:'Лист 1',x_mm:20,y_mm:30,ra:'1,6',source:'учебный паспорт / поле Ra',test_mode:true,...args}});
  const regular=await f.create();
  await assert.rejects(regular.tool('tflex_run',createInput()),/RESEARCH_MODE_REQUIRED/);
  const older=await f.create({TFLEX_RESEARCH_MODE:'1'});
  await older.tool('tflex_connect',{process_id:process.pid});
  await assert.rejects(older.tool('tflex_run',createInput()),/BRIDGE_UPDATE_REQUIRED/);
  await older.tool('tflex_disconnect');

  f.state.roughnessAbsoluteCandidate=true;
  const research=await f.create({TFLEX_RESEARCH_MODE:'1'});
  await research.tool('tflex_connect',{process_id:process.pid});
  for(const input of [{test_mode:false},{ra:'0'},{ra:'1e-3'},{source:' '}])
    await assert.rejects(research.tool('tflex_run',createInput(input)));
  assert.equal(f.state.mutations,0);
  const request=createInput();
  assert.equal((await research.tool('tflex_run',request)).status,'succeeded');
  assert.deepEqual(f.state.requests.find(row=>row.action==='run').args,request.args);
  assert.equal(f.state.mutations,1);
});

test('technical annotation candidate requires research mode and an explicit capable sheet', async t => {
  const f=await fixture(t);
  const name='tflex_inspect_technical_annotations';
  const regular=await f.create();
  await assert.rejects(regular.tool(name,{page_name:'Лист 1'}),/RESEARCH_MODE_REQUIRED/);

  const older=await f.create({TFLEX_RESEARCH_MODE:'1'});
  await older.tool('tflex_connect',{process_id:process.pid});
  await assert.rejects(older.tool(name,{page_name:'Лист 1'}),/BRIDGE_UPDATE_REQUIRED/);
  await older.tool('tflex_disconnect');

  f.state.technicalAnnotationsInspectionCandidate=true;
  const research=await f.create({TFLEX_RESEARCH_MODE:'1'});
  await research.tool('tflex_connect',{process_id:process.pid});
  await assert.rejects(research.tool(name,{page_name:'  '}),/page_name is required/);
  const result=await research.tool(name,{page_name:'Лист 1',action:'run'});
  assert.equal(result.verification_status,'unverified');
  assert.equal(result.page.name,'Лист 1');
  assert.ok(result.unverified.includes('attachment_targets_and_scope'));
  assert.equal(f.state.requests.filter(row=>row.action==='inspect_technical_annotations').length,1);
  assert.equal(f.state.mutations,0);
});

test('drawing PDF export and frame inspection forward the selected sheet', async t => {
  const f = await fixture(t), c = await f.create();
  await c.tool('tflex_connect', {process_id: process.pid});
  await c.tool('tflex_export_drawing_pdf', {page_name:'Лист 1',path:'C:/test/drawing.pdf'});
  await c.tool('tflex_drawing_frame_info', {page_name:'Лист 1'});
  assert.ok(f.state.requests.some(x=>x.action==='export_drawing_pdf'&&x.page_name==='Лист 1'&&x.path==='C:/test/drawing.pdf'));
  assert.ok(f.state.requests.some(x=>x.action==='drawing_frame_info'&&x.page_name==='Лист 1'));
});

test('offline drawing candidates and checks are available through MCP without a CAD session', async t => {
  const f=await fixture(t), client=await f.create();
  const {recipes}=await client.tool('tflex_get_drawing_recipes',{});
  assert.equal(recipes.length,14);
  assert.equal(new Set(recipes.map(row=>row.id)).size,14);
  assert.deepEqual(recipes.flatMap(row=>row.tasks).sort((a,b)=>a-b),Array.from({length:14},(_,i)=>i+1));
  const {recipe}=await client.tool('tflex_get_drawing_recipes',{id:'eskd-simple-drawing-acceptance'});
  assert.equal(recipe.status,'candidate');
  assert.equal(recipe.executable,false);
  const profile=await client.tool('tflex_select_eskd_profile',{country:'RU',issueDate:'2026-11-19'});
  assert.equal(profile.releaseReady,false);
  const plan=await client.tool('tflex_plan_drawing_views',{part_class:'cylinder',axis:'Z',features:['required_end_view']});
  assert.ok(plan.views.some(view=>view.role==='end'));
  const layout=await client.tool('tflex_reconcile_drawing_layout',{sheet:[0,0,210,297]});
  assert.equal(layout.status,'unverified');
  assert.equal(layout.candidate_overlaps.length,0);
  const dimensions=await client.tool('tflex_check_drawing_dimensions',{specifications:[]});
  assert.equal(dimensions.cad_verified,false);
  const leader=await client.tool('tflex_check_drawing_leader_text',{text:'2 отв.',update_mode:'literal'});
  assert.equal(leader.automatic_update,'no');
  const trace=await client.tool('tflex_check_flange_section_trace',{center_mm:[0,0],trace_mm:[[0,60],[0,0],[-30,-30]]});
  assert.equal(trace.trace_candidate,'unverified');
  assert.equal(f.state.requests.length,0);
});

test('independent drawing requirements remain open when a listed feature has no source or review', async t => {
  const f=await fixture(t), client=await f.create();
  const name='tflex_check_drawing_requirements';
  const empty=await client.tool(name,{});
  assert.equal(empty.disposition,'training_draft');
  assert.equal(empty.complete_for_listed_requirements,false);
  const result=await client.tool(name,{requirements:[
    {id:'bore',kind:'geometry',description:'Сквозное отверстие'},
    {id:'material',kind:'manufacturing',description:'Материал',source:{kind:'model_measurement',reference:'document revision 1',locator:'body'}}
  ],reviews:[]});
  assert.ok(result.issues.some(x=>x.id==='bore'&&x.reason==='missing_source'));
  assert.ok(result.issues.some(x=>x.id==='bore'&&x.reason==='not_reviewed'));
  assert.ok(result.issues.some(x=>x.id==='material'&&x.reason==='ineligible_source'));
  const measured={kind:'model_measurement',reference:'document revision 1',locator:'body'};
  const typed=await client.tool(name,{requirements:[
    {id:'legacy',kind:'geometry',description:'Ø40 ±0,2',source:measured},
    {id:'nominal',kind:'nominal_geometry',description:'Ø40',source:measured},
    {id:'tol',kind:'tolerance',description:'±0,2',source:measured}
  ],reviews:[{id:'legacy',state:'checked',evidence:'measurement'},{id:'nominal',state:'checked',evidence:'measurement'},{id:'tol',state:'checked',evidence:'measurement'}]});
  assert.ok(typed.issues.some(x=>x.id==='legacy'&&x.reason==='ambiguous_geometry_requirement'));
  assert.ok(typed.issues.some(x=>x.id==='tol'&&x.reason==='ineligible_source'));
  assert.equal(typed.entries.find(x=>x.id==='nominal').confirmed,true);
  assert.equal(f.state.requests.length,0);
});

test('drawing read tools cannot override their bridge action', async t => {
  const f=await fixture(t), client=await f.create();
  await client.tool('tflex_connect',{process_id:process.pid});
  for(const [tool,expected] of [['tflex_export_drawing_png','export_drawing_png'],['tflex_export_drawing_pdf','export_drawing_pdf'],['tflex_drawing_frame_info','drawing_frame_info'],['tflex_open_drawing_view','open_drawing_view']]) {
    await client.tool(tool,{action:'run',id:'create_document',operation_id:randomUUID(),page_name:'Лист 1',path:'C:/test/out.png'});
    assert.equal(f.state.requests.at(-1).action,expected);
  }
  assert.equal(f.state.mutations,0);
});

test('flange layout uses the pinned read action and preserves provisional evidence', async t => {
  const f = await fixture(t), client = await f.create();
  const name = 'tflex_inspect_flange_dimension_layout';
  const {tools} = await client.request('tools/list');
  assert.deepEqual(tools.find(tool => tool.name === name).annotations,
    {readOnlyHint: true, destructiveHint: false, idempotentHint: true});
  await assert.rejects(client.tool(name), /NOT_CONNECTED/);
  await client.tool('tflex_connect', {process_id: process.pid});
  await assert.rejects(client.tool(name), /BRIDGE_UPDATE_REQUIRED/);
  assert.deepEqual(f.state.requests.map(request => request.action), ['connect']);
  await client.tool('tflex_disconnect');

  f.state.flangeDimensionLayoutDiagnostic = true;
  f.state.flangeLayout = {
    status: 'succeeded', document_id: 'doc-1', revision_read_start: 0, revision_read_end: 0,
    frame_bounds_candidate: {status: 'candidate_unverified', bounds_mm: [20, 5, 415, 292]},
    title_block_bounds_candidate: {status: 'candidate_unverified', bounds_mm: [230, 5, 415, 60]},
    views: [
      {role: 'end_view', sheet_placement: 'candidate_inside', frame_placement: 'candidate_inside', title_block_placement: 'candidate_clear'},
      {role: 'section', sheet_placement: 'candidate_inside', frame_placement: 'candidate_inside', title_block_placement: 'candidate_overlap'}
    ],
    dimensions: [
      {object_id:'d1',sheet_bounds_candidate:{status:'sheet_page',bounds_mm:[1,1,10,10]},membership: 'sheet_page', sheet_placement: 'outside', frame_placement: 'candidate_outside', title_block_placement: 'candidate_clear'},
      {object_id:'d2',sheet_bounds_candidate:{status:'candidate_unverified',bounds_mm:[5,5,15,15]},membership: 'projection_page', sheet_placement: 'candidate_inside', frame_placement: 'candidate_inside', title_block_placement: 'candidate_overlap'},
      {object_id:'d3',sheet_bounds_candidate:{status:'page_unknown'},membership: 'unknown', sheet_placement: 'unknown', frame_placement: 'unknown', title_block_placement: 'unknown'}
    ], leaders: 'not_checked'
  };
  await client.tool('tflex_connect', {process_id: process.pid});
  await client.tool('tflex_bind_document', {document_id: 'doc-1'});
  const result = await client.tool(name, {
    action: 'run', id: 'create_document', operation_id: randomUUID(), document_id: 'doc-other', path: 'C:/test/out.grb'
  });
  const {dimension_bounds_overlap,...evidence}=result;
  assert.deepEqual(evidence, f.state.flangeLayout);
  assert.equal(dimension_bounds_overlap.status,'preliminary');
  assert.equal(dimension_bounds_overlap.checked_pair_count,1);
  assert.deepEqual(dimension_bounds_overlap.candidate_overlaps[0].object_ids,['d1','d2']);
  assert.equal(dimension_bounds_overlap.unassessed_dimensions.length,1);
  const {instance_id, secret, session_id, ...request} = f.state.requests.at(-1);
  assert.equal(instance_id, 'test-instance');
  assert.equal(secret, 'test-secret');
  assert.equal(session_id, f.state.owner);
  assert.deepEqual(request, {action: 'inspect_flange_dimension_layout'});
  assert.equal(f.state.mutations, 0);
  assert.equal(f.rows.size, 0);
});

test('authenticated connect configures local docs, reconnect clears unsupported metadata, search never connects', async t => {
  const f = await fixture(t);
  const api = path.join(f.folder, 'API');
  await mkdir(api);
  await writeFile(path.join(api, 'probe.xml'), '<member name="T:ConnectedDocsProbe">unique-connect-docs</member>');
  f.state.versions = {bridge_loaded_path: path.join(f.folder, 'Program', 'Bridge.dll')};
  const c = await f.create({TFLEX_DOCS_ROOTS: '', TFLEX_ROOT: '', TFLEX_EXE_PATH: '', TFLEX_API_ROOT: ''});
  const before = await c.tool('tflex_docs', {action: 'search', query: 'unique-connect-docs'});
  assert.equal(before.documentation.discovery, 'not_connected');
  assert.equal(f.state.requests.length, 0);
  await c.tool('tflex_connect', {process_id: process.pid});
  const found = await c.tool('tflex_docs', {action: 'lookup', query: 'ConnectedDocsProbe'});
  assert.equal(found.count, 1);
  assert.equal(found.results[0].path, path.join(api, 'probe.xml'));
  assert.equal(found.documentation.discovery, 'bridge_program');
  await c.tool('tflex_disconnect', {});
  f.state.versions = {bridge_loaded_path: path.join(f.folder, 'other', 'Bridge.dll')};
  assert.equal((await c.tool('tflex_connect', {process_id: process.pid})).status, 'succeeded');
  const reset = await c.tool('tflex_docs', {action: 'list_files', limit: 1});
  assert.equal(reset.documentation.discovery, 'bridge_program_unavailable');
  assert.ok(!reset.roots.includes(api));
  assert.equal(f.state.mutations, 0);
});

test('MCP publishes catalog and validates UUID before reaching CAD', async t => {
  const f = await fixture(t); const c = await f.create();
  const listing = await c.request('tools/list');
  for (const name of ['tflex_connect', 'tflex_find_operations', 'tflex_describe_operation', 'tflex_run', 'tflex_measure', 'tflex_operation_status']) {
    assert.ok(listing.tools.some(tool => tool.name === name), name);
  }
  await c.tool('tflex_connect', { process_id: process.pid });
  const result = await c.request('tools/call', { name: 'tflex_run', arguments: { id: 'create_document', args: {}, operation_id: 'bad-id' } });
  assert.equal(result.isError, true); assert.equal(f.state.mutations, 0);
});

test('explicit sheet numbering reaches only a bridge that supports it', async t => {
  const f = await fixture(t);
  const client = await f.create({TFLEX_RESEARCH_MODE: '1'});
  const template = {frame_template_path: 'C:/templates/first-sheet.grb'};
  const frame_fields = {sheet_number: 1, sheet_count: 1};
  f.state.drawingAnnotationsVersion = 13;
  await client.tool('tflex_connect', {process_id: process.pid});
  for (const id of ['create_shaft_drawing', 'create_flange_drawing']) {
    const request = {id, operation_id: randomUUID(), document_id: 'doc-1', expected_revision: f.state.mutations};
    await assert.rejects(client.tool('tflex_run', {...request, args: {...template, frame_fields}}), /BRIDGE_UPDATE_REQUIRED/);
    assert.ok(!f.state.requests.some(row => row.operation_id === request.operation_id));
    const legacy = await client.tool('tflex_run', {...request, args: {...template, frame_fields: {title: 'Учебная деталь'}}});
    assert.equal(legacy.status, 'succeeded');
  }
  await client.tool('tflex_disconnect');

  f.state.drawingAnnotationsVersion = 14;
  await client.tool('tflex_connect', {process_id: process.pid});
  for (const id of ['create_shaft_drawing', 'create_flange_drawing']) {
    const request = {id, operation_id: randomUUID(), document_id: 'doc-1', expected_revision: f.state.mutations};
    const result = await client.tool('tflex_run', {...request, args: {...template, frame_fields}});
    assert.equal(result.status, 'succeeded');
    assert.deepEqual(f.state.requests.find(row => row.operation_id === request.operation_id).args.frame_fields, frame_fields);
  }
});

test('either mass-suppression flag value is blocked on older bridges before mutation', async t => {
  const f=await fixture(t), client=await f.create({TFLEX_RESEARCH_MODE:'1'});
  f.state.drawingAnnotationsVersion=15;await client.tool('tflex_connect',{process_id:process.pid});
  for(const suppress_auto_mass of [true,false]) {
    const request={id:'create_shaft_drawing',operation_id:randomUUID(),document_id:'doc-1',expected_revision:0,args:{frame_template_path:'C:/Конструкторский чертеж. Первый лист. ГОСТ 2.104-2006.grb',frame_fields:{suppress_auto_mass}}};
    await assert.rejects(client.tool('tflex_run',request),/BRIDGE_UPDATE_REQUIRED/);
    assert.ok(!f.state.requests.some(row=>row.operation_id===request.operation_id));
  }
  assert.equal(f.state.mutations,0);
});

test('all diameter-angle routes require the fixed bridge before mutation', async t => {
  const f=await fixture(t), client=await f.create({TFLEX_RESEARCH_MODE:'1'});
  f.state.drawingAnnotationsVersion=16; f.state.drawingEndDiameterCandidate=true;
  await client.tool('tflex_connect',{process_id:process.pid});
  const end_diameter={diameter_mm:20,center_x_mm:0,center_y_mm:0,angle_deg:45,offset_mm:10};
  for(const id of ['add_end_diameter_dimension','create_flange_drawing','create_shaft_drawing']) {
    const request={id,operation_id:randomUUID(),document_id:'doc-1',expected_revision:0,args:{end_diameter}};
    await assert.rejects(client.tool('tflex_run',request),/BRIDGE_UPDATE_REQUIRED/);
    assert.ok(!f.state.requests.some(row=>row.operation_id===request.operation_id));
  }
  assert.equal(f.state.mutations,0);
});

test('radial angle in degrees requires the fixed bridge before mutation', async t => {
  const f=await fixture(t), client=await f.create({TFLEX_RESEARCH_MODE:'1'});
  f.state.drawingAnnotationsVersion=19;await client.tool('tflex_connect',{process_id:process.pid});
  const request={id:'add_end_radial_dimension',operation_id:randomUUID(),document_id:'doc-1',expected_revision:0,args:{end_radial:{center_x_mm:4.5,center_y_mm:-3.5,radius_mm:0.5,start_x_mm:4.5,start_y_mm:-4,end_x_mm:5,end_y_mm:-3.5,angle_deg:295,offset_mm:10}}};
  await assert.rejects(client.tool('tflex_run',request),/BRIDGE_UPDATE_REQUIRED/);
  assert.ok(!f.state.requests.some(row=>row.operation_id===request.operation_id));assert.equal(f.state.mutations,0);
});

test('whole end-view linear dimensions work in ordinary mode and preserve native evidence', async t => {
  const f=await fixture(t);
  const args={end_linear:{mid_x_mm:0,mid_y_mm:20,length_mm:40,offset_mm:-8}};
  const request={id:'add_end_linear_dimension',operation_id:randomUUID(),document_id:'doc-1',expected_revision:0,args};
  const defaultClient=await f.create({TFLEX_RESEARCH_MODE:'0'});
  await assert.rejects(defaultClient.tool('tflex_run',request),/NOT_CONNECTED/);
  f.state.drawingAnnotationsVersion=16;
  await defaultClient.tool('tflex_connect',{process_id:process.pid});
  await assert.rejects(defaultClient.tool('tflex_run',request),/BRIDGE_UPDATE_REQUIRED/);
  assert.equal(f.state.requests.some(row=>row.action==='run'),false);
  await defaultClient.tool('tflex_disconnect');

  f.state.drawingAnnotationsVersion=17;
  await defaultClient.tool('tflex_connect',{process_id:process.pid});
  await assert.rejects(defaultClient.tool('tflex_run',{
    ...request,args:{end_linear:{...args.end_linear,length_mm:10.5}}
  }),/RESEARCH_MODE_REQUIRED/);
  for(const pin of [{document_id:'another-doc'},{expected_revision:1}]) {
    const mismatched={...request,...pin,operation_id:randomUUID()};
    const result=await defaultClient.request('tools/call',{name:'tflex_run',arguments:mismatched});
    assert.equal(result.isError,true);
    assert.equal(payload(result).error.code,'REVISION_MISMATCH');
  }
  assert.equal(f.state.mutations,0);

  const end_linear={view_role:'end_view',verified:true,value_mm:40,linked_to_outline:true};
  f.state.runEvidence={drawing_evidence:{end_linear},result_evidence:{expected_kind:'document',verified:true,end_linear}};
  const result=await defaultClient.tool('tflex_run',request);
  assert.equal(result.status,'succeeded');
  assert.deepEqual(result.drawing_evidence.end_linear,end_linear);
  assert.deepEqual(result.result_evidence.end_linear,end_linear);
  const forwarded=f.state.requests.find(row=>row.operation_id===request.operation_id);
  assert.equal(forwarded.document_id,request.document_id);
  assert.equal(forwarded.expected_revision,request.expected_revision);
  assert.deepEqual(forwarded.args,args);
});

test('standalone diameter and section dimensions reach the pinned bridge in ordinary mode', async t => {
  const f=await fixture(t), client=await f.create({TFLEX_RESEARCH_MODE:'0'});
  f.state.drawingAnnotationsVersion=27;
  await client.tool('tflex_connect',{process_id:process.pid});
  const size={mid_x_mm:0,mid_y_mm:-20,length_mm:20};
  const cases=[
    ['add_end_diameter_dimension',{end_diameter:{diameter_mm:40,center_x_mm:0,center_y_mm:0,angle_deg:135,offset_mm:38}}],
    ['add_section_linear_dimension',{section_linear:size}],
    ['add_section_between_dimension',{section_between:{first:{...size,end:false},second:{...size,mid_y_mm:20,end:false},expected_mm:40}}],
  ];
  for(const [index,[id,args]] of cases.entries()){
    const operation_id=randomUUID();
    const result=await client.tool('tflex_run',{id,args,operation_id,document_id:'doc-1',expected_revision:index});
    assert.equal(result.status,'succeeded');
    assert.ok(f.state.requests.some(row=>row.operation_id===operation_id&&row.id===id));
  }
});

test('adding an end leader requires a pinned document and checks the mode-specific version', async t => {
  const f=await fixture(t);
  const end_leader={diameter_mm:38,center_x_mm:0,center_y_mm:0,text:'test',angle_deg:30,offset_x_mm:5,offset_y_mm:6};
  const request={id:'add_end_leader',operation_id:randomUUID(),document_id:'doc-1',expected_revision:0,args:{end_leader}};
  const normal=await f.create({TFLEX_RESEARCH_MODE:'0'});
  f.state.drawingAnnotationsVersion=28;
  await normal.tool('tflex_connect',{process_id:process.pid});
  await assert.rejects(normal.tool('tflex_run',request),/BRIDGE_UPDATE_REQUIRED/);
  await normal.tool('tflex_disconnect');
  const research=await f.create({TFLEX_RESEARCH_MODE:'1'});
  await assert.rejects(research.tool('tflex_run',request),/NOT_CONNECTED/);
  f.state.drawingAnnotationsVersion=25;
  await research.tool('tflex_connect',{process_id:process.pid});
  await assert.rejects(research.tool('tflex_run',request),/BRIDGE_UPDATE_REQUIRED/);
  assert.equal(f.state.requests.some(row=>row.action==='run'),false);
  await research.tool('tflex_disconnect');
  f.state.drawingAnnotationsVersion=26;
  await research.tool('tflex_connect',{process_id:process.pid});
  await assert.rejects(research.tool('tflex_run',{...request,operation_id:'bad'}),/UUID/);
  await assert.rejects(research.tool('tflex_run',{...request,operation_id:randomUUID(),args:{end_leader:{...end_leader,extra:true}}}),/unknown field/);
  for(const pin of [{document_id:'another-doc'},{expected_revision:1}]) {
    const result=await research.request('tools/call',{name:'tflex_run',arguments:{...request,...pin,operation_id:randomUUID()}});
    assert.equal(result.isError,true);
    assert.equal(payload(result).error.code,'REVISION_MISMATCH');
  }
  assert.equal(f.state.mutations,0);
  assert.equal((await research.tool('tflex_run',request)).status,'succeeded');
  assert.equal((await research.tool('tflex_run',request)).status,'succeeded');
  assert.equal(f.state.mutations,1);
  const forwarded=f.state.requests.find(row=>row.operation_id===request.operation_id);
  assert.equal(forwarded.document_id,request.document_id);
  assert.equal(forwarded.expected_revision,request.expected_revision);
  assert.deepEqual(forwarded.args,request.args);
  await research.tool('tflex_disconnect');
  f.state.drawingAnnotationsVersion=29;
  await normal.tool('tflex_connect',{process_id:process.pid});
  await assert.rejects(normal.tool('tflex_run',{...request,operation_id:randomUUID(),expected_revision:1,
    args:{end_leader:{...end_leader,arrow_type:3}}}),/RESEARCH_MODE_REQUIRED/);
  assert.equal((await normal.tool('tflex_run',{...request,operation_id:randomUUID(),expected_revision:1})).status,'succeeded');
});

test('flange drawing forwards leader arrow diagnostics and keeps unknown fields on success', async t => {
  const f = await fixture(t), client = await f.create({TFLEX_RESEARCH_MODE: '1'});
  f.state.drawingAnnotationsVersion = 22;
  const leaders = [
    {text: 'Контур', arrow_type: -1, arrow_own_size: -1, arrow_size: 3, page_default_arrow_size: 3},
    {text: 'Размер недоступен', arrow_type: -1, arrow_own_size: 'unknown', arrow_size: 'unknown', page_default_arrow_size: 'unknown'},
  ];
  f.state.runEvidence = {drawing_evidence: {leaders}};
  await client.tool('tflex_connect', {process_id: process.pid});
  const result = await client.tool('tflex_run', {id: 'regenerate_flange_drawing',
    operation_id: randomUUID(), document_id: 'doc-1', expected_revision: 0, args: {}});
  assert.equal(result.status, 'succeeded');
  assert.deepEqual(result.drawing_evidence.leaders, leaders);
});

test('drawing transport preserves circular dimension arrow types, sizes and unknown values', async t => {
  const f = await fixture(t), client = await f.create({TFLEX_RESEARCH_MODE: '1'});
  f.state.drawingAnnotationsVersion = 22;
  const dimensions = [
    {native_type: 'CircularDimension', start_arrow_type: 0, end_arrow_type: -1,
      start_arrow_size: 3.25, end_arrow_size: 'unknown'},
    {native_type: 'CircularDimension', start_arrow_type: 'unknown', end_arrow_type: 'unknown',
      start_arrow_size: 'unknown', end_arrow_size: 0},
    {native_type: 'LinearDimension'},
  ];
  f.state.runEvidence = {drawing_evidence: {dimensions}};
  await client.tool('tflex_connect', {process_id: process.pid});
  const result = await client.tool('tflex_run', {id: 'regenerate_flange_drawing',
    operation_id: randomUUID(), document_id: 'doc-1', expected_revision: 0, args: {}});
  assert.equal(result.status, 'succeeded');
  assert.deepEqual(result.drawing_evidence.dimensions, dimensions);
});

test('explicit leader arrow size requires the updated bridge while previous requests remain supported', async t => {
  const f = await fixture(t), client = await f.create({TFLEX_RESEARCH_MODE: '1'});
  await installStockFrame(f, 'Program');
  f.state.drawingEndDiameterCandidate = true;
  f.state.drawingAnnotationsVersion = 21;
  await client.tool('tflex_connect', {process_id: process.pid});
  const end_leader = {diameter_mm: 38, center_x_mm: 0, center_y_mm: 0,
    text: 'Контур', angle_deg: 45, offset_x_mm: 30, offset_y_mm: 20};
  const run = (leader, revision = 0) => client.tool('tflex_run', {id: 'create_flange_drawing',
    operation_id: randomUUID(), document_id: 'doc-1', expected_revision: revision, args: {end_leader: leader}});
  await assert.rejects(run({...end_leader, arrow_own_size: 3}), /version 22/);
  assert.equal(f.state.mutations, 0);
  assert.equal((await run(end_leader)).status, 'succeeded');
  await client.tool('tflex_disconnect');

  f.state.drawingAnnotationsVersion = 22;
  await client.tool('tflex_connect', {process_id: process.pid});
  for (const invalid of [0, -1, '3']) {
    await assert.rejects(run({...end_leader, arrow_own_size: invalid}, 1), /arrow_own_size/);
  }
  assert.equal(f.state.mutations, 1);
  const explicit = {...end_leader, arrow_own_size: 3};
  assert.equal((await run(explicit, 1)).status, 'succeeded');
  assert.deepEqual(f.state.requests.filter(row => row.action === 'run').map(row => row.args.end_leader),
    [end_leader, explicit]);
});

test('leader arrow type trials require research mode and bridge version 23', async t => {
  const f = await fixture(t);
  await installStockFrame(f, 'Program');
  f.state.drawingEndDiameterCandidate = true;
  f.state.drawingAnnotationsVersion = 23;
  const endLeader = {diameter_mm: 38, center_x_mm: 0, center_y_mm: 0,
    text: 'Контур', angle_deg: 45, offset_x_mm: 30, offset_y_mm: 20};
  const run = (client, arrowType) => client.tool('tflex_run', {id: 'create_flange_drawing',
    operation_id: randomUUID(), document_id: 'doc-1', expected_revision: f.state.mutations,
    args: {end_leader: {...endLeader, arrow_type: arrowType}}});

  const regular = await f.create({TFLEX_RESEARCH_MODE: '0'});
  await regular.tool('tflex_connect', {process_id: process.pid});
  await assert.rejects(run(regular, 3), /RESEARCH_MODE_REQUIRED/);
  await regular.tool('tflex_disconnect');

  const research = await f.create({TFLEX_RESEARCH_MODE: '1'});
  f.state.drawingAnnotationsVersion = 22;
  await research.tool('tflex_connect', {process_id: process.pid});
  await assert.rejects(run(research, 3), /version 23/);
  await research.tool('tflex_disconnect');

  f.state.drawingAnnotationsVersion = 23;
  await research.tool('tflex_connect', {process_id: process.pid});
  for (const invalid of [-2, 1, 2, 4, 3.5, '3', null, true]) {
    await assert.rejects(run(research, invalid), /arrow_type/);
  }
  assert.equal(f.state.requests.filter(row => row.action === 'run').length, 0);
  for (const arrowType of [-1, 0, 3]) {
    assert.equal((await run(research, arrowType)).status, 'succeeded');
  }
  assert.deepEqual(f.state.requests.filter(row => row.action === 'run').map(row => row.args.end_leader.arrow_type), [-1, 0, 3]);
});

test('end-view linear dimension with unknown 2D rollback blocks the next mutation',async t=>{
  const f=await fixture(t), client=await f.create({TFLEX_RESEARCH_MODE:'1'});
  f.state.drawingAnnotationsVersion=17;
  f.state.returned='outcome_unknown';
  f.state.runEvidence={partial_changes_possible:true,rollback_proof:{verified:false,reason:'2d_state_not_measured'}};
  await client.tool('tflex_connect',{process_id:process.pid});
  const request={id:'add_end_linear_dimension',operation_id:randomUUID(),document_id:'doc-1',expected_revision:0,
    args:{end_linear:{mid_x_mm:0,mid_y_mm:20,length_mm:40}}};
  const result=await client.request('tools/call',{name:'tflex_run',arguments:request});
  assert.equal(result.isError,true);
  assert.equal(payload(result).status,'outcome_unknown');
  assert.deepEqual(payload(result).rollback_proof,f.state.runEvidence.rollback_proof);
  await assert.rejects(client.tool('tflex_run',{...request,operation_id:randomUUID(),expected_revision:1}),/OUTCOME_UNKNOWN/);
  assert.equal(f.state.mutations,1);
});

test('experimental A4 shaft sheets require drawing annotations version 15 before mutation', async t => {
  const f = await fixture(t);
  const client = await f.create({TFLEX_RESEARCH_MODE: '1'});
  const args = {sheet_format: 'A4', frame_template_path: 'C:/templates/first-sheet.grb', frame_fields: {format: 'A4'}};
  const request = {id: 'create_shaft_drawing', operation_id: randomUUID(), document_id: 'doc-1', expected_revision: 0, args};
  await assert.rejects(client.tool('tflex_run', request), /NOT_CONNECTED/);

  f.state.drawingAnnotationsVersion = 14;
  await client.tool('tflex_connect', {process_id: process.pid});
  await assert.rejects(client.tool('tflex_run', request), /BRIDGE_UPDATE_REQUIRED/);
  assert.ok(!f.state.requests.some(row => row.operation_id === request.operation_id));
  assert.equal(f.state.mutations, 0);
  await client.tool('tflex_disconnect');

  f.state.drawingAnnotationsVersion = 15;
  await client.tool('tflex_connect', {process_id: process.pid});
  assert.equal((await client.tool('tflex_run', request)).status, 'succeeded');
  assert.deepEqual(f.state.requests.find(row => row.operation_id === request.operation_id).args,
    {...args, side_position_mm: [105, 110], end_position_mm: [105, 205]});
  assert.equal(f.state.mutations, 1);
});

test('side blind bore requires a fresh typed face, research mode and bridge support', async t => {
  const f = await fixture(t);
  const target_ref = { document_id: 'doc-1', revision: 0, kind: 'operation', id: 10 };
  const face_ref = { ...target_ref, kind: 'face', body_index: 0, face_index: 1 };
  const request = { id: 'drill_side_blind_bore', operation_id: randomUUID(),
    document_id: 'doc-1', expected_revision: 0,
    args: { target_ref, face_ref, entry_center_mm: [20, 0, 6], diameter_mm: 5, depth_mm: 8 } };

  const normal = await f.create({ TFLEX_RESEARCH_MODE: '0' });
  f.state.drillSideBlindBoreCandidate = true;
  await normal.tool('tflex_connect', { process_id: process.pid });
  await assert.rejects(normal.tool('tflex_run', request), /RESEARCH_MODE_REQUIRED/);
  await normal.tool('tflex_disconnect');

  const research = await f.create({ TFLEX_RESEARCH_MODE: '1' });
  f.state.drillSideBlindBoreCandidate = false;
  await research.tool('tflex_connect', { process_id: process.pid });
  await assert.rejects(research.tool('tflex_run', request), /BRIDGE_UPDATE_REQUIRED/);
  await research.tool('tflex_disconnect');

  f.state.drillSideBlindBoreCandidate = true;
  await research.tool('tflex_connect', { process_id: process.pid });
  await assert.rejects(research.tool('tflex_run', {
    ...request, args: { ...request.args, face_ref: { ...face_ref, kind: 'edge' } },
  }), /face_ref.kind/);
  assert.equal(f.state.mutations, 0);
  assert.equal((await research.tool('tflex_run', request)).status, 'succeeded');
  assert.deepEqual(f.state.requests.find(row => row.operation_id === request.operation_id).args, request.args);
  assert.equal(f.state.mutations, 1);
});

test('test bore mutation requires research mode and explicit support from the connected bridge', async t => {
  const f = await fixture(t);
  const request = {
    id: 'test_resize_through_bore', operation_id: randomUUID(), document_id: 'doc-1', expected_revision: 0,
    args: {
      target_ref: {document_id: 'doc-1', revision: 0, kind: 'operation', id: 10},
      tool_ref: {document_id: 'doc-1', revision: 0, kind: 'operation', id: 11},
      diameter_mm: 24
    }
  };
  f.state.testResizeThroughBoreCandidate = true;
  const normal = await f.create({TFLEX_RESEARCH_MODE: '0'});
  await normal.tool('tflex_connect', {process_id: process.pid});
  await assert.rejects(normal.tool('tflex_run', request), /RESEARCH_MODE_REQUIRED/);
  await normal.tool('tflex_disconnect');

  const research = await f.create({TFLEX_RESEARCH_MODE: '1'});
  await assert.rejects(research.tool('tflex_run', request), /NOT_CONNECTED/);
  f.state.testResizeThroughBoreCandidate = undefined;
  await research.tool('tflex_connect', {process_id: process.pid});
  await assert.rejects(research.tool('tflex_run', request), /BRIDGE_UPDATE_REQUIRED/);
  assert.equal(f.state.mutations, 0);
  await research.tool('tflex_disconnect');

  f.state.testResizeThroughBoreCandidate = true;
  await research.tool('tflex_connect', {process_id: process.pid});
  assert.equal((await research.tool('tflex_run', request)).status, 'succeeded');
  assert.deepEqual(f.state.requests.find(row => row.operation_id === request.operation_id).args, request.args);
  assert.equal(f.state.mutations, 1);
  const plate = {...request, operation_id: randomUUID(), expected_revision: 1, args: {...request.args, target_ref: {...request.args.target_ref, revision: 1}, tool_ref: {...request.args.tool_ref, revision: 1}, stock_shape: 'plate'}};
  await assert.rejects(research.tool('tflex_run', plate), /BRIDGE_UPDATE_REQUIRED/);
  assert.equal(f.state.mutations, 1);
  await research.tool('tflex_disconnect');
  f.state.testResizePlateBoreCandidate = true;
  await research.tool('tflex_connect', {process_id: process.pid});
  assert.equal((await research.tool('tflex_run', plate)).status, 'succeeded');
  assert.equal(f.state.mutations, 2);
});

test('same UUID replays once and conflicting request does not execute', async t => {
  const f = await fixture(t); const c = await f.create();
  await c.tool('tflex_connect', { process_id: process.pid });
  const request = { id: 'create_document', args: {}, operation_id: randomUUID() };
  const first = await c.tool('tflex_run', request);
  const again = await c.tool('tflex_run', request);
  assert.equal(first.request_hash, again.request_hash); assert.equal(f.state.mutations, 1);
  const conflict = await c.request('tools/call', { name: 'tflex_run', arguments: { ...request, id: 'open_document', args: { path: 'C:/test.grb' } } });
  assert.equal(conflict.isError, true); assert.equal(f.state.mutations, 1);
});

test('ping remains available while a CAD mutation is in flight', async t => {
  const f = await fixture(t); const c = await f.create();
  await c.tool('tflex_connect', { process_id: process.pid }); f.state.delay = 250;
  const operation = c.tool('tflex_run', { id: 'create_document', args: {}, operation_id: randomUUID() });
  const begun = Date.now(); await c.request('ping');
  assert.ok(Date.now() - begun < 200, 'ping waited for CAD'); await operation;
});

test('timeout blocks new mutations until reconcile confirms the journal and pinned document', async t => {
  const f = await fixture(t, 80); const c = await f.create();
  await c.tool('tflex_connect', { process_id: process.pid }); f.state.delay = 200;
  const original = { id: 'create_document', args: {}, operation_id: randomUUID() };
  const result = await c.request('tools/call', { name: 'tflex_run', arguments: original });
  assert.equal(payload(result).status, 'outcome_unknown');
  const next = await c.request('tools/call', { name: 'tflex_run', arguments: { ...original, operation_id: randomUUID() } });
  assert.equal(next.isError, true); assert.equal(f.state.mutations, 1);
  const status = await c.tool('tflex_operation_status', { operation_id: original.operation_id });
  assert.equal(status.status, 'succeeded');
  assert.equal(status.reconcile_required, true);
  f.state.delay = 0;
  const checkNext = () => c.request('tools/call', {
    name: 'tflex_run', arguments: { ...original, operation_id: randomUUID() }
  });
  assert.equal((await checkNext()).isError, true);
  const complete = f.rows.get(original.operation_id);
  f.rows.set(original.operation_id, {...complete, status:'running', native_phase:'regenerate_model'});
  const observationStart = f.state.requests.length;
  const running = await c.tool('tflex_operation_reconcile', {operation_id:original.operation_id});
  assert.equal(running.operation.status,'running');
  assert.equal(running.operation.native_phase,'regenerate_model');
  assert.equal(running.context,null);
  assert.equal(running.mutation_unblocked,false);
  assert.deepEqual(f.state.requests.slice(observationStart).map(request=>request.action),['operation_status']);
  assert.equal((await checkNext()).isError,true);
  f.rows.set(original.operation_id,complete);
  f.state.reconcileDocumentId = 'another-document';
  const wrong = await c.tool('tflex_operation_reconcile', { operation_id: original.operation_id });
  assert.equal(wrong.mutation_unblocked, false);
  assert.equal((await checkNext()).isError, true);
  f.state.reconcileDocumentId = 'doc-1';
  const resolved = await c.tool('tflex_operation_reconcile', { operation_id: original.operation_id });
  assert.equal(resolved.mutation_unblocked, true);
  await c.tool('tflex_run', { ...original, operation_id: randomUUID() });
  assert.equal(f.state.mutations, 2);
});

test('recipe lookup explains why a bundled recipe cannot run and offers MCP fallback', async t => {
  const f=await fixture(t);
  const c=await f.create();
  const result=await c.tool('tflex_find_operations',{group:'recipe',status:'verified'});
  const id='recipe:plate_two_bores_blind_pocket';
  assert.ok(!result.operations.some(operation=>operation.id===id));
  assert.ok(result.unavailable_workflows.some(row=>row.id===id&&row.reason.startsWith('WORKFLOW_CAD_INSTANCE_REQUIRED')));
  assert.match(result.fallback,/операции MCP/);
  await assert.rejects(c.tool('tflex_describe_operation',{id}),/WORKFLOW_CAD_INSTANCE_REQUIRED/);
  assert.equal(f.state.mutations,0);
});

test('reconcile proofs bind a native outcome to the original arguments', async t => {
  const f = await fixture(t);
  const c = await f.create();
  await c.tool('tflex_connect', {process_id: process.pid});
  const intent = {id:'create_block', args:{x_mm:5,y_mm:5,z_mm:5}, document_id:'doc-1', expected_revision:0};
  const operation_id = randomUUID();
  await c.tool('tflex_run', {...intent, operation_id});
  await assert.rejects(c.tool('tflex_operation_reconcile', {
    operation_id, expected_request:{...intent,args:{...intent.args,x_mm:6}},
  }), /RECONCILE_REQUEST_MISMATCH/);
  const verified = await c.tool('tflex_operation_reconcile', {operation_id, expected_request:intent});
  assert.equal(verified.request_matches, true);
  assert.equal(verified.operation.operation_id, operation_id);
  assert.equal(f.state.mutations, 1);
});

test('connect rejects different native process lifetime and releases local ownership', async t => {
  const f = await fixture(t); const c = await f.create();
  f.state.connectInstanceId = 'reused-pid-with-another-lifetime';
  const bad = await c.request('tools/call', { name: 'tflex_connect', arguments: { process_id: process.pid } });
  assert.equal(bad.isError, true);
  assert.match(JSON.stringify(bad), /STALE_INSTANCE/);
  const blocked = await c.request('tools/call', { name: 'tflex_run', arguments: {
    id: 'create_document', args: {}, operation_id: randomUUID()
  } });
  assert.equal(blocked.isError, true);
  assert.equal(f.state.mutations, 0);
  f.state.connectInstanceId = undefined;
  assert.equal((await c.tool('tflex_connect', { process_id: process.pid })).instance_id, 'test-instance');
});

test('Node restart reuses owned session and recorded result without rebuilding', async t => {
  const f = await fixture(t); const first = await f.create();
  const connection = await first.tool('tflex_connect', { process_id: process.pid });
  const request = { id: 'create_document', args: {}, operation_id: randomUUID() };
  await first.tool('tflex_run', request);
  first.proc.kill(); await once(first.proc, 'exit');
  const second = await f.create();
  const reconnected = await second.tool('tflex_connect', { process_id: process.pid });
  assert.equal(reconnected.session_id, connection.session_id);
  await second.tool('tflex_run', request); assert.equal(f.state.mutations, 1);
});

test('remote outcome_unknown remains blocking after status and reconcile', async t => {
  const f = await fixture(t); const c = await f.create();
  await c.tool('tflex_connect', { process_id: process.pid });
  f.state.returned = 'outcome_unknown';
  const original = { id: 'create_document', args: {}, operation_id: randomUUID() };
  const first = await c.request('tools/call', { name: 'tflex_run', arguments: original });
  assert.equal(payload(first).status, 'outcome_unknown');
  const status = await c.request('tools/call', { name: 'tflex_operation_status', arguments: { operation_id: original.operation_id } });
  assert.equal(payload(status).status, 'outcome_unknown');
  const reconciled = await c.tool('tflex_operation_reconcile', { operation_id: original.operation_id });
  assert.equal(reconciled.operation.status, 'outcome_unknown');
  const blocked = await c.request('tools/call', { name: 'tflex_run', arguments: { ...original, operation_id: randomUUID() } });
  assert.equal(blocked.isError, true); assert.match(JSON.stringify(blocked), /OUTCOME_UNKNOWN/);
  assert.equal(f.state.mutations, 1);
});

test('definitive revision and document rejections remain errors without becoming unknown', async t => {
  const f = await fixture(t); const c = await f.create();
  await c.tool('tflex_connect', { process_id: process.pid });
  const base = { id: 'create_block', args: { x_mm: 5, y_mm: 5, z_mm: 5 }, document_id: 'doc-1', expected_revision: 0 };
  for (const wrong of [{ document_id: 'another-document' }, { expected_revision: 999 }]) {
    const response = await c.request('tools/call', { name: 'tflex_run', arguments: { ...base, ...wrong, operation_id: randomUUID() } });
    assert.equal(response.isError, true);
    assert.equal(payload(response).status, 'failed');
    assert.equal(payload(response).error.code, 'REVISION_MISMATCH');
    assert.equal(f.state.mutations, 0);
  }
  const accepted = await c.tool('tflex_run', { ...base, operation_id: randomUUID() });
  assert.equal(accepted.status, 'succeeded'); assert.equal(f.state.mutations, 1);
});

test('describe operation returns a successful structured envelope with schema', async t => {
  const f = await fixture(t); const c = await f.create();
  const result = await c.tool('tflex_describe_operation', { id: 'create_block' });
  assert.equal(result.status, 'succeeded'); assert.equal(result.result.id, 'create_block');
  assert.ok(result.result.inputSchema || result.result.schema || result.result.input_schema);
  const invalid = await c.request('tools/call', { name: 'tflex_describe_operation', arguments: { id: 'made_up_operation' } });
  assert.equal(invalid.isError, true);
  assert.equal(f.state.mutations, 0);
});

test('batch description returns the same schemas in caller order without a CAD session', async t => {
  const f = await fixture(t); const c = await f.create();
  const ids = ['extrude', 'create_polygon_profile', 'boolean'];
  const result = await c.tool('tflex_describe_operations', {ids});
  assert.deepEqual(result.operations.map(o=>o.id), ids);
  for (const [i,id] of ids.entries()) {
    assert.deepEqual(result.operations[i], (await c.tool('tflex_describe_operation', {id})).result);
  }
  for (const ids of [[], ['boolean','boolean']]) {
    const result = await c.request('tools/call', {name:'tflex_describe_operations',arguments:{ids}});
    assert.equal(result.isError, true);
  }
  const mixed=await c.tool('tflex_describe_operations',{ids:['boolean','unknown-op']});
  assert.deepEqual(mixed.operations.map(row=>row.id),['boolean']);
  assert.deepEqual(mixed.unknown_operation_ids,['unknown-op']);
  assert.equal(f.state.mutations, 0);
});

test('edge bounds preserve fresh references and return all matches without selecting an edge',async t=>{
  const f=await fixture(t);const c=await f.create();
  await c.tool('tflex_connect',{process_id:process.pid});
  const ref={kind:'operation',id:1,document_id:'doc-1',revision:3};
  const min_mm=[-10,6,4],max_mm=[10,6,4];
  f.state.edges=[
    {ref:{...ref,kind:'edge',edge_index:2},min_mm,max_mm},
    {ref:{...ref,kind:'edge',edge_index:3},min_mm:[-10,6.0005,4],max_mm:[10,6.0005,4]},
    {ref:{...ref,kind:'edge',edge_index:4},min_mm:[-10,-6,4],max_mm:[10,-6,4]},
  ];
  const result=await c.tool('tflex_list_edges',{target_ref:ref,bounds:{min_mm,max_mm}});
  assert.equal(result.total_edges,3);
  assert.equal(result.matched_count,2);
  assert.deepEqual(result.edges,f.state.edges.slice(0,2));
  assert.equal(f.state.requests.at(-1).bounds,undefined);
  const unfiltered=await c.tool('tflex_list_edges',{target_ref:ref});
  assert.deepEqual(unfiltered,{status:'succeeded',edges:f.state.edges});
  assert.equal((await c.tool('tflex_list_edges',{target_ref:ref,bounds:{min_mm,max_mm,tolerance_mm:0}})).matched_count,1);
  assert.equal((await c.tool('tflex_list_edges',{target_ref:ref,bounds:{min_mm:[0,0,0],max_mm:[1,1,1]}})).matched_count,0);
  const before=f.state.requests.length;
  await assert.rejects(c.tool('tflex_list_edges',{target_ref:ref,bounds:{min_mm:max_mm,max_mm:min_mm}}),/ordered finite/);
  assert.equal(f.state.requests.length,before);
});

test('face lookup combines world bounds and exact native surface type',async t=>{
  const f=await fixture(t);const c=await f.create();
  await c.tool('tflex_connect',{process_id:process.pid});
  const target_ref={kind:'operation',id:1,document_id:'doc-1',revision:3};
  const bounds={min_mm:[-1,-1,0],max_mm:[1,1,5]};
  f.state.faces=[
    {ref:{...target_ref,kind:'face',face_index:0},surface_type:'PlaneSurface',...bounds},
    {ref:{...target_ref,kind:'face',face_index:1},surface_type:'CylinderSurface',...bounds},
    {ref:{...target_ref,kind:'face',face_index:2},surface_type:'CylinderSurface',min_mm:[3,3,0],max_mm:[5,5,5]},
  ];
  const result=await c.tool('tflex_list_faces',{target_ref,bounds,surface_type:'CylinderSurface'});
  assert.deepEqual(result,{status:'succeeded',faces:[f.state.faces[1]],total_faces:3,matched_count:1});
  assert.equal((await c.tool('tflex_list_faces',{target_ref,surface_type:'CylinderSurface'})).matched_count,2);
  assert.equal((await c.tool('tflex_list_faces',{target_ref,bounds})).matched_count,2);
  assert.deepEqual(await c.tool('tflex_list_faces',{target_ref}),{status:'succeeded',faces:f.state.faces});
});
