import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpClient, payload } from '../tests/mcp-client.mjs';

const sheet = 'ПС 28.00.009 — Торцевой вид и разрез';
const boreName = 'Учебная втулка — сквозное отверстие Ø20';
const stockVolume = Math.PI * 20 ** 2 * 20;
const bushingVolume = Math.PI * (20 ** 2 - 10 ** 2) * 20;
const tolerance = 0.001;
const drawingBoundPadding = 0.6;
const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
const near = (actual, expected, limit = tolerance) =>
  Number.isFinite(actual) && Math.abs(actual - expected) <= limit;
const sameVector = (actual, expected) =>
  Array.isArray(actual) && actual.length === expected.length && actual.every((value, index) => near(value, expected[index]));

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function drawingViews(evidence) {
  const views = evidence?.views;
  check(views?.length === 2, 'Expected two native drawing projections');
  const end = views.find(view => view.role === 'end_view');
  const section = views.find(view => view.role === 'section');
  check(end?.native_type === 'SimpleDrawingProjection' && section?.native_type === 'ProjectionWithSection',
    'The native end view or section is missing');
  for (const view of views) {
    check(view.source_page && view.outlines > 0 && view.outlines === view.contours?.length &&
      view.contours.every(contour => contour.bounds?.length === 4 && contour.bounds.every(Number.isFinite)),
    `Incomplete projection evidence for ${view.role}`);
  }
  check(section.areas > 0, 'The native section has no projection hatch area');
  const rendered=evidence.drawing_views;
  check(rendered?.length===2 && views.every(view=>rendered.filter(display=>display.shown_page===view.source_page&&display.visible===true&&display.clipping===false).length===1),
    'Visible drawing-view associations are not confirmed');
  for (const diameter of [20, 40]) {
    check(circleContours(end, diameter).length > 0, `The end view has no Ø${diameter} circle`);
  }
  for (const ordinate of [-20, -10, 10, 20]) {
    check(axialLines(section, ordinate, 20).length > 0,
      `The section has no 20 mm axial contour at y=${ordinate}`);
  }
  return { end, section };
}

// Projection bounds include the rendered line width. The bridge independently
// validates each selector using the unpadded native geometry.
function spans(bounds, axis, midpoint, length) {
  const low = bounds[axis];
  const high = bounds[axis + 2];
  return near((low + high) / 2, midpoint) &&
    high - low >= length - tolerance && high - low <= length + drawingBoundPadding;
}

function circleContours(view, diameter) {
  return view.contours.filter(({ geometry_type, service, bounds }) =>
    geometry_type === 'Circle' && !service && spans(bounds, 0, 0, diameter) && spans(bounds, 1, 0, diameter));
}

function axialLines(view, y, length) {
  return view.contours.filter(({ geometry_type, service, bounds }) =>
    geometry_type === 'Line' && !service && spans(bounds, 0, 0, length) && spans(bounds, 1, y, 0));
}

function checkSameContours(before, after) {
  check(before.areas === after.areas && before.outlines === after.outlines,
    `The projection counts changed after reopening: ${before.role}`);
  const unmatched = [...after.contours];
  for (const contour of before.contours) {
    const index = unmatched.findIndex(candidate =>
      contour.geometry_type === candidate.geometry_type && contour.service === candidate.service &&
      sameVector(candidate.bounds, contour.bounds));
    check(index >= 0, `A contour changed after reopening: ${before.role}`);
    unmatched.splice(index, 1);
  }
}

function dimensionsInView(evidence, view, nativeType) {
  return evidence.dimensions.filter(dimension =>
    dimension.native_type === nativeType && dimension.page === view.source_page);
}

function dimensionConfirmed(evidence, view, nativeType, expected) {
  const matches = dimensionsInView(evidence, view, nativeType).filter(dimension=>near(dimension.value,expected));
  return matches.length === 1 &&
    (nativeType!=='CircularDimension'||matches[0].circular_type==='Diametral'&&matches[0].prefix_symbol==='Diameter') &&
    matches[0].linked_to_view_outline === true && matches[0].linked_outline_count === 1;
}

async function main([buildPidText, reopenPidText, outputDirectory, ...extra]) {
  const buildPid = Number(buildPidText);
  const reopenPid = Number(reopenPidText);
  check(Number.isInteger(buildPid) && buildPid > 0 && Number.isInteger(reopenPid) &&
    reopenPid > 0 && buildPid !== reopenPid && outputDirectory && extra.length === 0,
  'Usage: node scripts/probe-bushing-section.mjs <build-pid> <reopen-pid> <output-directory>');

  const runId = randomUUID();
  const output = path.resolve(outputDirectory, `bushing-section-${runId}`);
  await mkdir(path.dirname(output), { recursive: true });
  await mkdir(output);
  const journal = path.join(output, 'journal.jsonl');
  const baseline = path.join(output, 'bushing-views.grb');
  const file = path.join(output, 'bushing.grb');
  const createdPng = path.join(output, 'created.png');
  const reopenedPng = path.join(output, 'reopened.png');
  const record = entry => appendFile(journal, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n');
  const client = new McpClient(server, { env: { TFLEX_RESEARCH_MODE: '1' } });
  let context, instance, activeMutation;

  async function call(tool, args = {}) {
    const result = await client.tool(tool, args);
    await record({ tool, args, result });
    check(result.status === 'succeeded', `${tool}: ${result.status}`);
    return result;
  }

  async function connect(identity) {
    const result = await client.tool('tflex_connect', { process_id: identity.pid });
    await record({
      tool: 'tflex_connect', pid: identity.pid, instance_id: result.instance_id,
      versions: result.versions, drawing_annotations_version: result.drawing_annotations_version,
      documents: result.documents, status: result.status
    });
    check(result.status === 'succeeded' && result.pid === identity.pid && result.instance_id === identity.instance_id,
      `The connected CAD lifetime differs from discovery for PID ${identity.pid}`);
    check(result.drawing_annotations_version >= 17 && result.drawing_end_diameter_candidate === true,
      'The installed bridge does not support the drawing probe');
    instance = result.instance_id;
  }

  async function run(id, args = {}, { optionalDimension = false } = {}) {
    const request = { id, args, operation_id: randomUUID() };
    if (context?.document) {
      request.document_id = context.document.document_id;
      request.expected_revision = context.document.revision;
    }
    await record({ phase: 'intent', instance_id: instance, request });
    activeMutation = request;
    const reply = await client.request('tools/call', { name: 'tflex_run', arguments: request });
    const result = payload(reply);
    await record({ phase: 'result', instance_id: instance, request, result, is_error: Boolean(reply.isError) });
    if (result?.operation_id !== request.operation_id || result.instance_id && result.instance_id !== instance ||
      ['running', 'outcome_unknown'].includes(result.status)) {
      throw new Error(`${id}: outcome unconfirmed for ${request.operation_id}; reconcile this UUID`);
    }
    activeMutation = null;
    if (optionalDimension && result.status === 'failed' &&
      (result.cad_entered === false || result.rollback_proof?.verified === true)) {
      context = await call('tflex_get_context');
      return null;
    }
    check(!reply.isError && result.status === 'succeeded', `${id}: ${result.status} ${result.error_code || ''}`);
    check(result.context?.instance_id === instance &&
      (id === 'close_test_document' ? result.context.document === null : result.context.document?.document_id) &&
      (!request.document_id || id === 'close_test_document' || result.context.document.document_id === request.document_id),
    `${id}: unexpected pinned document`);
    context = result.context;
    return result;
  }

  async function inspectBushing() {
    const { measurement, context: measuredContext } = await call('tflex_measure');
    check(measuredContext.document.document_id === context.document.document_id &&
      measuredContext.document.revision === context.document.revision, 'The pinned document changed while measuring');
    check(measurement.valid && measurement.body_count === 1 && near(measurement.volume_mm3, bushingVolume) &&
      sameVector(measurement.size_mm, [40, 40, 20]) && sameVector(measurement.min_mm, [-20, -20, -10]) &&
      sameVector(measurement.max_mm, [20, 20, 10]), 'The bushing body, volume or world bounds differ');
    const top = measuredContext.operations.filter(operation => operation.top_level);
    check(top.length === 1 && top[0].name === boreName && top[0].type === 'BooleanOperation',
      'The through-hole Boolean is not the sole top-level operation');
    const bore = await call('tflex_list_faces', {
      target_ref: top[0].ref,
      surface_type: 'CylinderSurface',
      bounds: { min_mm: [-10, -10, -10], max_mm: [10, 10, 10], tolerance_mm: tolerance }
    });
    check(bore.matched_count === 1, 'Expected a unique Ø20 cylindrical bore face spanning both end planes');
  }

  async function tryDimension(id, args, candidates) {
    if (candidates.length !== 1) {
      return { creation: 'selector_not_unique', candidates: candidates.length, reopened: 'not_tested' };
    }
    const result = await run(id, args, { optionalDimension: true });
    return { creation: result ? 'created' : 'rejected_without_committed_change', reopened: 'not_tested' };
  }

  async function checkHiddenAutoMass() {
    if (process.env.TFLEX_TEST_HIDE_MASS !== '1') return;
    const info = await call('tflex_drawing_frame_info', {page_name: sheet});
    check(info.frames?.length === 1, 'Expected one title block');
    const vars=info.frames[0].variables;
    const value=name=>vars.find(variable=>variable.name===name);
    check(value('$massa')?.text==='' && value('$mass_auto')?.text==='0' && value('massa_autovis')?.number===-10,
      'The unknown automatic mass is not confirmed hidden');
  }

  try {
    await record({ runId, buildPid, reopenPid, output });
    await client.initialize();
    const { instances } = await call('tflex_discover_instances');
    const build = instances.find(item => item.pid === buildPid && item.reachable);
    const reopen = instances.find(item => item.pid === reopenPid && item.reachable);
    check(build?.instance_id && reopen?.instance_id && build.instance_id !== reopen.instance_id,
      'Both dedicated CAD lifetimes must be reachable');
    await connect(build);
    await run('create_document');
    await run('activate_test_document');
    check(context.document.active, 'The owned test document is not active');
    const stock = await run('create_cylinder', {
      diameter_mm: 40, height_mm: 20, axis: 'Z', center_mm: [0, 0, 0],
      expected: { body_count: 1, size_mm: [40, 40, 20], volume_mm3: stockVolume }
    });
    await run('hole', {
      name: boreName, target_ref: stock.created_ref, diameter_mm: 20, axis: 'Z', mode: 'through',
      expected: { body_count: 1, size_mm: [40, 40, 20], volume_mm3: bushingVolume }
    });
    await inspectBushing();
    // The label is an independent text object, not an automatically linked section name.
    const drawingArgs = { section_kind: 'simple', section_label: {text:'А-А', x_mm:-5, y_mm:50} };
    if (process.env.TFLEX_TEST_FRAME_PATH) Object.assign(drawingArgs, {
      frame_template_path: path.resolve(process.env.TFLEX_TEST_FRAME_PATH),
      frame_fields: {designation:'УЧ.002',title:'Втулка учебная',scale:'1:1',format:'A3',sheet_number:1,sheet_count:1,
        ...(process.env.TFLEX_TEST_HIDE_MASS==='1'?{suppress_auto_mass:true}:{})}
    });
    const created = await run('create_flange_drawing', drawingArgs);
    const initial = drawingViews(created.drawing_evidence);
    await run('save_document', { path: baseline });

    const diameter = await tryDimension('add_end_diameter_dimension', {
      end_diameter: { diameter_mm: 20, center_x_mm: 0, center_y_mm: 0, angle_deg: 45, offset_mm: 10 }
    }, circleContours(initial.end, 20));
    const outerDiameter = await tryDimension('add_end_diameter_dimension', {
      end_diameter: { diameter_mm: 40, center_x_mm: 0, center_y_mm: 0, angle_deg: 135, offset_mm: 10 }
    }, circleContours(initial.end, 40));
    const length = await tryDimension('add_section_linear_dimension', {
      section_linear: { mid_x_mm: 0, mid_y_mm: 20, length_mm: 20, offset_mm: -10 }
    }, axialLines(initial.section, 20, 20));

    const before = (await run('regenerate_flange_drawing')).drawing_evidence;
    await checkHiddenAutoMass();
    const beforeViews = drawingViews(before);
    for (const [key, outcome, nativeType, expected] of [
      ['end', diameter, 'CircularDimension', 20], ['end', outerDiameter, 'CircularDimension', 40], ['section', length, 'LinearDimension', 20]
    ]) {
      checkSameContours(initial[key], beforeViews[key]);
      if (outcome.creation === 'created') {
        outcome.creation = dimensionConfirmed(before, beforeViews[key], nativeType, expected) ? 'confirmed' : 'unconfirmed';
      }
    }
    await call('tflex_export_drawing_png', { page_name: sheet, path: createdPng });
    await run('save_document', { path: file });
    const fileSize = (await stat(file)).size;
    check(fileSize > 0, 'The saved GRB is empty');
    await record({ phase: 'saved', file, bytes: fileSize, dimensions: { diameter, outerDiameter, length } });
    await run('close_test_document');
    await call('tflex_disconnect');
    context = null;

    await connect(reopen);
    await run('open_document', { path: file });
    const after = (await run('regenerate_flange_drawing')).drawing_evidence;
    await checkHiddenAutoMass();
    check(after.regenerated === true, 'Native regeneration after reopening did not report completion');
    const afterViews = drawingViews(after);
    await inspectBushing();
    for (const [key, outcome, nativeType, expected] of [
      ['end', diameter, 'CircularDimension', 20], ['end', outerDiameter, 'CircularDimension', 40], ['section', length, 'LinearDimension', 20]
    ]) {
      checkSameContours(beforeViews[key], afterViews[key]);
      if (outcome.creation === 'confirmed' || outcome.creation === 'unconfirmed') {
        outcome.reopened = dimensionConfirmed(after, afterViews[key], nativeType, expected) ? 'confirmed' : 'unconfirmed';
      }
    }
    await call('tflex_export_drawing_png', { page_name: sheet, path: reopenedPng });

    const dimensionsConfirmed = [diameter, outerDiameter, length].every(item =>
      item.creation === 'confirmed' && item.reopened === 'confirmed');
    const summary = {
      status: dimensionsConfirmed ? 'native_checks_passed' : 'section_checks_passed_dimensions_incomplete',
      file, baseline, journal, createdPng, reopenedPng,
      views: { endOutlines: afterViews.end.outlines, sectionOutlines: afterViews.section.outlines, sectionAreas: afterViews.section.areas },
      dimensions: { diameter, outerDiameter, length },
      visualCheck: 'pending',
      reopenedInstanceId: instance
    };
    await record({ phase: 'summary', ...summary });
    console.log(JSON.stringify(summary, null, 2));
    if (!dimensionsConfirmed) process.exitCode = 2;
  } catch (error) {
    await record({ phase: 'stopped', error: error.message, unresolved_request: activeMutation ?? null });
    throw new Error(`${error.message}; journal: ${journal}`);
  } finally {
    try { await client.tool('tflex_disconnect'); } catch { /* The process and documents remain available for inspection. */ }
    client.close();
  }
}

main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
