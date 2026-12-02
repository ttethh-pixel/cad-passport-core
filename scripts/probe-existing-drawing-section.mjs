import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { open, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { McpClient, payload } from '../tests/mcp-client.mjs';
import { validateOwnership } from './coverage-runner.mjs';

const [registration, expectedSha, mode = 'section'] = process.argv.slice(2);
if (!path.isAbsolute(registration ?? '') || !/^[a-f0-9]{64}$/i.test(expectedSha ?? '') ||
    !['diameter', 'section'].includes(mode))
  throw Error('Usage: probe-existing-drawing-section.mjs <absolute owned.json> <bridge SHA-256> [diameter|section]');
const owned = validateOwnership(JSON.parse(await readFile(registration, 'utf8')));
const directory = path.dirname(registration);
const client = new McpClient(path.resolve('mcp/engineer-server.mjs'), { env: { TFLEX_RESEARCH_MODE: '1' }, timeout: 30000 });
const journal = await open(path.join(directory, 'mcp.jsonl'), 'wx');
const report = { status: 'failed', mode, instance_id: owned.instance_id, cleanup: null };
const sheet = 'ПС 28.00.009 — Торцевой вид и разрез';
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
async function inspect(label) {
  const layout = await call('tflex_inspect_flange_dimension_layout', {
    include_contours: true, include_rendered_annotations: true,
  });
  assert.equal(layout.document_id, document.document_id);
  assert.equal(layout.revision_read_start, document.revision);
  assert.equal(layout.revision_read_end, document.revision);
  await writeFile(path.join(directory, label + '.json'), JSON.stringify(layout, null, 2), { flag: 'wx' });
  return layout;
}

const dimensionIds = layout => layout.dimensions.map(dimension => [
  dimension.object_id, dimension.value, dimension.native_type, [...dimension.linked_outline_ids].sort(),
]).sort((a, b) => a[0].localeCompare(b[0]));
const viewIds = layout => layout.views.map(view => [
  view.object_id, view.name, view.role, view.scale,
  view.contours.filter(contour => contour.from_model_operation).map(contour => contour.outline_id).sort(),
]).sort((a, b) => a[0].localeCompare(b[0]));
const inkPairs = layout => {
  assert.equal(layout.rendered_annotation_ink.status, 'checked');
  return layout.rendered_annotation_ink.overlaps.filter(pair => pair.kind === 'nonlinear_overlap')
    .map(pair => [...pair.object_ids].sort().join(':')).sort();
};

try {
  await client.initialize();
  const connection = await call('tflex_connect', { process_id: owned.process_id });
  connected = true;
  assert.equal(connection.instance_id, owned.instance_id);
  assert.equal(connection.versions.bridge_sha256.toLowerCase(), expectedSha.toLowerCase());
  report.bridge = connection.versions;
  assert.deepEqual((await call('tflex_list_documents')).documents, []);
  await run('create_document', { prototype: 'stock_3d_part' });
  await run('activate_test_document');
  const blank = await run('create_cylinder', { diameter_mm: 40, height_mm: 20, axis: 'Z', center_mm: [0, 0, 0] });
  await run('hole', { name: 'Учебная втулка', target_ref: blank.result.created_ref,
    diameter_mm: 20, axis: 'Z', mode: 'through' });
  await run('create_flange_drawing', { section_kind: 'simple', view_scale: 1,
    end_position_mm: [280, 155], section_position_mm: [117, 155],
    frame_fields: { designation: 'УЧ.017', title: 'Контрольная втулка', scale: '1:1',
      format: 'A3', sheet_number: 1, sheet_count: 1, suppress_auto_mass: true } });
  await call('tflex_open_drawing_view', { page_name: sheet });
  await run('add_end_diameter_dimension', { end_diameter: {
    diameter_mm: 40, center_x_mm: 0, center_y_mm: 0, angle_deg: 135, offset_mm: 20,
  } });
  await run('add_section_linear_dimension', { section_linear: {
    mid_x_mm: 0, mid_y_mm: 20, length_mm: 20, offset_mm: -10,
  } });
  const before = await inspect('before');
  assert.equal(before.views.length, 2);
  assert.equal(before.section_marks.length, 1);
  assert.equal(before.dimensions.length, 2);
  const initial = path.join(directory, 'original.grb');
  await run('save_document', { path: initial });
  report.original_sha256 = await sha(initial);

  const base = before.views.find(view => view.role === 'end_view');
  const circles = base.contours.filter(contour => {
    const circle = contour.circle_in_projection_page_mm;
    return contour.from_model_operation && !contour.service && circle && same(circle.diameter_mm, 20)
      && circle.center_mm.every(value => same(value, 0));
  });
  assert.equal(circles.length, 1);
  const inner = { view: base.object_id, end_diameter: {
    diameter_mm: 20, center_x_mm: 0, center_y_mm: 0, angle_deg: 45, offset_mm: 20,
  } };
  const added = await run('add_end_diameter_dimension', inner);
  const withDiameter = await inspect('with-diameter');
  const newDims = withDiameter.dimensions.filter(dimension => !before.dimensions.some(old => old.object_id === dimension.object_id));
  assert.equal(newDims.length, 1);
  const dimension = newDims[0];
  assert.equal(dimension.value, 20);
  assert.equal(dimension.native_type, 'CircularDimension');
  assert.deepEqual(dimension.linked_outline_ids, [circles[0].outline_id]);
  assert.deepEqual(dimensionIds(withDiameter).filter(row => row[0] !== dimension.object_id), dimensionIds(before));
  assert.deepEqual(viewIds(withDiameter), viewIds(before));
  const repeatRevision = document.revision;
  const repeated = await call('tflex_run', added.request);
  assert.equal(repeated.operation_id, added.request.operation_id);
  const denied = await run('add_end_diameter_dimension', inner, /DRAWING_DIAMETER_ALREADY_REFERENCES_CIRCLE/);
  assert.equal((await call('tflex_get_context')).document.revision, repeatRevision);
  const afterRepeat = await inspect('after-rejected-duplicate');
  assert.deepEqual(dimensionIds(afterRepeat), dimensionIds(withDiameter));
  report.diameter = { added_uuid: added.request.operation_id, rejected_duplicate_uuid: denied.request.operation_id,
    diameter_mm: dimension.value, native_dimension_id: dimension.object_id, circle_id: circles[0].outline_id,
    new_dimensions: 1, repeat_revision: repeatRevision, same_uuid_replayed: true };

  let expected = afterRepeat;
  if (mode === 'section') {
    const sectionArgs = { position_mm: [280, 220], label: 'Б' };
    const cut = await run('test_add_perpendicular_drawing_section', sectionArgs);
    const result = cut.result.drawing_section_add_evidence;
    assert.equal(result.verified, true);
    assert.equal(result.verified_before_commit, true);
    assert(same(result.angle_between_traces_deg, 90));
    assert(same(result.hatch.material_area_mm2, 400));
    const withSection = await inspect('with-section');
    assert.equal(withSection.views.length, 3);
    assert.equal(withSection.section_marks.length, 2);
    assert.deepEqual(dimensionIds(withSection), dimensionIds(afterRepeat));
    const created = withSection.views.filter(view => !afterRepeat.views.some(old => old.object_id === view.object_id));
    assert.equal(created.length, 1);
    assert.equal(created[0].role, 'section');
    assert.equal(created[0].scale, 1);
    assert.deepEqual(viewIds(withSection).filter(row => row[0] !== created[0].object_id), viewIds(afterRepeat));
    const mark = withSection.section_marks.find(item => item.object_id !== afterRepeat.section_marks[0].object_id);
    const vector = item => item.points_mm[1].map((value, index) => value - item.points_mm[0][index]);
    const [a, b] = [vector(mark), vector(afterRepeat.section_marks[0])];
    assert(Math.hypot(...a) > 0 && Math.hypot(...b) > 0);
    assert(same(a[0] * b[0] + a[1] * b[1], 0));
    assert(created[0].contours.filter(contour => !contour.service && contour.from_model_operation).length >= 8);
    assert(inkPairs(withSection).every(pair => inkPairs(afterRepeat).includes(pair)));
    const verify = (await call('tflex_measure')).measurement;
    assert.equal(verify.body_count, 1);
    assert(same(verify.volume_mm3, Math.PI * (20 ** 2 - 10 ** 2) * 20));
    const sectionRevision = document.revision;
    const duplicate = await run('test_add_perpendicular_drawing_section', sectionArgs,
      /DRAWING_SECTION_ADD_REQUIRES_EXACTLY_ONE_EXISTING_SECTION/);
    assert.equal((await call('tflex_get_context')).document.revision, sectionRevision);
    report.section = { uuid: cut.request.operation_id, rejected_duplicate_uuid: duplicate.request.operation_id,
      new_view_id: created[0].object_id, new_trace_id: mark.object_id, native_result: result,
      perpendicular_trace: true, native_dimensions_preserved: dimensionIds(withSection) };
    expected = withSection;
  }

  const output = path.join(directory, 'updated.grb');
  await run('save_document', { path: output });
  const hash = await sha(output);
  await run('close_test_document');
  await run('open_document', { path: output });
  await run('activate_test_document');
  await call('tflex_open_drawing_view', { page_name: sheet });
  const reopened = await inspect('reopened');
  assert.deepEqual(viewIds(reopened), viewIds(expected));
  assert.deepEqual(dimensionIds(reopened), dimensionIds(expected));
  assert.deepEqual(reopened.section_marks, expected.section_marks);
  assert.deepEqual(inkPairs(reopened), inkPairs(expected));
  assert.equal(await sha(output), hash);
  assert.equal(await sha(initial), report.original_sha256);
  report.updated_sha256 = hash;
  report.reopened = { views: reopened.views.length, dimensions: dimensionIds(reopened), nonlinear_overlaps: inkPairs(reopened) };
  await run('close_test_document');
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
  console.log(JSON.stringify({ status: report.status, mode, cleanup: report.cleanup,
    error: report.error, cleanup_error: report.cleanup_error, pending_uuid: pending }));
}
