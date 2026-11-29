import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { stockFirstSheetName } from '../mcp/drawing-frame-template.mjs';
import { McpClient, payload } from '../tests/mcp-client.mjs';
import { createLeaderSettings, inspectDrawing } from './probe-leader-associativity.mjs';
import { getArrowTipCrop } from './probe-leader-arrow-types.mjs';

const usage = 'Usage: node scripts/probe-leader-arrow-scales.mjs <dedicated-empty-cad-pid> <output-directory> [python-executable] [standard|enlarged]';
const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
const execute = promisify(execFile);
const childOptions = {windowsHide: true, timeout: 30000};
const sheet = 'ПС 28.00.009 — Торцевой вид и разрез';
const endPosition = [195, 175];
const sectionPosition = [100, 180];
const sheetSize = [420, 297];
const scales = {'1-to-1': 1, '1-to-2': 0.5, '2-to-1': 2};
const scaleGroups = {standard: ['1-to-1', '1-to-2'], enlarged: ['2-to-1']};
const stages = ['baseline', 'updated', 'reopened'];
const diameters = [38, 48];
const length = 20;
const nativeTolerance = 0.001;
const pdfTolerance = 0.025;
const leaderSettings = createLeaderSettings();
// The previous 1:1 PDF placed the label 58.622 mm right and 6.122 mm above the shelf,
// including half the stroke width. Round up and allow for proportional enlargement.
const labelExtentAtOneToOne = [60, 7];
const dimensions = ['length_mm', 'width_mm', 'notch_depth_mm'];
const reference = {length_mm: 5, width_mm: 1.754, notch_depth_mm: 1};

// TFlexAPI.xml: LeaderNote.ArrowType, ArrowOwnSize, ArrowSize; Page.DefaultArrowSize;
// Projection.Scale; DrawingView.Transformation. See docs/LEADER-ARROW-TEST.md for the 1:1 reference.
const pdfMeasurement = String.raw`
import hashlib
import json
import math
import sys
from collections import Counter

import pdfplumber

MM_PER_POINT = 25.4 / 72


def read_sheet(source):
    with pdfplumber.open(source) as pdf:
        if len(pdf.pages) != 1:
            raise ValueError('Expected one PDF page')
        page = pdf.pages[0]
        if page.rotation or page.images or any(abs(a - b) > 0.1 for a, b in zip(
                (v * MM_PER_POINT for v in page.bbox), (0, 0, 420, 297))):
            raise ValueError('Expected a zero-origin, unrotated landscape A3 vector PDF')
        shapes = Counter()
        for curve in page.curves:
            if not curve['fill']:
                continue
            commands = curve['path']
            if [item[0] for item in commands[:4]] != ['m', 'l', 'l', 'l'] or len(commands) != 5:
                continue
            points = [(x * MM_PER_POINT, (page.bbox[3] - top) * MM_PER_POINT)
                      for _, (x, top) in commands[:4]]
            closing = commands[4]
            if closing[0] != 'h' and not (closing[0] == 'l' and closing[1] == commands[0][1]):
                continue
            shapes[tuple(sorted(tuple(round(value, 6) for value in point) for point in points))] += 1
        contents = [hashlib.sha256(stream.get_data()).hexdigest() for stream in page.page_obj.contents]
        return shapes, contents


baseline, candidate = sys.argv[1:3]
expected_tip = tuple(map(float, sys.argv[3:5]))
shelf = tuple(map(float, sys.argv[5:7]))
tolerance = float(sys.argv[7])
control_shapes, control_contents = read_sheet(baseline)
candidate_shapes, candidate_contents = read_sheet(candidate)
matches = [(vertices, point) for vertices in (candidate_shapes - control_shapes).elements()
           for point in vertices if math.dist(point, expected_tip) <= tolerance]
if len(matches) != 1:
    raise ValueError(f'Expected one added filled four-vertex path at the reported tip, found {len(matches)}')
vertices, tip = matches[0]
axis_length = math.dist(tip, shelf)
ux, uy = ((shelf[i] - tip[i]) / axis_length for i in range(2))
coordinates = sorted(((x - tip[0]) * ux + (y - tip[1]) * uy,
                      -(x - tip[0]) * uy + (y - tip[1]) * ux)
                     for x, y in vertices if (x, y) != tip)
(notch_x, notch_y), (first_x, first_y), (second_x, second_y) = coordinates
if not (notch_x > tolerance and abs(notch_y) <= tolerance and abs(first_x - second_x) <= tolerance
        and first_x - notch_x > tolerance and first_y * second_y < 0
        and abs(first_y + second_y) <= tolerance):
    raise ValueError('The filled path does not form a symmetric notched arrow pointing toward the circle')
axis_extent = (first_x + second_x) / 2
print(json.dumps({'tip_mm': tip, 'tip_error_mm': math.dist(tip, expected_tip), 'vertices_mm': vertices,
                  'length_mm': axis_extent, 'width_mm': abs(first_y - second_y),
                  'notch_depth_mm': axis_extent - notch_x,
                  'control_contents_sha256': control_contents,
                  'candidate_contents_sha256': candidate_contents}, allow_nan=False))
`;

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function near(actual, expected, tolerance = nativeTolerance) {
  return Number.isFinite(actual) && Number.isFinite(expected) && Math.abs(actual - expected) <= tolerance;
}

function samePoint(actual, expected, tolerance = nativeTolerance) {
  return Array.isArray(actual) && Array.isArray(expected) && actual.length === expected.length &&
    actual.every((value, axis) => near(value, expected[axis], tolerance));
}

function translatedProjection(evidence, role, position) {
  const projections = evidence?.views?.filter(view => view.role === role) ?? [];
  const [view] = projections;
  const matchingDisplays = evidence?.drawing_views?.filter(display =>
    display.page === sheet && display.shown_page === view?.source_page) ?? [];
  const [display] = matchingDisplays;
  const [x, y] = position;
  const expectedBasis = [[x, y], [x + 1, y], [x, y + 1]];
  const basis = display?.mapped_basis;
  const confirmed = projections.length === 1 && Boolean(view.source_page) && matchingDisplays.length === 1 &&
    display.visible === true && display.clipping === false && basis?.length === 3 &&
    expectedBasis.every((point, index) => samePoint(basis[index], point));
  if (!confirmed) return null;
  const bounds = view.contours?.map(contour => contour.bounds);
  if (!bounds?.length || !bounds.every(rect => rect?.length === 4 && rect.every(Number.isFinite))) return null;
  return [x + Math.min(...bounds.map(rect => rect[0])), y + Math.min(...bounds.map(rect => rect[1])),
    x + Math.max(...bounds.map(rect => rect[2])), y + Math.max(...bounds.map(rect => rect[3]))];
}

function insideA3(bounds) {
  return Boolean(bounds?.[0] >= 0 && bounds[1] >= 0 && bounds[2] <= sheetSize[0] && bounds[3] <= sheetSize[1]);
}

function expectedCylinder(diameter) {
  return {body_count: 1, size_mm: [diameter, diameter, length], volume_mm3: Math.PI * diameter ** 2 * length / 4};
}

function verifyCylinder({context, measurement}, diameter, expectedId) {
  const [cylinder, ...others] = context.operations.filter(operation => operation.top_level);
  const ref = cylinder?.ref;
  const expected = expectedCylinder(diameter);
  check(others.length === 0 && cylinder?.type === 'Cylinder' && ref?.kind === 'operation' &&
    ref.document_id === context.document.document_id && ref.revision === context.document.revision &&
    Number.isInteger(ref.id) && (expectedId === undefined || ref.id === expectedId), 'Unexpected cylinder reference');
  check(measurement?.valid === true && measurement.body_count === expected.body_count &&
    samePoint(measurement.size_mm, expected.size_mm) && near(measurement.volume_mm3, expected.volume_mm3),
  `Unexpected BRep for Ø${diameter} × ${length} mm cylinder`);
  return {ref, measurement};
}

async function fileEvidence(file) {
  const bytes = await readFile(file);
  check(bytes.length > 0, `Empty artifact ${file}`);
  return {file, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex')};
}

async function renderTip(pdf, point) {
  const {stdout} = await execute('pdfinfo', ['-box', pdf], childOptions);
  const {x, y, size} = getArrowTipCrop(stdout, point);
  const prefix = pdf.slice(0, -4) + '-arrow-tip';
  await execute('pdftoppm', ['-f', '1', '-l', '1', '-singlefile', '-r', '600',
    '-x', String(x), '-y', String(y), '-W', String(size), '-H', String(size), '-png', pdf, prefix], childOptions);
  return {...await fileEvidence(prefix + '.png'), crop_px: [x, y, size, size], dpi: 600};
}

export async function measureLeaderArrowPdf(python, baseline, candidate, tip, shelf) {
  const {stdout} = await execute(python, ['-c', pdfMeasurement, baseline, candidate,
    ...tip.map(String), ...shelf.map(String), String(pdfTolerance)], childOptions);
  return JSON.parse(stdout);
}

function verifyDrawing(evidence, diameter, scale, previous, arrowType) {
  // Projection coordinates already include the view scale. The display basis is a translation.
  const observed = inspectDrawing(evidence, diameter * scale, previous, undefined, arrowType);
  // At 1:2 the documented 1:1 inputs [34, 30] produce [17, 15] on the projection page.
  // Keep the API inputs fixed across the matrix and verify the resulting scaled shelf displacement.
  const shelfOffset = [leaderSettings.offset_x_mm * scale, leaderSettings.offset_y_mm * scale];
  const endBounds = translatedProjection(evidence, 'end_view', endPosition);
  const sectionBounds = translatedProjection(evidence, 'section', sectionPosition);
  const horizontalGap = endBounds && sectionBounds ? endBounds[0] - sectionBounds[2] : null;
  const shelf = observed.shelf_point_on_sheet_candidate_mm;
  const estimatedLabelUpperRight = shelf?.map((value, axis) => value + labelExtentAtOneToOne[axis] * Math.max(1, scale));
  const tip = observed.arrow_point_on_sheet_candidate_mm;
  Object.assign(observed.checks, {
    end_view_placement: Boolean(endBounds),
    shelf_offset_from_arrow: samePoint(observed.shelf_offset_from_arrow_mm, shelfOffset),
    projections_inside_sheet: insideA3(endBounds) && insideA3(sectionBounds),
    projection_horizontal_clearance: Number.isFinite(horizontalGap) && horizontalGap > nativeTolerance,
    estimated_label_inside_sheet: Boolean(tip && estimatedLabelUpperRight && insideA3([...tip, ...estimatedLabelUpperRight])),
  });
  const failed = Object.entries(observed.checks).filter(([, passed]) => passed !== true).map(([key]) => key);
  check(!failed.length, `Failed drawing checks at ${scale}: ${failed.join(', ')}`);
  check(observed.note.arrow_own_size === -1 && observed.note.arrow_size === 0 && observed.note.page_default_arrow_size === 5,
    'Native arrow size inputs differ from the documented 1:1 trial');
  return {...observed, model_diameter_mm: diameter, view_scale: scale, expected_shelf_offset_in_projection_mm: shelfOffset,
    end_view_outline_bounds_on_sheet_mm: endBounds, section_outline_bounds_on_sheet_mm: sectionBounds,
    projection_horizontal_clearance_mm: horizontalGap, estimated_label_upper_right_mm: estimatedLabelUpperRight};
}

function verifyFrame(frames, scaleLabel) {
  const frame = frames?.[0];
  const source = frame?.source_diagnostic;
  check(frames?.length === 1 && frame.page === sheet &&
    path.basename(frame.path ?? '').toLowerCase() === stockFirstSheetName.toLowerCase() &&
    source?.visible === true && source.link_is_empty === false && source.link_is_embedded === true &&
    source.link_is_original_format === true && samePoint(source.mapped_basis?.flat(), [0, 0, 1, 0, 0, 1], 0.000001),
  'Expected one visible stock frame embedded at the sheet origin');
  const expected = {$format: 'A3', $maschtab: scaleLabel, $list: '1', $listov: '1',
    $oboznach: '', $naimen1: '', $material1: '', $massa: '', $mass_auto: '0'};
  const variables = new Map(frame.variables?.map(variable => [variable.name, variable]));
  for (const [name, value] of Object.entries(expected)) {
    check(variables.get(name)?.text === value, `Unexpected frame field ${name}`);
  }
  check(variables.get('massa_autovis')?.number === -10, 'Template automatic mass is not confirmed hidden');
  return {path: frame.path, source, fields: expected};
}

async function runMatrix(pid, directory, python, scaleNames, report) {
  await Promise.all([
    execute('pdfinfo', ['-v'], childOptions),
    execute('pdftoppm', ['-v'], childOptions),
    execute(python, ['-c', 'import pdfplumber; print(pdfplumber.__version__)'], childOptions)
      .then(({stdout}) => { report.pdfplumber_version = stdout.trim(); }),
  ]);
  const journal = await open(path.join(directory, 'journal.jsonl'), 'ax');
  let client, instance, document, pending;

  async function record(entry) {
    await journal.appendFile(JSON.stringify({at: new Date().toISOString(), ...entry}) + '\n');
    await journal.sync();
  }

  async function call(name, args = {}) {
    const response = await client.request('tools/call', {name, arguments: args});
    const result = payload(response);
    const logged = name === 'tflex_connect' && result ? {...result, session_id: undefined} : result;
    await record({name, args, result: logged, is_error: Boolean(response.isError)});
    if (name === 'tflex_run') {
      check(result?.operation_id === pending.operation_id && result.instance_id === instance &&
        !['running', 'outcome_unknown', 'committed_unverified'].includes(result.status),
      `Unresolved outcome for ${pending.id} (${pending.operation_id})`);
      pending = undefined;
    }
    check(!response.isError && result?.status === 'succeeded',
      `${name}: ${result?.error_code ?? result?.error?.message ?? result?.status ?? 'no result'}`);
    return result;
  }

  async function run(id, args = {}) {
    const request = {id, args, operation_id: randomUUID()};
    if (document) Object.assign(request, {document_id: document.document_id, expected_revision: document.revision});
    await record({phase: 'intent', instance_id: instance, request});
    pending = request;
    const result = await call('tflex_run', request);
    const next = result.context?.document;
    check(result.context?.instance_id === instance && (id === 'close_test_document' ? next === null :
      next?.document_id && Number.isInteger(next.revision) && (!document || next.document_id === document.document_id)),
    `${id}: pinned document mismatch`);
    document = next;
    return result;
  }

  async function requireActive() {
    await run('activate_test_document');
    check(document.active === true, 'The owned test document is not active');
  }

  function checkContext(context) {
    check(context.instance_id === instance && context.document?.document_id === document.document_id &&
      context.document.revision === document.revision && context.document.active === true, 'Pinned active document changed');
  }

  async function capture(caseDirectory, stage, drawing, model, diameter, scale, scaleLabel, previous, arrowType) {
    const observation = verifyDrawing(drawing.drawing_evidence, diameter, scale, previous, arrowType);
    const pdfPath = path.join(caseDirectory, `${stage}.pdf`);
    checkContext(await call('tflex_get_context'));
    const {frames, context} = await call('tflex_drawing_frame_info', {page_name: sheet});
    checkContext(context);
    const frame = verifyFrame(frames, scaleLabel);
    const exported = await call('tflex_export_drawing_pdf', {page_name: sheet, path: pdfPath});
    checkContext(await call('tflex_get_context'));
    const pdf = await fileEvidence(pdfPath);
    check(pdf.bytes === exported.bytes, 'PDF length differs from the bridge report');
    const grbPath = path.join(caseDirectory, `${stage}-${diameter}.grb`);
    const saved = await run('save_document', {path: grbPath});
    const grb = await fileEvidence(grbPath);
    const savedModel = verifyCylinder(saved, diameter, model.ref.id);
    const evidence = {observation, model, savedModel, frame, pdf, grb};
    await record({phase: stage, directory: caseDirectory, evidence});
    return evidence;
  }

  async function trial(caseDirectory, scale, scaleLabel, arrowType) {
    await mkdir(caseDirectory);
    await run('create_document');
    await requireActive();
    const [initial, updated] = diameters;
    const build = await run('create_cylinder', {diameter_mm: initial, height_mm: length, axis: 'Z',
      center_mm: [0, 0, 0], expected: expectedCylinder(initial)});
    const created = verifyCylinder(build, initial, build.created_ref?.id);
    check(build.created_ref?.id === created.ref.id, 'Creation did not return the cylinder reference');
    const drawing = await run('create_flange_drawing', {section_kind: 'simple', view_scale: scale,
      end_position_mm: endPosition, section_position_mm: sectionPosition,
      frame_fields: {format: 'A3', scale: scaleLabel, sheet_number: 1, sheet_count: 1,
        designation: '', title: '', material: '', suppress_auto_mass: true},
      end_leader: {...leaderSettings, arrow_type: arrowType}});
    const baseline = await capture(caseDirectory, 'baseline', drawing, verifyCylinder(drawing, initial, created.ref.id),
      initial, scale, scaleLabel, undefined, arrowType);

    const {ref: target} = baseline.savedModel;
    const expected = expectedCylinder(updated);
    const resized = await run('test_resize_cylinder', {target_ref: target, diameter_mm: updated,
      expected: {...expected, volume_delta_mm3: expected.volume_mm3 - expectedCylinder(initial).volume_mm3}});
    check(resized.created_ref?.id === target.id && resized.created_ref.document_id === target.document_id,
      'Resize did not return the original cylinder');
    verifyCylinder(resized, updated, target.id);
    const rebuilt = await run('regenerate_flange_drawing');
    check(rebuilt.drawing_evidence?.regenerated === true, 'Regeneration after resize was not confirmed');
    const changed = await capture(caseDirectory, 'updated', rebuilt, verifyCylinder(rebuilt, updated, target.id),
      updated, scale, scaleLabel, baseline.observation, arrowType);
    check(changed.grb.sha256 !== baseline.grb.sha256, 'Updated GRB matches the baseline');
    await run('close_test_document');

    const loaded = verifyCylinder(await run('open_document', {path: changed.grb.file}), updated);
    await requireActive();
    const reopened = await run('regenerate_flange_drawing');
    check(reopened.drawing_evidence?.regenerated === true, 'Regeneration after reopening was not confirmed');
    const again = await capture(caseDirectory, 'reopened', reopened, verifyCylinder(reopened, updated, loaded.ref.id),
      updated, scale, scaleLabel, changed.observation, arrowType);
    await run('close_test_document');
    for (const {grb} of [baseline, changed]) {
      check((await fileEvidence(grb.file)).sha256 === grb.sha256, `Saved GRB changed: ${grb.file}`);
    }
    return {baseline, updated: changed, reopened: again};
  }

  try {
    client = new McpClient(server, {env: {TFLEX_RESEARCH_MODE: '1', TFLEX_RESEARCH_OMIT_DRAWING_FRAME: '0'}});
    await client.initialize();
    const {instances} = await call('tflex_discover_instances');
    const target = instances.find(item => item.pid === pid && item.reachable);
    check(target?.instance_id, `Dedicated CAD PID ${pid} is not reachable`);
    const connection = await call('tflex_connect', {process_id: pid});
    instance = connection.instance_id;
    check(connection.pid === pid && instance === target.instance_id, 'CAD lifetime changed after discovery');
    check(Array.isArray(connection.documents) && connection.documents.length === 0, 'Dedicated CAD must be empty');
    check(connection.drawing_annotations_version >= 23 && connection.drawing_view_position === true &&
      connection.drawing_end_diameter_candidate === true && connection.versions?.bridge_sha256,
    'The installed bridge lacks required drawing support or a build hash');
    Object.assign(report, {instance_id: instance, versions: connection.versions});
    for (const name of scaleNames) {
      const scale = scales[name];
      const scaleLabel = name.replace('-to-', ':');
      const scaleDirectory = path.join(directory, name);
      await mkdir(scaleDirectory);
      const pair = report.scales[name] = {view_scale: scale, comparisons: {}};
      pair.control = await trial(path.join(scaleDirectory, 'arrow-0'), scale, scaleLabel, 0);
      pair.candidate = await trial(path.join(scaleDirectory, 'arrow-3'), scale, scaleLabel, 3);
      for (const stage of stages) {
        const control = pair.control[stage];
        const candidate = pair.candidate[stage];
        const tip = candidate.observation.arrow_point_on_sheet_candidate_mm;
        const shelf = candidate.observation.shelf_point_on_sheet_candidate_mm;
        check(samePoint(control.observation.arrow_point_on_sheet_candidate_mm, tip) &&
          samePoint(control.observation.shelf_point_on_sheet_candidate_mm, shelf), `${name}/${stage}: control geometry differs`);
        const control_crop = await renderTip(control.pdf.file, tip);
        const candidate_crop = await renderTip(candidate.pdf.file, tip);
        check(control_crop.sha256 !== candidate_crop.sha256, `${name}/${stage}: control and candidate crops match`);
        const measured = await measureLeaderArrowPdf(python, control.pdf.file, candidate.pdf.file, tip, shelf);
        pair.comparisons[stage] = {...measured, control_crop, candidate_crop};
      }
    }
  } catch (error) {
    await record({phase: 'stopped', error: error.message, pending_request: pending, pinned_document: document});
    if (pending) throw new Error(`${error.message}. Inspect operation ${pending.operation_id} before retrying`);
    throw error;
  } finally {
    try {
      if (instance && !pending) await call('tflex_disconnect');
    } finally {
      client?.close();
      await journal.close();
    }
  }
}

function summarize(report) {
  const oneToOne = report.scales['1-to-1']?.comparisons;
  check(!oneToOne || stages.every(stage => dimensions.every(key => near(oneToOne[stage][key], reference[key], pdfTolerance))),
    'The 1:1 series differs from the previously measured vector reference');
  report.comparison_reference = oneToOne ? 'measured_1_to_1_in_this_run' : 'historical_1_to_1_reference';
  for (const pair of Object.values(report.scales)) {
    const {baseline, updated, reopened} = pair.comparisons;
    pair.checks = {
      tip_shape_dimensions_preserved: dimensions.every(key => near(baseline[key], updated[key], pdfTolerance) &&
        near(updated[key], reopened[key], pdfTolerance)),
      rebuilt_reopened_vector_contents_match: ['control_contents_sha256', 'candidate_contents_sha256'].every(key =>
        JSON.stringify(updated[key]) === JSON.stringify(reopened[key])),
      rebuilt_reopened_tip_crops_match: ['control_crop', 'candidate_crop'].every(key =>
        updated[key].sha256 === reopened[key].sha256),
    };
    pair.comparison_to_1_to_1 = Object.fromEntries(stages.map(stage => {
      const measured = pair.comparisons[stage];
      const baselineDimensions = oneToOne?.[stage] ?? reference;
      return [stage, {
        ratios: Object.fromEntries(dimensions.map(key => [key, measured[key] / baselineDimensions[key]])),
        matches_fixed_sheet_size: dimensions.every(key => near(measured[key], baselineDimensions[key], pdfTolerance)),
        matches_view_scaled_size: dimensions.every(key => near(measured[key], baselineDimensions[key] * pair.view_scale, pdfTolerance)),
      }];
    }));
  }
  return Object.values(report.scales).every(pair => Object.values(pair.checks).every(Boolean));
}

async function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage);
    console.log('Use a running, visible, dedicated T-FLEX CAD with no open documents and bridge drawing annotations version 23 or later.');
    console.log('Requires Poppler pdfinfo and pdftoppm on PATH and a Python with pdfplumber (default command: python).');
    console.log('The standard group (default) runs both arrow types at 1:1 and 1:2 (four scenarios).');
    console.log('The enlarged group runs both arrow types at 2:1 (two scenarios).');
    console.log('Each scenario uses a landscape A3 sheet with the automatically selected stock frame. Review the full PDFs and crops for readability.');
    return;
  }
  const [pidText, output, python = 'python', scaleGroup = 'standard'] = args;
  const pid = Number(pidText);
  check(args.length >= 2 && args.length <= 4 && Number.isSafeInteger(pid) && pid > 0 && output && python &&
    Object.hasOwn(scaleGroups, scaleGroup), usage);
  const scaleNames = scaleGroups[scaleGroup];
  const directory = path.resolve(output, `leader-arrow-scales-${randomUUID()}`);
  await mkdir(directory, {recursive: true});
  const file = path.join(directory, 'report.json');
  const report = {pid, status: 'started', scale_group: scaleGroup, planned_scales: scaleNames,
    journal: path.join(directory, 'journal.jsonl'), scales: {},
    historical_1_to_1_reference: {...reference, source: 'docs/LEADER-ARROW-TEST.md'},
    tolerance_mm: {native: nativeTolerance, pdf: pdfTolerance}, printed_appearance: 'pending_visual_review',
    scope: 'Owned T-FLEX CAD cylinder and landscape A3 sheet with the automatically selected stock frame. Reopen in the same pinned CAD lifetime. No ESKD compliance assessment.'};
  try {
    await runMatrix(pid, directory, python, scaleNames, report);
    report.status = summarize(report) ? 'checks_passed' : 'repeatability_checks_failed';
    if (report.status !== 'checks_passed') process.exitCode = 1;
  } catch (error) {
    report.status = 'stopped';
    report.error = error.message;
    throw new Error(`${error.message}. Report: ${file}`);
  } finally {
    await writeFile(file, JSON.stringify(report, null, 2) + '\n', {flag: 'wx'});
  }
  console.log(JSON.stringify({report: file, status: report.status, printed_appearance: report.printed_appearance}));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
