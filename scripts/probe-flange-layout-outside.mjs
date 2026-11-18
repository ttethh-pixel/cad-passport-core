import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpClient, payload } from '../tests/mcp-client.mjs';

const usage = 'Usage: node scripts/probe-flange-layout-outside.mjs <dedicated-empty-cad-pid> <output-directory>';
const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
const sheetName = 'ПС 28.00.009 — Торцевой вид и разрез';
const size = [10.5, 8, 6];
const selector = {mid_x_mm: 0, mid_y_mm: size[1] / 2, length_mm: size[0], offset_mm: 500};
const expectedSheet = [0, 0, 420, 297];
const outsideRejection = /DRAWING_DIMENSION_OUTSIDE_(?:FRAME|SHEET)/;

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function usableRectangle(box) {
  return Array.isArray(box) && box.length === 4 && box.every(Number.isFinite) && box[0] < box[2] && box[1] < box[3];
}

function verifyOutside(layout, dimensionId) {
  check(layout.page_name === sheetName && usableRectangle(layout.sheet_bounds_mm) &&
    layout.sheet_bounds_mm.every((value, index) => Math.abs(value - expectedSheet[index]) < 0.001),
  'Expected the A3 training flange sheet');
  const dimension = layout.dimensions?.[0];
  check(layout.dimensions?.length === 1 && dimension?.object_id === dimensionId &&
    dimension.native_type === 'LinearDimension' && dimension.membership === 'projection_page',
  'Expected the single linear dimension created on the end projection');
  check(dimension.sheet_placement === 'candidate_outside',
    `Expected candidate_outside, got ${dimension.sheet_placement ?? 'missing'}`);

  const candidate = dimension.sheet_bounds_candidate;
  check(candidate?.status === 'candidate_unverified' && usableRectangle(candidate.bounds_mm),
    'Expected finite transformed candidate bounds');
  const [left, bottom, right, top] = candidate.bounds_mm;
  const [sheetLeft, sheetBottom, sheetRight, sheetTop] = layout.sheet_bounds_mm;
  check(left < sheetLeft || bottom < sheetBottom || right > sheetRight || top > sheetTop,
    'The transformed candidate bounds do not extend beyond the sheet');
}

async function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage);
    console.log('Use a visible, empty test CAD with drawing annotations version 17 or newer and the flange layout diagnostic.');
    console.log('Saves a GRB, report.json and journal.jsonl in a unique subdirectory.');
    return;
  }

  const [pidText, output] = args;
  const pid = Number(pidText);
  check(args.length === 2 && Number.isSafeInteger(pid) && pid > 0 && output, usage);
  const runId = randomUUID();
  const directory = path.resolve(output, `flange-layout-outside-${runId}`);
  await mkdir(path.dirname(directory), {recursive: true});
  await mkdir(directory);
  const reportPath = path.join(directory, 'report.json');
  const journalPath = path.join(directory, 'journal.jsonl');
  const journal = await open(journalPath, 'ax');
  const report = {runId, pid, selector, expected_sheet_placement: 'candidate_outside', reportPath, journalPath};
  let client, context, instance, connected, pending;

  async function record(entry) {
    await journal.appendFile(`${JSON.stringify({at: new Date().toISOString(), ...entry})}\n`);
    await journal.sync();
  }

  async function call(name, toolArgs = {}) {
    const response = await client.request('tools/call', {name, arguments: toolArgs});
    const result = payload(response);
    const loggedResult = name === 'tflex_connect' && result ? {...result, session_id: undefined} : result;
    await record({name, args: toolArgs, result: loggedResult, is_error: Boolean(response.isError)});
    return {result, isError: Boolean(response.isError)};
  }

  function requireSuccess(name, {result, isError}) {
    check(!isError && result?.status === 'succeeded',
      `${name}: ${result?.error_code ?? result?.error?.message ?? result?.status ?? 'no result'}`);
    return result;
  }

  async function run(id, operationArgs = {}) {
    const request = {id, args: operationArgs, operation_id: randomUUID()};
    if (context?.document) {
      request.document_id = context.document.document_id;
      request.expected_revision = context.document.revision;
    }
    await record({phase: 'intent', instance_id: instance, request});
    pending = request;
    const response = await call('tflex_run', request);
    const {result} = response;
    if (id === 'add_end_linear_dimension') {
      const rejection = [result?.error_code, result?.error?.message].find(value => outsideRejection.test(value ?? ''));
      if (rejection) {
        report.status = 'offset_rejected';
        report.rejection = rejection;
      }
    }
    check(result?.operation_id === request.operation_id && result.instance_id === instance &&
      !['running', 'outcome_unknown'].includes(result.status), `${id}: unresolved outcome for ${request.operation_id}`);
    pending = undefined;
    requireSuccess(id, response);
    const document = result.context?.document;
    check(result.context?.instance_id === instance && (id === 'close_test_document' ? document === null :
      document?.document_id && Number.isInteger(document.revision) &&
        (!request.document_id || request.document_id === document.document_id)), `${id}: pinned document mismatch`);
    context = result.context;
    return result;
  }

  async function readPinnedRevision() {
    const read = requireSuccess('tflex_get_context', await call('tflex_get_context'));
    check(read.instance_id === instance && read.document?.document_id === context.document.document_id &&
      Number.isInteger(read.document.revision), 'Context read returned a different CAD lifetime or document');
    return read.document.revision;
  }

  try {
    await record({phase: 'start', runId, pid, size_mm: size, selector});
    client = new McpClient(server, {env: {TFLEX_RESEARCH_MODE: '1', TFLEX_RESEARCH_OMIT_DRAWING_FRAME: '1'}});
    await client.initialize();
    const {instances} = requireSuccess('tflex_discover_instances', await call('tflex_discover_instances', {process_id: pid}));
    const target = instances.find(item => item.pid === pid && item.reachable);
    check(target?.instance_id, `Dedicated CAD PID ${pid} is not reachable`);
    const connection = requireSuccess('tflex_connect', await call('tflex_connect', {process_id: pid}));
    connected = true;
    check(connection.pid === pid && connection.instance_id === target.instance_id, 'CAD lifetime changed after discovery');
    report.instance_id = instance = connection.instance_id;
    report.bridge_versions = connection.versions;
    check(Array.isArray(connection.documents) && connection.documents.length === 0, 'Dedicated CAD must be empty');
    check(connection.flange_dimension_layout_diagnostic === true,
      'BRIDGE_UPDATE_REQUIRED: flange dimension layout diagnostic is unsupported');
    check(connection.drawing_annotations_version >= 17, 'End-view linear dimensions require bridge annotations version 17 or newer');

    await run('create_document');
    await run('activate_test_document');
    check(context.document.active === true, 'The owned test document is not active');
    await run('create_block', {x_mm: size[0], y_mm: size[1], z_mm: size[2], center_mm: [0, 0, 0],
      expected: {body_count: 1, size_mm: size, volume_mm3: size[0] * size[1] * size[2]}});
    const {drawing_evidence: baseline} = await run('create_flange_drawing', {section_kind: 'simple', view_scale: 1,
      end_position_mm: [300, 180], section_position_mm: [100, 180]});
    check(baseline?.dimensions?.length === 0, 'Expected an initial sheet without dimensions');

    const {drawing_evidence: annotated} = await run('add_end_linear_dimension', {end_linear: selector});
    const binding = annotated?.end_linear;
    check(binding?.verified === true && binding.linked_to_outline === true && binding.view_role === 'end_view' &&
      typeof binding.dimension_id === 'string' && binding.dimension_id.length > 0,
    'The end-view dimension and its outline binding were not verified by the bridge');
    report.binding = binding;

    const file = path.join(directory, 'flange-layout-outside.grb');
    await run('save_document', {path: file});
    const data = await readFile(file);
    check(data.length > 0, `Empty GRB artifact ${file}`);
    report.saved = {file, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex')};

    report.revision_before = await readPinnedRevision();
    check(report.revision_before === context.document.revision, 'The revision changed before the diagnostic started');
    const diagnostic = requireSuccess('tflex_inspect_flange_dimension_layout', await call('tflex_inspect_flange_dimension_layout'));
    report.diagnostic = diagnostic;
    report.revision_after = await readPinnedRevision();
    check(diagnostic.instance_id === instance && diagnostic.document_id === context.document.document_id,
      'The diagnostic read a different CAD lifetime or document');
    check(diagnostic.revision_read_start === report.revision_before && diagnostic.revision_read_end === report.revision_before &&
      report.revision_after === report.revision_before, 'The document revision changed during the diagnostic');
    verifyOutside(diagnostic, binding.dimension_id);

    await run('close_test_document');
    report.status = 'native_checks_passed';
  } catch (error) {
    report.status ??= 'stopped';
    report.error = report.status === 'offset_rejected'
      ? `Bridge rejected the 500 mm dimension placement (${report.rejection}). ${error.message}`
      : error.message;
    report.pending_request = pending;
    report.last_confirmed_document = context?.document;
    if (pending) report.recovery = `Inspect operation ${pending.operation_id} before retrying.`;
    process.exitCode = 1;
  } finally {
    try {
      if (connected && !pending) requireSuccess('tflex_disconnect', await call('tflex_disconnect'));
    } catch (error) {
      report.disconnect_error = error.message;
      process.exitCode = 1;
    } finally {
      client?.close();
      await journal.close();
    }
  }

  const json = `${JSON.stringify(report, null, 2)}\n`;
  await writeFile(reportPath, json, {flag: 'wx'});
  console.log(json.trimEnd());
}

main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
