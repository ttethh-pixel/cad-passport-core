import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { McpClient, payload } from '../tests/mcp-client.mjs';
import { checkBushingHatch } from './bushing-hatch-oracle.mjs';

const usage = 'Usage: node scripts/probe-square-plate-section.mjs <build-pid> <reopen-pid> <output-directory> <A3-frame.grb> [--try-width] [--try-end-width]';
const plan = {
  body: 'Centered 40 × 40 × 20 mm block with a centered Ø20 through bore along world Z',
  end_view: 'BottomProjection along Z; four 40 mm edges and a centered Ø20 circle',
  section: 'Straight vertical cutting trace through the bore; the section local X is the 20 mm thickness, and local Y is the 40 mm width',
  hatch: 'Exactly two 20 × 10 mm rectangular contours in section coordinates, at y=-20…-10 and y=10…20, at scale 1:1',
  dimensions: 'Native linked Ø20 on the end view and thickness 20 on the section. --try-width adds section width 40; --try-end-width adds the independent end-view width 40.',
  sheet: 'A3 landscape, 420 × 297 mm, first-sheet title block, scale 1:1, automatic mass hidden',
  persistence: 'Save the dimensioned baseline before testing width 40. Save the result to a separate GRB, close it in the build CAD, and independently reopen and regenerate in a second CAD lifetime',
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
const volume = 40 * 40 * 20 - Math.PI * 10 ** 2 * 20;
const tolerance = 0.001;
const linePadding = 0.6;
const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
const execute = promisify(execFile);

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

function checkViews(evidence) {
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
  check(matchingContours(end, 'Circle', 0, 0, 20, 20).length === 1, 'Expected one centered Ø20 projected circle');
  for (const y of [-20, 20]) {
    check(matchingContours(end, 'Line', 0, y, 40, 0).length === 1, `Missing 40 mm end edge at y=${y}`);
  }
  for (const x of [-20, 20]) {
    check(matchingContours(end, 'Line', x, 0, 0, 40).length === 1, `Missing 40 mm end edge at x=${x}`);
  }
  for (const y of [-20, -10, 10, 20]) {
    check(matchingContours(section, 'Line', 0, y, 20, 0).length === 1,
      `Missing unique 20 mm section edge at y=${y}`);
  }
  // This centered cut has the same two material rectangles as the bore oracle's 1:1 case.
  const hatch = checkBushingHatch(section.area_geometry_candidate, 20, 1);
  check(hatch.area_count === section.areas && near(hatch.total_area_mm2, 400, 0.1), 'Section hatch area disagrees with the geometric check');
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

function checkDimensions(evidence, views, widthCreated, endWidthCreated) {
  const expected = [
    {label: 'Ø20', view: views.end, type: 'CircularDimension', value: 20, links: 1},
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
  const {stdout} = await execute('pdfinfo', ['-box', file], {timeout: 10000, windowsHide: true});
  const pages = Number(stdout.match(/^Pages:\s+(\d+)/m)?.[1]);
  const box = stdout.match(/^MediaBox:\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/m);
  check(pages === 1 && box, 'Expected a single PDF page with a readable MediaBox');
  const [left, bottom, right, top] = box.slice(1).map(Number);
  const dimensions = [(right - left) * 25.4 / 72, (top - bottom) * 25.4 / 72];
  check(near(dimensions[0], 420, 0.1) && near(dimensions[1], 297, 0.1), 'PDF page is not A3 landscape');
  return {...await fileEvidence(file), pages, size_mm: dimensions};
}

async function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage);
    console.log(JSON.stringify(plan, null, 2));
    return;
  }
  const [buildPidText, reopenPidText, outputDirectory, frameArg, ...flags] = args;
  const tryWidth = flags.includes('--try-width'), tryEndWidth = flags.includes('--try-end-width');
  const buildPid = Number(buildPidText);
  const reopenPid = Number(reopenPidText);
  check(flags.every(flag=>['--try-width','--try-end-width'].includes(flag))&&new Set(flags).size===flags.length && Number.isSafeInteger(buildPid) && buildPid > 0 && Number.isSafeInteger(reopenPid) &&
    reopenPid > 0 && buildPid !== reopenPid && outputDirectory && frameArg, usage);
  const frame = path.resolve(frameArg);
  check(path.extname(frame).toLowerCase() === '.grb' && (await stat(frame)).isFile(), 'Expected an installed A3 GRB frame');
  await execute('pdfinfo', ['-v'], {timeout: 10000, windowsHide: true});

  const runId = randomUUID();
  const directory = path.resolve(outputDirectory, `square-plate-section-${runId}`);
  await mkdir(path.dirname(directory), {recursive: true});
  await mkdir(directory);
  const file = path.join(directory, 'plate.grb');
  const baseline = path.join(directory, 'plate-baseline.grb');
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

  async function connect(identity) {
    const result = await call('tflex_connect', {process_id: identity.pid});
    check(result.pid === identity.pid && result.instance_id === identity.instance_id,
      `CAD lifetime differs from discovery for PID ${identity.pid}`);
    instance = result.instance_id;
    check(Array.isArray(result.documents) && result.documents.length === 0,
      `Dedicated CAD PID ${identity.pid} must have no open documents at connection`);
    check(result.drawing_annotations_version >= (tryEndWidth?17:16) && result.drawing_end_diameter_candidate === true &&
      result.drawing_area_geometry_candidate === true, 'Installed bridge lacks the required drawing and hatch diagnostics');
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

  async function inspectPlate() {
    const {measurement, context: snapshot} = await call('tflex_measure');
    checkSnapshot(snapshot);
    check(measurement.valid && measurement.body_count === 1 && near(measurement.volume_mm3, volume) &&
      sameVector(measurement.size_mm, size) && sameVector(measurement.min_mm, [-20, -20, -10]) &&
      sameVector(measurement.max_mm, [20, 20, 10]), 'The single plate solid, volume or world bounds differ');
    const top = snapshot.operations.filter(operation => operation.top_level);
    check(top.length === 1 && top[0].name === boreName && top[0].type === 'BooleanOperation',
      'Expected a single top-level through-hole Boolean');
    const {matched_count} = await call('tflex_list_faces', {target_ref: top[0].ref, surface_type: 'CylinderSurface',
      bounds: {min_mm: [-10, -10, -10], max_mm: [10, 10, 10], tolerance_mm: tolerance}});
    check(matched_count === 1, 'Expected one Ø20 cylindrical bore wall spanning the two faces');
    return {measurement, cylindrical_face_count: matched_count};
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

  async function readDrawing(initial, widthCreated, endWidthCreated=false) {
    const {drawing_evidence: evidence} = await run('regenerate_flange_drawing');
    check(evidence?.regenerated === true, 'Native regeneration was not confirmed');
    const views = checkViews(evidence);
    checkSameContours(initial, views);
    const dimensions = checkDimensions(evidence, views, widthCreated, endWidthCreated);
    return {hatch: views.hatch, dimensions, frame: await checkFrame()};
  }

  async function exportSheet(phase) {
    const png = path.join(directory, `${phase}.png`);
    const pdf = path.join(directory, `${phase}.pdf`);
    await call('tflex_export_drawing_png', {page_name: sheet, path: png});
    await call('tflex_export_drawing_pdf', {page_name: sheet, path: pdf});
    return {png: await fileEvidence(png), pdf: await pdfEvidence(pdf)};
  }

  try {
    await record({phase: 'plan', runId, buildPid, reopenPid, frame, directory, tryWidth, plan});
    client = new McpClient(server, {env: {TFLEX_RESEARCH_MODE: '1'}});
    await client.initialize();
    const {instances} = await call('tflex_discover_instances');
    const build = instances.find(item => item.pid === buildPid && item.reachable);
    const reopen = instances.find(item => item.pid === reopenPid && item.reachable);
    check(build?.instance_id && reopen?.instance_id && build.instance_id !== reopen.instance_id,
      'Both dedicated CAD lifetimes must be reachable');
    await connect(reopen);
    await call('tflex_disconnect');
    instance = null;
    await connect(build);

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
    const createdExports = await exportSheet('created');
    await run('save_document', {path: file});
    const saved = await fileEvidence(file);
    check((await fileEvidence(baseline)).sha256 === baselineSaved.sha256, 'Width trial changed the baseline GRB');
    await record({phase: 'saved', ...saved});
    await run('close_test_document');
    await call('tflex_disconnect');
    instance = null;
    context = null;

    await connect(reopen);
    await run('open_document', {path: file});
    const reopenedModel = await inspectPlate();
    const after = await readDrawing(initial, tryWidth, tryEndWidth);
    const reopenedExports = await exportSheet('reopened');
    check((await fileEvidence(file)).sha256 === saved.sha256, 'Independent reopening changed the saved GRB');

    await summarize({status: 'native_checks_passed', saved, baseline: baselineSaved,
      build: {pid: buildPid, instance_id: build.instance_id, model: createdModel, drawing: before, exports: createdExports},
      reopen: {pid: reopenPid, instance_id: reopen.instance_id, model: reopenedModel, drawing: after, exports: reopenedExports},
      width: widthAttempt ?? {status: 'not_tested'}, end_width:endWidthAttempt ?? {status:'not_tested'}, visual_review: 'pending'});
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
