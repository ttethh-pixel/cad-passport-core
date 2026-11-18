import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpClient, payload } from '../tests/mcp-client.mjs';

const usage = 'Usage: node scripts/probe-radial-angle.mjs <dedicated-empty-cad-pid> <output-directory>';
const sheet = 'ПС 28.00.009 — Торцевой вид и разрез';
const scale = 2;
const endPosition = [300, 180];
const angle = 295;
const radius = 0.5;

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function nearPoint(actual, expected) {
  return actual?.length === 2 && actual.every((value, index) => Math.abs(value - expected[index]) < 0.001);
}

async function main([pidText, output, ...extra]) {
  if (pidText === '--help' && !output) {
    console.log(usage);
    return;
  }
  const pid = Number(pidText);
  check(Number.isSafeInteger(pid) && pid > 0 && output && !extra.length, usage);
  const runId = randomUUID();
  const directory = path.resolve(output, `radial-angle-${runId}`);
  await mkdir(path.dirname(directory), {recursive: true});
  await mkdir(directory);
  const journalPath = path.join(directory, 'journal.jsonl');
  const journal = await open(journalPath, 'ax');
  const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
  const client = new McpClient(server, {env: {TFLEX_RESEARCH_MODE: '1'}});
  let instance, context, pending;

  async function record(entry) {
    await journal.appendFile(`${JSON.stringify({at: new Date().toISOString(), ...entry})}\n`);
    await journal.sync();
  }

  async function call(name, args = {}) {
    const response = await client.request('tools/call', {name, arguments: args});
    const result = payload(response);
    const loggedResult = name === 'tflex_connect' && result ? {...result, session_id: undefined} : result;
    await record({name, args, result: loggedResult, is_error: Boolean(response.isError)});
    check(!response.isError && result?.status === 'succeeded', `${name}: ${result?.error?.message ?? result?.status ?? 'no result'}`);
    return result;
  }

  async function run(id, args = {}) {
    const request = {id, args, operation_id: randomUUID()};
    if (context?.document) {
      request.document_id = context.document.document_id;
      request.expected_revision = context.document.revision;
    }
    pending = request;
    await record({phase: 'intent', instance_id: instance, request});
    const result = await call('tflex_run', request);
    check(result.operation_id === request.operation_id && result.context?.instance_id === instance,
      `${id}: mutation identity mismatch`);
    const document = result.context.document;
    check(id === 'close_test_document' ? document === null : document?.document_id &&
      (!request.document_id || request.document_id === document.document_id), `${id}: pinned document mismatch`);
    context = result.context;
    pending = undefined;
    return result;
  }

  async function exportPdf(filename) {
    const snapshot = await call('tflex_get_context');
    check(snapshot.instance_id === instance && snapshot.document?.document_id === context.document.document_id &&
      snapshot.document?.revision === context.document.revision, 'Pinned document changed before PDF export');
    const pdfPath = path.join(directory, filename);
    const exported = await call('tflex_export_drawing_pdf', {page_name: sheet, path: pdfPath});
    const file = await readFile(pdfPath);
    check(file.length > 0 && file.length === exported.bytes, `Invalid PDF export ${filename}`);
    return {path: pdfPath, sha256: createHash('sha256').update(file).digest('hex')};
  }

  try {
    await record({phase: 'start', runId, pid, angle_deg: angle, view_scale: scale});
    await client.initialize();
    const {instances} = await call('tflex_discover_instances');
    const target = instances.find(item => item.pid === pid && item.reachable);
    check(target?.instance_id, `Dedicated CAD PID ${pid} is not reachable`);
    const connection = await call('tflex_connect', {process_id: pid});
    instance = connection.instance_id;
    check(connection.pid === pid && instance === target.instance_id, 'CAD lifetime changed after discovery');
    check(Array.isArray(connection.documents) && connection.documents.length === 0, 'Dedicated CAD must be empty');
    check(connection.drawing_annotations_version >= 20, 'The corrected radial angle requires bridge version 20 or newer');

    await run('create_document');
    await run('activate_test_document');
    check(context.document.active === true, 'The owned test document is not active');
    const block = await run('create_block', {x_mm: 10, y_mm: 8, z_mm: 6, center_mm: [0, 0, 0]});
    const edges = await call('tflex_list_edges', {target_ref: block.created_ref,
      bounds: {min_mm: [5, 4, -3], max_mm: [5, 4, 3], tolerance_mm: 0.001}});
    check(edges.matched_count === 1 && edges.edges?.length === 1 && edges.edges[0].ref,
      'Expected one vertical edge at x=5, y=4');
    await run('fillet_edges', {edge_refs: [edges.edges[0].ref], radius_mm: radius});
    const result = await run('create_flange_drawing', {section_kind: 'simple', view_scale: scale,
      end_position_mm: endPosition, section_position_mm: [100, 180]});
    const evidence = result.drawing_evidence;
    const end = evidence?.views?.find(view => view.role === 'end_view');
    const arcs = end?.contours?.filter(outline => !outline.service && outline.arc_in_projection_page_mm);
    const arc = arcs?.[0]?.arc_in_projection_page_mm;
    check(arcs?.length === 1 && nearPoint(arc.center, [9, -7]) && nearPoint(arc.start, [9, -8]) &&
      nearPoint(arc.end, [10, -7]) && Math.abs(arc.radius - radius * scale) < 0.001 && arc.view_scale === scale,
    'Expected the unique R0.5 quarter arc on the end view');
    const views = evidence.drawing_views?.filter(view => view.page === sheet && view.shown_page === end.source_page);
    const basis = views?.[0]?.mapped_basis;
    check(views?.length === 1 && views[0].visible && !views[0].clipping && nearPoint(basis?.[0], endPosition) &&
      nearPoint(basis[1], [301, 180]) && nearPoint(basis[2], [300, 181]), 'Unexpected end view mapping to the sheet');
    const center = [basis[0][0] + arc.center[0], basis[0][1] + arc.center[1]];
    check(evidence.dimensions?.length === 0, 'The baseline already has dimensions');
    const baseline = await exportPdf('baseline.pdf');

    const {drawing_evidence: annotated} = await run('add_end_radial_dimension', {end_radial: {
      center_x_mm: arc.center[0] / scale, center_y_mm: arc.center[1] / scale, radius_mm: radius,
      start_x_mm: arc.start[0] / scale, start_y_mm: arc.start[1] / scale,
      end_x_mm: arc.end[0] / scale, end_y_mm: arc.end[1] / scale, angle_deg: angle, offset_mm: 10,
    }});
    const dimension = annotated?.dimensions?.[0];
    check(annotated?.dimensions?.length === 1 && dimension.native_type === 'CircularDimension' &&
      dimension.circular_type === 'Radial' && dimension.prefix_symbol === 'Radius' && dimension.circular_units === 'MetricComma' && dimension.value_text === 'R0,5' && dimension.page === end.source_page &&
      dimension.linked_outline_count === 1 && Math.abs(dimension.value - radius) < 0.001,
    'Expected the native R0.5 dimension associated with the end view');
    const dimensioned = await exportPdf('dimensioned.pdf');
    check(baseline.sha256 !== dimensioned.sha256, 'The export did not change after adding the dimension');
    const drawingPath = path.join(directory, 'radial-angle.grb');
    await run('save_document', {path: drawingPath});
    check((await readFile(drawingPath)).length > 0, 'The saved test GRB is empty');
    await run('close_test_document');

    const summary = {status: 'exported', runId, journalPath, drawingPath, baseline, dimensioned,
      center_mm: center, radius_mm: arc.radius, angle_deg: angle};
    await record({phase: 'finished', ...summary});
    console.log(JSON.stringify(summary, null, 2));
  } catch (error) {
    await record({phase: 'stopped', error: String(error.message), pending_operation_id: pending?.operation_id});
    throw new Error(`${error.message}. Journal: ${journalPath}${pending ? `. Inspect operation ${pending.operation_id} before retrying` : ''}`);
  } finally {
    client.close();
    await journal.close();
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
