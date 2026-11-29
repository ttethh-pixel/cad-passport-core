import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { McpClient, payload } from '../tests/mcp-client.mjs';
import { requireStockFrame, stockFirstSheetName } from '../mcp/drawing-frame-template.mjs';

const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
const execute = promisify(execFile);
const sheet = 'ПС 28.00.009 — Торцевой вид и разрез';
const frameFields = {designation: 'УЧ.045', title: 'Призма со скосом', format: 'A3', scale: '1:1',
  sheet_number: 1, sheet_count: 1, suppress_auto_mass: true};
const thickness = 12;
const endTopLine = {start: [-thickness / 2, 20], end: [thickness / 2, 20], length: thickness};
const profile = [[-10, -20], [10, -20], [10, 12], [2, 20], [-10, 20]];
const sectionArea = 20 * 40 - 8 * 8 / 2;
const volume = thickness * sectionArea;
const tolerance = 0.001;

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function near(actual, expected) {
  return Number.isFinite(actual) && Math.abs(actual - expected) < tolerance;
}

function sameVector(actual, expected) {
  return actual?.length === expected.length && expected.every((value, i) => near(actual[i], value));
}

function vector(from, to) {
  return [to[0] - from[0], to[1] - from[1]];
}

function unique(items, predicate, description) {
  const matches = items.filter(predicate);
  check(matches.length === 1, `Expected exactly one ${description}, found ${matches.length}`);
  return matches[0];
}

function selector(line) {
  return {mid_x_mm: (line.start[0] + line.end[0]) / 2,
    mid_y_mm: (line.start[1] + line.end[1]) / 2, length_mm: line.length};
}

function hatchLines(cut) {
  const diagnostic = cut.area_geometry_candidate;
  const area = diagnostic?.areas?.[0];
  check(diagnostic?.status === 'candidate_unverified' && diagnostic.areas.length === 1 && area?.length === 1,
    'Expected one measured hatch contour at scale 1:1');
  return area[0].map(({type, line}) => {
    check(type === 'Line' && Array.isArray(line) && line.length === 4 && line.every(Number.isFinite),
      `HATCH_LINE_ENDPOINTS_UNAVAILABLE: bridge returned ${type ?? 'an unknown type'} without four straight-line endpoint coordinates`);
    const start = line.slice(0, 2);
    const end = line.slice(2);
    return {start, end, length: Math.hypot(...vector(start, end))};
  });
}

function projectedLines(view) {
  return view.contours.filter(outline => !outline.service && outline.geometry_type === 'Line').map(({bounds}) => {
    check(bounds?.length === 4 && bounds.every(Number.isFinite), 'Missing projected line bounds');
    const [left, bottom, right, top] = bounds;
    return {width: right - left, height: top - bottom, x: (left + right) / 2, y: (bottom + top) / 2};
  });
}

function matchesProjectedLine(line, contour) {
  const {mid_x_mm: x, mid_y_mm: y} = selector(line);
  const [width, height] = vector(line.start, line.end).map(Math.abs);
  return near(contour.x, x) && near(contour.y, y) && contour.width >= width - tolerance &&
    contour.width <= width + 0.6 && contour.height >= height - tolerance && contour.height <= height + 0.6;
}

function analyticSectionLines(contours) {
  const variants = [];
  // The BRep check verifies the chamfer independently. Match its section with either projection-axis sign.
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const points = profile.map(([x, y]) => [sx * x, sy * y]);
      variants.push(points.map((start, index) => {
        const end = points[(index + 1) % points.length];
        return {start, end, length: Math.hypot(...vector(start, end))};
      }));
    }
  }
  return unique(variants, edges => edges.every(line =>
    contours.filter(contour => matchesProjectedLine(line, contour)).length === 1),
  'projected section matching the independently measured chamfer');
}

function checkSection(evidence, allowAnalyticPolyline) {
  const views = evidence?.views ?? [];
  check(views.length === 2, 'Expected exactly two native projections');
  const end = unique(views, view => view.role === 'end_view', 'end view');
  const cut = unique(views, view => view.role === 'section', 'section');
  check(end.native_type === 'SimpleDrawingProjection' && cut.native_type === 'ProjectionWithSection' &&
    cut.areas === 1 && end.source_page && cut.source_page, 'Expected one hatched simple section and one end view');
  const displayed = evidence.drawing_views;
  check(displayed?.length === 2 && views.every(view => displayed.filter(item => item.page === sheet &&
    item.shown_page === view.source_page && item.visible === true && item.clipping === false).length === 1),
  'Expected both native projections to be visible on the drawing sheet');
  const endLines = projectedLines(end);
  const contours = projectedLines(cut);
  const unavailable = [];
  if (endLines.length === 0) unavailable.push('END_VIEW_OUTLINES_UNAVAILABLE: no non-service straight projected edges');
  if (contours.length === 0) unavailable.push('SECTION_OUTLINES_UNAVAILABLE: no non-service straight projected edges');
  const hatch = cut.area_geometry_candidate;
  const hatchArea = hatch?.areas?.[0];
  const hatchSegments = hatch?.status === 'candidate_unverified' && hatch.areas.length === 1 &&
    hatchArea?.length === 1 ? hatchArea[0] : undefined;
  const hatchPolyline = hatchSegments?.length === 1 && hatchSegments[0].type === 'Polyline' && hatchSegments[0].line === null;
  if (hatchPolyline && !allowAnalyticPolyline) {
    unavailable.push('HATCH_POLYLINE_ENDPOINTS_UNAVAILABLE: bridge returned a hatch polyline without vertices');
  }
  check(unavailable.length === 0, unavailable.join('. '));
  const analytic = hatchPolyline && allowAnalyticPolyline;
  const edges = analytic ? analyticSectionLines(contours) : hatchLines(cut);
  const expectedLengths = [8 * Math.SQRT2, 12, 20, 32, 40];
  check(sameVector(edges.map(line => line.length).sort((a, b) => a - b), expectedLengths),
    'Section does not have the five expected prism sides');
  const bevel = unique(edges, line => sameVector(vector(line.start, line.end).map(Math.abs), [8, 8]), '8 × 8 bevel');
  const reference = unique(edges, line => near(line.length, 32) &&
    vector(line.start, line.end).some(component => near(component, 0)), 'straight 32 mm datum');
  const vertex = unique([reference.start, reference.end], point =>
    sameVector(point, bevel.start) || sameVector(point, bevel.end), 'shared bevel vertex');

  for (const line of edges) {
    unique(contours, contour => matchesProjectedLine(line, contour), 'projected line matching the section edge');
  }

  // Hatch and analytic polygon traversal may differ from ProjectionOutline direction.
  // SetTwoOutlines uses the endpoint and AnglePosition the signed outline directions (TFlexAPI.xml).
  // Treat this direction as a single candidate and let native value/binding checks and the PDF judge it.
  const referenceAtEnd = sameVector(vertex, reference.end);
  const bevelAtEnd = sameVector(vertex, bevel.end);
  const datum = {line: reference, atEnd: referenceAtEnd, direction: referenceAtEnd ? 'Head' : 'Tail',
    ray: vector(referenceAtEnd ? reference.start : reference.end, vertex)};
  const slope = {line: bevel, atEnd: bevelAtEnd, direction: bevelAtEnd ? 'Tail' : 'Head',
    ray: vector(vertex, bevelAtEnd ? bevel.start : bevel.end)};
  const cross = datum.ray[0] * slope.ray[1] - datum.ray[1] * slope.ray[0];
  const dot = datum.ray[0] * slope.ray[0] + datum.ray[1] * slope.ray[1];
  check(near(Math.atan2(Math.abs(cross), dot) * 180 / Math.PI, 45), 'External angle is not 45°');
  const [first, second] = cross > 0 ? [datum, slope] : [slope, datum];
  const angular = {first: {...selector(first.line), end: first.atEnd},
    second: {...selector(second.line), end: second.atEnd},
    position: `Between${first.direction}And${second.direction}`, expected_deg: 45, offset_mm: 24};

  unique(endLines, contour => matchesProjectedLine(endTopLine, contour), '12 mm upper horizontal edge on the end view');
  // The upper edge of the live Bottom view at scale 1:1 placed offset -16 above that view.
  const linear = {...selector(endTopLine), offset_mm: -6};
  return {end, cut, angular, section_lines: edges, section_geometry_source: analytic ? 'matched_projection_bounds_and_brep' : 'hatch_line_coordinates',
    angular_direction_source: analytic ? 'analytic_polygon_order_candidate' : 'hatch_endpoint_order_candidate',
    linear};
}

function checkEndBinding(binding) {
  const [a, b] = binding?.outline_endpoints_in_projection_mm ?? [];
  const {start, end, length} = endTopLine;
  check(binding?.verified === true && binding.linked_to_outline === true && near(binding.value_mm, length) &&
    ((sameVector(a, start) && sameVector(b, end)) || (sameVector(a, end) && sameVector(b, start))),
  'Bridge did not verify the specific 12 mm upper horizontal outline on the end view');
}

function checkDimensions(evidence, views) {
  const dimensions = evidence.dimensions ?? [];
  check(dimensions.length === 2, 'Expected exactly two dimensions');
  const angular = unique(dimensions, item => item.native_type === 'AngularDimension', 'angular dimension');
  const linear = unique(dimensions, item => item.native_type === 'LinearDimension', 'linear dimension');
  check(angular.page === views.cut.source_page && near(angular.value, 45) && angular.linked_outline_count === 2,
    'Expected the 45° native dimension and two outline dependencies on the section');
  check(linear.page === views.end.source_page && near(linear.value, endTopLine.length) && linear.linked_outline_count === 1,
    'Expected the 12 mm native dimension and one outline dependency on the end view');
  return dimensions;
}

async function fileEvidence(file) {
  const data = await readFile(file);
  check(data.length > 0, `Empty artifact: ${file}`);
  return {file, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex')};
}

async function buildExtrudedPrism({run}) {
  const sketch = await run('create_polygon_profile', {name: 'Профиль призмы', points_mm: profile});
  const body = await run('extrude', {name: 'Призма со скосом', profile_ref: sketch.created_ref,
    depth_mm: thickness, expected: {body_count: 1, size_mm: [20, 40, 12], volume_mm3: volume}});
  // The Bottom view's vertical cutting trace gives a YZ section, so the extrusion must span X.
  await run('transform_operation', {target_ref: body.created_ref, translation_mm: [0, 0, 0], rotation_deg: [0, 90, 0],
    expected: {body_count: 1, size_mm: [12, 40, 20], volume_mm3: volume}});
}

export async function main(args, {probe = 'acute-section-angle', build = buildExtrudedPrism,
  verifyModel = async () => {}, allowAnalyticPolyline = false, angularPlacement, expectedInstanceId} = {}) {
  const usage = `Usage: node scripts/probe-${probe}.mjs <dedicated-empty-cad-pid> <output-directory> [absolute-path-to-stock-first-sheet.grb]`;
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage);
    console.log('Use a visible, empty test CAD with bridge drawing annotations 22 or newer.');
    console.log('By default the bridge selects the stock first-sheet frame from its installation.');
    console.log('The saved GRB is closed and reopened in the same session so the bridge can close its owned document.');
    console.log('Requires pdfinfo on PATH. Inspect both PDF exports for legibility, clearances and the 45° sector.');
    return;
  }
  const [pidText, output, framePath] = args;
  const pid = Number(pidText);
  check([2, 3].includes(args.length) && Number.isSafeInteger(pid) && pid > 0 && output, usage);
  let frame;
  if (framePath !== undefined) {
    check(path.isAbsolute(framePath) && /^[a-z]:[\\/]/i.test(framePath) && !/[\0\r\n]/.test(framePath) &&
      path.basename(framePath).toLowerCase() === stockFirstSheetName.toLowerCase(),
    'Expected the absolute path to the installed first-sheet GRB frame');
    const info = await stat(framePath);
    check(info.isFile() && info.size > 0, 'Expected a nonempty installed first-sheet GRB frame');
    frame = path.resolve(framePath);
  }
  await execute('pdfinfo', ['-v'], {timeout: 10000, windowsHide: true});
  const directory = path.resolve(output, `${probe}-${randomUUID()}`);
  await mkdir(path.dirname(directory), {recursive: true});
  await mkdir(directory);
  const runDirectory = await realpath(directory);
  const journal = await open(path.join(directory, 'journal.jsonl'), 'ax');
  const report = {pid, probe, frame_selection: frame ? 'explicit_stock_template' : 'automatic_stock_template',
    section_area_mm2: sectionArea, volume_mm3: volume,
    visual_review: 'pending', angle_update: 'not_tested', reopen_scope: 'same_cad_session', reopened_outline_identity: 'counts_only'};
  const anchorPosition = angularPlacement?.text_anchor_projection_mm;
  const client = new McpClient(server, {env: {TFLEX_RESEARCH_MODE: '1', TFLEX_RESEARCH_OMIT_DRAWING_FRAME: '0'}, timeout: 90000});
  let connected, instance, context, pending;

  async function record(entry) {
    await journal.appendFile(`${JSON.stringify({at: new Date().toISOString(), ...entry})}\n`);
    await journal.sync();
  }

  async function request(name, arguments_ = {}) {
    const response = await client.request('tools/call', {name, arguments: arguments_});
    const result = payload(response);
    const logged = name === 'tflex_connect' && result ? {...result, session_id: undefined} : result;
    await record({name, arguments: arguments_, result: logged, error: Boolean(response.isError)});
    return {result, error: response.isError};
  }

  function succeeded(label, {result, error}) {
    check(!error && result?.status === 'succeeded', `${label}: ${result?.error_code ?? result?.error?.message ?? result?.status ?? 'no result'}`);
    return result;
  }

  async function call(name, arguments_ = {}) {
    return succeeded(name, await request(name, arguments_));
  }

  async function connect(target) {
    const connection = await call('tflex_connect', {process_id: target.pid});
    connected = true;
    check(connection.pid === target.pid && connection.instance_id === target.instance_id, 'CAD lifetime changed after discovery');
    instance = connection.instance_id;
    check(Array.isArray(connection.documents) && connection.documents.length === 0, 'Dedicated CAD must be empty');
    const minimumAnnotationsVersion = anchorPosition ? 24 : 22;
    check(connection.drawing_annotations_version >= minimumAnnotationsVersion && connection.flange_dimension_layout_diagnostic === true &&
      connection.drawing_view_position === true && connection.drawing_area_geometry_candidate === true,
    `Bridge drawing annotations version ${minimumAnnotationsVersion} or newer, view positions and hatch/layout diagnostics are required`);
    report.versions = connection.versions;
    report.frame = frame ?? await requireStockFrame(connection.versions?.bridge_loaded_path);
    report.frame_template = await fileEvidence(report.frame);
  }

  async function disconnect() {
    await call('tflex_disconnect');
    connected = false;
  }

  function checkSnapshot(snapshot) {
    check(snapshot?.instance_id === instance && snapshot.document?.document_id === context.document.document_id &&
      snapshot.document.revision === context.document.revision, 'Pinned CAD lifetime, document or revision changed');
  }

  async function run(id, args = {}) {
    const input = {id, args, operation_id: randomUUID()};
    if (context?.document) {
      input.document_id = context.document.document_id;
      input.expected_revision = context.document.revision;
    }
    await record({phase: 'intent', instance_id: instance, request: input});
    pending = input;
    const response = await request('tflex_run', input);
    const {result} = response;
    check(result?.operation_id === input.operation_id && result.instance_id === instance &&
      !['running', 'outcome_unknown', 'committed_unverified'].includes(result.status), `${id}: unresolved outcome for ${input.operation_id}`);
    pending = undefined;
    succeeded(id, response);
    const document = result.context?.document;
    check(result.context?.instance_id === instance && (id === 'close_test_document' ? document === null :
      document?.document_id && Number.isInteger(document.revision) &&
      (!input.document_id || document.document_id === input.document_id)), `${id}: pinned document mismatch`);
    if (id === 'close_test_document') {
      check(result.closed_document?.document_id === input.document_id &&
        result.result_evidence?.verified === true && result.result_evidence.state === 'closed',
      `${id}: closure of the owned document was not confirmed`);
    }
    context = result.context;
    return result;
  }

  async function checkEmpty() {
    const {documents} = await call('tflex_list_documents');
    check(Array.isArray(documents) && documents.length === 0, 'Expected the dedicated CAD to have no open documents');
  }

  async function inspectModel() {
    const {measurement, context: snapshot} = await call('tflex_measure');
    checkSnapshot(snapshot);
    check(measurement.valid && measurement.body_count === 1 && near(measurement.volume_mm3, volume) &&
      sameVector(measurement.size_mm, [12, 40, 20]) && sameVector(measurement.min_mm.slice(1), [-20, -10]) &&
      sameVector(measurement.max_mm.slice(1), [20, 10]), 'Prism volume, solid count or world bounds differ from the analytic model');
    await verifyModel({call, snapshot, measurement, check, sameVector});
    return measurement;
  }

  async function exportSheet(filename) {
    const pdfPath = path.join(runDirectory, filename);
    const exported = await call('tflex_export_drawing_pdf', {page_name: sheet, path: pdfPath});
    checkSnapshot(await call('tflex_get_context'));
    const pdf = await fileEvidence(pdfPath);
    check(exported.page_name === sheet && exported.path === pdfPath && exported.bytes === pdf.bytes,
      'The bridge did not confirm the expected PDF path, drawing page and byte count');
    const {stdout} = await execute('pdfinfo', ['-box', pdfPath], {timeout: 10000, windowsHide: true});
    const box = stdout.match(/^MediaBox:\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)/m);
    check(/^Pages:\s+1\s*$/m.test(stdout) && box, 'Expected one PDF page with a readable MediaBox');
    const [left, bottom, right, top] = box.slice(1).map(Number);
    const pageSize = [(right - left) * 25.4 / 72, (top - bottom) * 25.4 / 72];
    check(Math.abs(pageSize[0] - 420) < 0.1 && Math.abs(pageSize[1] - 297) < 0.1, 'PDF is not physical A3 landscape');
    return {...pdf, size_mm: pageSize};
  }

  function checkTextAnchor(dimensions, sectionPage, expectedNodeId) {
    const angular = dimensions.find(dimension => dimension.native_type === 'AngularDimension');
    const nodes = angular?.linked_free_nodes_on_dimension_page;
    check(Array.isArray(nodes) && nodes.length === 1, 'Expected one FreeNode dependency on the angular dimension page');
    const [node] = nodes;
    check(typeof node?.node_id === 'string' && node.node_id.length > 0 &&
      (expectedNodeId === undefined || node.node_id === expectedNodeId) &&
      node.page === sectionPage && sameVector(node.position_in_projection_mm, anchorPosition),
    'Angular text node ID, page or coordinates were not confirmed');
    return node;
  }

  async function inspectFrame() {
    const {frames, context: frameContext} = await call('tflex_drawing_frame_info', {page_name: sheet});
    checkSnapshot(frameContext);
    const installed = frames?.[0];
    const source = installed?.source_diagnostic;
    check(frames?.length === 1 && installed.page === sheet &&
      path.basename(installed.path ?? '').toLowerCase() === stockFirstSheetName.toLowerCase() &&
      source?.visible === true && source.link_is_empty === false && source.link_is_embedded === true &&
      source.link_is_original_format === true && sameVector(source.mapped_basis?.flat(), [0, 0, 1, 0, 0, 1]),
    'Expected one visible stock frame and title block embedded at the sheet origin');
    const variables = new Map(frames[0].variables.map(item => [item.name, item]));
    const fields = {$oboznach: frameFields.designation, $naimen1: frameFields.title, $format: 'A3',
      $maschtab: '1:1', $list: '1', $listov: '1', $massa: ''};
    for (const [name, value] of Object.entries(fields)) {
      check(variables.get(name)?.text === value, `Unexpected frame field ${name}`);
    }
    check(variables.get('$mass_auto')?.text === '0' && variables.get('massa_autovis')?.number === -10,
      'Automatic mass is not confirmed hidden');
    return fields;
  }

  async function inspectSheet(filename, linearId, anchorBinding) {
    const {drawing_evidence: evidence} = await run('regenerate_flange_drawing');
    check(evidence?.regenerated === true, 'Native regeneration was not confirmed');
    const views = checkSection(evidence, allowAnalyticPolyline);
    const dimensions = checkDimensions(evidence, views);
    const textAnchor = anchorPosition ? checkTextAnchor(dimensions, views.cut.source_page, anchorBinding?.node.node_id) : undefined;
    const fields = await inspectFrame();
    const layout = await call('tflex_inspect_flange_dimension_layout');
    check(layout.instance_id === instance && layout.document_id === context.document.document_id &&
      layout.revision_read_start === context.document.revision && layout.revision_read_end === context.document.revision,
    'Layout diagnostic did not read the pinned revision');
    check(layout.page_name === sheet && sameVector(layout.sheet_bounds_mm, [0, 0, 420, 297]) &&
      layout.frame_bounds_candidate?.status === 'candidate_unverified' &&
      layout.title_block_bounds_candidate?.status === 'candidate_unverified' && layout.views?.length === 2 &&
      layout.dimensions?.length === 2, 'Expected layout candidates for the A3 sheet, two views and two dimensions');
    if (linearId) {
      check(layout.dimensions.some(item => item.object_id === linearId), 'Linear dimension ID is absent from the diagnostic');
    }
    if (anchorBinding) {
      check(layout.dimensions.some(item => item.native_type === 'AngularDimension' && item.object_id === anchorBinding.dimension_id),
        'Angular dimension ID is absent from the diagnostic after regeneration');
    }
    const layoutItems = [...layout.views, ...layout.dimensions];
    const layoutCandidate = layoutItems.every(item => item.sheet_placement === 'candidate_inside' &&
      item.frame_placement === 'candidate_inside' && item.title_block_placement === 'candidate_clear')
      ? 'all_candidates_clear' : 'review_candidates';
    return {dimensions, section_lines: views.section_lines, section_geometry_source: views.section_geometry_source,
      frame_fields: fields, layout, layout_candidate: layoutCandidate,
      text_anchor: textAnchor, pdf: await exportSheet(filename)};
  }

  try {
    await client.initialize();
    const {instances} = await call('tflex_discover_instances', {process_id: pid});
    const target = instances.find(item => item.pid === pid && item.reachable);
    check(target?.instance_id, 'The dedicated CAD lifetime must be reachable');
    check(!expectedInstanceId || target.instance_id === expectedInstanceId, 'The dedicated CAD lifetime changed between trials');
    await connect(target);
    report.instance_id = instance;
    await checkEmpty();
    await run('create_document');
    await run('activate_test_document');
    check(context.document.active === true, 'The owned build document is not active');
    report.built_document_id = context.document.document_id;
    await build({run, call, check, sameVector});
    report.built_model = await inspectModel();
    const {drawing_evidence: baseline} = await run('create_flange_drawing', {section_kind: 'simple', view_scale: 1,
      end_position_mm: [270, 170], section_position_mm: [114, 170], section_label: {text: 'А-А', x_mm: -5, y_mm: 58},
      ...(frame === undefined ? {} : {frame_template_path: frame}), frame_fields: frameFields});
    check(baseline?.dimensions?.length === 0, 'Expected the initial sheet to have no dimensions');
    const views = checkSection(baseline, allowAnalyticPolyline);
    report.angular_direction_source = views.angular_direction_source;
    report.angular_request = angularPlacement ? {...views.angular, ...angularPlacement} : views.angular;
    report.linear_request = views.linear;
    const {drawing_evidence: linear} = await run('add_end_linear_dimension', {end_linear: views.linear});
    checkEndBinding(linear?.end_linear);
    if (anchorPosition) report.baseline_frame_fields = await inspectFrame();
    if (angularPlacement) report.baseline = await exportSheet('baseline.pdf');
    const {drawing_evidence: angular} = await run('add_section_angular_dimension', {section_angular: report.angular_request});
    // Successful add also performs the bridge's post-commit DependsOn check for both selected lines.
    const dimensions = checkDimensions(angular, views);
    if (anchorPosition) {
      const binding = angular?.section_angular_text_anchor;
      check(binding?.verified === true && typeof binding.dimension_id === 'string',
        'Angular text node binding was not verified after commit');
      const node = checkTextAnchor(dimensions, views.cut.source_page, binding.node?.node_id);
      check(binding.node?.node_id === node.node_id && binding.node.page === node.page &&
        sameVector(binding.node.position_in_projection_mm, anchorPosition), 'Angular text node diagnostics disagree');
      report.added_text_anchor = binding;
    }
    report.built = await inspectSheet('built.pdf', linear.end_linear.dimension_id, report.added_text_anchor);
    const file = path.join(runDirectory, 'acute-section-angle.grb');
    await run('save_document', {path: file});
    report.saved = await fileEvidence(file);
    await run('close_test_document');
    await checkEmpty();
    check((await fileEvidence(file)).sha256 === report.saved.sha256, 'The closed GRB differs from the saved artifact');

    await run('open_document', {path: file});
    report.reopened_document_id = context.document.document_id;
    check(report.reopened_document_id !== report.built_document_id, 'Reopening did not create a new document identity');
    await run('activate_test_document');
    check(context.document.active === true, 'The owned reopened document is not active');
    report.reopened_model = await inspectModel();
    report.reopened = await inspectSheet('reopened.pdf');
    const rebuilt = path.join(runDirectory, 'acute-section-angle-rebuilt.grb');
    await run('save_document', {path: rebuilt});
    report.rebuilt = await fileEvidence(rebuilt);
    check((await fileEvidence(file)).sha256 === report.saved.sha256, 'Reopening changed the saved GRB');
    await run('close_test_document');
    await checkEmpty();
    report.status = 'native_checks_passed';
  } catch (error) {
    report.status = 'stopped';
    report.error = error.message;
    report.pending_request = pending ?? null;
    report.last_pinned_document = context?.document ?? null;
    process.exitCode = 1;
    console.error(`${error.message}. See ${path.join(directory, 'journal.jsonl')}`);
  } finally {
    try {
      if (connected && !pending) await disconnect();
    } catch (error) {
      report.disconnect_error = error.message;
      process.exitCode = 1;
    } finally {
      client.close();
      await journal.close();
    }
    await writeFile(path.join(directory, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, {flag: 'wx'});
  }
  const summary = {status: report.status, directory, visual_review: report.visual_review, instance_id: report.instance_id};
  console.log(JSON.stringify(summary, null, 2));
  return summary;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
