import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { open, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { McpClient, payload } from '../tests/mcp-client.mjs';
import { validateOwnership } from './coverage-runner.mjs';

const [registration, expectedSha] = process.argv.slice(2);
if (!path.isAbsolute(registration ?? '') || !/^[a-f0-9]{64}$/i.test(expectedSha ?? '')) {
  throw Error('Usage: probe-stepped-bushing-and-flange.mjs <absolute owned.json> <bridge SHA-256>');
}

const owned = validateOwnership(JSON.parse(await readFile(registration, 'utf8')));
const directory = path.dirname(registration);
const journal = await open(path.join(directory, 'mcp.jsonl'), 'wx');
const client = new McpClient(path.resolve('mcp/engineer-server.mjs'), { env: { TFLEX_RESEARCH_MODE: '1' }, timeout: 30000 });
const report = { status: 'failed', instances: [], instance_id: owned.instance_id, cleanup: null };
let document, connected = false, pending = null;

const sha = async file => createHash('sha256').update(await readFile(file)).digest('hex');
const near = (actual, expected, tolerance = 0.01) =>
  Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance;
const equal = (actual, expected) => Array.isArray(actual) && actual.length === expected.length &&
  actual.every((value, index) => near(value, expected[index]));
const bounds = (entity, min, max) => equal(entity.min_mm, min) && equal(entity.max_mm, max);
const alongZ = vector => equal(vector, [0, 0, 1]) || equal(vector, [0, 0, -1]);
const fresh = ref => ({ ...ref, revision: document.revision });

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

async function run(id, args = {}) {
  const request = { id, args, operation_id: randomUUID(),
    ...(document && { document_id: document.document_id, expected_revision: document.revision }) };
  await log({ intent: request });
  pending = request.operation_id;
  const reply = await invoke('tflex_run', request);
  if (!['running', 'outcome_unknown'].includes(reply.data.status)) pending = null;
  assert.equal(reply.error, false, JSON.stringify(reply.data).slice(0, 2500));
  assert.equal(reply.data.status, 'succeeded', id);
  document = reply.data.context?.document;
  return reply.data;
}

async function cylinder(name, diameter_mm, [x, y], bottom, top) {
  const result = await run('create_cylinder', {
    name, diameter_mm, height_mm: top - bottom, center_mm: [x, y, (bottom + top) / 2], axis: 'Z',
  });
  return result.created_ref;
}

async function combine(type, target, tool) {
  return (await run('boolean', { type, target_ref: fresh(target), tool_ref: fresh(tool) })).created_ref;
}

async function buildBushing() {
  const base = await cylinder('Bushing base', 50, [0, 0], 0, 12);
  // Overlap the base for the union while leaving the visible shoulder at Z=12.
  const neck = await cylinder('Bushing neck', 36, [0, 0], 11, 32);
  const stock = await combine('Unite', base, neck);
  const bore = await cylinder('Bushing through-bore cutter', 18, [0, 0], -1, 33);
  const drilled = await combine('Subtract', stock, bore);
  const counterbore = await cylinder('Bushing counterbore cutter', 24, [0, 0], 25, 33);
  await combine('Subtract', drilled, counterbore);
}

async function buildFlange() {
  const base = await cylinder('Flange base', 80, [0, 0], 0, 10);
  const hub = await cylinder('Flange hub', 32, [0, 0], 9, 22);
  const stock = await combine('Unite', base, hub);
  const bore = await cylinder('Flange central bore cutter', 18, [0, 0], -1, 23);
  let flange = await combine('Subtract', stock, bore);
  for (let index = 0; index < 6; index++) {
    const angle = index * Math.PI / 3;
    const center = [30 * Math.cos(angle), 30 * Math.sin(angle)];
    const cutter = await cylinder('Flange bolt-hole cutter ' + (index + 1), 6, center, -1, 11);
    flange = await combine('Subtract', flange, cutter);
  }
}

function expectFace(faces, matches, feature) {
  const found = faces.filter(matches);
  assert.equal(found.length, 1, feature);
  return found[0];
}

function cylinderFace(faces, feature, diameter, [x, y], bottom, top) {
  return expectFace(faces, face => near(face.cylinder_diameter_mm, diameter) &&
    alongZ(face.cylinder_axis) && equal(face.cylinder_axis_origin_mm?.slice(0, 2), [x, y]) &&
    near(face.min_mm?.[2], bottom) && near(face.max_mm?.[2], top), feature);
}

function openBore(faces, feature, diameter, center, bottom, top) {
  const face = cylinderFace(faces, feature, diameter, center, bottom, top);
  assert(equal(face.bore_axial_span_mm, [bottom, top]), feature + ' circular bore span');
  assert.equal(face.bore_axis_void_below, true, feature + ' lower axial opening');
  assert.equal(face.bore_axis_void_above, true, feature + ' upper axial opening');
  return face;
}

function planeAt(faces, feature, radius, z) {
  return expectFace(faces, face => alongZ(face.plane_normal) && near(face.plane_origin_mm?.[2], z) &&
    bounds(face, [-radius, -radius, z], [radius, radius, z]), feature);
}

async function observe(min, max, expectedVolume) {
  const context = await call('tflex_get_context');
  assert.equal(context.document.document_id, document.document_id);
  assert.equal(context.document.revision, document.revision);
  const top = context.operations.filter(operation => operation.top_level);
  assert.equal(top.length, 1, 'single top-level operation');
  const { measurement } = await call('tflex_measure', { target_ref: top[0].ref });
  assert.equal(measurement.body_count, 1);
  assert.equal(measurement.valid, true);
  assert(bounds(measurement, min, max), 'body bounds');
  assert(near(measurement.volume_mm3, expectedVolume), 'analytic volume in mm³');
  const { faces } = await call('tflex_list_faces', { target_ref: top[0].ref, include_bore_evidence: true });
  return {
    measurement, expected_volume_mm3: expectedVolume, faces,
    top_operation_id: top[0].ref.id, operation_ids: context.operations.map(operation => operation.ref.id).sort(),
  };
}

async function verifyBushing() {
  const expectedVolume = Math.PI * (25 ** 2 * 12 + 18 ** 2 * 20 - 9 ** 2 * 25 - 12 ** 2 * 7);
  const { faces, ...evidence } = await observe([-25, -25, 0], [25, 25, 32], expectedVolume);
  const cylinders = faces.filter(face => face.cylinder_diameter_mm !== undefined);
  const planes = faces.filter(face => face.plane_normal !== undefined);
  assert.equal(cylinders.length, 4);
  assert.equal(planes.length, 4);
  assert.equal(faces.length, 8);
  return {
    ...evidence,
    outer_base: cylinderFace(cylinders, 'bushing outer base', 50, [0, 0], 0, 12),
    outer_neck: cylinderFace(cylinders, 'bushing outer neck', 36, [0, 0], 12, 32),
    channel: openBore(cylinders, 'bushing lower bore', 18, [0, 0], 0, 25),
    counterbore: openBore(cylinders, 'bushing counterbore', 24, [0, 0], 25, 32),
    bottom: planeAt(planes, 'bushing bottom', 25, 0),
    outer_shoulder: planeAt(planes, 'bushing outer shoulder', 25, 12),
    inner_shoulder: planeAt(planes, 'bushing inner shoulder', 12, 25),
    top: planeAt(planes, 'bushing top', 18, 32),
  };
}

async function verifyFlange() {
  const expectedVolume = Math.PI * (40 ** 2 * 10 + 16 ** 2 * 12 - 9 ** 2 * 22 - 6 * 3 ** 2 * 10);
  const { faces, ...evidence } = await observe([-40, -40, 0], [40, 40, 22], expectedVolume);
  const cylinders = faces.filter(face => face.cylinder_diameter_mm !== undefined);
  const planes = faces.filter(face => face.plane_normal !== undefined);
  assert.equal(cylinders.length, 9);
  assert.equal(planes.length, 3);
  assert.equal(faces.length, 12);
  const offsetY = 15 * Math.sqrt(3);
  const expectedCenters = [[30, 0], [15, offsetY], [-15, offsetY], [-30, 0], [-15, -offsetY], [15, -offsetY]];
  const boltHoles = expectedCenters.map((center, index) => {
    const face = openBore(cylinders, 'flange bolt hole ' + (index + 1), 6, center, 0, 10);
    const [x, y] = face.cylinder_axis_origin_mm;
    const radius_mm = Math.hypot(x, y);
    const angle_deg = Math.atan2(y, x) * 180 / Math.PI;
    const expectedAngle = index <= 3 ? 60 * index : 60 * (index - 6);
    const angularError = ((angle_deg - expectedAngle + 540) % 360) - 180;
    assert(near(radius_mm, 30), 'flange bolt circle radius');
    assert(near(angularError, 0, 0.1), 'flange bolt hole phase about the positive X axis');
    return { radius_mm, angle_deg, face };
  });
  return {
    ...evidence,
    outer_base: cylinderFace(cylinders, 'flange outer base', 80, [0, 0], 0, 10),
    hub: cylinderFace(cylinders, 'flange hub', 32, [0, 0], 10, 22),
    channel: openBore(cylinders, 'flange central channel', 18, [0, 0], 0, 22),
    bolt_holes: boltHoles,
    bottom: planeAt(planes, 'flange bottom', 40, 0),
    outer_shoulder: planeAt(planes, 'flange shoulder', 40, 10),
    top: planeAt(planes, 'flange top', 16, 22),
  };
}

try {
  await client.initialize();
  const connection = await call('tflex_connect', { process_id: owned.process_id });
  assert.equal(connection.instance_id, owned.instance_id);
  assert.equal(connection.versions.bridge_sha256.toLowerCase(), expectedSha.toLowerCase());
  connected = true;
  report.bridge = connection.versions;
  for (const [scenario, name, build, verify] of [
    [4, 'stepped-bushing', buildBushing, verifyBushing], [5, 'six-hole-flange', buildFlange, verifyFlange],
  ]) {
    assert.deepEqual((await call('tflex_list_documents')).documents, []);
    const evidence = { scenario, name };
    report.instances.push(evidence);
    await run('create_document', { prototype: 'stock_3d_part' });
    await run('activate_test_document');
    const start = performance.now();
    await build();
    evidence.native_build_wall_ms = performance.now() - start;
    evidence.before_save = await verify();
    const file = path.join(directory, name + '.grb');
    await run('save_document', { path: file });
    evidence.artifact_sha256 = await sha(file);
    await run('close_test_document');
    await run('open_document', { path: file });
    evidence.reopened = await verify();
    assert.equal(evidence.reopened.top_operation_id, evidence.before_save.top_operation_id);
    assert.deepEqual(evidence.reopened.operation_ids, evidence.before_save.operation_ids);
    assert.equal(await sha(file), evidence.artifact_sha256);
    await run('close_test_document');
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
