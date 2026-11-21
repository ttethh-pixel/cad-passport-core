import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpClient, payload } from '../tests/mcp-client.mjs';
import { checkBushingHatch } from './bushing-hatch-oracle.mjs';
import {checkDrawingPdfInspector,measureDrawingPdfPage} from './drawing-pdf-page.mjs';

const usage = 'Usage: node scripts/probe-bushing-bore-update.mjs <build-pid> <reopen-pid> <output-directory>';
const sheet = 'ПС 28.00.009 — Торцевой вид и разрез';
const boreName = 'Учебная втулка — сквозное отверстие';
const original = 20;
const updated = 24;
const outer = 40;
const length = 20;
const tolerance = 0.001;
const linePadding = 0.6; // Projection outline bounds include the rendered line width.
const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function near(actual, expected) {
  return Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance;
}

function sameVector(actual, expected) {
  return Array.isArray(actual) && actual.length === expected.length && actual.every((value, index) => near(value, expected[index]));
}

function volume(diameter) {
  return Math.PI * (outer ** 2 - diameter ** 2) * length / 4;
}

function spans(bounds, axis, midpoint, extent) {
  const low = bounds[axis];
  const high = bounds[axis + 2];
  return near((low + high) / 2, midpoint) &&
    high - low >= extent - tolerance && high - low <= extent + linePadding;
}

function circles(view, diameter) {
  return view.contours.filter(({geometry_type, service, bounds}) =>
    geometry_type === 'Circle' && !service && spans(bounds, 0, 0, diameter) && spans(bounds, 1, 0, diameter));
}

function axialLines(view, y) {
  return view.contours.filter(({geometry_type, service, bounds}) =>
    geometry_type === 'Line' && !service && spans(bounds, 0, 0, length) && spans(bounds, 1, y, 0));
}

function checkViews(evidence, diameter, staleDiameter) {
  const views = evidence?.views;
  check(views?.length === 2, 'Expected two native drawing projections');
  const end = views.find(view => view.role === 'end_view');
  const section = views.find(view => view.role === 'section');
  check(end?.native_type === 'SimpleDrawingProjection' && section?.native_type === 'ProjectionWithSection',
    'The end view or axial section is missing');
  for (const view of views) {
    check(view.source_page && view.outlines === view.contours?.length && view.outlines > 0 &&
      view.contours.every(contour => contour.bounds?.length === 4 && contour.bounds.every(Number.isFinite)),
      `Incomplete projection evidence for ${view.role}`);
  }
  const rendered = evidence.drawing_views;
  check(rendered?.length === 2 && views.every(view => rendered.filter(display =>
    display.shown_page === view.source_page && display.visible === true && display.clipping === false).length === 1),
  'Expected two visible, unclipped drawing views linked to the projection pages');
  check(section.areas > 0, 'The axial section has no hatch area');
  const hatch=checkBushingHatch(section.area_geometry_candidate,diameter,1);
  for (const value of [diameter, outer]) {
    check(circles(end, value).length === 1, `Expected a unique Ø${value} end-view circle`);
  }
  for (const y of [-outer / 2, -diameter / 2, diameter / 2, outer / 2]) {
    check(axialLines(section, y).length > 0, `The section is missing its ${length} mm contour at y=${y}`);
  }
  if (staleDiameter !== undefined) {
    check(circles(end, staleDiameter).length === 0 && axialLines(section, -staleDiameter / 2).length === 0 &&
      axialLines(section, staleDiameter / 2).length === 0, 'The old bore contours survived regeneration');
  }
  return {end, section, hatch};
}

function checkDimensions(evidence, views, diameter) {
  check(evidence.dimensions?.length === 3, 'Expected exactly three existing dimensions');
  for (const [view, nativeType, expected] of [
    [views.end, 'CircularDimension', diameter],
    [views.end, 'CircularDimension', outer],
    [views.section, 'LinearDimension', length]
  ]) {
    const matches = evidence.dimensions.filter(dimension =>
      dimension.page === view.source_page && dimension.native_type === nativeType && near(dimension.value, expected));
    check(matches.length === 1 && matches[0].linked_to_view_outline === true && matches[0].linked_outline_count === 1,
      `${view.role} has no unique linked ${nativeType} with value ${expected}`);
    if (nativeType === 'CircularDimension') {
      check(matches[0].circular_type === 'Diametral' && matches[0].prefix_symbol === 'Diameter',
        `The end-view dimension ${expected} lost its native diameter designation`);
    }
  }
}

function checkSameProjection(before, after) {
  check(before.outlines === after.outlines && before.areas === after.areas,
    `Reopening changed outline or hatch counts for ${before.role}`);
  const remaining = [...after.contours];
  for (const contour of before.contours) {
    const index = remaining.findIndex(candidate => candidate.geometry_type === contour.geometry_type &&
      candidate.service === contour.service && sameVector(candidate.bounds, contour.bounds));
    check(index >= 0, `Reopening changed a ${before.role} contour`);
    remaining.splice(index, 1);
  }
}

async function fileEvidence(file) {
  const data = await readFile(file);
  check(data.length > 0, `The saved GRB is empty: ${file}`);
  return {file, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex')};
}

async function pdfEvidence(file) {
  return {...await fileEvidence(file),...await measureDrawingPdfPage(file,'A3')};
}

async function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(`${usage}\nBoth PID arguments must be equal: reopening retains the same CAD lifetime and session for document ownership.\nSet TFLEX_TEST_FRAME_PATH to an A3 GRB; optionally set TFLEX_EXPECTED_BRIDGE_SHA256. Requires pdfinfo.\nPDF print appearance and normative compliance require independent review.`);
    return;
  }
  const [buildPidText, reopenPidText, outputDirectory, ...extra] = args;
  const expectedBridgeSha256 = process.env.TFLEX_EXPECTED_BRIDGE_SHA256;
  if (expectedBridgeSha256 !== undefined) check(/^[0-9a-fA-F]{64}$/.test(expectedBridgeSha256), 'TFLEX_EXPECTED_BRIDGE_SHA256 must be a SHA-256 hex digest');
  const buildPid = Number(buildPidText);
  const reopenPid = Number(reopenPidText);
  check(Number.isInteger(buildPid) && buildPid > 0 && Number.isInteger(reopenPid) && reopenPid > 0 &&
    outputDirectory && extra.length === 0, usage);
  check(buildPid === reopenPid, 'build-pid and reopen-pid must match to retain document ownership in the same CAD session');
  check(process.env.TFLEX_TEST_FRAME_PATH, 'Set TFLEX_TEST_FRAME_PATH to the standard A3 GRB frame');
  const frame = path.resolve(process.env.TFLEX_TEST_FRAME_PATH);
  check(path.extname(frame).toLowerCase() === '.grb' && (await stat(frame)).isFile(), 'Expected an existing A3 GRB frame');
  await checkDrawingPdfInspector();
  const hideMass = process.env.TFLEX_TEST_HIDE_MASS === '1';
  const boreDimensionOffset = Number(process.env.TFLEX_TEST_BORE_DIMENSION_OFFSET ?? '10');
  check(Number.isFinite(boreDimensionOffset) && boreDimensionOffset > 0, 'Expected a positive bore dimension offset in mm');
  const frameFields = {designation: 'УЧ.002', title: 'Втулка учебная', scale: '1:1', format: 'A3', sheet_number: 1, sheet_count: 1};
  if (hideMass) frameFields.suppress_auto_mass = true;

  const runId = randomUUID();
  const directory = path.resolve(outputDirectory, `bushing-bore-update-${runId}`);
  await mkdir(path.dirname(directory), {recursive: true});
  await mkdir(directory);
  const journal = path.join(directory, 'journal.jsonl');
  const journalFile = await open(journal, 'ax');
  const baselineFile = path.join(directory, 'baseline-20.grb');
  const finalFile = path.join(directory, 'updated-24.grb');
  const reopenedFile = path.join(directory, 'reopened-24.grb');
  const pdf = Object.fromEntries(['baseline', 'updated', 'reopened'].map(phase => [phase, path.join(directory, `${phase}.pdf`)]));
  const png = Object.fromEntries(['baseline', 'updated', 'reopened'].map(phase => [phase, path.join(directory, `${phase}.png`)]));
  const client = new McpClient(server, {env: {TFLEX_RESEARCH_MODE: '1'}});
  let context, instance, activeMutation;

  async function record(entry) {
    await journalFile.appendFile(JSON.stringify({at: new Date().toISOString(), ...entry}) + '\n');
    await journalFile.sync();
  }

  async function call(tool, args = {}) {
    const result = await client.tool(tool, args);
    await record({tool, args, result});
    check(result.status === 'succeeded', `${tool}: ${result.status}`);
    return result;
  }

  async function connect(identity, canResize) {
    const result = await client.tool('tflex_connect', {process_id: identity.pid});
    await record({tool: 'tflex_connect', pid: identity.pid, instance_id: result.instance_id, versions: result.versions,
      drawing_annotations_version: result.drawing_annotations_version, documents: result.documents});
    check(result.status === 'succeeded' && result.pid === identity.pid && result.instance_id === identity.instance_id,
      `CAD lifetime differs from discovery for PID ${identity.pid}`);
    instance = result.instance_id;
    if (expectedBridgeSha256 !== undefined) check(typeof result.versions?.bridge_sha256 === 'string' &&
      result.versions.bridge_sha256.toLowerCase() === expectedBridgeSha256.toLowerCase(),
    `Installed bridge hash differs from TFLEX_EXPECTED_BRIDGE_SHA256 for PID ${identity.pid}`);
    check(Array.isArray(result.documents) && result.documents.length === 0,
      `Dedicated CAD PID ${identity.pid} must have no open documents at connection`);
    check(result.drawing_annotations_version >= 17 && result.drawing_end_diameter_candidate === true,
      'The installed bridge does not support the required drawing annotations');
    check(result.drawing_area_geometry_candidate === true, 'The installed bridge does not provide hatch contour diagnostics');
    if (canResize) check(result.test_resize_through_bore_candidate === true, 'The build CAD bridge cannot resize the test bore');
  }

  async function run(id, args = {}) {
    const request = {id, args, operation_id: randomUUID()};
    if (context?.document) {
      request.document_id = context.document.document_id;
      request.expected_revision = context.document.revision;
    }
    await record({phase: 'intent', instance_id: instance, request});
    activeMutation = request;
    const reply = await client.request('tools/call', {name: 'tflex_run', arguments: request});
    const result = payload(reply);
    await record({phase: 'result', instance_id: instance, request, result, is_error: Boolean(reply.isError)});
    check(result?.operation_id === request.operation_id && (!result.instance_id || result.instance_id === instance) &&
      !['running', 'outcome_unknown'].includes(result.status), `${id}: outcome unconfirmed for ${request.operation_id}`);
    activeMutation = null;
    check(!reply.isError && result.status === 'succeeded', `${id}: ${result.status} ${result.error_code ?? result.error?.message ?? ''}`);
    check(result.context?.instance_id === instance &&
      (id === 'close_test_document' ? result.context.document === null : result.context.document?.document_id) &&
      (!request.document_id || id === 'close_test_document' || result.context.document.document_id === request.document_id),
    `${id}: unexpected pinned document`);
    context = result.context;
    return result;
  }

  function checkSnapshot(snapshot) {
    check(snapshot?.instance_id === instance && snapshot.document?.document_id === context.document.document_id &&
      snapshot.document.revision === context.document.revision, 'The pinned document changed during inspection');
  }

  async function inspectBushing(diameter) {
    const {measurement, context: snapshot} = await call('tflex_measure');
    checkSnapshot(snapshot);
    check(measurement.valid && measurement.body_count === 1 && near(measurement.volume_mm3, volume(diameter)) &&
      sameVector(measurement.size_mm, [outer, outer, length]) &&
      sameVector(measurement.min_mm, [-20, -20, -10]) && sameVector(measurement.max_mm, [20, 20, 10]),
    `Expected a single healthy Ø${outer} × ${length} bushing with Ø${diameter} bore and volume ${volume(diameter)}`);
    const top = snapshot.operations.filter(operation => operation.top_level);
    const cutters = snapshot.operations.filter(operation =>
      !operation.top_level && operation.type === 'Cylinder' && operation.name === `${boreName}_tool`);
    check(top.length === 1 && top[0].name === boreName && top[0].type === 'BooleanOperation' && cutters.length === 1,
      'The bushing has no unique top-level Boolean and dependent cutter');
    const radius = diameter / 2;
    const faces = await call('tflex_list_faces', {target_ref: top[0].ref, surface_type: 'CylinderSurface',
      bounds: {min_mm: [-radius, -radius, -length / 2], max_mm: [radius, radius, length / 2], tolerance_mm: tolerance}});
    check(faces.matched_count === 1, `Expected the Ø${diameter} bore wall to span both end planes`);
    return {target_ref: top[0].ref, tool_ref: cutters[0].ref, volume_mm3: measurement.volume_mm3};
  }

  async function checkFrame() {
    const {frames, context: snapshot} = await call('tflex_drawing_frame_info', {page_name: sheet});
    checkSnapshot(snapshot);
    check(frames?.length === 1, 'Expected one A3 title block');
    const variables = new Map(frames[0].variables.map(variable => [variable.name, variable]));
    for (const [name, expected] of Object.entries({$oboznach: frameFields.designation, $naimen1: frameFields.title,
      $maschtab: frameFields.scale, $format: frameFields.format, $list: '1', $listov: '1'})) {
      check(variables.get(name)?.text === expected, `The frame field ${name} differs from ${expected}`);
    }
    if (hideMass) check(variables.get('$massa')?.text === '' && variables.get('$mass_auto')?.text === '0' &&
      variables.get('massa_autovis')?.number === -10, 'The automatic mass is visible');
  }

  async function checkDrawing(diameter, staleDiameter) {
    const {drawing_evidence: evidence} = await run('regenerate_flange_drawing');
    check(evidence?.regenerated === true, 'Native regeneration did not report completion');
    const views = checkViews(evidence, diameter, staleDiameter);
    checkDimensions(evidence, views, diameter);
    await checkFrame();
    return views;
  }

  async function exportPng(file) {
    await call('tflex_export_drawing_png', {page_name: sheet, path: file});
    check((await stat(file)).size > 0, `The drawing image is empty: ${file}`);
  }

  async function exportPdf(file) {
    await call('tflex_export_drawing_pdf', {page_name: sheet, path: file});
    return pdfEvidence(file);
  }

  try {
    await record({runId, buildPid, reopenPid, frame, hideMass, directory});
    await client.initialize();
    const {instances} = await call('tflex_discover_instances');
    const build = instances.find(item => item.pid === buildPid && item.reachable);
    const expectedInstance=process.env.TFLEX_EXPECTED_INSTANCE_ID;
    if(expectedInstance)check(build?.instance_id===expectedInstance,'Expected CAD lifetime differs from discovery');
    check(build?.instance_id, 'The dedicated CAD lifetime must be reachable');

    await connect(build, true);
    await run('create_document');
    await run('activate_test_document');
    check(context.document.active === true, 'The owned test document is not active');
    const stock = await run('create_cylinder', {diameter_mm: outer, height_mm: length, axis: 'Z', center_mm: [0, 0, 0],
      expected: {body_count: 1, size_mm: [outer, outer, length], volume_mm3: volume(0)}});
    await run('hole', {name: boreName, target_ref: stock.created_ref, diameter_mm: original, axis: 'Z', mode: 'through',
      expected: {body_count: 1, size_mm: [outer, outer, length], volume_mm3: volume(original)}});
    await inspectBushing(original);

    const created = await run('create_flange_drawing', {section_kind: 'simple',
      section_label: {text: 'А-А', x_mm: -5, y_mm: 50}, frame_template_path: frame, frame_fields: frameFields});
    const initial = checkViews(created.drawing_evidence, original);
    check(axialLines(initial.section, outer / 2).length === 1, 'The section length selector is ambiguous');
    for (const [diameter, angle] of [[original, 45], [outer, 135]]) {
      await run('add_end_diameter_dimension', {end_diameter: {diameter_mm: diameter, center_x_mm: 0, center_y_mm: 0,
        angle_deg: angle, offset_mm: diameter === original ? boreDimensionOffset : 10}});
    }
    await run('add_section_linear_dimension', {section_linear: {mid_x_mm: 0, mid_y_mm: outer / 2,
      length_mm: length, offset_mm: -10}});
    const before = await checkDrawing(original);
    await run('save_document', {path: baselineFile});
    const baseline = await fileEvidence(baselineFile);
    await record({phase: 'baseline_saved', ...baseline});
    await exportPng(png.baseline);
    const baselinePdf = await exportPdf(pdf.baseline);

    const {target_ref, tool_ref, volume_mm3: originalVolume} = await inspectBushing(original);
    const resized = await run('test_resize_through_bore', {target_ref, tool_ref, diameter_mm: updated,
      expected: {body_count: 1, size_mm: [outer, outer, length], volume_mm3: volume(updated),
        volume_delta_mm3: volume(updated) - volume(original)}});
    check(resized.created_ref?.id === target_ref.id && resized.created_ref.document_id === target_ref.document_id &&
      ['before_commit', 'after_commit'].every(phase => near(resized.test_bore_evidence?.[phase]?.volume_mm3, volume(updated))),
    'The bridge did not confirm the same Boolean and expected volume before and after commit');
    const afterResize = await inspectBushing(updated);
    check(afterResize.target_ref.id === target_ref.id && afterResize.tool_ref.id === tool_ref.id,
      'Resizing replaced the Boolean or its cylinder');
    const after = await checkDrawing(updated, original);
    for (const role of ['end', 'section']) {
      check(before[role].outlines === after[role].outlines && before[role].areas === after[role].areas,
        `Resizing changed the ${role} outline or hatch counts`);
    }
    await exportPng(png.updated);
    const updatedPdf = await exportPdf(pdf.updated);
    await run('save_document', {path: finalFile});
    const saved = await fileEvidence(finalFile);
    check(saved.sha256 !== baseline.sha256 && (await fileEvidence(baselineFile)).sha256 === baseline.sha256,
      'The baseline did not survive as a separate saved file');
    await record({phase: 'updated_saved', ...saved});
    await run('close_test_document');
    context = null;

    await run('open_document', {path: finalFile});
    await run('activate_test_document');
    check(context.document.active === true, 'The reopened owned test document is not active');
    check((await fileEvidence(finalFile)).sha256 === saved.sha256, 'Reopened file differs from the saved artifact');
    await inspectBushing(updated);
    const reopened = await checkDrawing(updated, original);
    for (const role of ['end', 'section']) checkSameProjection(after[role], reopened[role]);
    const finalMeasurement = await inspectBushing(updated);
    await exportPng(png.reopened);
    const reopenedPdf = await exportPdf(pdf.reopened);
    check((await fileEvidence(finalFile)).sha256 === saved.sha256, 'Reopening changed the saved GRB');
    await run('save_document', {path: reopenedFile});
    const reopenedSaved = await fileEvidence(reopenedFile);
    await record({phase: 'reopened_saved', ...reopenedSaved});
    await run('close_test_document');

    const summary = {status: 'native_checks_passed', baseline, updated: saved, reopened: reopenedSaved,
      png, pdf: {baseline: baselinePdf, updated: updatedPdf, reopened: reopenedPdf}, journal,
      buildInstanceId: build.instance_id, reopenedInstanceId: instance,
      volume_mm3: {before: originalVolume, after: afterResize.volume_mm3, reopened: finalMeasurement.volume_mm3},
      dimensions_mm: {bore: [original, updated, updated], outer, length},
      section_hatch_areas: {before: before.section.areas, after: after.section.areas, reopened: reopened.section.areas},
      hatch_geometry: {before: before.hatch, after: after.hatch, reopened: reopened.hatch},
      visual_hatch_review: 'pending', print_scale_review: 'not_verified', normative_compliance: 'not_verified',
      acceptance: 'draft: independent print-scale and normative review required'};
    await record({phase: 'summary', ...summary});
    console.log(JSON.stringify(summary, null, 2));
  } catch (error) {
    await record({phase: 'stopped', instance_id: instance, error: error.message, unresolved_request: activeMutation ?? null});
    throw new Error(`${error.message}; journal: ${journal}`);
  } finally {
    try {
      if (instance && !activeMutation) await client.tool('tflex_disconnect');
    } finally {
      client.close();
      await journalFile.close();
    }
  }
}

main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
