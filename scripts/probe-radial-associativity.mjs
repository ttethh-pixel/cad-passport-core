import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, open, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpClient, payload } from '../tests/mcp-client.mjs';

const usage = 'Usage: node scripts/probe-radial-associativity.mjs <build-pid> <reopen-pid> <output-directory>';
const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
const sheet = 'ПС 28.00.009 — Торцевой вид и разрез';
const dimensions = [10, 8, 6];
const endPosition = [300, 180];
const sectionPosition = [100, 180];
const scale = 2;
const angle = 295;
const original = {radius: 0.5, text: 'R0,5'};
const updated = {radius: 0.8, text: 'R0,8'};
const limitations = [
  'Research mode only. Use two dedicated empty T-FLEX CAD instances with drawing annotations version 20 or newer and the same bridge build.',
  'The creation operation verifies the selected arc directly. Regeneration exposes the link count, without the linked outline ID or geometry.',
  'When the layout diagnostic is available, it also verifies the dimension object ID within the build process. No cross-process ID equality is required.',
  'PDF exports are for separate visual review of the arrow, text and placement. A native check does not establish printed appearance.',
  'The independent bridge cannot acquire ownership of a GRB saved in the build process. Close its disposable reopened copy without saving in the dedicated reader.',
];

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function near(actual, expected) {
  return Number.isFinite(actual) && Math.abs(actual - expected) < 0.001;
}

function sameVector(actual, expected) {
  return Array.isArray(actual) && actual.length === expected.length &&
    actual.every((value, index) => near(value, expected[index]));
}

function volume(radius) {
  const [width, depth, height] = dimensions;
  return height * (width * depth - (1 - Math.PI / 4) * radius ** 2);
}

function readArc(evidence, radius) {
  const views = evidence?.views?.filter(view => view.role === 'end_view');
  const view = views?.[0];
  check(views?.length === 1 && view.source_page, 'Expected one end projection with a source page');
  const arcs = view.contours?.filter(contour => !contour.service && contour.arc_in_projection_page_mm);
  const arc = arcs?.[0]?.arc_in_projection_page_mm;
  const [x, y] = [5 * scale, -4 * scale];
  const scaledRadius = radius * scale;
  check(arcs?.length === 1 && near(arc.radius, scaledRadius) && arc.view_scale === scale &&
    sameVector(arc.center, [x - scaledRadius, y + scaledRadius]) &&
    sameVector(arc.start, [x - scaledRadius, y]) && sameVector(arc.end, [x, y + scaledRadius]),
  `Expected one R${radius} quarter arc drawn at scale ${scale}:1`);

  const displays = evidence.drawing_views?.filter(item => item.page === sheet && item.shown_page === view.source_page);
  const basis = displays?.[0]?.mapped_basis;
  check(displays?.length === 1 && displays[0].visible === true && displays[0].clipping === false &&
    sameVector(basis?.[0], endPosition) && sameVector(basis[1], [301, 180]) && sameVector(basis[2], [300, 181]),
  'Unexpected end-view mapping to the sheet');
  return {page: view.source_page, arc, sheet_center_mm: arc.center.map((value, index) => value + endPosition[index])};
}

function readDimension(evidence, expected, phase) {
  const geometry = readArc(evidence, expected.radius);
  const dimension = evidence.dimensions?.[0];
  check(evidence.dimensions?.length === 1 && dimension?.native_type === 'CircularDimension' &&
    dimension.circular_type === 'Radial' && dimension.prefix_symbol === 'Radius' &&
    dimension.circular_units === 'MetricComma' && dimension.page === geometry.page &&
    near(dimension.value, expected.radius) && dimension.value_text === expected.text &&
    dimension.linked_to_view_outline === true && dimension.linked_outline_count === 1,
  `${phase}: expected one native ${expected.text} dimension with one outline dependency on the end projection page`);
  return {...geometry, dimension};
}

async function fileEvidence(file) {
  const data = await readFile(file);
  check(data.length > 0, `Empty artifact ${file}`);
  return {file, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex')};
}

async function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage);
    console.log('Changes a fillet from R0,5 to R0,8 and checks the existing radial dimension after rebuild and independent reopen.');
    console.log(limitations.join('\n'));
    return;
  }
  const [buildPid, reopenPid] = args.slice(0, 2).map(Number);
  const output = args[2];
  check(args.length === 3 && output && [buildPid, reopenPid].every(pid => Number.isSafeInteger(pid) && pid > 0) &&
    buildPid !== reopenPid, usage);

  const runId = randomUUID();
  const directory = path.resolve(output, `radial-associativity-${runId}`);
  await mkdir(path.dirname(directory), {recursive: true});
  await mkdir(directory);
  const journalPath = path.join(directory, 'journal.jsonl');
  const journal = await open(journalPath, 'ax');
  let client, connection, context, pending;

  async function record(entry) {
    await journal.appendFile(`${JSON.stringify({at: new Date().toISOString(), ...entry})}\n`);
    await journal.sync();
  }

  async function request(name, args = {}) {
    const response = await client.request('tools/call', {name, arguments: args});
    const result = payload(response);
    const logged = name === 'tflex_connect' && result ? {...result, session_id: undefined} : result;
    await record({name, instance_id: connection?.instance_id, args, result: logged, is_error: Boolean(response.isError)});
    return {result, isError: Boolean(response.isError)};
  }

  function success(name, {result, isError}) {
    check(!isError && result?.status === 'succeeded',
      `${name}: ${result?.error_code ?? result?.error?.message ?? result?.status ?? 'no result'}`);
    return result;
  }

  async function call(name, args = {}) {
    return success(name, await request(name, args));
  }

  async function connect(identity) {
    connection = await call('tflex_connect', {process_id: identity.pid});
    check(connection.pid === identity.pid && connection.instance_id === identity.instance_id,
      `CAD lifetime changed after discovery for PID ${identity.pid}`);
    check(Array.isArray(connection.documents) && connection.documents.length === 0,
      `Dedicated CAD PID ${identity.pid} must be empty`);
    check(connection.drawing_annotations_version >= 20 && connection.drawing_view_position === true &&
      connection.versions?.bridge_sha256, 'The installed bridge does not report the required drawing support and build hash');
    return connection;
  }

  async function disconnect() {
    await call('tflex_disconnect');
    connection = undefined;
    context = undefined;
  }

  async function run(id, args = {}) {
    const input = {id, args, operation_id: randomUUID()};
    if (context?.document) {
      input.document_id = context.document.document_id;
      input.expected_revision = context.document.revision;
    }
    await record({phase: 'intent', instance_id: connection.instance_id, request: input});
    pending = input;
    const response = await request('tflex_run', input);
    const {result} = response;
    check(result?.operation_id === input.operation_id && result.instance_id === connection.instance_id &&
      !['running', 'outcome_unknown', 'committed_unverified'].includes(result.status),
    `${id}: unresolved outcome for ${input.operation_id}`);
    pending = undefined;
    success(id, response);

    const document = result.context?.document;
    check(result.context?.instance_id === connection.instance_id && (id === 'close_test_document' ? document === null :
      document?.document_id && Number.isInteger(document.revision) &&
      (!input.document_id || input.document_id === document.document_id)), `${id}: pinned document mismatch`);
    context = result.context;
    return result;
  }

  function checkSnapshot(snapshot) {
    check(snapshot?.instance_id === connection.instance_id && snapshot.document?.document_id === context.document.document_id &&
      snapshot.document.revision === context.document.revision, 'The pinned document changed during inspection');
  }

  async function inspectFillet(radius, phase, expectedId) {
    const {measurement, context: snapshot} = await call('tflex_measure');
    checkSnapshot(snapshot);
    const operations = snapshot.operations?.filter(operation => operation.top_level);
    const fillet = operations?.[0];
    const ref = fillet?.ref;
    check(operations?.length === 1 && fillet.type === 'EdgeBlending' && ref?.kind === 'operation' &&
      ref.document_id === context.document.document_id && ref.revision === context.document.revision &&
      Number.isInteger(ref.id) && (expectedId === undefined || ref.id === expectedId),
    `${phase}: expected one top-level fillet with a current reference`);
    check(measurement?.valid === true && measurement.body_count === 1 && near(measurement.volume_mm3, volume(radius)) &&
      sameVector(measurement.size_mm, dimensions) && sameVector(measurement.min_mm, [-5, -4, -3]) &&
      sameVector(measurement.max_mm, [5, 4, 3]), `${phase}: volume or bounds differ from the analytical model`);
    return {ref, measurement, expected_volume_mm3: volume(radius)};
  }

  async function inspectDimensionId(page) {
    if (connection.flange_dimension_layout_diagnostic !== true) return null;
    const result = await call('tflex_inspect_flange_dimension_layout');
    const revision = context.document.revision;
    check(result.instance_id === connection.instance_id && result.document_id === context.document.document_id &&
      result.revision_read_start === revision && result.revision_read_end === revision && result.page_name === sheet,
    'The layout diagnostic did not read the pinned drawing revision');
    const dimension = result.dimensions?.[0];
    check(result.dimensions?.length === 1 && dimension?.native_type === 'CircularDimension' &&
      dimension.page === page && dimension.object_id, 'Expected an object ID for the only circular dimension');
    return dimension.object_id;
  }

  async function exportPdf(filename) {
    checkSnapshot(await call('tflex_get_context'));
    const file = path.join(directory, filename);
    const result = await call('tflex_export_drawing_pdf', {page_name: sheet, path: file});
    checkSnapshot(await call('tflex_get_context'));
    const artifact = await fileEvidence(file);
    check(artifact.bytes === result.bytes, 'Exported PDF length differs from the bridge report');
    return artifact;
  }

  async function save(filename) {
    const file = path.join(directory, filename);
    await run('save_document', {path: file});
    return fileEvidence(file);
  }

  try {
    await record({phase: 'start', runId, buildPid, reopenPid, scale, angle_deg: angle, original, updated, limitations});
    client = new McpClient(server, {env: {TFLEX_RESEARCH_MODE: '1'}});
    await client.initialize();
    const {instances} = await call('tflex_discover_instances');
    const build = instances.find(item => item.pid === buildPid && item.reachable);
    const reader = instances.find(item => item.pid === reopenPid && item.reachable);
    check(build?.instance_id && reader?.instance_id && build.instance_id !== reader.instance_id,
      'Both dedicated CAD lifetimes must be reachable');
    const readerConnection = await connect(reader);
    await disconnect();
    const buildConnection = await connect(build);
    check(buildConnection.versions.bridge_sha256 === readerConnection.versions.bridge_sha256,
      'Both isolated CAD instances must load the same bridge build');

    await run('create_document');
    await run('activate_test_document');
    check(context.document.active === true, 'The owned test document is not active');
    const [x_mm, y_mm, z_mm] = dimensions;
    const block = await run('create_block', {x_mm, y_mm, z_mm, center_mm: [0, 0, 0]});
    const edges = await call('tflex_list_edges', {target_ref: block.created_ref,
      bounds: {min_mm: [5, 4, -3], max_mm: [5, 4, 3], tolerance_mm: 0.001}});
    check(edges.matched_count === 1 && edges.edges?.length === 1 && edges.edges[0].ref,
      'Expected a unique vertical edge at x=5, y=4');
    const fillet = await run('fillet_edges', {edge_refs: [edges.edges[0].ref], radius_mm: original.radius});
    check(Number.isInteger(fillet.created_ref?.id), 'Fillet creation returned no operation ID');
    const filletId = fillet.created_ref.id;
    await inspectFillet(original.radius, 'Created fillet', filletId);

    const {drawing_evidence: baselineDrawing} = await run('create_flange_drawing', {section_kind: 'simple', view_scale: scale,
      end_position_mm: endPosition, section_position_mm: sectionPosition});
    const {arc} = readArc(baselineDrawing, original.radius);
    check(baselineDrawing.dimensions?.length === 0, 'Unexpected dimensions on the baseline');
    const unannotatedPdf = await exportPdf('baseline-without-dimension.pdf');
    const annotated = await run('add_end_radial_dimension', {end_radial: {
      center_x_mm: arc.center[0] / scale, center_y_mm: arc.center[1] / scale, radius_mm: original.radius,
      start_x_mm: arc.start[0] / scale, start_y_mm: arc.start[1] / scale,
      end_x_mm: arc.end[0] / scale, end_y_mm: arc.end[1] / scale, angle_deg: angle, offset_mm: 10,
    }});
    const before = readDimension(annotated.drawing_evidence, original, 'Created');
    const originalDimensionId = await inspectDimensionId(before.page);
    const baselinePdf = await exportPdf('baseline-R0_5.pdf');
    const baseline = await save('baseline-R0_5.grb');

    const beforeResize = await inspectFillet(original.radius, 'Before resize', filletId);
    const resized = await run('test_resize_fillet', {target_ref: beforeResize.ref, radius_mm: updated.radius});
    check(resized.created_ref?.id === filletId && resized.created_ref.document_id === beforeResize.ref.document_id,
      'The resize did not return the original fillet operation');
    const afterResize = await inspectFillet(updated.radius, 'After resize', filletId);
    const rebuilt = await run('regenerate_flange_drawing');
    check(rebuilt.drawing_evidence?.regenerated === true, 'Drawing regeneration after resize was not confirmed');
    const after = readDimension(rebuilt.drawing_evidence, updated, 'Rebuilt');
    check(after.page === before.page, 'Drawing regeneration changed the end projection page');
    const rebuiltDimensionId = await inspectDimensionId(after.page);
    check(rebuiltDimensionId === originalDimensionId, 'Drawing regeneration replaced the dimension object');
    const afterRebuild = await inspectFillet(updated.radius, 'After drawing rebuild', filletId);
    const updatedPdf = await exportPdf('updated-R0_8.pdf');
    const final = await save('updated-R0_8.grb');
    check(final.sha256 !== baseline.sha256, 'The updated GRB matches the baseline unexpectedly');
    await run('close_test_document');
    await disconnect();

    const reopenedPath = path.join(directory, 'reader-copy-R0_8.grb');
    await copyFile(final.file, reopenedPath, constants.COPYFILE_EXCL);
    const readerCopy = await fileEvidence(reopenedPath);
    check(readerCopy.sha256 === final.sha256, 'The independent reader copy differs from the build artifact');
    const reopenedConnection = await connect(reader);
    check(reopenedConnection.versions.bridge_sha256 === buildConnection.versions.bridge_sha256, 'The reader bridge build changed');
    await run('open_document', {path: readerCopy.file});
    await inspectFillet(updated.radius, 'Opened in the independent CAD');
    const opened = await run('regenerate_flange_drawing');
    check(opened.drawing_evidence?.regenerated === true, 'Drawing regeneration after reopening was not confirmed');
    const reopened = readDimension(opened.drawing_evidence, updated, 'Reopened and rebuilt');
    const reopenedDimensionId = await inspectDimensionId(reopened.page);
    const reopenedModel = await inspectFillet(updated.radius, 'Reopened and rebuilt');
    const reopenedPdf = await exportPdf('reopened-R0_8.pdf');
    for (const artifact of [baseline, final, readerCopy]) {
      check((await fileEvidence(artifact.file)).sha256 === artifact.sha256, `The saved GRB changed: ${artifact.file}`);
    }

    const summary = {status: 'native_checks_passed', runId, journalPath, limitations,
      instance_ids: {build: build.instance_id, reader: reader.instance_id},
      bridge_sha256: buildConnection.versions.bridge_sha256,
      operation_ids: {annotation: annotated.operation_id, resize: resized.operation_id},
      dimension_ids: {created: originalDimensionId, rebuilt: rebuiltDimensionId, reopened: reopenedDimensionId},
      drawing_evidence: {before, after, reopened},
      model_evidence: {beforeResize, afterResize, afterRebuild, reopened: reopenedModel},
      files: {baseline, updated: final, readerCopy, unannotatedPdf, baselinePdf, updatedPdf, reopenedPdf},
      reader_document: {status: 'open_disposable_copy', path: readerCopy.file},
      printed_appearance: 'pending'};
    await disconnect();
    await record({phase: 'finished', ...summary});
    console.log(JSON.stringify(summary, null, 2));
  } catch (error) {
    await record({phase: 'stopped', error: error.message, instance_id: connection?.instance_id,
      pending_request: pending, pinned_document: context?.document});
    throw new Error(`${error.message}. Journal: ${journalPath}${pending ? `. Inspect operation ${pending.operation_id} before retrying` : ''}`);
  } finally {
    try {
      if (connection && !pending) await call('tflex_disconnect');
    } finally {
      client?.close();
      await journal.close();
    }
  }
}

main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
