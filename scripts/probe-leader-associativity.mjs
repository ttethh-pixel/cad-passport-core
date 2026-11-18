import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { McpClient, payload } from '../tests/mcp-client.mjs';

const usage = 'Usage: node scripts/probe-leader-associativity.mjs <dedicated-empty-cad-pid> <output-directory>';
const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
const sheet = 'ПС 28.00.009 — Торцевой вид и разрез';
const originalDiameter = 38;
const updatedDiameter = 48;
const length = 20;
const endPosition = [300, 180];
const sectionPosition = [100, 180];
const tolerance = 0.001;
const arrowOwnSizeEnvironmentVariable = 'TFLEX_TEST_LEADER_ARROW_OWN_SIZE';
const leaderSettings = {
  diameter_mm: originalDiameter, center_x_mm: 0, center_y_mm: 0,
  text: 'Контрольный контур', angle_deg: 35, offset_x_mm: 34, offset_y_mm: 30,
};
const limitations = [
  'One centered cylinder with a simple section and a 1:1 end view in an owned test document.',
  'The leader text is a literal. Diameter comes from the model and its projected circle, and the leader check tracks the arrow and shelf positions.',
  'SetLeaderFirstPoint specifies the shelf offset from the arrow. The shelf follows the arrow when the circle changes.',
  'Creation checks the exact selected circle in the bridge. Later responses contain one outline dependency and point coordinates, with no IDs for the leader or the linked outline.',
  'Reported points are on the projection page. The sheet coordinates are mapped candidates derived from DrawingView.Transformation.',
  'Reopening uses the same CAD lifetime and bridge session. The three PDF exports require visual review of text, arrows and layout. ESKD compliance is outside this probe.',
];

function check(condition, message) {
  if (!condition) throw new Error(message);
}

export function createLeaderSettings(arrowOwnSizeValue) {
  if (arrowOwnSizeValue === undefined) return {...leaderSettings};
  const size = Number(arrowOwnSizeValue);
  check(Number.isFinite(size) && size > 0, `${arrowOwnSizeEnvironmentVariable} must be a finite positive value`);
  return {...leaderSettings, arrow_own_size: size};
}

function near(actual, expected) {
  return Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance;
}

function finiteVector(value, size) {
  return Array.isArray(value) && value.length === size && value.every(Number.isFinite);
}

function sameVector(actual, expected) {
  return finiteVector(actual, expected.length) && actual.every((value, axis) => near(value, expected[axis]));
}

function difference(point, origin) {
  return finiteVector(point, 2) && finiteVector(origin, 2) ? point.map((value, axis) => value - origin[axis]) : null;
}

function volume(diameter) {
  return Math.PI * diameter ** 2 * length / 4;
}

function verifyCylinder(result, diameter, phase, expectedId) {
  const {context, measurement} = result;
  const solids = context.operations?.filter(operation => operation.top_level);
  const cylinder = solids?.[0];
  const ref = cylinder?.ref;
  check(solids?.length === 1 && cylinder.type === 'Cylinder' && ref?.kind === 'operation' &&
    ref.document_id === context.document.document_id && ref.revision === context.document.revision &&
    Number.isInteger(ref.id) && (expectedId === undefined || ref.id === expectedId),
  `${phase}: expected the top-level cylinder and its current reference`);
  check(measurement?.valid === true && measurement.body_count === 1 && near(measurement.volume_mm3, volume(diameter)) &&
    sameVector(measurement.size_mm, [diameter, diameter, length]),
  `${phase}: expected a healthy Ø${diameter} × ${length} mm cylinder`);
  return {ref, measurement};
}

function mapToSheet(point, basis) {
  if (!finiteVector(point, 2) || basis?.length !== 3 || !basis.every(item => finiteVector(item, 2))) return null;
  const [origin, x, y] = basis;
  return origin.map((value, axis) => value + point[0] * (x[axis] - value) + point[1] * (y[axis] - value));
}

function matchesCircle(bounds, diameter) {
  // Projection outline bounds include a visible line-width margin.
  return finiteVector(bounds, 4) && [0, 1].every(axis => {
    const low = bounds[axis];
    const high = bounds[axis + 2];
    return near((low + high) / 2, 0) && high - low >= diameter - tolerance && high - low <= diameter + 0.6;
  });
}

export function inspectDrawing(evidence, diameter, previous, expectedArrowOwnSize, expectedArrowType) {
  const endViews = evidence?.views?.filter(view => view.role === 'end_view') ?? [];
  const end = endViews[0];
  const circles = end?.contours?.filter(item => item.geometry_type === 'Circle' && item.service === false) ?? [];
  const displays = evidence?.drawing_views?.filter(view => view.page === sheet && view.shown_page === end?.source_page) ?? [];
  const display = displays[0];
  const basis = display?.mapped_basis;
  const notes = evidence?.leaders ?? [];
  const note = notes[0];
  const arrow = note?.arrow_point;
  const shelf = note?.leader_point;
  // TFlexAPI.chm: LeaderNote.SetLeaderFirstPoint(Parameter, Parameter) locates the shelf relative to the arrow.
  const shelfOffset = difference(shelf, arrow);
  const shelfDisplacement = difference(shelf, previous?.note?.leader_point);
  const arrowDisplacement = difference(arrow, previous?.note?.arrow_point);
  const radius = finiteVector(arrow, 2) ? Math.hypot(...arrow) : null;
  const arrowDirection = radius > tolerance ? arrow.map(value => value / radius) : null;
  const radialDisplacement = Number.isFinite(radius) && Number.isFinite(previous?.arrow_radius_mm) ?
    radius - previous.arrow_radius_mm : null;
  const checks = {
    native_end_view: endViews.length === 1 && end.native_type === 'SimpleDrawingProjection' && Boolean(end.source_page),
    unique_circle: circles.length === 1 && matchesCircle(circles[0].bounds, diameter),
    end_view_placement: displays.length === 1 && display.visible === true && display.clipping === false &&
      basis?.length === 3 && sameVector(basis[0], endPosition) && sameVector(basis[1], [301, 180]) && sameVector(basis[2], [300, 181]),
    leader_text: notes.length === 1 && note.text === leaderSettings.text,
    leader_link: notes.length === 1 && note.linked_outline_count === 1,
    leader_page: Boolean(end?.source_page && note?.page === end.source_page && (!previous || note.page === previous.note?.page)),
    leader_visible: note?.visible === true,
    arrow_on_circle: near(radius, diameter / 2),
    ...(expectedArrowOwnSize !== undefined && {
      arrow_own_size: note?.arrow_own_size > 0 && near(note.arrow_own_size, expectedArrowOwnSize),
    }),
    ...(expectedArrowType !== undefined && {arrow_type: note?.arrow_type === expectedArrowType}),
    shelf_offset_from_arrow: sameVector(shelfOffset, [leaderSettings.offset_x_mm, leaderSettings.offset_y_mm]),
    ...(previous && {
      arrow_direction_preserved: Boolean(arrowDirection && sameVector(previous.arrow_direction, arrowDirection)),
      arrow_radial_displacement: near(radialDisplacement, (diameter - previous.expected_diameter_mm) / 2),
      shelf_follows_arrow: Boolean(arrowDisplacement && sameVector(shelfDisplacement, arrowDisplacement)),
    }),
  };
  return {expected_diameter_mm: diameter, projection_page: end?.source_page, circle_bounds_in_projection_mm: circles.map(item => item.bounds),
    note, arrow_radius_mm: radius, arrow_radial_displacement_mm: radialDisplacement,
    expected_arrow_own_size: expectedArrowOwnSize, expected_arrow_type: expectedArrowType,
    shelf_offset_from_arrow_mm: shelfOffset, shelf_displacement_mm: shelfDisplacement,
    arrow_direction: arrowDirection, mapped_basis: basis,
    arrow_point_on_sheet_candidate_mm: mapToSheet(arrow, basis), shelf_point_on_sheet_candidate_mm: mapToSheet(shelf, basis), checks};
}

async function fileEvidence(file) {
  const data = await readFile(file);
  check(data.length > 0, `Empty artifact ${file}`);
  return {file, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex')};
}

async function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage);
    console.log('Use an already running, visible, empty test CAD. The probe saves and reopens its own GRB in that CAD.');
    console.log(`Optional ${arrowOwnSizeEnvironmentVariable} sets the raw LeaderNote.ArrowOwnSize value and requires drawing annotations version 22 or newer.`);
    console.log(limitations.join('\n'));
    return;
  }
  const [pidText, output] = args;
  const pid = Number(pidText);
  check(args.length === 2 && Number.isSafeInteger(pid) && pid > 0 && output, usage);
  const endLeader = createLeaderSettings(process.env[arrowOwnSizeEnvironmentVariable]);
  const summary = await runLeaderProbe(pid, output, endLeader);
  console.log(JSON.stringify(summary, null, 2));
  if (summary.failed_checks.length) process.exitCode = 1;
}

export async function runLeaderProbe(pid, output, endLeader, expectedInstance) {
  const runId = randomUUID();
  const directory = path.resolve(output, `leader-associativity-${runId}`);
  await mkdir(path.dirname(directory), {recursive: true});
  await mkdir(directory);
  const journalPath = path.join(directory, 'journal.jsonl');
  const journal = await open(journalPath, 'ax');
  let client, instance, context, pending;

  async function record(entry) {
    await journal.appendFile(`${JSON.stringify({at: new Date().toISOString(), ...entry})}\n`);
    await journal.sync();
  }

  async function request(name, args = {}) {
    const response = await client.request('tools/call', {name, arguments: args});
    const result = payload(response);
    const loggedResult = name === 'tflex_connect' && result ? {...result, session_id: undefined} : result;
    await record({name, args, result: loggedResult, is_error: Boolean(response.isError)});
    return {result, isError: Boolean(response.isError)};
  }

  function requireSuccess(name, {result, isError}) {
    check(!isError && result?.status === 'succeeded',
      `${name}: ${result?.error_code ?? result?.error?.message ?? result?.status ?? 'no result'}`);
    return result;
  }

  async function call(name, args = {}) {
    return requireSuccess(name, await request(name, args));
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
      !['running', 'outcome_unknown', 'committed_unverified'].includes(result.status),
    `${id}: unresolved outcome for ${input.operation_id}`);
    pending = undefined;
    requireSuccess(id, response);
    const document = result.context?.document;
    check(result.context?.instance_id === instance && (id === 'close_test_document' ? document === null :
      document?.document_id && Number.isInteger(document.revision) &&
        (!input.document_id || document.document_id === input.document_id)), `${id}: pinned document mismatch`);
    context = result.context;
    return result;
  }

  async function save(filename) {
    const file = path.join(directory, filename);
    const result = await run('save_document', {path: file});
    const artifact = await fileEvidence(file);
    await record({phase: 'saved', ...artifact});
    return {result, artifact};
  }

  async function checkContext() {
    const snapshot = await call('tflex_get_context');
    check(snapshot.instance_id === instance && snapshot.document?.document_id === context.document.document_id &&
      snapshot.document.revision === context.document.revision, 'The pinned document changed during PDF export');
  }

  async function exportPdf(filename) {
    const file = path.join(directory, filename);
    await checkContext();
    const result = await call('tflex_export_drawing_pdf', {page_name: sheet, path: file});
    await checkContext();
    const artifact = await fileEvidence(file);
    check(artifact.bytes === result.bytes, 'Exported PDF length differs from the bridge report');
    return artifact;
  }

  try {
    await record({phase: 'start', runId, pid, originalDiameter, updatedDiameter, length, leaderSettings: endLeader, limitations});
    client = new McpClient(server, {env: {TFLEX_RESEARCH_MODE: '1'}});
    await client.initialize();
    const {instances} = await call('tflex_discover_instances');
    const target = instances.find(item => item.pid === pid && item.reachable);
    check(target?.instance_id, `Dedicated CAD PID ${pid} is not reachable`);
    check(!expectedInstance || target.instance_id === expectedInstance, 'CAD lifetime changed between test documents');
    const connection = await call('tflex_connect', {process_id: pid});
    instance = connection.instance_id;
    check(connection.pid === pid && instance === target.instance_id, 'CAD lifetime changed after discovery');
    check(Array.isArray(connection.documents) && connection.documents.length === 0, 'Dedicated CAD must be empty');
    check(connection.drawing_annotations_version >= 13 && connection.drawing_view_position === true &&
      connection.drawing_end_diameter_candidate === true, 'The installed bridge lacks the required drawing support');
    check(endLeader.arrow_own_size === undefined || connection.drawing_annotations_version >= 22,
      `${arrowOwnSizeEnvironmentVariable} requires bridge drawing annotations version 22 or newer`);
    check(endLeader.arrow_type === undefined || connection.drawing_annotations_version >= 23,
      'An explicit leader arrow type requires bridge drawing annotations version 23 or newer');

    await run('create_document');
    await run('activate_test_document');
    check(context.document.active === true, 'The owned test document is not active');
    const cylinder = await run('create_cylinder', {diameter_mm: originalDiameter, height_mm: length, axis: 'Z', center_mm: [0, 0, 0],
      expected: {body_count: 1, size_mm: [originalDiameter, originalDiameter, length], volume_mm3: volume(originalDiameter)}});
    const created = verifyCylinder(cylinder, originalDiameter, 'Created model');
    check(cylinder.created_ref?.id === created.ref.id, 'Cylinder creation returned a different operation ID');

    const drawing = await run('create_flange_drawing', {section_kind: 'simple', view_scale: 1,
      end_position_mm: endPosition, section_position_mm: sectionPosition, end_leader: endLeader});
    const before = inspectDrawing(drawing.drawing_evidence, originalDiameter, undefined, endLeader.arrow_own_size, endLeader.arrow_type);
    await record({phase: 'before_resize', drawing: before, model: created.measurement});
    const baselinePdf = await exportPdf('baseline.pdf');
    const baseline = await save('baseline-38.grb');

    const {ref: targetRef} = verifyCylinder(baseline.result, originalDiameter, 'Before resize', created.ref.id);
    const resized = await run('test_resize_cylinder', {target_ref: targetRef, diameter_mm: updatedDiameter,
      expected: {body_count: 1, size_mm: [updatedDiameter, updatedDiameter, length], volume_mm3: volume(updatedDiameter),
        volume_delta_mm3: volume(updatedDiameter) - volume(originalDiameter)}});
    check(resized.created_ref?.id === targetRef.id && resized.created_ref.document_id === targetRef.document_id,
      'Resize did not return the original cylinder');
    verifyCylinder(resized, updatedDiameter, 'After resize', targetRef.id);

    const rebuilt = await run('regenerate_flange_drawing');
    check(rebuilt.drawing_evidence?.regenerated === true, 'Drawing regeneration after resize was not confirmed');
    const rebuiltModel = verifyCylinder(rebuilt, updatedDiameter, 'Rebuilt model', targetRef.id);
    const after = inspectDrawing(rebuilt.drawing_evidence, updatedDiameter, before, endLeader.arrow_own_size, endLeader.arrow_type);
    await record({phase: 'after_rebuild', drawing: after, model: rebuiltModel.measurement});
    const updatedPdf = await exportPdf('updated.pdf');
    const updated = await save('updated-48.grb');
    check(updated.artifact.sha256 !== baseline.artifact.sha256, 'The updated GRB matches the baseline unexpectedly');
    await run('close_test_document');

    const opened = await run('open_document', {path: updated.artifact.file});
    verifyCylinder(opened, updatedDiameter, 'Reopened model');
    await run('activate_test_document');
    check(context.document.active === true, 'The reopened test document is not active');
    const reopened = await run('regenerate_flange_drawing');
    check(reopened.drawing_evidence?.regenerated === true, 'Drawing regeneration after reopening was not confirmed');
    const reopenedModel = verifyCylinder(reopened, updatedDiameter, 'Reopened and rebuilt model');
    const afterReopen = inspectDrawing(reopened.drawing_evidence, updatedDiameter, after, endLeader.arrow_own_size, endLeader.arrow_type);
    await record({phase: 'after_reopen', drawing: afterReopen, model: reopenedModel.measurement});
    const reopenedPdf = await exportPdf('reopened.pdf');

    // Regeneration may mark the document changed. Save a new copy so the owned document can be closed.
    const reopenedCopy = await save('reopened-regenerated-48.grb');
    await run('close_test_document');
    for (const artifact of [baseline.artifact, updated.artifact]) {
      check((await fileEvidence(artifact.file)).sha256 === artifact.sha256, `The saved GRB changed: ${artifact.file}`);
    }

    const observations = {before, after, afterReopen};
    const failedChecks = Object.entries(observations).flatMap(([phase, evidence]) =>
      Object.entries(evidence.checks).filter(([, passed]) => passed !== true).map(([name]) => `${phase}.${name}`));
    const summary = {status: failedChecks.length ? 'native_checks_failed' : 'native_checks_passed', runId, pid, instance_id: instance,
      bridge_sha256: connection.versions?.bridge_sha256, journalPath, failed_checks: failedChecks, observations,
      operation_ids: {create_drawing: drawing.operation_id, resize: resized.operation_id, rebuild: rebuilt.operation_id,
        reopen: opened.operation_id, rebuild_reopened: reopened.operation_id},
      files: {baseline: baseline.artifact, updated: updated.artifact, reopenedCopy: reopenedCopy.artifact, baselinePdf, updatedPdf, reopenedPdf},
      printed_appearance: 'pending_visual_review', limitations};
    await record({phase: 'finished', ...summary});
    return summary;
  } catch (error) {
    await record({phase: 'stopped', error: error.message, pending_request: pending, pinned_document: context?.document});
    throw new Error(`${error.message}. Journal: ${journalPath}${pending ? `. Inspect operation ${pending.operation_id} before retrying` : ''}`);
  } finally {
    try {
      if (instance && !pending) await call('tflex_disconnect');
    } finally {
      client?.close();
      await journal.close();
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
