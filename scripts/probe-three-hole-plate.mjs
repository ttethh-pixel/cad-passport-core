import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { open, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { McpClient, payload } from '../tests/mcp-client.mjs';
import { validateOwnership } from './coverage-runner.mjs';

const [registration, expectedSha, mode = 'threaded'] = process.argv.slice(2);
if (!path.isAbsolute(registration ?? '') || !/^[a-f0-9]{64}$/i.test(expectedSha ?? '') ||
    !['geometry', 'full-wall', 'threaded', 'readback', 'deeper', 'through'].includes(mode))
    throw Error('Usage: probe-three-hole-plate.mjs <absolute owned.json> <bridge SHA-256> [geometry|full-wall|threaded|readback|deeper|through]');
const owned = validateOwnership(JSON.parse(await readFile(registration, 'utf8')));
const directory = path.dirname(registration);
const client = new McpClient(path.resolve('mcp/engineer-server.mjs'), { env: { TFLEX_RESEARCH_MODE: '1' }, timeout: 30000 });
const journal = await open(path.join(directory, 'mcp.jsonl'), 'wx');
const report = { mode, status: 'failed', instances: [], instance_id: owned.instance_id, cleanup: null };
let document, connected = false, pending = null;
const sha = async file => createHash('sha256').update(await readFile(file)).digest('hex');
const same = (a, b) => Number.isFinite(a) && Math.abs(a - b) < 0.001;

async function log(data) {
  await journal.write(JSON.stringify({ time: new Date().toISOString(), ...data }) + '\n');
  await journal.sync();
}
async function invoke(name, args = {}) {
  const raw = await client.request('tools/call', { name, arguments: args });
  const data = payload(raw);
  await log({ name, args, data, error: raw.isError === true });
  return { data, error: raw.isError === true };
}
async function call(name, args) {
  const reply = await invoke(name, args);
  assert.equal(reply.error, false, JSON.stringify(reply.data).slice(0, 2000));
  assert.equal(reply.data.status, 'succeeded', name);
  return reply.data;
}
async function run(id, args = {}, failure = null) {
  const request = { id, args, operation_id: randomUUID(),
    ...(document && { document_id: document.document_id, expected_revision: document.revision }) };
  await log({ intent: request });
  pending = request.operation_id;
  const reply = await invoke('tflex_run', request);
  if (!['running', 'outcome_unknown'].includes(reply.data.status)) pending = null;
  if (failure) {
    assert.equal(reply.data.status, 'failed', JSON.stringify(reply.data).slice(0, 2000));
    assert.match(reply.data.error?.message, failure);
  } else {
    assert.equal(reply.error, false, JSON.stringify(reply.data).slice(0, 2500));
    assert.equal(reply.data.status, 'succeeded', id);
    document = reply.data.context?.document;
  }
  return { request, result: reply.data };
}


const equal = (actual, expected) => Array.isArray(actual) && actual.length === expected.length &&
  actual.every((value, index) => same(value, expected[index]));
const bounds = (face, min, max) => equal(face.min_mm, min) && equal(face.max_mm, max);
const along = (vector, axis) => vector && same(Math.abs(vector[axis]), 1);
function expectFace(faces, test, feature) {
  const matches = faces.filter(test);
  assert.equal(matches.length, 1, feature);
  return matches[0];
}
const fresh = ref => ({ ...ref, revision: document.revision });
async function operation(id, args) {
  return (await run(id, args)).result.created_ref;
}
const block = (name, size, center_mm) => operation('create_block', { name,
  x_mm: size[0], y_mm: size[1], z_mm: size[2], center_mm });
const cylinder = (name, diameter_mm, height_mm, center_mm, axis) =>
  operation('create_cylinder', { name, diameter_mm, height_mm, center_mm, axis });
const combine = (type, target, tool) => operation('boolean', {
  type, target_ref: fresh(target), tool_ref: fresh(tool),
});

async function observe(max, expectedVolume) {
  const context = await call('tflex_get_context');
  assert.equal(context.document.document_id, document.document_id);
  assert.equal(context.document.revision, document.revision);
  const [top, ...other] = context.operations.filter(operation => operation.top_level);
  assert(top && !other.length);
  const measured = (await call('tflex_measure', { target_ref: top.ref })).measurement;
  assert.equal(measured.body_count, 1);
  assert.equal(measured.valid, true);
  assert(bounds(measured, [0, 0, 0], max));
  assert(same(measured.volume_mm3, expectedVolume));
  const { faces } = await call('tflex_list_faces', { target_ref: top.ref,
    include_bore_evidence: true, include_channel_evidence: true });
  return { measured, faces, top: top.ref.id };
}

async function build() {
  let plate = await block('Three-hole plate', [80,50,12], [40,25,6]);
  for (const x of [15,40]) {
    const drill = await cylinder('Through bore ' + x, 6, 14, [x,15,6], 'Z');
    plate = await combine('Subtract', plate, drill);
  }
  const counterbore = await cylinder('Counterbore cutter', 10, 4, [15,15,11], 'Z');
  plate = await combine('Subtract', plate, counterbore);
  // Turn the cone so it opens upward. Its 14 mm end lies 1 mm above the sheet.
  const raw = await operation('create_cone', { name:'Countersink cutter', diameter1_mm:5,
    diameter2_mm:14, height_mm:4.5, base_mm:[0,0,0] });
  const cone = await operation('transform_operation', { target_ref:fresh(raw),
    rotation_deg:[180,0,0], translation_mm:[40,15,13] });
  plate = await combine('Subtract', plate, cone);
  const blind = await cylinder('Blind metric bore cutter', 5, 10, [65,15,8], 'Z');
  await combine('Subtract', plate, blind);
}
async function verifyGeometry(depth = 9) {
  const bottom = 12 - depth;
  const through = bottom === 0;
  const check = await observe([80,50,12], 48000 - Math.PI * (216 + 48 + 36 + 6.25 * depth));
  const { operations, document:current } = await call('tflex_get_context');
  const native = operations.find(op=>op.top_level);
  const faceAt = (x, dia, z0, z1) => expectFace(check.faces, face =>
    same(face.cylinder_diameter_mm,dia) && along(face.cylinder_axis,2) &&
    equal(face.cylinder_axis_origin_mm?.slice(0,2),[x,15]) &&
    equal(face.bore_axial_span_mm,[z0,z1]), 'machined bore at X='+x);
  const counterThrough = faceAt(15,6,0,9);
  const counterbore = faceAt(15,10,9,12);
  const countersinkThrough = faceAt(40,6,0,9);
  assert.equal(counterThrough.bore_axis_void_below,true);
  assert.equal(countersinkThrough.bore_axis_void_below,true);
  const ledge = expectFace(check.faces, f => along(f.plane_normal,2) &&
    bounds(f,[10,10,9],[20,20,9]), 'counterbore ledge');
  const countersink = expectFace(check.faces, f =>
    equal(f.countersink_axis_origin_mm?.slice(0,2),[40,15]) &&
    equal(f.countersink_axial_span_mm,[9,12]) &&
    equal(f.countersink_signed_diameters_mm,[6,12]) &&
    same(f.countersink_angle_deg,90), 'countersink cone');
  const blind = faceAt(65,5,bottom,12);
  assert.equal(blind.bore_axis_void_below,through);
  assert.equal(blind.bore_axis_void_above,true);
  const floors = check.faces.filter(f => along(f.plane_normal,2) &&
    bounds(f,[62.5,12.5,bottom],[67.5,17.5,bottom]));
  assert.equal(floors.length, through ? 0 : 1, 'subject hole floor count');
  const floor = floors[0] ?? null;
  const boreCheck=(x,diameter,lo,hi,voidBelow=true)=>({kind:'bore_z',expected:{
    center_xy_mm:[x,15],diameter_mm:diameter,z_span_mm:[lo,hi],void_below:voidBelow,void_above:true}});
  const features=[
    {feature_id:'counterbore',checks:[boreCheck(15,6,0,9),boreCheck(15,10,9,12),{kind:'face',
      expected:{surface_type:'PlaneSurface',min_mm:[10,10,9],max_mm:[20,20,9]}}]},
    {feature_id:'countersink',checks:[boreCheck(40,6,0,9),{kind:'countersink_z',
      expected:{center_xy_mm:[40,15],z_span_mm:[9,12],diameters_mm:[6,12],angle_deg:90}}]},
    {feature_id:'third_bore',checks:[boreCheck(65,5,bottom,12,through)]},
  ];
  const verified=await call('tflex_verify_model_features',{document_id:current.document_id,
    expected_revision:current.revision,features,required_features:features.map(({feature_id})=>
      ({feature_id,source:'Three-hole plate fixture'}))});
  assert.equal(verified.all_checks_passed,true,JSON.stringify(verified.features));
  return { measurement:check.measured, operation_id:check.top,
    counterThrough,counterbore,ledge,countersinkThrough,countersink,blind,floor,verified,
    operation_ids:operations.filter(op=>op.type === 'BooleanOperation').map(op=>String(op.ref.id)),target_ref:native.ref };
}
async function verifyThread(depth = 9) {
  const { threads } = await call('tflex_inspect_model_threads');
  assert.equal(threads.length,1);
  const [thread] = threads;
  assert.equal(thread.side,'Inner');
  assert.equal(thread.standard,'Резьба метрическая ISO 261:1998');
  assert(same(thread.diameter_mm,6) && same(thread.pitch_mm,1));
  assert.equal(thread.walls.length,1);
  assert(equal(thread.walls[0].center_mm.slice(0,2),[65,15]));
  assert(same(thread.walls[0].diameter_mm,5));
  assert(same(thread.walls[0].min_mm[2],12-depth) && same(thread.walls[0].max_mm[2],12));
  if (mode!=='full-wall') {
    assert.equal(thread.start_limit_type,'FromObject');
    assert.equal(thread.end_limit_type,'FromObject');
    assert(equal(thread.start_limit_point_mm,[65,15,12]));
    assert(equal(thread.end_limit_point_mm,[65,15,6]));
    assert(same(thread.start_limit_value,0) && same(thread.end_limit_value,0));
  }
  const current=(await call('tflex_get_context')).document;
  const verified=await call('tflex_verify_model_features',{document_id:current.document_id,
    expected_revision:current.revision,required_features:[{feature_id:'metric_thread',source:'Three-hole plate fixture'}],
    features:[{feature_id:'metric_thread',checks:[{kind:'thread_z',expected:{
      center_xy_mm:[65,15],z_span_mm:[mode==='full-wall'?12-depth:6,12],
      diameter_mm:6,pitch_mm:1,wall_diameter_mm:5,side:'Inner',direction:'RightHand',
    }}]}]});
  assert.equal(verified.all_checks_passed,true,JSON.stringify(verified.features));
  return {...thread,verified};
}
try {
  await client.initialize();
  const connection=await call('tflex_connect',{process_id:owned.process_id});
  connected=true;
  assert.equal(connection.instance_id,owned.instance_id);
  assert.equal(connection.versions.bridge_sha256.toLowerCase(),expectedSha.toLowerCase());
  report.bridge=connection.versions;
  assert.deepEqual((await call('tflex_list_documents')).documents,[]);
  if (mode === 'readback') {
    const copy = path.join(directory, 'readback.grb');
    const hash = await sha(copy);
    await run('open_document', { path: copy });
    const reopened = await verifyGeometry();
    const thread = await verifyThread();
    assert.equal(await sha(copy), hash);
    assert.deepEqual((await call('tflex_list_documents')).documents.map(d => d.document_id),
      [document.document_id]);
    report.instances.push({ artifact_sha256: hash, reopened, thread });
    report.cleanup = 'verified_read_only_copy';
    report.status = 'passed';
  } else {
    await run('create_document',{prototype:'stock_3d_part'});
    await run('activate_test_document');
    await build();
    const baseline=await verifyGeometry();
    const before=path.join(directory,'bore-stock.grb');
    await run('save_document',{path:before});
    report.baseline_sha256=await sha(before);
    if(mode==='geometry') {
      await run('close_test_document');
      await run('open_document',{path:before});
      const reopened=await verifyGeometry();
      assert.equal(reopened.operation_id,baseline.operation_id);
      assert.equal(await sha(before),report.baseline_sha256);
      report.instances.push({artifact_sha256:report.baseline_sha256,reopened});
      await run('close_test_document');
      assert.deepEqual((await call('tflex_list_documents')).documents,[]);
      report.cleanup='document_saved_closed';
      report.status='passed';
    } else {
      const input={ target_ref:fresh(baseline.target_ref),face_ref:fresh(baseline.blind.ref),
        standard:'Резьба метрическая ISO 261:1998',diameter_mm:6,pitch_mm:1,
        ...(mode!=='full-wall' && {length_mm:6}) };
      if (mode!=='full-wall') {
        const unchangedRevision=document.revision;
        const refused=await run('test_add_native_metric_thread',{...input,length_mm:10},
          /NATIVE_THREAD_LENGTH_MUST_BE_SHORTER_THAN_BORE/);
        assert.equal((await call('tflex_get_context')).document.revision,unchangedRevision);
        assert.deepEqual((await call('tflex_inspect_model_threads')).threads,[]);
        report.oversize_thread_rejection={uuid:refused.request.operation_id,error:refused.result.error.message};
      }
      const annotation=await run('test_add_native_metric_thread',input);
      const thread=await verifyThread();
      const after=await verifyGeometry();
      assert(after.operation_ids.includes(String(baseline.operation_id)));
      const file=path.join(directory,'three-hole-plate.grb');
      await run('save_document',{path:file});
      const hash=await sha(file);
      await run('close_test_document');
      await run('open_document',{path:file});
      const reopened=await verifyGeometry();
      const reopenedThread=await verifyThread();
      assert.equal(reopened.operation_id,after.operation_id);
      assert(reopened.operation_ids.includes(String(baseline.operation_id)));
      assert.equal(thread.object_id,reopenedThread.object_id);
      assert.equal(await sha(file),hash);
      assert.equal(await sha(before),report.baseline_sha256);
      report.instances.push({ operation_uuid:annotation.request.operation_id,
        artifact_sha256:hash,reopened,thread:reopenedThread });
      if (mode === 'deeper' || mode === 'through') {
        const depth = mode === 'deeper' ? 10 : 12;
        await run('activate_test_document');
        const { operations } = await call('tflex_get_context');
        const target = operations.find(op => op.ref.id === baseline.operation_id);
        const tool = operations.find(op => op.type === 'Cylinder' && op.name === 'Blind metric bore cutter');
        assert(target && tool && !target.top_level && !tool.top_level);
        const oldDocumentId = document.document_id;
        const previousRevision = document.revision;
        const neighborTool = operations.find(op => op.type === 'Cylinder' && op.name === 'Through bore 15');
        assert(neighborTool);
        const refused = await run('test_edit_threaded_bore_depth', {
          target_ref: target.ref, tool_ref: neighborTool.ref, depth_mm: depth,
        }, /THREADED_BORE_CUTTER_MISMATCH/);
        assert.equal((await call('tflex_get_context')).document.revision, previousRevision);
        assert.deepEqual(await verifyThread(), reopenedThread);
        await verifyGeometry();
        report.wrong_cutter_rejection = {operation_uuid: refused.request.operation_id,
          code: refused.result.error?.message, revision: previousRevision};
        const edit = await run('test_edit_threaded_bore_depth', {
          target_ref: target.ref, tool_ref: tool.ref, depth_mm: depth,
        });
        assert.equal(document.document_id, oldDocumentId);
        assert(document.revision > previousRevision);
        const observed = await verifyGeometry(depth);
        const observedThread = await verifyThread(depth);
        assert.equal(observed.operation_id, reopened.operation_id);
        assert.deepEqual(observed.operation_ids, reopened.operation_ids);
        for (const key of ['object_id', 'start_limit_node_id', 'end_limit_node_id'])
          assert.equal(observedThread[key], reopenedThread[key], key);
        const updatedFile = path.join(directory, 'three-hole-plate-' + mode + '.grb');
        await run('save_document', { path: updatedFile });
        const updatedHash = await sha(updatedFile);
        await run('close_test_document');
        await run('open_document', { path: updatedFile });
        const saved = await verifyGeometry(depth);
        const savedThread = await verifyThread(depth);
        assert.equal(saved.operation_id, observed.operation_id);
        assert.deepEqual(saved.operation_ids, observed.operation_ids);
        assert.deepEqual(savedThread, observedThread);
        assert.equal(await sha(file), hash);
        assert.equal(await sha(updatedFile), updatedHash);
        report.edit = { operation_uuid: edit.request.operation_id, requested_depth_mm: depth,
          artifact_sha256: updatedHash, reopened: saved, thread: savedThread };
      }
      await run('close_test_document');
      assert.deepEqual((await call('tflex_list_documents')).documents,[]);
      report.cleanup='document_saved_closed';
      report.status='passed';
    }
  }
} catch (error) {
  report.error = error.stack ?? String(error);
  process.exitCode = 1;
  if (connected && !pending && mode !== 'readback') {
    try {
      const documents = (await call('tflex_list_documents')).documents;
      if (document && documents.length === 1 && documents[0].document_id === document.document_id) {
        document = (await call('tflex_get_context')).document;
        await run('save_document', { path: path.join(directory, 'diagnostic.grb') });
        await run('close_test_document');
      }
      if (!(await call('tflex_list_documents')).documents.length) report.cleanup = 'document_saved_closed';
    } catch (cleanup) {
      report.cleanup_error = String(cleanup);
    }
  }
} finally {
  report.pending_uuid = pending;
  client.close();
  await journal.close();
  await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ status: report.status, cleanup: report.cleanup,
    error: report.error, cleanup_error: report.cleanup_error, pending_uuid: pending }));
}
