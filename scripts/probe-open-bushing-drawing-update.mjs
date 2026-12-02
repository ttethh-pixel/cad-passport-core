import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { open, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpClient, payload } from '../tests/mcp-client.mjs';
import { checkBushingHatch } from './bushing-hatch-oracle.mjs';
import { validateOwnership } from './coverage-runner.mjs';
import { checkDrawingPdfInspector, measureDrawingPdfPage } from './drawing-pdf-page.mjs';

const sheet = 'ПС 28.00.009 — Торцевой вид и разрез';
const boreName = 'Учебная втулка — сквозное отверстие';
const layoutTool = 'tflex_inspect_flange_dimension_layout';
const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
const near = (actual, expected) => Number.isFinite(actual) && Math.abs(actual - expected) < 0.001;
const same = (actual, expected) => actual?.length === expected.length &&
  actual.every((value, index) => near(value, expected[index]));
const volume = diameter => Math.PI * (40 ** 2 - diameter ** 2) * 20 / 4;
const sha = async file => createHash('sha256').update(await readFile(file)).digest('hex');
const one = (values, predicate, label) => {
  const matches = values.filter(predicate);
  assert.equal(matches.length, 1, label);
  return matches[0];
};

async function main([registration, expectedSha, framePath, ...extra]) {
  if (!path.isAbsolute(registration ?? '') || !/^[a-f0-9]{64}$/i.test(expectedSha ?? '') ||
      (framePath && !path.isAbsolute(framePath)) || extra.length) {
    throw Error('Usage: node scripts/probe-open-bushing-drawing-update.mjs <absolute owned.json> <bridge SHA-256> [absolute A3 frame GRB]');
  }
  const owned = validateOwnership(JSON.parse(await readFile(registration, 'utf8')));
  await checkDrawingPdfInspector();
  const directory = path.dirname(registration);
  const journal = await open(path.join(directory, 'bushing-mcp.jsonl'), 'wx');
  const client = new McpClient(server, { env: { TFLEX_RESEARCH_MODE: '1' }, timeout: 30000 });
  const report = { status: 'failed', instance_id: owned.instance_id, cleanup: null, scenarios: {} };
  let document, connected = false, pending = null;

  async function log(data) {
    await journal.write(JSON.stringify({ time: new Date().toISOString(), ...data }) + '\n');
    await journal.sync();
  }

  async function invoke(name, args = {}) {
    const reply = await client.request('tools/call', { name, arguments: args });
    const data = payload(reply);
    await log({ name, args, data, error: reply.isError === true });
    return { data, error: reply.isError === true };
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
    const { data, error } = await invoke('tflex_run', request);
    assert.equal(data.operation_id, pending, 'Mutation result must match its journaled UUID');
    assert(!['running', 'outcome_unknown'].includes(data.status), 'Mutation outcome is unresolved');
    pending = null;
    assert.equal(error, false, JSON.stringify(data).slice(0, 2500));
    assert.equal(data.status, 'succeeded', JSON.stringify(data).slice(0, 2500));
    assert.equal(data.context?.instance_id, owned.instance_id);
    document = data.context.document;
    if (id === 'close_test_document') assert.equal(document, null);
    else {
      assert(document?.document_id);
      if (request.document_id) assert.equal(document.document_id, request.document_id);
    }
    return data;
  }

  async function save(name) {
    const file = path.join(directory, name);
    await run('save_document', { path: file });
    return { file, sha256: await sha(file) };
  }

  async function reopen(artifact) {
    await run('close_test_document');
    await run('open_document', { path: artifact.file });
    await run('activate_test_document');
    assert.equal(document.active, true);
    assert.equal(await sha(artifact.file), artifact.sha256);
  }

  async function inspectModel(diameter) {
    const context = await call('tflex_get_context');
    assert.equal(context.document.document_id, document.document_id);
    assert.equal(context.document.revision, document.revision);
    assert.equal(context.document.active, true);
    const target = one(context.operations, operation => operation.top_level, 'single top-level model body');
    assert.equal(target.type, 'BooleanOperation');
    assert.equal(target.name, boreName);
    const tool = one(context.operations, operation => !operation.top_level &&
      operation.type === 'Cylinder' && operation.name === boreName + '_tool', 'unique dependent cutter');
    const { measurement } = await call('tflex_measure', { target_ref: target.ref });
    assert.equal(measurement.valid, true);
    assert.equal(measurement.body_count, 1);
    assert(same(measurement.min_mm, [-20, -20, -10]));
    assert(same(measurement.max_mm, [20, 20, 10]));
    assert(near(measurement.volume_mm3, volume(diameter)));
    const radius = diameter / 2;
    const boreBounds = { min_mm: [-radius, -radius, -10], max_mm: [radius, radius, 10], tolerance_mm: 0.001 };
    const { faces } = await call('tflex_list_faces', { target_ref: target.ref, surface_type: 'CylinderSurface',
      bounds: boreBounds, include_bore_evidence: true });
    const wall = one(faces, face => near(face.cylinder_diameter_mm, diameter) &&
      near(Math.abs(face.cylinder_axis?.[2]), 1) && same(face.cylinder_axis_origin_mm?.slice(0, 2), [0, 0]) &&
      same(face.min_mm, boreBounds.min_mm) && same(face.max_mm, boreBounds.max_mm), 'coaxial full-depth bore wall');
    return { target_ref: target.ref, tool_ref: tool.ref, measurement, wall };
  }

  async function inspectDrawing(evidence, diameter) {
    const layout = await call(layoutTool, { include_contours: true });
    assert.equal(layout.document_id, document.document_id);
    assert.equal(layout.revision_read_start, document.revision);
    assert.equal(layout.revision_read_end, document.revision);
    assert.equal(layout.page_name, sheet);
    assert(same(layout.sheet_bounds_mm, [0, 0, 420, 297]), 'native A3 sheet dimensions');
    assert.equal(layout.views.length, 2);
    assert.equal(evidence.views.length, 2);
    assert.equal(evidence.drawing_views.length, 2);
    assert.equal(layout.dimensions.length, 3);
    const end = one(layout.views, view => view.role === 'end_view', 'unique end view');
    const section = one(layout.views, view => view.role === 'section', 'unique axial section');
    assert.equal(end.native_type, 'SimpleDrawingProjection');
    assert.equal(section.native_type, 'ProjectionWithSection');

    const views = [end, section].map(view => {
      assert(view.object_id);
      assert.equal(view.scale, 1);
      assert(view.contours.some(contour => !contour.service && contour.from_model_operation));
      const projection = one(evidence.views, item => item.role === view.role, 'native projection');
      const display = one(evidence.drawing_views, item => item.shown_page === projection.source_page, 'unique sheet mapping');
      assert.equal(display.page, sheet);
      assert.equal(display.visible, true);
      assert.equal(display.clipping, false);
      return { id: view.object_id, name: view.name, role: view.role,
        source_page: projection.source_page, mapped_basis: display.mapped_basis };
    });

    const trace = one(layout.section_marks, () => true, 'unique native section trace');
    assert(trace.object_id);
    assert.equal(trace.points_mm.length, 2);
    const [start, endPoint] = trace.points_mm;
    const [cx, cy] = views[0].mapped_basis[0];
    assert(near((endPoint[0] - start[0]) * (cy - start[1]) -
      (endPoint[1] - start[1]) * (cx - start[0]), 0), 'section trace crosses the projected bushing axis');
    assert((cx - start[0]) * (cx - endPoint[0]) + (cy - start[1]) * (cy - endPoint[1]) < 0,
      'section trace spans both sides of the axis');

    function circle(view, nominal) {
      return one(view.contours, contour => !contour.service && contour.from_model_operation &&
        near(contour.circle_in_projection_page_mm?.diameter_mm, nominal) &&
        same(contour.circle_in_projection_page_mm.center_mm, [0, 0]), 'unique concentric projected circle');
    }
    const lengthLine = one(section.contours, contour => {
      const line = contour.line_in_projection_page_mm;
      return !contour.service && contour.from_model_operation && line && near(line.start[1], 20) &&
        near(line.end[1], 20) && near(Math.abs(line.end[0] - line.start[0]), 20) &&
        near((line.start[0] + line.end[0]) / 2, 0);
    }, 'outer axial length contour');

    const dimensions = Object.fromEntries([
      ['bore', diameter, 'CircularDimension', circle(end, diameter), views[0].source_page],
      ['outer', 40, 'CircularDimension', circle(end, 40), views[0].source_page],
      ['length', 20, 'LinearDimension', lengthLine, views[1].source_page],
    ].map(([key, value, type, support, page]) => {
      assert(support.outline_id);
      const dimension = one(layout.dimensions, candidate => candidate.native_type === type &&
        candidate.page === page && near(candidate.value, value), 'native dimension ' + key);
      assert(dimension.object_id);
      assert.deepEqual(dimension.linked_outline_ids, [support.outline_id]);
      if (type === 'CircularDimension') {
        one(evidence.dimensions, item => item.page === page && item.circular_type === 'Diametral' &&
          item.prefix_symbol === 'Diameter' && near(item.value, value), 'native diameter sign ' + key);
      }
      return [key, { id: dimension.object_id, support_id: support.outline_id, value, page }];
    }));
    const hatch = checkBushingHatch(evidence.views.find(view => view.role === 'section').area_geometry_candidate, diameter, 1);
    assert.equal(hatch.total_area_mm2, (40 - diameter) * 20);
    return { views, trace, dimensions, hatch };
  }

  function verifySameNativeIds(before, after) {
    assert.deepEqual(after.views.map(({ id, role, source_page }) => [id, role, source_page]),
      before.views.map(({ id, role, source_page }) => [id, role, source_page]));
    assert.equal(after.trace.object_id, before.trace.object_id);
    for (const key of ['bore', 'outer', 'length']) {
      assert.equal(after.dimensions[key].id, before.dimensions[key].id, key + ' native dimension ID');
      assert.equal(after.dimensions[key].support_id, before.dimensions[key].support_id, key + ' native support ID');
    }
  }

  async function exportPdf(name) {
    const file = path.join(directory, name);
    await call('tflex_export_drawing_pdf', { page_name: sheet, path: file });
    return { file, sha256: await sha(file), ...await measureDrawingPdfPage(file, 'A3') };
  }

  async function readRegenerated(diameter) {
    const { drawing_evidence } = await run('regenerate_flange_drawing');
    assert.equal(drawing_evidence.regenerated, true);
    return inspectDrawing(drawing_evidence, diameter);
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
    assert.equal(document.active, true);
    const stock = await run('create_cylinder', { diameter_mm: 40, height_mm: 20, axis: 'Z', center_mm: [0, 0, 0] });
    await run('hole', { name: boreName, target_ref: stock.created_ref, diameter_mm: 20, axis: 'Z', mode: 'through' });
    const source = await save('bushing-source-20.grb');
    await reopen(source);
    const sourceModel = await inspectModel(20);
    const absent = await invoke(layoutTool);
    assert.match(JSON.stringify(absent.data), /DRAWING_PAGE_NOT_FOUND/, 'the opened source has no flange sheet');
    const openedDocumentId = document.document_id;
    await run('create_flange_drawing', {
      section_kind: 'simple', sheet_format: 'A3', view_scale: 1,
      section_label: { text: 'А-А', x_mm: -5, y_mm: 50 },
      ...(framePath && { frame_template_path: framePath }),
      frame_fields: { designation: 'УЧ.002', title: 'Втулка учебная', scale: '1:1', format: 'A3',
        sheet_number: 1, sheet_count: 1, suppress_auto_mass: true },
    });
    for (const [diameter, angle, offset] of [[20, 45, 22], [40, 135, 10]]) {
      await run('add_end_diameter_dimension', { end_diameter: { diameter_mm: diameter,
        center_x_mm: 0, center_y_mm: 0, angle_deg: angle, offset_mm: offset } });
    }
    await run('add_section_linear_dimension', { section_linear: { mid_x_mm: 0, mid_y_mm: 20,
      length_mm: 20, offset_mm: -10 } });
    const initial = await readRegenerated(20);
    assert.equal(document.document_id, openedDocumentId);
    const baseline = await save('bushing-a3-20.grb');
    const initialPdf = await exportPdf('bushing-a3-20.pdf');
    report.scenarios[11] = { status: 'passed', source, source_model: sourceModel, source_no_sheet: true,
      drawing: initial, artifact: baseline, pdf: initialPdf };

    await reopen(baseline);
    const before = await readRegenerated(20);
    report.before_edit = before;
    verifySameNativeIds(initial, before);
    const model = await inspectModel(20);
    assert.equal(model.target_ref.id, sourceModel.target_ref.id);
    const resized = await run('test_resize_through_bore', { target_ref: model.target_ref, tool_ref: model.tool_ref,
      diameter_mm: 24, expected: { body_count: 1, size_mm: [40, 40, 20], volume_mm3: volume(24),
        volume_delta_mm3: volume(24) - volume(20) } });
    assert.equal(resized.created_ref.id, model.target_ref.id);
    const updatedModel = await inspectModel(24);
    assert.equal(updatedModel.target_ref.id, model.target_ref.id);
    assert.equal(updatedModel.tool_ref.id, model.tool_ref.id);
    const updated = await readRegenerated(24);
    report.after_edit = updated;
    verifySameNativeIds(before, updated);
    const artifact = await save('bushing-a3-24.grb');
    const updatedPdf = await exportPdf('bushing-a3-24.pdf');

    await reopen(artifact);
    const reopenedModel = await inspectModel(24);
    assert.equal(reopenedModel.target_ref.id, model.target_ref.id);
    assert.equal(reopenedModel.tool_ref.id, model.tool_ref.id);
    const reopened = await readRegenerated(24);
    report.reopened = reopened;
    verifySameNativeIds(updated, reopened);
    const reopenedPdf = await exportPdf('bushing-a3-24-reopened.pdf');
    for (const saved of [source, baseline, artifact]) assert.equal(await sha(saved.file), saved.sha256);
    const reopenedArtifact = await save('bushing-a3-24-reopened.grb');
    await run('close_test_document');
    assert.deepEqual((await call('tflex_list_documents')).documents, []);
    report.scenarios[18] = { status: 'passed', model: updatedModel, reopened_model: reopenedModel,
      artifact, reopened_artifact: reopenedArtifact, pdf: updatedPdf, reopened_pdf: reopenedPdf };
    report.cleanup = 'document_saved_closed';
    report.status = 'passed';
  } catch (error) {
    report.error = error.stack ?? String(error);
    process.exitCode = 1;
    if (connected && !pending) {
      try {
        const { documents } = await call('tflex_list_documents');
        if (document && documents.length === 1 && documents[0].document_id === document.document_id) {
          document = (await call('tflex_get_context')).document;
          assert.equal(document.document_id, documents[0].document_id);
          await save('bushing-diagnostic.grb');
          await run('close_test_document');
        }
        if (!(await call('tflex_list_documents')).documents.length) report.cleanup = 'document_saved_closed';
      } catch (cleanupError) {
        report.cleanup_error = String(cleanupError);
      }
    }
  } finally {
    report.pending_uuid = pending;
    client.close();
    await journal.close();
    await writeFile(path.join(directory, 'bushing-report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
    console.log(JSON.stringify({ status: report.status, cleanup: report.cleanup,
      error: report.error, cleanup_error: report.cleanup_error, pending_uuid: pending }));
  }
}

main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});