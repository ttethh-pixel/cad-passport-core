import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, open, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { stockFirstSheetName } from '../mcp/drawing-frame-template.mjs';
import { McpClient, payload } from '../tests/mcp-client.mjs';

const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
const usage = 'Usage: node scripts/probe-drawing-frame-preflight.mjs <test-cad-pid> <output-directory>';
const sheet = 'ПС 28.00.009 — Торцевой вид и разрез';
const drawing = {section_kind: 'simple', frame_fields: {designation: 'FRAME.CHECK', title: 'Проверка отказа',
  format: 'A3', scale: '1:1', sheet_number: 1, sheet_count: 1}};

function check(condition, message) {
  if (!condition) throw new Error(message);
}

async function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage);
    console.log('Connects to a visible, empty, dedicated T-FLEX CAD with the updated bridge.');
    console.log('Saves a new test GRB, checks rejection of a duplicate sheet and two invalid template paths, then closes the saved test GRB.');
    return;
  }
  const pid = Number(args[0]);
  check(args.length === 2 && Number.isSafeInteger(pid) && pid > 0 && args[1], usage);
  const runId = randomUUID();
  const directory = path.resolve(args[1], `drawing-frame-preflight-${runId}`);
  await mkdir(path.dirname(directory), {recursive: true});
  await mkdir(directory);
  const file = path.join(directory, 'drawing-frame-preflight.grb');
  const journalPath = path.join(directory, 'journal.jsonl');
  const reportPath = path.join(directory, 'report.json');
  const journal = await open(journalPath, 'ax');
  const client = new McpClient(server, {env: {TFLEX_RESEARCH_MODE: '1', TFLEX_RESEARCH_OMIT_DRAWING_FRAME: '0'}});
  const report = {run_id: runId, pid, journal_path: journalPath, report_path: reportPath, rejections: []};
  let instance, context, pending;

  async function record(entry) {
    await journal.appendFile(`${JSON.stringify({at: new Date().toISOString(), instance_id: instance, ...entry})}\n`);
    await journal.sync();
  }

  async function request(name, args = {}) {
    const response = await client.request('tools/call', {name, arguments: args});
    const result = payload(response);
    const logged = name === 'tflex_connect' && result ? {...result, session_id: undefined} : result;
    await record({name, args, result: logged, is_error: Boolean(response.isError)});
    return {result, isError: Boolean(response.isError)};
  }

  async function call(name, args = {}) {
    const {result, isError} = await request(name, args);
    check(!isError && result?.status === 'succeeded', `${name}: ${result?.error?.message ?? result?.status ?? 'missing result'}`);
    return result;
  }

  async function mutate(id, args = {}) {
    const operation = {id, args, operation_id: randomUUID()};
    if (context?.document) {
      operation.document_id = context.document.document_id;
      operation.expected_revision = context.document.revision;
    }
    await record({phase: 'intent', operation});
    pending = operation;
    const {result} = await request('tflex_run', operation);
    check(result?.instance_id === instance && result.operation_id === operation.operation_id &&
      !['running', 'outcome_unknown'].includes(result.status),
    `${id}: unconfirmed outcome for ${operation.operation_id} (${result?.error?.message ?? result?.status ?? 'missing result'})`);
    pending = null;
    return result;
  }

  async function run(id, args = {}) {
    const result = await mutate(id, args);
    check(result.status === 'succeeded', `${id}: ${result.error?.message ?? result.status}`);
    const next = result.context;
    check(next?.instance_id === instance, `${id}: pinned CAD lifetime changed`);
    if (id === 'close_test_document') {
      check(next.document === null && result.closed_document?.document_id === context.document.document_id &&
        result.result_evidence?.state === 'closed', 'Closure of the owned saved document was not confirmed');
    } else {
      check(next.document?.document_id && Number.isInteger(next.document.revision) &&
        (!context?.document || next.document.document_id === context.document.document_id), `${id}: pinned document changed`);
    }
    context = next;
    return result;
  }

  function checkSnapshot(snapshot, expected) {
    check(snapshot?.instance_id === instance && snapshot.document?.document_id === expected.document_id &&
      snapshot.document.revision === expected.revision, 'Pinned document or revision changed');
  }

  async function inspect(expected) {
    checkSnapshot(await call('tflex_get_context'), expected);
    const result = await call('tflex_drawing_frame_info', {page_name: sheet});
    checkSnapshot(result.context, expected);
    const [frame] = result.frames ?? [];
    check(result.frames?.length === 1 && frame.page === sheet &&
      path.basename(frame.path ?? '').toLowerCase() === stockFirstSheetName.toLowerCase() &&
      frame.source_diagnostic?.visible === true && frame.source_diagnostic?.link_is_embedded === true,
    'Expected one visible embedded stock frame after reading the original sheet');
    check(Array.isArray(frame.variables), 'Expected readable frame variables');
    return {...frame, variables: frame.variables.toSorted((left, right) => left.name.localeCompare(right.name))};
  }

  async function reject(label, args, expectedMessage) {
    const {document} = context;
    const result = await mutate('create_flange_drawing', args);
    const attempt = {label, operation_id: result.operation_id, status: result.status, expected_message: expectedMessage,
      message: result.error?.message, revision_before: document.revision};
    report.rejections.push(attempt);
    check(result.status === 'failed' && result.error?.message === expectedMessage &&
      result.document_before?.document_id === document.document_id && result.document_before.revision === document.revision &&
      !['rollback_before', 'rollback', 'native_cancel_returned', 'partial_changes_possible'].some(key => Object.hasOwn(result, key)),
    `${label}: expected a preflight rejection, received ${result.status} ${result.error?.message ?? ''}`);
    const {result: persisted} = await request('tflex_operation_status', {operation_id: result.operation_id});
    check(persisted?.operation_id === result.operation_id && persisted.instance_id === instance &&
      persisted.status === 'failed' && persisted.error?.message === expectedMessage, `${label}: journal did not retain the rejection`);
    const frame = await inspect(document);
    check(isDeepStrictEqual(frame, report.original_frame), `${label}: original frame changed`);
    attempt.revision_after = document.revision;
    attempt.read_only_succeeded = true;
  }

  try {
    await record({phase: 'start', run_id: runId, pid});
    await client.initialize();
    const {instances} = await call('tflex_discover_instances', {process_id: pid});
    const target = instances.find(item => item.pid === pid && item.reachable);
    check(target?.instance_id, `Dedicated CAD PID ${pid} is not reachable`);
    const connected = await call('tflex_connect', {process_id: pid});
    instance = connected.instance_id;
    check(connected.pid === pid && instance === target.instance_id, 'CAD lifetime changed after discovery');
    check(connected.documents?.length === 0, 'The dedicated test CAD must be empty');
    report.instance_id = instance;
    report.bridge = connected.versions;

    await run('create_document');
    await run('activate_test_document');
    check(context.document.active === true, 'The owned test document is not active');
    const size = [10.5, 8, 6];
    await run('create_block', {x_mm: size[0], y_mm: size[1], z_mm: size[2], center_mm: [0, 0, 0],
      expected: {body_count: 1, size_mm: size, volume_mm3: size[0] * size[1] * size[2]}});
    const created = await run('create_flange_drawing', drawing);
    report.creation_uuid = created.operation_id;
    const stock = created.args?.frame_template_path;
    check(typeof stock === 'string' && path.isAbsolute(stock) &&
      path.basename(stock).toLowerCase() === stockFirstSheetName.toLowerCase(), 'Stock template was not resolved');
    await run('save_document', {path: file});
    const saved = await readFile(file);
    check(saved.length > 0, 'Saved GRB is empty');
    report.saved = {path: file, bytes: saved.length, sha256: createHash('sha256').update(saved).digest('hex')};
    report.original_frame = await inspect(context.document);

    const wrongName = path.join(directory, 'foreign-frame.grb');
    await copyFile(stock, wrongName, constants.COPYFILE_EXCL);
    const missing = path.join(directory, 'missing', stockFirstSheetName);
    check(await stat(missing, {throwIfNoEntry: false}) === undefined, 'The missing-path fixture already exists');

    await reject('duplicate_sheet', drawing, 'DRAWING_SHEET_ALREADY_EXISTS');
    await reject('unrecognized_template', {...drawing, frame_template_path: wrongName}, 'DRAWING_FRAME_BOUNDS_UNKNOWN');
    await reject('missing_template', {...drawing, frame_template_path: missing}, 'Existing absolute GRB frame template path required');
    check((await readFile(file)).equals(saved), 'The saved GRB changed during the rejections');
    await run('close_test_document');
    check((await call('tflex_list_documents')).documents?.length === 0, 'The test document is still open');
    report.status = 'native_checks_passed';
  } catch (error) {
    report.status = 'stopped';
    report.error = error.message;
    if (pending) report.unresolved_request = pending;
    if (context?.document) report.last_confirmed_document = context.document;
    process.exitCode = 1;
  } finally {
    try {
      if (instance && !pending) await call('tflex_disconnect');
    } catch (error) {
      report.status = 'stopped';
      report.disconnect_error = error.message;
      process.exitCode = 1;
    } finally {
      client.close();
      await record({phase: 'report', report});
      await journal.close();
    }
    const json = `${JSON.stringify(report, null, 2)}\n`;
    await writeFile(reportPath, json, {flag: 'wx'});
    console.log(json.trimEnd());
  }
}

main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
