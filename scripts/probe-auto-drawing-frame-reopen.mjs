import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { stockFirstSheetName } from '../mcp/drawing-frame-template.mjs';
import { McpClient, payload } from '../tests/mcp-client.mjs';

const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
const execute = promisify(execFile);
const usage = 'Usage: node scripts/probe-auto-drawing-frame-reopen.mjs <build-cad-pid> <reopen-cad-pid> <output-directory>';
const sheet = 'ПС 28.00.009 — Торцевой вид и разрез';
const fields = {designation: 'FRAME.001', title: 'Проверка рамки', format: 'A3', scale: '1:1', sheet_number: 1, sheet_count: 1};
const variableNames = {designation: '$oboznach', title: '$naimen1', format: '$format', scale: '$maschtab',
  sheet_number: '$list', sheet_count: '$listov'};

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function near(actual, expected, tolerance) {
  return Array.isArray(actual) && actual.length === expected.length &&
    actual.every((value, index) => Number.isFinite(value) && Math.abs(value - expected[index]) <= tolerance);
}

function samePath(actual, expected) {
  return typeof actual === 'string' && path.isAbsolute(actual) &&
    path.normalize(actual).toLowerCase() === path.normalize(expected).toLowerCase();
}

async function evidence(file) {
  const data = await readFile(file);
  check(data.length > 0, `Empty artifact: ${file}`);
  return {file, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex')};
}

async function pdfEvidence(file) {
  const {stdout} = await execute('pdfinfo', ['-box', file], {timeout: 10000, windowsHide: true});
  const pages = Number(stdout.match(/^Pages:\s+(\d+)/m)?.[1]);
  const mediaBox = stdout.match(/^MediaBox:\s+([^\r\n]+)/m)?.[1].trim().split(/\s+/).map(Number);
  check(pages === 1 && mediaBox?.length === 4 && mediaBox.every(Number.isFinite), 'Expected one PDF page with a valid MediaBox');
  const [left, bottom, right, top] = mediaBox;
  const size = [(right - left) * 25.4 / 72, (top - bottom) * 25.4 / 72];
  check(near(size, [420, 297], 0.1), 'Expected landscape A3 PDF');
  return {...await evidence(file), pages, size_mm: size};
}

async function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage);
    console.log('Use two different visible, empty, dedicated T-FLEX CAD instances and put pdfinfo on PATH.');
    console.log('Creates and closes the source GRB, replays the drawing UUID from a fresh MCP client, then opens the GRB in the second CAD.');
    console.log('Review built.pdf and reopened.pdf, then close the reopened test GRB without saving in the second CAD.');
    return;
  }
  const [buildPid, reopenPid] = args.slice(0, 2).map(Number);
  check(args.length === 3 && [buildPid, reopenPid].every(pid => Number.isSafeInteger(pid) && pid > 0) &&
    buildPid !== reopenPid && args[2], usage);

  const runId = randomUUID();
  const directory = path.resolve(args[2], `auto-drawing-frame-reopen-${runId}`);
  await mkdir(path.dirname(directory), {recursive: true});
  await mkdir(directory);
  const grb = path.join(directory, 'auto-drawing-frame.grb');
  const journalPath = path.join(directory, 'journal.jsonl');
  const reportPath = path.join(directory, 'report.json');
  const journal = await open(journalPath, 'ax');
  const report = {run_id: runId, build_pid: buildPid, reopen_pid: reopenPid, sheet, expected_frame_fields: fields,
    journal_path: journalPath, report_path: reportPath, visual_review: 'pending'};
  let client, instance, context, pending, buildSession;

  async function record(entry) {
    await journal.appendFile(`${JSON.stringify({at: new Date().toISOString(), ...entry})}\n`);
    await journal.sync();
  }

  async function call(name, args = {}) {
    const reply = await client.request('tools/call', {name, arguments: args});
    const result = payload(reply);
    const logged = name === 'tflex_connect' && result ? {...result, session_id: undefined} : result;
    await record({instance_id: instance, name, args, result: logged, is_error: Boolean(reply.isError)});
    check(!reply.isError && result?.status === 'succeeded',
      `${name}: ${result?.error_code ?? result?.error?.message ?? result?.text ?? result?.status ?? 'missing result'}`);
    return result;
  }

  async function newClient(research = false) {
    client = new McpClient(server, {env: {TFLEX_RESEARCH_MODE: research ? '1' : '0', TFLEX_RESEARCH_OMIT_DRAWING_FRAME: '0'}});
    await client.initialize();
  }

  async function connect(target, expectedDocument = null) {
    const connection = await call('tflex_connect', {process_id: target.pid});
    instance = connection.instance_id;
    check(connection.pid === target.pid && instance === target.instance_id, 'CAD lifetime changed after discovery');
    check(Array.isArray(connection.documents), `Could not list documents in CAD PID ${target.pid}`);
    if (target.pid === buildPid) {
      check(connection.session_id && (!buildSession || connection.session_id === buildSession), 'Build session ownership changed');
      buildSession = connection.session_id;
    }
    if (expectedDocument) {
      const [document] = connection.documents;
      check(connection.documents.length === 1 && document.document_id === expectedDocument.document_id &&
        document.revision === expectedDocument.revision && document.active === true, 'Expected the active owned test document');
      context = await call('tflex_bind_document', {document_id: document.document_id});
      check(context.instance_id === instance && context.document?.document_id === expectedDocument.document_id &&
        context.document.revision === expectedDocument.revision, 'Could not rebind the owned test document');
    } else {
      check(connection.documents.length === 0, `CAD PID ${target.pid} must be empty`);
    }
    check(connection.drawing_annotations_version >= 14 && connection.flange_dimension_layout_diagnostic === true,
      'The installed bridge must support frame variables and flange layout diagnostics');
    return {instance_id: instance, pid: target.pid, bridge: connection.versions};
  }

  async function disconnect() {
    await call('tflex_disconnect');
    instance = context = null;
    client.close();
    client = null;
  }

  async function run(id, args = {}) {
    const request = {id, args, operation_id: randomUUID()};
    if (context?.document) {
      request.document_id = context.document.document_id;
      request.expected_revision = context.document.revision;
    }
    await record({phase: 'intent', instance_id: instance, request});
    pending = request;
    const reply = await client.request('tools/call', {name: 'tflex_run', arguments: request});
    const result = payload(reply);
    await record({phase: 'result', instance_id: instance, request, result, is_error: Boolean(reply.isError)});
    check(result?.operation_id === request.operation_id && !['running', 'outcome_unknown'].includes(result.status),
      `${id}: ${result?.text ?? result?.error?.message ?? result?.status ?? 'unconfirmed result'}; UUID ${request.operation_id}`);
    pending = null;
    check(!reply.isError && result.status === 'succeeded', `${id}: ${result.error_code ?? result.error?.message ?? result.status}`);
    const snapshot = result.context;
    check(result.instance_id === instance && snapshot?.instance_id === instance, `${id}: unexpected CAD lifetime`);
    if (id === 'close_test_document') {
      check(snapshot.document === null && result.closed_document?.document_id === request.document_id &&
        result.result_evidence?.state === 'closed', 'Native closure of the owned document was unconfirmed');
    } else {
      check(snapshot.document?.document_id && Number.isInteger(snapshot.document.revision) &&
        (!request.document_id || request.document_id === snapshot.document.document_id), `${id}: unexpected pinned document`);
    }
    context = snapshot;
    return {request, result};
  }

  function checkPinned(snapshot) {
    check(snapshot?.instance_id === instance && snapshot.document?.document_id === context.document.document_id &&
      snapshot.document.revision === context.document.revision, 'CAD lifetime, document, or revision changed during inspection');
  }

  async function inspect(phase) {
    checkPinned(await call('tflex_get_context'));
    const frameInfo = await call('tflex_drawing_frame_info', {page_name: sheet});
    checkPinned(frameInfo.context);
    check(frameInfo.frames?.length === 1, `Expected exactly one frame after ${phase}`);
    const [frame] = frameInfo.frames;
    const source = frame.source_diagnostic;
    check(frame.page === sheet && path.basename(frame.path ?? '').toLowerCase() === stockFirstSheetName.toLowerCase() &&
      source?.visible === true && source.link_is_empty === false && source.link_is_embedded === true &&
      source.link_is_original_format === true && near(source.mapped_basis?.flat(), [0, 0, 1, 0, 0, 1], 0.000001),
    `Expected a visible stock frame embedded at the sheet origin after ${phase}`);
    const values = {};
    for (const [key, name] of Object.entries(variableNames)) {
      const matches = frame.variables?.filter(variable => variable.name === name);
      const variable = matches?.[0];
      check(matches?.length === 1 && variable.is_text === true && variable.is_external === true &&
        variable.text === String(fields[key]), `Unexpected frame value for ${name} after ${phase}`);
      values[key] = variable.text;
    }
    const layout = await call('tflex_inspect_flange_dimension_layout');
    const revision = context.document.revision;
    check(layout.instance_id === instance && layout.document_id === context.document.document_id &&
      layout.revision_read_start === revision && layout.revision_read_end === revision && layout.page_name === sheet &&
      near(layout.sheet_bounds_mm, [0, 0, 420, 297], 0.001) && layout.views?.length === 2,
    `Expected a stable A3 drawing with two views after ${phase}`);
    const pdf = path.join(directory, `${phase}.pdf`);
    const exported = await call('tflex_export_drawing_pdf', {page_name: sheet, path: pdf});
    check(exported.page_name === sheet && samePath(exported.path, pdf), 'PDF export returned an unexpected sheet or path');
    checkPinned(await call('tflex_get_context'));
    return {document: context.document, frame_path: frame.path, frame_source: source, frame_fields: values,
      sheet_bounds_mm: layout.sheet_bounds_mm, pdf: await pdfEvidence(pdf)};
  }

  try {
    await record({phase: 'start', run_id: runId, build_pid: buildPid, reopen_pid: reopenPid});
    await execute('pdfinfo', ['-v'], {timeout: 10000, windowsHide: true});
    await newClient();
    const {instances} = await call('tflex_discover_instances');
    const build = instances.find(item => item.pid === buildPid && item.reachable);
    const reopen = instances.find(item => item.pid === reopenPid && item.reachable);
    check(build?.instance_id && reopen?.instance_id && build.instance_id !== reopen.instance_id,
      'Both distinct CAD lifetimes must be reachable');
    report.reopen = await connect(reopen);
    await disconnect();

    await newClient(true);
    report.build = await connect(build);
    await run('create_document');
    await run('activate_test_document');
    check(context.document.active === true, 'The owned test document is not active');
    const size = [10.5, 8, 6];
    await run('create_block', {x_mm: size[0], y_mm: size[1], z_mm: size[2], center_mm: [0, 0, 0],
      expected: {body_count: 1, size_mm: size, volume_mm3: size[0] * size[1] * size[2]}});
    const stockDocument = context.document;
    await disconnect();

    await newClient();
    await connect(build, stockDocument);
    const created = await run('create_flange_drawing', {section_kind: 'simple', frame_fields: fields});
    const resolved = created.result.args?.frame_template_path;
    check(typeof resolved === 'string' && path.isAbsolute(resolved) &&
      path.basename(resolved).toLowerCase() === stockFirstSheetName.toLowerCase(), 'The bridge did not receive the automatically resolved stock frame');
    report.resolved_template = await evidence(resolved);
    report.drawing_uuid = created.request.operation_id;

    await run('save_document', {path: grb});
    report.saved = await evidence(grb);
    report.build.sheet = await inspect('built');
    await disconnect();

    await newClient(true);
    await connect(build, report.build.sheet.document);
    await run('close_test_document');
    check((await call('tflex_list_documents')).documents?.length === 0, 'The saved source is still open in the build CAD');
    await disconnect();

    await newClient();
    await connect(build);
    const replay = await call('tflex_run', created.request);
    check(replay.operation_id === created.request.operation_id && replay.request_hash === created.result.request_hash &&
      replay.finished === created.result.finished && replay.context.document.document_id === report.build.sheet.document.document_id &&
      samePath(replay.args?.frame_template_path, resolved), 'Fresh MCP client did not return the saved drawing result');
    check((await call('tflex_list_documents')).documents?.length === 0, 'Replay unexpectedly opened or created a document');
    report.replay = {same_result: true, source_stayed_closed: true};
    await disconnect();

    check((await evidence(grb)).sha256 === report.saved.sha256, 'The saved GRB changed before reopening');
    await newClient();
    await connect(reopen);
    const opened = await run('open_document', {path: grb});
    check(samePath(opened.result.args?.path, grb) && context.document.document_id !== report.build.sheet.document.document_id,
      'Opening the exact GRB as a new document was unconfirmed');
    const {documents} = await call('tflex_list_documents');
    check(documents?.length === 1 && documents[0].document_id === context.document.document_id,
      'The reopened document must be the only document in the second CAD');
    report.reopen.sheet = await inspect('reopened');
    report.reopen.document_cleanup = 'close the reopened GRB without saving after visual review';
    check((await evidence(grb)).sha256 === report.saved.sha256, 'The saved GRB changed during reopen or inspection');
    report.status = 'native_checks_passed';
  } catch (error) {
    report.status = 'stopped';
    report.error = error.message;
    if (pending) report.unresolved = {instance_id: instance, request: pending};
    if (context?.document) report.last_confirmed_document = context.document;
    process.exitCode = 1;
  } finally {
    try {
      if (instance && !pending) await disconnect();
    } catch (error) {
      report.disconnect_error = error.message;
      process.exitCode = 1;
    } finally {
      client?.close();
      await record({phase: 'report', ...report});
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
