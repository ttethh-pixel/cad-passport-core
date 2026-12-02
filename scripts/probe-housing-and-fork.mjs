import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { open, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { McpClient, payload } from '../tests/mcp-client.mjs';
import { validateOwnership } from './coverage-runner.mjs';

const [registration, expectedSha] = process.argv.slice(2);
if (!path.isAbsolute(registration ?? '') || !/^[a-f0-9]{64}$/i.test(expectedSha ?? ''))
  throw Error('Usage: probe-housing-and-fork.mjs <absolute owned.json> <bridge SHA-256>');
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

async function buildHousing() {
  const stock = await block('Housing stock', [80, 60, 30], [40, 30, 15]);
  const pocket = await block('Housing cavity cutter', [72, 52, 26], [40, 30, 18]);
  let housing = await combine('Subtract', stock, pocket);
  for (const [x, y] of [[15, 15], [65, 45]]) {
    // Extend each boss 1 mm into the bottom while keeping its top at Z=17.
    const boss = await cylinder('Boss X=' + x, 10, 13, [x, y, 10.5], 'Z');
    housing = await combine('Unite', housing, boss);
  }
}
async function buildFork() {
  const stock = await block('Fork stock', [50, 30, 30], [25, 15, 15]);
  const slot = await block('Fork slot cutter', [36, 10, 32], [33, 15, 15]);
  const fork = await combine('Subtract', stock, slot);
  const cutter = await cylinder('Fork coaxial bore cutter', 8, 32, [40, 15, 15], 'Y');
  await combine('Subtract', fork, cutter);
}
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
async function verifyHousing() {
  const check = await observe([80, 60, 30], 80 * 60 * 30 - 72 * 52 * 25 + 2 * Math.PI * 25 * 12);
  const { faces } = check;
  const cavity_floor = expectFace(faces, f => along(f.plane_normal, 2) && bounds(f, [4, 4, 5], [76, 56, 5]), 'cavity floor');
  const wallBounds = [
    [[4, 4, 5], [4, 56, 30], 0, 1], [[76, 4, 5], [76, 56, 30], 0, -1],
    [[4, 4, 5], [76, 4, 30], 1, 1], [[4, 56, 5], [76, 56, 30], 1, -1],
  ];
  const cavity_walls = wallBounds.map(([low, high, axis, sign]) => expectFace(faces,
    f => along(f.plane_normal, axis) && bounds(f, low, high) && f.planar_void_side === sign, 'cavity wall'));
  const bosses = [[15, 15], [65, 45]].map(([x, y]) => {
    const low = [x - 5, y - 5, 5], high = [x + 5, y + 5, 17];
    const cylinder_face = expectFace(faces, f => same(f.cylinder_diameter_mm, 10) &&
      along(f.cylinder_axis, 2) && equal(f.cylinder_axis_origin_mm?.slice(0, 2), [x, y]) &&
      bounds(f, low, high), 'boss cylinder');
    const cap = expectFace(faces, f => along(f.plane_normal, 2) &&
      bounds(f, [x - 5, y - 5, 17], high), 'boss cap');
    return { cylinder_face, cap };
  });
  return { measurement: check.measured, top_operation_id: check.top, cavity_floor, cavity_walls, bosses };
}
async function verifyFork() {
  const check = await observe([50, 30, 30], 50 * 30 * 30 - 35 * 10 * 30 - Math.PI * 16 * 20);
  const { faces } = check;
  const web = expectFace(faces, f => along(f.plane_normal, 0) &&
    bounds(f, [15, 10, 0], [15, 20, 30]) && f.planar_void_side === 1, 'fork web');
  const slot_walls = [[10, 1], [20, -1]].map(([y, sign]) => expectFace(faces, f => along(f.plane_normal, 1) &&
    bounds(f, [15, y, 0], [50, y, 30]) && f.planar_void_side === sign, 'slot wall'));
  const bores = [[0, 10], [20, 30]].map(([near, far]) => expectFace(faces, f => same(f.cylinder_diameter_mm, 8) &&
    along(f.cylinder_axis, 1) && same(f.cylinder_axis_origin_mm[0], 40) && same(f.cylinder_axis_origin_mm[2], 15) &&
    bounds(f, [36, near, 11], [44, far, 19]), 'coaxial bore'));
  return { measurement: check.measured, top_operation_id: check.top, web, slot_walls, bores };
}

try {
  await client.initialize();
  const connection = await call('tflex_connect', { process_id: owned.process_id });
  connected = true;
  assert.equal(connection.instance_id, owned.instance_id);
  assert.equal(connection.versions.bridge_sha256.toLowerCase(), expectedSha.toLowerCase());
  report.bridge = connection.versions;
  for (const [name, build, verify] of [
    ['housing', buildHousing, verifyHousing], ['fork', buildFork, verifyFork],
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
