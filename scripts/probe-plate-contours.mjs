import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { open, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { McpClient, payload } from '../tests/mcp-client.mjs';
import { validateOwnership } from './coverage-runner.mjs';

const [registration, expectedSha] = process.argv.slice(2);
if (!path.isAbsolute(registration ?? '') || !/^[a-f0-9]{64}$/i.test(expectedSha ?? ''))
  throw Error('Usage: probe-plate-contours.mjs <absolute owned.json> <bridge SHA-256>');
const owned = validateOwnership(JSON.parse(await readFile(registration, 'utf8')));
const directory = path.dirname(registration);
const client = new McpClient(path.resolve('mcp/engineer-server.mjs'), { env: { TFLEX_RESEARCH_MODE: '1' }, timeout: 30000 });
const journal = await open(path.join(directory, 'mcp.jsonl'), 'wx');
const report = { status: 'failed', instances: [], instance_id: owned.instance_id, cleanup: null };
let document, connected = false, pending = null;
const sha = async file => createHash('sha256').update(await readFile(file)).digest('hex');
const same = (a, b) => Math.abs(a - b) < 0.001;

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

async function buildContour() {
  const polygon = [[0,0], [80,0], [80,40], [70,40], [70,50], [0,50]];
  const sketch = await operation('create_polygon_profile', { points_mm: polygon.map(([x,y]) => [-x,-y]) });
  await operation('extrude', { profile_ref: fresh(sketch), depth_mm: 12 });
}
const cuts = [
  { key: 'pocket', xy: [10,10,30,22], floor: 8 },
  { key: 'slot', xy: [40,10,62,16], floor: 9 },
  { key: 'window', xy: [68,24,76,34], floor: 0 },
];
async function buildCutouts() {
  let plate = await block('Plate blank', [80,50,12], [40,25,6]);
  for (const { key, xy: [left,bottom,right,top], floor } of cuts) {
    const low = floor || -1;
    const cutter = await block(key + ' cutter', [right-left,top-bottom,13-low],
      [(right+left)/2,(top+bottom)/2,(13+low)/2]);
    plate = await combine('Subtract',plate,cutter);
  }
}
async function verifyContour() {
  const check = await observe([80,50,12], 46800);
  const segments = [
    [[0,0,0],[80,0,12],1], [[80,0,0],[80,40,12],0],
    [[70,40,0],[80,40,12],1], [[70,40,0],[70,50,12],0],
    [[0,50,0],[70,50,12],1], [[0,0,0],[0,50,12],0],
  ].map(([low,high,axis]) => expectFace(check.faces, f => along(f.plane_normal,axis) && bounds(f,low,high), 'exterior segment'));
  assert.equal(check.faces.length,8);
  return { measurement:check.measured,top_operation_id:check.top,segments };
}
async function verifyCutouts() {
  const check = await observe([80,50,12], 80*50*12 - 20*12*4 - 22*6*3 - 8*10*12);
  const features = cuts.map(({key,xy:[x0,y0,x1,y1],floor}) => {
    const walls = [
      [[x0,y0,floor],[x0,y1,12],0,1],[[x1,y0,floor],[x1,y1,12],0,-1],
      [[x0,y0,floor],[x1,y0,12],1,1],[[x0,y1,floor],[x1,y1,12],1,-1],
    ].map(([low,high,axis,side]) => expectFace(check.faces, f => along(f.plane_normal,axis) &&
      bounds(f,low,high) && f.planar_void_side===side, key+' wall'));
    const cap = check.faces.filter(f => along(f.plane_normal,2) && bounds(f,[x0,y0,floor],[x1,y1,floor]));
    assert.equal(cap.length, floor ? 1 : 0);
    return { key,walls,floor:cap[0]??null };
  });
  return { measurement:check.measured,top_operation_id:check.top,features };
}
try {
  await client.initialize();
  const connection = await call('tflex_connect', { process_id: owned.process_id });
  connected = true;
  assert.equal(connection.instance_id, owned.instance_id);
  assert.equal(connection.versions.bridge_sha256.toLowerCase(), expectedSha.toLowerCase());
  report.bridge = connection.versions;
  for (const [name, build, verify] of [
    ['contour', buildContour, verifyContour], ['cutouts', buildCutouts, verifyCutouts],
  ]) {
    assert.deepEqual((await call('tflex_list_documents')).documents, []);
    await run('create_document', { prototype: 'stock_3d_part' });
    await run('activate_test_document');
    const start = performance.now();
    await build();
    const native_build_wall_ms = performance.now() - start;
    const measured = await verify();
    const file = path.join(directory, name + '.grb');
    await run('save_document', { path: file });
    const hash = await sha(file);
    await run('close_test_document');
    await run('open_document', { path: file });
    const reopened = await verify();
    assert.equal(reopened.top_operation_id, measured.top_operation_id);
    assert.equal(await sha(file), hash);
    await run('close_test_document');
    report.instances.push({ name, native_build_wall_ms, artifact_sha256: hash, reopened });
  }
  assert.deepEqual((await call('tflex_list_documents')).documents, []);
  report.cleanup = 'document_saved_closed';
  report.status = 'passed';
} catch (error) {
  report.error = String(error);
  process.exitCode = 1;
  if (connected && !pending) {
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
