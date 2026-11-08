import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpClient } from '../tests/mcp-client.mjs';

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

try {
  await client.initialize();
  ok(await call('tflex_connect', { process_id: pid }));
  // Explicitly create owned test documents. Never bind or change an existing document.
  await run('create_document');
  await refresh();
  const testDocument = context.document.document_id;
  const cube = await run('create_block', { x_mm: 5, y_mm: 5, z_mm: 5, name: 'acceptance_cube_5', expected: { body_count: 1, volume_mm3: 125, tolerance_mm3: 0.001 } });
  const cubeMeasure = measurement(cube.result);
  near(cubeMeasure.volume_mm3, 125, 0.001, 'cube volume mm3');
  cubeMeasure.size_mm.forEach((value, i) => near(value, 5, 0.001, `cube dimension ${i}`));
  // Same UUID and exact request must replay, not create a second block.
  const replay = ok(await call('tflex_run', cube.request));
  assert.equal(replay.operation_id, cube.result.operation_id);
  assert.equal(replay.request_hash, cube.result.request_hash);
  await refresh();
  assert.equal(context.operations.filter(x => x.name === 'acceptance_cube_5').length, 1);
  const cubeRef = context.operations.find(x => x.name === 'acceptance_cube_5').ref;
  const holed = await run('hole', { target_ref: cubeRef, diameter_mm: 2, axis: 'Z', mode: 'through', name: 'acceptance_through_2', expected: { body_count: 1, volume_mm3: 125 - 5 * Math.PI, tolerance_mm3: 0.002 } });
  const after = measurement(holed.result);
  assert.equal(after.body_count, 1);
  near(after.volume_mm3, 125 - 5 * Math.PI, 0.002, 'through hole volume mm3');
  near(cubeMeasure.volume_mm3 - after.volume_mm3, 5 * Math.PI, 0.002, 'removed cylinder volume mm3');
  after.size_mm.forEach((value, i) => near(value, 5, 0.001, `holed dimension ${i}`));
  assert.equal(context.document.document_id, testDocument, 'continued in same model');
  const savePath = path.join(folder, 'cube5-hole2.grb');
  await run('save_document', { path: savePath });
  await run('open_document', { path: savePath });
  await refresh();
  const reopened = ok(await call('tflex_measure'));
  near(measurement(reopened).volume_mm3, 125 - 5 * Math.PI, 0.002, 'reopened volume mm3');
  // New isolated document for the blind-hole case.
  await run('create_document');
  await refresh();
  await run('create_block', { x_mm: 5, y_mm: 5, z_mm: 5, name: 'blind_cube' });
  await refresh();
  const blindRef = context.operations.find(x => x.name === 'blind_cube').ref;
  const blind = await run('hole', { target_ref: blindRef, diameter_mm: 2, axis: 'Z', mode: 'blind', depth_mm: 2, name: 'blind_2', expected: { volume_mm3: 125 - 2 * Math.PI, body_count: 1, tolerance_mm3: 0.002 } });
  near(measurement(blind.result).volume_mm3, 125 - 2 * Math.PI, 0.002, 'blind hole volume mm3');
  evidence.status = 'passed';
} catch (error) {
  evidence.status = 'failed'; evidence.error = { message: error.message, stack: error.stack };
  process.exitCode = 1;
} finally {
  // No closing documents or implicit saves. Inspect generated test documents in CAD.
  try { await call('tflex_disconnect'); }
  catch (error) { evidence.disconnect_error = error.message; }
  client.close(); evidence.finished = new Date().toISOString();
  await writeFile(path.join(folder, 'report.json'), JSON.stringify(evidence, null, 2));
  console.log(`${evidence.status}: ${folder}`);
}
