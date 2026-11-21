import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpClient, payload } from '../tests/mcp-client.mjs';
import { checkBushingHatch } from './bushing-hatch-oracle.mjs';
import {checkDrawingPdfInspector,measureDrawingPdfPage} from './drawing-pdf-page.mjs';

const usage = 'Usage: node scripts/probe-square-plate-section.mjs <build-pid> <reopen-pid> <output-directory> <A3-frame.grb> [--try-width] [--try-end-width] [--resize-bore]';
const plan = {
  body: 'Centered 40 × 40 × 20 mm block with a centered Ø20 through bore along world Z',
  end_view: 'BottomProjection along Z; four 40 mm edges and a centered Ø20 circle',
  section: 'Straight vertical cutting trace through the bore; the section local X is the 20 mm thickness, and local Y is the 40 mm width',
  hatch: 'Exactly two 20 × 10 mm rectangular contours in section coordinates, at y=-20…-10 and y=10…20, at scale 1:1',
  dimensions: 'Native linked Ø20 on the end view and thickness 20 on the section. --try-width adds section width 40; --try-end-width adds the independent end-view width 40.',
  sheet: 'A3 landscape, 420 × 297 mm, first-sheet title block, scale 1:1, automatic mass hidden',
  persistence: 'Save the dimensioned baseline before testing width 40. Save and close the result; the default mode independently reopens in a second CAD lifetime, while --resize-bore reopens within the same owned session.',
  bridge_hash: 'When TFLEX_EXPECTED_BRIDGE_SHA256 is set, each connected CAD process must report this exact SHA-256 digest.',
  resize: '--resize-bore requires equal build and reopen PIDs and keeps one CAD session for owned-document reopening after the Ø20 to Ø24 change. Without it, the PIDs must differ.',
  unknowns: [
    'The second independent 40 mm dimension on the end view is experimental and is only attempted with --try-end-width.',
    'Section endpoint ordering is determined by CAD. A width selector may be rejected even when both source outlines are unique. An unproven 2D rollback stops the run.',
    'The A–A label is explicit text. Readability, placement, drawing conventions, and frame/annotation collisions require visual review of the PDF and PNG.',
  ],
};

const sheet = 'ПС 28.00.009 — Торцевой вид и разрез';
const boreName = 'Учебная плита — сквозное отверстие Ø20';
const frameFields = {designation: 'УЧ.003', title: 'Плита учебная', scale: '1:1', format: 'A3',
  sheet_number: 1, sheet_count: 1, suppress_auto_mass: true};
const size = [40, 40, 20];
const plateVolume = diameter => 40 * 40 * 20 - Math.PI * (diameter / 2) ** 2 * 20;
const volume = plateVolume(20);
const tolerance = 0.001;
const linePadding = 0.6;
const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function near(actual, expected, limit = tolerance) {
  return Number.isFinite(actual) && Math.abs(actual - expected) <= limit;
}

function sameVector(actual, expected) {
  return Array.isArray(actual) && actual.length === expected.length &&
    actual.every((value, index) => near(value, expected[index]));
}

function spans(bounds, axis, midpoint, length) {
  const low = bounds[axis];
  const high = bounds[axis + 2];
  return near((low + high) / 2, midpoint) &&
    high - low >= length - tolerance && high - low <= length + linePadding;
}

function matchingContours(view, type, x, y, width, height) {
  return view.contours.filter(contour => contour.geometry_type === type && !contour.service &&
    spans(contour.bounds, 0, x, width) && spans(contour.bounds, 1, y, height));
}

function checkViews(evidence, diameter = 20, staleDiameter) {
  const views = evidence?.views;
  check(views?.length === 2, 'Expected two native drawing projections');
  const end = views.find(view => view.role === 'end_view');
  const section = views.find(view => view.role === 'section');
  check(end?.native_type === 'SimpleDrawingProjection' && section?.native_type === 'ProjectionWithSection',
    'Missing native end view or section');
  for (const view of views) {
    check(view.source_page && view.outlines === view.contours?.length && view.outlines > 0 &&
      view.contours.every(contour => contour.bounds?.length === 4 && contour.bounds.every(Number.isFinite)),
    `Missing projection evidence for ${view.role}`);
    check(evidence.drawing_views?.filter(display => display.page === sheet && display.shown_page === view.source_page &&
      display.visible === true && display.clipping === false).length === 1,
    `Missing visible drawing view for ${view.role}`);
  }
  check(evidence.drawing_views.length === 2, 'Expected exactly two displayed drawing views');
  check(matchingContours(end, 'Circle', 0, 0, diameter, diameter).length === 1, `Expected one centered Ø${diameter} projected circle`);
  if (staleDiameter !== undefined) check(matchingContours(end, 'Circle', 0, 0, staleDiameter, staleDiameter).length === 0, 'Old bore circle survived regeneration');
  for (const y of [-20, 20]) {
    check(matchingContours(end, 'Line', 0, y, 40, 0).length === 1, `Missing 40 mm end edge at y=${y}`);
  }
  for (const x of [-20, 20]) {
    check(matchingContours(end, 'Line', x, 0, 0, 40).length === 1, `Missing 40 mm end edge at x=${x}`);
  }
  for (const y of [-20, -diameter / 2, diameter / 2, 20]) {
    check(matchingContours(section, 'Line', 0, y, 20, 0).length === 1,
      `Missing unique 20 mm section edge at y=${y}`);
  }
  if (staleDiameter !== undefined) for (const y of [-staleDiameter / 2, staleDiameter / 2])
    check(matchingContours(section, 'Line', 0, y, 20, 0).length === 0, 'Old bore section edge survived regeneration');
  const hatch = checkBushingHatch(section.area_geometry_candidate, diameter, 1);
  check(hatch.area_count === section.areas && near(hatch.total_area_mm2, 20 * (40 - diameter), 0.1), 'Section hatch area disagrees with the geometric check');
  return {end, section, hatch};
}

function checkSameContours(before, after) {
  for (const role of ['end', 'section']) {
    const view = before[role];
    check(view.outlines === after[role].outlines && view.areas === after[role].areas,
      `Outline or hatch area count changed for ${role}`);
    const remaining = [...after[role].contours];
    for (const contour of view.contours) {
      const index = remaining.findIndex(candidate => candidate.geometry_type === contour.geometry_type &&
        candidate.service === contour.service && sameVector(candidate.bounds, contour.bounds));
      check(index >= 0, `A contour changed in ${role}`);
      remaining.splice(index, 1);
    }
  }
}

function checkDimensions(evidence, views, widthCreated, endWidthCreated, diameter = 20) {
  const expected = [
    {label: `Ø${diameter}`, view: views.end, type: 'CircularDimension', value: diameter, links: 1},
    {label: 'thickness 20', view: views.section, type: 'LinearDimension', value: 20, links: 1},
  ];
  if (widthCreated) expected.push({label: 'width 40', view: views.section, type: 'LinearDimension', value: 40, links: 2});
  if (endWidthCreated) expected.push({label: 'end width 40', view: views.end, type: 'LinearDimension', value: 40, links: 1});
  check(evidence.dimensions?.length === expected.length, 'Unexpected count of native dimensions');
  return Object.fromEntries(expected.map(({label, view, type, value, links}) => {
    const matches = evidence.dimensions.filter(dimension => dimension.page === view.source_page &&
      dimension.native_type === type && near(dimension.value, value));
    check(matches.length === 1 && matches[0].linked_to_view_outline === true && matches[0].linked_outline_count === links,
      `Missing unique linked dimension ${label}`);
    if (type === 'CircularDimension') {
      check(matches[0].circular_type === 'Diametral' && matches[0].prefix_symbol === 'Diameter', 'Missing native diameter symbol');
    }
    return [label, matches[0]];
  }));
}

async function fileEvidence(file) {
  const data = await readFile(file);
  check(data.length > 0, `Empty artifact: ${file}`);
  return {file, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex')};
}

async function pdfEvidence(file) {
  return {...await fileEvidence(file),...await measureDrawingPdfPage(file,'A3')};
}

async function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage);
    console.log(JSON.stringify(plan, null, 2));
    return;
  }
  const [buildPidText, reopenPidText, outputDirectory, frameArg, ...flags] = args;
  const tryWidth = flags.includes('--try-width'), tryEndWidth = flags.includes('--try-end-width');
  const resizeBore = flags.includes('--resize-bore');
  const expectedBridgeSha256 = process.env.TFLEX_EXPECTED_BRIDGE_SHA256;
  if (expectedBridgeSha256 !== undefined) check(/^[0-9a-fA-F]{64}$/.test(expectedBridgeSha256), 'TFLEX_EXPECTED_BRIDGE_SHA256 must be a SHA-256 hex digest');
  const buildPid = Number(buildPidText);
  const reopenPid = Number(reopenPidText);
  check(flags.every(flag=>['--try-width','--try-end-width','--resize-bore'].includes(flag))&&new Set(flags).size===flags.length && Number.isSafeInteger(buildPid) && buildPid > 0 && Number.isSafeInteger(reopenPid) &&
    reopenPid > 0 && (resizeBore ? buildPid === reopenPid : buildPid !== reopenPid) && outputDirectory && frameArg, usage);
  const frame = path.resolve(frameArg);
  check(path.extname(frame).toLowerCase() === '.grb' && (await stat(frame)).isFile(), 'Expected an installed A3 GRB frame');
  await checkDrawingPdfInspector();

  const runId = randomUUID();
  const directory = path.resolve(outputDirectory, `square-plate-section-${runId}`);
  await mkdir(path.dirname(directory), {recursive: true});
  await mkdir(directory);
  const file = path.join(directory, 'plate.grb');
  const baseline = path.join(directory, 'plate-baseline.grb');
  const reopenedFile = path.join(directory, 'plate-reopened.grb');
  const journal = path.join(directory, 'journal.jsonl');
  const summaryFile = path.join(directory, 'summary.json');
  const journalFile = await open(journal, 'ax');
  let client, context, instance, activeMutation;

  async function record(entry) {
    await journalFile.appendFile(`${JSON.stringify({at: new Date().toISOString(), ...entry})}\n`);
    await journalFile.sync();
  }

  async function summarize(summary) {
    const result = {runId, directory, journal, plan, ...summary};
    await record({phase: 'summary', ...result});
    await writeFile(summaryFile, `${JSON.stringify(result, null, 2)}\n`, {flag: 'wx'});
    console.log(JSON.stringify({...result, summaryFile}, null, 2));
  }

  async function call(tool, toolArgs = {}) {
    const response = await client.request('tools/call', {name: tool, arguments: toolArgs});
    const result = payload(response);
    const journalResult = tool === 'tflex_connect' && result ? {...result, session_id: undefined} : result;
    await record({tool, args: toolArgs, result: journalResult, is_error: Boolean(response.isError)});
    check(!response.isError && result?.status === 'succeeded', `${tool}: ${result?.status ?? 'no response'} ${result?.error?.message ?? ''}`);
    return result;
  }

  async function connect(identity, requireResize = false) {
    const result = await call('tflex_connect', {process_id: identity.pid});
    check(result.pid === identity.pid && result.instance_id === identity.instance_id,
      `CAD lifetime differs from discovery for PID ${identity.pid}`);
    instance = result.instance_id;
    if (expectedBridgeSha256 !== undefined) check(typeof result.versions?.bridge_sha256 === 'string' &&
      result.versions.bridge_sha256.toLowerCase() === expectedBridgeSha256.toLowerCase(),
    `Installed bridge hash differs from TFLEX_EXPECTED_BRIDGE_SHA256 for PID ${identity.pid}`);
    check(Array.isArray(result.documents) && result.documents.length === 0,
      `Dedicated CAD PID ${identity.pid} must have no open documents at connection`);
    check(result.drawing_annotations_version >= 17 && result.drawing_end_diameter_candidate === true &&
      result.drawing_area_geometry_candidate === true, 'Installed bridge lacks the required drawing and hatch diagnostics');
    if (requireResize) check(result.test_resize_plate_bore_candidate === true, 'Installed bridge lacks the plate bore resize candidate');
  }

  function checkSnapshot(snapshot) {
    check(snapshot?.instance_id === instance && snapshot.document?.document_id === context.document.document_id &&
      snapshot.document.revision === context.document.revision, 'Pinned document changed during inspection');
  }

  async function run(id, mutationArgs = {}) {
    const request = {id, args: mutationArgs, operation_id: randomUUID()};
    if (context?.document) {
      request.document_id = context.document.document_id;
      request.expected_revision = context.document.revision;
    }
    await record({phase: 'intent', instance_id: instance, request});
    activeMutation = request;
    const response = await client.request('tools/call', {name: 'tflex_run', arguments: request});
    const result = payload(response);
    await record({phase: 'result', instance_id: instance, request, result, is_error: Boolean(response.isError)});
    check(result?.operation_id === request.operation_id && (!result.instance_id || result.instance_id === instance) &&
      !['running', 'outcome_unknown'].includes(result.status), `${id}: unresolved outcome for ${request.operation_id}`);
    check(!response.isError && result.status === 'succeeded',
      `${id}: ${result.status} ${result.error_code ?? result.error?.message ?? ''}; operation ${request.operation_id}`);
    check(result.context?.instance_id === instance &&
      (id === 'close_test_document' ? result.context.document === null : result.context.document?.document_id) &&
      (!request.document_id || id === 'close_test_document' || result.context.document.document_id === request.document_id),
    `${id}: unexpected pinned document after ${request.operation_id}`);
    context = result.context;
    activeMutation = null;
    return result;
  }

  async function inspectPlate(diameter = 20) {
    const {measurement, context: snapshot} = await call('tflex_measure');
    checkSnapshot(snapshot);
    check(measurement.valid && measurement.body_count === 1 && near(measurement.volume_mm3, plateVolume(diameter)) &&
      sameVector(measurement.size_mm, size) && sameVector(measurement.min_mm, [-20, -20, -10]) &&
      sameVector(measurement.max_mm, [20, 20, 10]), 'The single plate solid, volume or world bounds differ');
    const top = snapshot.operations.filter(operation => operation.top_level);
    check(top.length === 1 && top[0].name === boreName && top[0].type === 'BooleanOperation',
      'Expected a single top-level through-hole Boolean');
    const cutters = snapshot.operations.filter(operation => !operation.top_level && operation.type === 'Cylinder' && operation.name === `${boreName}_tool`);
    check(cutters.length === 1, 'Expected one dependent bore cutter');
    const radius = diameter / 2;
    const {matched_count} = await call('tflex_list_faces', {target_ref: top[0].ref, surface_type: 'CylinderSurface',
      bounds: {min_mm: [-radius, -radius, -10], max_mm: [radius, radius, 10], tolerance_mm: tolerance}});
    check(matched_count === 1, `Expected one Ø${diameter} cylindrical bore wall spanning the two faces`);
    return {measurement, cylindrical_face_count: matched_count, target_ref: top[0].ref, tool_ref: cutters[0].ref};
  }

  async function checkFrame() {
    const {frames, context: snapshot} = await call('tflex_drawing_frame_info', {page_name: sheet});
    checkSnapshot(snapshot);
    check(frames?.length === 1 && frames[0].source_diagnostic?.visible === true, 'Expected one visible A3 title block');
    const variables = new Map(frames[0].variables.map(variable => [variable.name, variable]));
    const expected = {$oboznach: frameFields.designation, $naimen1: frameFields.title, $maschtab: '1:1',
      $format: 'A3', $list: '1', $listov: '1'};
    for (const [name, value] of Object.entries(expected)) {
      check(variables.get(name)?.text === value, `Unexpected frame field ${name}`);
    }
    const mass = variables.get('$massa')?.text;
    const automaticMass = variables.get('$mass_auto')?.text;
    const automaticMassVisibility = variables.get('massa_autovis')?.number;
    check(mass === '' && automaticMass === '0' && automaticMassVisibility === -10, 'Automatic mass is not confirmed hidden');
    return {...expected, $massa: mass, $mass_auto: automaticMass, massa_autovis: automaticMassVisibility};
  }

  async function readDrawing(initial, widthCreated, endWidthCreated=false, diameter=20, staleDiameter) {
    const {drawing_evidence: evidence} = await run('regenerate_flange_drawing');
    check(evidence?.regenerated === true, 'Native regeneration was not confirmed');
    const views = checkViews(evidence, diameter, staleDiameter);
    if (initial) checkSameContours(initial, views);
    const dimensions = checkDimensions(evidence, views, widthCreated, endWidthCreated, diameter);
    return {views, hatch: views.hatch, dimensions, frame: await checkFrame()};
  }

  async function exportSheet(phase) {
    const png = path.join(directory, `${phase}.png`);
    const pdf = path.join(directory, `${phase}.pdf`);
    await call('tflex_export_drawing_png', {page_name: sheet, path: png});
    await call('tflex_export_drawing_pdf', {page_name: sheet, path: pdf});
    return {png: await fileEvidence(png), pdf: await pdfEvidence(pdf)};
  }

  try {
    await record({phase: 'plan', runId, buildPid, reopenPid, frame, directory, tryWidth, tryEndWidth, resizeBore, plan});
    client = new McpClient(server, {env: {TFLEX_RESEARCH_MODE: '1'}});
    await client.initialize();
    const {instances} = await call('tflex_discover_instances');
    const build = instances.find(item => item.pid === buildPid && item.reachable);
    const expectedInstance=process.env.TFLEX_EXPECTED_INSTANCE_ID;
    if(expectedInstance)check(build?.instance_id===expectedInstance,'Expected CAD lifetime differs from discovery');
    const reopen = instances.find(item => item.pid === reopenPid && item.reachable);
    check(build?.instance_id && reopen?.instance_id &&
      (resizeBore ? build.instance_id === reopen.instance_id : build.instance_id !== reopen.instance_id),
    resizeBore ? 'The dedicated CAD lifetime must be reachable for both phases' : 'Both dedicated CAD lifetimes must be reachable');
    if (!resizeBore) {
      await connect(reopen);
      await call('tflex_disconnect');
      instance = null;
    }
    await connect(build, resizeBore);

    await run('create_document');
    await run('activate_test_document');
    check(context.document.active === true, 'The owned test document is not active');
    const stock = await run('create_block', {name: 'Учебная плита — заготовка 40 × 40 × 20',
      x_mm: 40, y_mm: 40, z_mm: 20, center_mm: [0, 0, 0], expected: {body_count: 1, size_mm: size, volume_mm3: 32000}});
    await run('hole', {name: boreName, target_ref: stock.created_ref, diameter_mm: 20, axis: 'Z', mode: 'through',
      expected: {body_count: 1, size_mm: size, volume_mm3: volume}});
    const createdModel = await inspectPlate();
    const created = await run('create_flange_drawing', {section_kind: 'simple', view_scale: 1,
      section_label: {text: 'А-А', x_mm: -5, y_mm: 50}, frame_template_path: frame, frame_fields: frameFields});
    const initial = checkViews(created.drawing_evidence);
    await run('add_end_diameter_dimension', {end_diameter: {diameter_mm: 20, center_x_mm: 0, center_y_mm: 0,
      angle_deg: 160, offset_mm: 30}});
    await run('add_section_linear_dimension', {section_linear: {mid_x_mm: 0, mid_y_mm: 20, length_mm: 20, offset_mm: -10}});
    await readDrawing(initial, false);
    await run('save_document', {path: baseline});
    const baselineSaved = await fileEvidence(baseline);
    await record({phase: 'baseline_saved', ...baselineSaved});

    let widthAttempt;
    if (tryWidth) {
      // For true width the two endpoints must have the same local x. Their native ordering needs live confirmation.
      const result = await run('add_section_between_dimension', {section_between: {
        first: {mid_x_mm: 0, mid_y_mm: -20, length_mm: 20, end: false},
        second: {mid_x_mm: 0, mid_y_mm: 20, length_mm: 20, end: false}, expected_mm: 40, offset_mm: 18,
      }});
      widthAttempt = {first_end: false, second_end: false, operation_id: result.operation_id, status: 'created'};
    }
    let endWidthAttempt;
    if(tryEndWidth) {
      const result=await run('add_end_linear_dimension',{end_linear:{mid_x_mm:0,mid_y_mm:20,length_mm:40,offset_mm:-40}});
      endWidthAttempt={operation_id:result.operation_id,status:'created'};
    }
    const before = await readDrawing(initial, tryWidth, tryEndWidth);
    const initialFile=path.join(directory,'plate-initial-dimensioned.grb');
    await run('save_document',{path:initialFile});
    const initialSaved=await fileEvidence(initialFile);
    await record({phase:'initial_saved',...initialSaved});
    const createdExports = await exportSheet('created');
    let resize = {status: 'not_tested'};
    let finalDrawing = before;
    if (resizeBore) {
      const beforeModel = await inspectPlate(20); // Fresh references at the current document revision.
      const result = await run('test_resize_through_bore', {stock_shape: 'plate', target_ref: beforeModel.target_ref,
        tool_ref: beforeModel.tool_ref, diameter_mm: 24, expected: {body_count: 1, size_mm: size,
          volume_mm3: plateVolume(24), volume_delta_mm3: plateVolume(24) - plateVolume(20)}});
      const evidence = result.test_bore_evidence;
      check(evidence?.stock_shape === 'plate', 'Missing plate resize evidence');
      for (const phase of ['before', 'before_commit', 'after_commit']) {
        const expected = plateVolume(phase === 'before' ? 20 : 24);
        const item = evidence[phase];
        check(near(item?.volume_mm3, expected) && near(item?.expected_volume_mm3, expected) &&
          Array.isArray(item?.bore_walls) && item.bore_walls.length === 1, `Incomplete bore evidence: ${phase}`);
      }
      for (const phase of ['stock', 'cutter_before', 'cutter_before_commit', 'stock_before_commit', 'cutter_after_commit', 'stock_after_commit'])
        check(evidence[phase] && Number.isFinite(evidence[phase].expected_volume_mm3), `Missing resize evidence: ${phase}`);
      check(result.created_ref?.id === beforeModel.target_ref.id && result.created_ref.document_id === beforeModel.target_ref.document_id,
        'Resize did not confirm the original Boolean');
      const afterModel = await inspectPlate(24);
      check(afterModel.target_ref.id === beforeModel.target_ref.id && afterModel.tool_ref.id === beforeModel.tool_ref.id,
        'Resize replaced the Boolean or cutter');
      finalDrawing = await readDrawing(null, tryWidth, tryEndWidth, 24, 20);
      const updatedExports = await exportSheet('updated');
      resize = {status: 'checked', operation_id: result.operation_id, evidence, before_model: beforeModel, after_model: afterModel,
        drawing: finalDrawing, exports: updatedExports, dimension_identity_associativity: 'unverified: evidence does not establish persistent dimension object identity'};
      await record({phase: 'resize_checked', resize});
    }
    await run('save_document', {path: file});
    const saved = await fileEvidence(file);
    check((await fileEvidence(baseline)).sha256 === baselineSaved.sha256, 'Width trial changed the baseline GRB');
    await record({phase: 'saved', ...saved});
    await run('close_test_document');
    if (!resizeBore) {
      await call('tflex_disconnect');
      instance = null;
      context = null;
      await connect(reopen);
    }
    await run('open_document', {path: file});
    if (resizeBore) {
      await run('activate_test_document');
      check(context.document.active === true, 'The reopened owned test document is not active');
    }
    const reopenedModel = await inspectPlate(resizeBore ? 24 : 20);
    const after = await readDrawing(resizeBore ? finalDrawing.views : initial, tryWidth, tryEndWidth, resizeBore ? 24 : 20, resizeBore ? 20 : undefined);
    const reopenedExports = await exportSheet('reopened');
    check((await fileEvidence(file)).sha256 === saved.sha256, 'Independent reopening changed the saved GRB');
    let reopenedSaved;
    if (resizeBore) {
      await run('save_document', {path: reopenedFile});
      reopenedSaved = await fileEvidence(reopenedFile);
      await record({phase: 'reopened_saved', ...reopenedSaved});
      await run('close_test_document');
    }

    await summarize({status: 'native_checks_passed', saved, baseline: baselineSaved,
      build: {pid: buildPid, instance_id: build.instance_id, model: createdModel, drawing: before, exports: createdExports, saved: initialSaved},
      reopen: {pid: reopenPid, instance_id: reopen.instance_id, model: reopenedModel, drawing: after, exports: reopenedExports, saved: reopenedSaved},
      width: widthAttempt ?? {status: 'not_tested'}, end_width:endWidthAttempt ?? {status:'not_tested'}, resize, visual_review: 'pending'});
  } catch (error) {
    await summarize({status: 'stopped', instance_id: instance, error: error.message, unresolved_request: activeMutation ?? null});
    throw new Error(`${error.message}; journal: ${journal}`);
  } finally {
    try {
      if (instance && !activeMutation) await call('tflex_disconnect');
    } finally {
      client?.close();
      await journalFile.close();
    }
  }
}

main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
