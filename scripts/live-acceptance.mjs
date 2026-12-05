import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpClient, payload } from '../tests/mcp-client.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pid = Number(process.env.TFLEX_PROCESS_ID);
if (!process.argv.includes('--run') || !Number.isInteger(pid) || pid <= 0) {
  console.log('Not run. Start a test T-FLEX with the new plugin, set TFLEX_PROCESS_ID, then run node scripts/live-acceptance.mjs --run.');
  process.exit(0);
}
const folder = path.resolve(process.env.TFLEX_ACCEPTANCE_DIR || path.join(root, 'acceptance', new Date().toISOString().replaceAll(':', '-')));
await mkdir(folder, { recursive: true });
const client = new McpClient(path.join(root, 'mcp', 'engineer-server.mjs'));
const evidence = { started: new Date().toISOString(), pid, assertions: [], calls: [], status: 'running' };
const closeOwned = process.argv.includes('--close-owned');
const expectedCadVersion = process.env.TFLEX_EXPECT_CAD_VERSION;
const expectedMass = process.env.TFLEX_EXPECT_MASS_PROPERTIES;
let volumeAvailable;
let context;
async function call(name, args = {}) {
  const value = await client.tool(name, args);
  evidence.calls.push({ name, args, result: value });
  return value;
}
function ok(value) {
  assert.equal(value.status, 'succeeded', JSON.stringify(value));
  return value;
}
async function refresh() { context = ok(await call('tflex_get_context')); return context; }
async function run(id, args = {}, operationId = randomUUID()) {
  const request = { id, args, operation_id: operationId };
  if (context?.document && !['create_document', 'open_document'].includes(id)) {
    request.document_id = context.document.document_id;
    request.expected_revision = context.document.revision;
  }
  const result = ok(await call('tflex_run', request));
  if (result.context) context = result.context;
  return { result, request };
}
function near(actual, expected, tolerance, label) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance, `${label}: ${actual} != ${expected}`);
  evidence.assertions.push({ label, actual, expected, tolerance, passed: true });
}
function measurement(value) { return value.measurement || value.result?.measurement; }
function verifyStock(value, label) {
  assert.equal(value.valid, true, label);
  assert.equal(value.body_count, 1, label);
  assert.equal(value.size_mm.length, 3, label);
  value.size_mm.forEach((size, i) => near(size, 5, 0.001, label + ' dimension ' + i));
}
function volumeExpected(volume_mm3, tolerance_mm3) {
  return { body_count: 1, ...(volumeAvailable && { volume_mm3, tolerance_mm3 }) };
}
function verifyVolume(value, volume, tolerance, label) {
  if (volumeAvailable) near(value.volume_mm3, volume, tolerance, label);
  else {
    assert.equal(value.volume_mm3, null, label);
    assert.equal(value.volume_applicable, false, label);
  }
}
async function verifyBore(span, through) {
  const { document } = await refresh();
  const verified = ok(await call('tflex_verify_model_features', {
    document_id: document.document_id, expected_revision: document.revision,
    required_features: [{ feature_id: 'bore', source: 'Контрольные размеры' }],
    features: [{ feature_id: 'bore', checks: [{ kind: 'bore_z', expected: {
      center_xy_mm: [0, 0], diameter_mm: 2, z_span_mm: span,
      void_below: through, void_above: true,
    } }] }],
  }));
  assert.equal(verified.all_checks_passed, true, JSON.stringify(verified));
  evidence.assertions.push({ label: through ? 'through bore' : 'blind bore', passed: true, span });
}
async function reopen(name) {
  const pathToModel = path.join(folder, name);
  await run('save_document', { path: pathToModel });
  if (closeOwned) await run('close_test_document');
  await run('open_document', { path: pathToModel });
  await refresh();
  return measurement(ok(await call('tflex_measure')));
}
async function proveMassRejection() {
  const before = await refresh();
  const request = {
    id: 'create_block', operation_id: randomUUID(),
    document_id: before.document.document_id, expected_revision: before.document.revision,
    args: { x_mm: 5, y_mm: 5, z_mm: 5, expected: { volume_mm3: 125, tolerance_mm3: 0.001 } },
  };
  const reply = await client.request('tools/call', { name: 'tflex_run', arguments: request });
  const result = payload(reply);
  evidence.calls.push({ name: 'tflex_run', args: request, result });
  assert.equal(reply.isError, true);
  assert.match(JSON.stringify(result), /CAD_API_MASS_PROPERTIES_UNAVAILABLE/);
  const after = await refresh();
  assert.deepEqual(after.document, before.document);
  assert.deepEqual(after.operations, before.operations);
  evidence.assertions.push({ label: 'required volume rejected without changing the document', passed: true });
}

try {
  await client.initialize();
  const connection = ok(await call('tflex_connect', { process_id: pid }));
  const { tflex_version, native_mass_properties, bridge_sha256 } = connection.versions;
  assert.ok(typeof tflex_version === 'string' && typeof native_mass_properties === 'boolean',
            'MCP did not identify its CAD version and mass capability');
  evidence.cad = { tflex_version, native_mass_properties, bridge_sha256 };
  if (expectedCadVersion) assert.equal(tflex_version, expectedCadVersion, 'unexpected CAD build');
  if (expectedMass) {
    assert.ok(['available', 'unavailable'].includes(expectedMass), 'unexpected TFLEX_EXPECT_MASS_PROPERTIES value');
    assert.equal(native_mass_properties, expectedMass === 'available', 'unexpected mass capability');
  }
  volumeAvailable = native_mass_properties;
  if (closeOwned) {
    assert.equal(process.env.TFLEX_RESEARCH_MODE, '1', '--close-owned requires TFLEX_RESEARCH_MODE=1');
    assert.equal(connection.documents.length, 0, '--close-owned requires an empty CAD session');
  }
  // Explicitly create owned test documents. Never bind or change an existing document.
  await run('create_document');
  if (closeOwned) await run('activate_test_document');
  await refresh();
  const testDocument = context.document.document_id;
  if (!volumeAvailable) await proveMassRejection();
  const cube = await run('create_block', { x_mm: 5, y_mm: 5, z_mm: 5, name: 'acceptance_cube_5', expected: volumeExpected(125, 0.001) });
  const cubeMeasure = measurement(cube.result);
  verifyVolume(cubeMeasure, 125, 0.001, 'cube volume mm3');
  verifyStock(cubeMeasure, 'cube');
  // Same UUID and exact request must replay, not create a second block.
  const replay = ok(await call('tflex_run', cube.request));
  assert.equal(replay.operation_id, cube.result.operation_id);
  assert.equal(replay.request_hash, cube.result.request_hash);
  await refresh();
  assert.equal(context.operations.filter(x => x.name === 'acceptance_cube_5').length, 1);
  const cubeRef = context.operations.find(x => x.name === 'acceptance_cube_5').ref;
  const holed = await run('hole', { target_ref: cubeRef, diameter_mm: 2, axis: 'Z', mode: 'through', name: 'acceptance_through_2', expected: volumeExpected(125 - 5 * Math.PI, 0.002) });
  const after = measurement(holed.result);
  verifyStock(after, 'through stock');
  verifyVolume(after, 125 - 5 * Math.PI, 0.002, 'through hole volume mm3');
  if (volumeAvailable) near(cubeMeasure.volume_mm3 - after.volume_mm3, 5 * Math.PI, 0.002, 'removed cylinder volume mm3');
  assert.equal(context.document.document_id, testDocument, 'continued in same model');
  await verifyBore([-2.5, 2.5], true);
  const reopened = await reopen('cube5-hole2.grb');
  verifyStock(reopened, 'reopened stock');
  verifyVolume(reopened, 125 - 5 * Math.PI, 0.002, 'reopened volume mm3');
  await verifyBore([-2.5, 2.5], true);
  if (closeOwned) await run('close_test_document');
  // New isolated document for the blind-hole case.
  await run('create_document');
  if (closeOwned) await run('activate_test_document');
  await refresh();
  await run('create_block', { x_mm: 5, y_mm: 5, z_mm: 5, name: 'blind_cube' });
  await refresh();
  const blindRef = context.operations.find(x => x.name === 'blind_cube').ref;
  const blind = await run('hole', { target_ref: blindRef, diameter_mm: 2, axis: 'Z', mode: 'blind', depth_mm: 2, name: 'blind_2', expected: volumeExpected(125 - 2 * Math.PI, 0.002) });
  verifyStock(measurement(blind.result), 'blind stock');
  verifyVolume(measurement(blind.result), 125 - 2 * Math.PI, 0.002, 'blind hole volume mm3');
  await verifyBore([0.5, 2.5], false);
  if (closeOwned) {
    const reopenedBlind = await reopen('cube5-blind2.grb');
    verifyStock(reopenedBlind, 'reopened blind stock');
    verifyVolume(reopenedBlind, 125 - 2 * Math.PI, 0.002, 'reopened blind volume mm3');
    await verifyBore([0.5, 2.5], false);
    await run('close_test_document');
    assert.deepEqual((await call('tflex_list_documents')).documents, []);
  }
  evidence.status = 'passed';
} catch (error) {
  evidence.status = 'failed'; evidence.error = { message: error.message, stack: error.stack };
  process.exitCode = 1;
} finally {
  // Preserve test documents on failure for inspection. Never replay a failed write.
  try { await call('tflex_disconnect'); }
  catch (error) { evidence.disconnect_error = error.message; }
  client.close(); evidence.finished = new Date().toISOString();
  await writeFile(path.join(folder, 'report.json'), JSON.stringify(evidence, null, 2));
  console.log(`${evidence.status}: ${folder}`);
}
