import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { open, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { McpClient, payload } from '../tests/mcp-client.mjs';
import { validateOwnership } from './coverage-runner.mjs';

const [registration, expectedSha] = process.argv.slice(2);
if (!path.isAbsolute(registration ?? '') || !/^[a-f0-9]{64}$/i.test(expectedSha ?? ''))
  throw Error('Usage: probe-side-blind-bore.mjs <absolute owned.json> <bridge SHA-256>');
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

const sameVector = (a, b) => Array.isArray(a) && a.length === b.length && b.every((value, index) => same(a[index], value));
function onPlane(face, axis, position) {
  return face.plane_normal && same(Math.abs(face.plane_normal[axis]), 1) &&
    same(face.min_mm[axis], position) && same(face.max_mm[axis], position);
}
async function verify(spec) {
  const context = await call('tflex_get_context');
  const operations = context.operations.filter(op => op.top_level);
  assert.equal(operations.length, 1);
  const measurement = (await call('tflex_measure')).measurement;
  assert.equal(measurement.body_count, 1);
  assert.equal(measurement.valid, true);
  assert(sameVector(measurement.min_mm, spec.min));
  assert(sameVector(measurement.max_mm, spec.max));
  const stockVolume = spec.max.reduce((vol, value, i) => vol * (value - spec.min[i]), 1);
  const expected = stockVolume - Math.PI * (spec.diameter / 2) ** 2 * spec.depth;
  assert(same(measurement.volume_mm3, expected));
  const { faces } = await call('tflex_list_faces', { target_ref: operations[0].ref,
    include_bore_evidence: true, include_channel_evidence: true });
  const { axis, sign, entry, diameter, depth } = spec;
  const floorAt = entry[axis] + sign * depth;
  const tangent = entry.map((_, index) => index).filter(index => index !== axis);
  const walls = faces.filter(face => typeof face.cylinder_diameter_mm === 'number');
  assert.equal(walls.length, 1);
  const wall = walls[0];
  assert(same(wall.cylinder_diameter_mm, diameter));
  assert(same(Math.abs(wall.cylinder_axis[axis]), 1));
  assert(tangent.every(i => same(wall.cylinder_axis_origin_mm[i], entry[i])));
  assert(same(wall.min_mm[axis], Math.min(entry[axis], floorAt)));
  assert(same(wall.max_mm[axis], Math.max(entry[axis], floorAt)));
  const floors = faces.filter(face => onPlane(face, axis, floorAt));
  assert.equal(floors.length, 1);
  assert.equal(floors[0].planar_void_axis, axis);
  assert.equal(floors[0].planar_void_side, -sign);
  assert(tangent.every(i => same(floors[0].min_mm[i], entry[i] - diameter / 2) &&
    same(floors[0].max_mm[i], entry[i] + diameter / 2)));
  for (const index of [0, 1, 2])
    for (const bound of [spec.min[index], spec.max[index]])
      assert.equal(faces.filter(face => onPlane(face, index, bound) && [0, 1, 2].filter(i => i !== index)
        .every(i => same(face.min_mm[i], spec.min[i]) && same(face.max_mm[i], spec.max[i]))).length, 1);
  const verified=await call('tflex_verify_model_features',{
    document_id:context.document.document_id,expected_revision:context.document.revision,
    required_features:[{feature_id:'side-bore',source:'Side bore fixture'}],
    features:[{feature_id:'side-bore',checks:[{kind:'bore_axis',expected:{
      axis:'XYZ'[axis],center_uv_mm:tangent.map(i=>entry[i]),diameter_mm:diameter,
      axial_span_mm:[Math.min(entry[axis],floorAt),Math.max(entry[axis],floorAt)],
      void_below:sign===1,void_above:sign===-1,
    }}]}],
  });
  assert.equal(verified.all_checks_passed,true);
  return { measurement, floor: floors[0], cylinder: wall, operation_id: operations[0].ref.id, verified };
}

try {
  await client.initialize();
  const connection = await call('tflex_connect', { process_id: owned.process_id });
  connected = true;
  assert.equal(connection.instance_id, owned.instance_id);
  assert.equal(connection.versions.bridge_sha256.toLowerCase(), expectedSha.toLowerCase());
  assert.equal(connection.drill_side_blind_bore_candidate, true);
  report.bridge = connection.versions;
  const fixtures = [
    { name: 'side-y', axis: 1, sign: 1, min: [0, 0, 0], max: [60, 40, 10], entry: [20, 0, 6], diameter: 5, depth: 8 },
    { name: 'side-x', axis: 0, sign: -1, min: [-20, -13, 5], max: [42, 27, 17], entry: [42, 8, 11], diameter: 6, depth: 11 },
  ];
  for (const spec of fixtures) {
    assert.deepEqual((await call('tflex_list_documents')).documents, []);
    await run('create_document', { prototype: 'stock_3d_part' });
    await run('activate_test_document');
    const size = spec.max.map((value, index) => value - spec.min[index]);
    const block = await run('create_block', { x_mm: size[0], y_mm: size[1], z_mm: size[2],
      center_mm: spec.max.map((value, index) => (value + spec.min[index]) / 2) });
    const target = block.result.created_ref;
    const { faces } = await call('tflex_list_faces', { target_ref: target });
    const entry = faces.filter(face => onPlane(face, spec.axis, spec.entry[spec.axis]));
    assert.equal(entry.length, 1);
    const input = { target_ref: target, face_ref: entry[0].ref, entry_center_mm: spec.entry,
      diameter_mm: spec.diameter, depth_mm: spec.depth };
    const wrong = faces.find(face => onPlane(face, spec.axis, spec.entry[spec.axis] + spec.sign * size[spec.axis]));
    assert(wrong);
    const revision = document.revision;
    const rejected = [];
    for (const [change, reason] of [
      [{ face_ref: wrong.ref }, /CENTER_NOT_ON_SELECTED_FACE/],
      [{ face_ref: { ...entry[0].ref, revision: revision - 1 } }, /STALE_REFERENCE/],
      [{ depth_mm: size[spec.axis] }, /BORE_EXCEEDS_FACE_OR_BLIND_CLEARANCE/],
    ]) {
      const outcome = await run('drill_side_blind_bore', { ...input, ...change }, reason);
      assert(!outcome.result.partial_changes_possible);
      assert.equal((await call('tflex_get_context')).document.revision, revision);
      rejected.push({ uuid: outcome.request.operation_id, error: outcome.result.error.message });
    }

    const out = await run('drill_side_blind_bore', input);
    const proof = out.result.side_blind_bore_evidence;
    assert.equal(proof.verified, true);
    assert.equal(proof.axis, 'XYZ'[spec.axis]);
    assert.equal(proof.inward_sign, spec.sign);
    for (const phase of ['before_commit', 'after_commit'])
      for (const key of ['open_entry', 'void_inside_bore', 'material_behind_floor', 'material_outside_wall'])
        assert.equal(proof[phase][key], true);
    const post = await verify(spec);
    const repeat = await call('tflex_run', out.request);
    assert.equal(repeat.operation_id, out.request.operation_id);
    assert.equal((await call('tflex_get_context')).document.revision, document.revision);
    const file = path.join(directory, spec.name + '.grb');
    await run('save_document', { path: file });
    const hash = await sha(file);
    await run('close_test_document');
    await run('open_document', { path: file });
    const reopened = await verify(spec);
    assert.equal(reopened.operation_id, post.operation_id);
    assert.equal(await sha(file), hash);
    await run('close_test_document');
    report.instances.push({ spec, rejected, uuid: out.request.operation_id,
      native_ms: Date.parse(out.result.finished) - Date.parse(out.result.time), artifact_sha256: hash,
      floor_center_mm: proof.floor_center_mm, reopened });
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
