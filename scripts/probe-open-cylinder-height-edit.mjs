import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { open, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { McpClient, payload } from '../tests/mcp-client.mjs';
import { validateOwnership } from './coverage-runner.mjs';

const [registration, expectedSha] = process.argv.slice(2);
if (!path.isAbsolute(registration ?? '') || !/^[a-f0-9]{64}$/i.test(expectedSha ?? '')) {
  throw Error('Usage: probe-open-cylinder-height-edit.mjs <absolute owned.json> <bridge SHA-256>');
}

const owned = validateOwnership(JSON.parse(await readFile(registration, 'utf8')));
const directory = path.dirname(registration);
const journal = await open(path.join(directory, 'mcp.jsonl'), 'wx');
const client = new McpClient(path.resolve('mcp/engineer-server.mjs'), { env: { TFLEX_RESEARCH_MODE: '1' }, timeout: 30000 });
const report = { status: 'failed', instance_id: owned.instance_id, cleanup: null };
let document, connected = false, pending = null;

const sha = async file => createHash('sha256').update(await readFile(file)).digest('hex');
const near = (actual, expected, tolerance = 0.01) =>
  Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance;
const equal = (actual, expected) => Array.isArray(actual) && actual.length === expected.length &&
  actual.every((value, index) => near(value, expected[index]));
const bounds = (entity, min, max) => equal(entity.min_mm, min) && equal(entity.max_mm, max);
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

async function verify(height, drawing) {
  const context = await call('tflex_get_context');
  assert.equal(context.document.document_id, document.document_id);
  assert.equal(context.document.revision, document.revision);
  const operations = context.operations.filter(op => op.top_level);
  assert.equal(operations.length, 1);
  const [cylinder] = operations;
  assert.equal(cylinder.type, 'Cylinder');
  const { measurement } = await call('tflex_measure', { target_ref: cylinder.ref });
  assert.equal(measurement.valid, true);
  assert.equal(measurement.body_count, 1);
  assert(bounds(measurement, [-18, -18, -height / 2], [18, 18, height / 2]));
  assert(near(measurement.volume_mm3, Math.PI * 18 ** 2 * height));
  const { faces } = await call('tflex_list_faces', { target_ref: cylinder.ref, include_bore_evidence: true });
  const walls = faces.filter(f => near(f.cylinder_diameter_mm, 36) &&
    near(Math.abs(f.cylinder_axis?.[2]), 1) && equal(f.cylinder_axis_origin_mm?.slice(0, 2), [0, 0]));
  assert.equal(walls.length, 1);
  assert(bounds(walls[0], [-18, -18, -height / 2], [18, 18, height / 2]));
  const [side, end] = drawing.views.toSorted((a, b) =>
    b.global_z_projection_length - a.global_z_projection_length);
  assert.equal(drawing.views.length, 2);
  assert(near(side.global_z_projection_length, 1));
  const verticalBoundaries = side.contours.filter(({ line_in_projection_page_mm: line }) => line &&
    near(Math.abs(line.start[0]), 18) && near(line.start[0], line.end[0]) &&
    near(Math.abs(line.start[1] - line.end[1]) / line.view_scale, height));
  assert.equal(verticalBoundaries.length, 2);
  assert(near(end.global_z_projection_length, 0));
  assert(side.outlines > 0 && end.outlines > 0);
  assert.equal(drawing.drawing_views.length, 2);
  const diameter = drawing.dimensions.find(d => d.circular_type === 'Diametral' &&
    d.prefix_symbol === 'Diameter' && near(d.value, 36) && d.linked_view_names.includes(end.name));
  assert(diameter, 'native Ø36 linked to end view');
  const length = drawing.dimensions.find(d => d.native_type === 'LinearDimension' &&
    near(d.value, height) && d.linked_view_names.includes(side.name));
  assert(length, 'native length linked to side view');
  assert(diameter.object_id && diameter.linked_outline_ids.length > 0);
  assert(length.object_id && length.linked_outline_ids.length > 0);
  return { ref: cylinder.ref, measurement, wall: walls[0],
    views: drawing.views.map(v => ({ object_id: v.object_id, name: v.name, source_page: v.source_page,
      axial_projection_direction_length: v.global_z_projection_length, outlines: v.outlines })),
    diameter_object_id: diameter.object_id, diameter_linked_outline_ids: diameter.linked_outline_ids,
    length_object_id: length.object_id, length_linked_outline_ids: length.linked_outline_ids,
    measured_projected_length_mm: Math.abs(verticalBoundaries[0].line_in_projection_page_mm.start[1] -
      verticalBoundaries[0].line_in_projection_page_mm.end[1]) };
}

function checkDependencies(before, after) {
  assert.equal(after.ref.id, before.ref.id);
  assert.equal(after.diameter_object_id, before.diameter_object_id);
  assert.equal(after.length_object_id, before.length_object_id);
  assert.deepEqual(after.views.map(v => [v.object_id, v.name, v.source_page]), before.views.map(v => [v.object_id, v.name, v.source_page]));
  assert.deepEqual(after.diameter_linked_outline_ids, before.diameter_linked_outline_ids);
  assert.deepEqual(after.length_linked_outline_ids, before.length_linked_outline_ids);
}

try {
  await client.initialize();
  const connection = await call('tflex_connect', { process_id: owned.process_id });
  assert.equal(connection.instance_id, owned.instance_id);
  assert.equal(connection.versions.bridge_sha256.toLowerCase(), expectedSha.toLowerCase());
  connected = true;
  report.bridge = connection.versions;
  assert.deepEqual((await call('tflex_list_documents')).documents, []);
  await run('create_document', { prototype: 'stock_3d_part' });
  await run('activate_test_document');
  const cylinder = await run('create_cylinder', { diameter_mm: 36, height_mm: 20, center_mm: [0, 0, 0], axis: 'Z' });
  const drawing = await run('create_shaft_drawing', {sheet_format: 'A3', view_scale: 1,
    side_linear: {mid_x_mm: 18, mid_y_mm: 0, length_mm: 20, offset_mm: 10},
    end_diameter: {diameter_mm: 36, center_x_mm: 0, center_y_mm: 0, angle_deg: 45, offset_mm: 10}});
  report.initial = await verify(20, drawing.drawing_evidence);
  assert.equal(report.initial.ref.id, cylinder.created_ref.id);

  const initialFile = path.join(directory, 'cylinder-initial.grb');
  await run('save_document', { path: initialFile });
  report.initial_sha256 = await sha(initialFile);
  await run('close_test_document');
  await run('open_document', { path: initialFile });
  await run('activate_test_document');
  const opened = await run('regenerate_shaft_drawing');
  report.before_edit = await verify(20, opened.drawing_evidence);
  checkDependencies(report.initial, report.before_edit);
  const documentBeforeEdit = document.document_id;
  await run('test_resize_cylinder', { target_ref: fresh(report.before_edit.ref), diameter_mm: 36, height_mm: 30 });
  assert.equal(document.document_id, documentBeforeEdit);
  assert(document.revision > report.before_edit.ref.revision);
  const updated = await run('regenerate_shaft_drawing');
  report.after_edit = await verify(30, updated.drawing_evidence);
  checkDependencies(report.before_edit, report.after_edit);

  const file = path.join(directory, 'cylinder-height-30.grb');
  await run('save_document', { path: file });
  report.artifact_sha256 = await sha(file);
  await run('close_test_document');
  await run('open_document', { path: file });
  const reopened = await run('regenerate_shaft_drawing');
  report.reopened = await verify(30, reopened.drawing_evidence);
  checkDependencies(report.after_edit, report.reopened);
  assert.equal(await sha(file), report.artifact_sha256);
  assert.equal(await sha(initialFile), report.initial_sha256);
  await run('save_document', { path: path.join(directory, 'cylinder-height-30-regenerated.grb') });
  await run('close_test_document');
  assert.deepEqual((await call('tflex_list_documents')).documents, []);
  report.cleanup = 'document_saved_closed';
  report.status = 'passed';
} catch (error) {
  report.error = error.stack ?? String(error);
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
