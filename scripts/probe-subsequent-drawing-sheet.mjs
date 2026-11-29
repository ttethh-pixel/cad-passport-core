import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { McpClient, payload } from '../tests/mcp-client.mjs';

const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
const exec = promisify(execFile);
const first = 'ПС 28.00.009 — Торцевой вид и разрез';
const second = 'Probe sheet 2';
const usage = 'Usage: node scripts/probe-subsequent-drawing-sheet.mjs <dedicated-empty-cad-pid> <output-directory> <A3|A4>';
const check = (v, m) => { if (!v) throw new Error(m); };
const samePath = (a, b) => typeof a === 'string' && path.isAbsolute(a) && path.normalize(a).toLowerCase() === path.normalize(b).toLowerCase();
const near = (a, b, t = 0.000001) => Array.isArray(a) && a.length === b.length && a.every((v, i) => Number.isFinite(v) && Math.abs(v - b[i]) <= t);
async function evidence(file) {
  const data = await readFile(file);
  check(data.length > 0, `Empty artifact: ${file}`);
  return {file, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex')};
}
async function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(`${usage}\nUse a visible, explicitly designated empty test CAD and set TFLEX_EXPECTED_INSTANCE_ID and TFLEX_EXPECTED_BRIDGE_SHA256 to the pinned lifetime and installed candidate hash.\nRequires pdfinfo on PATH. Creates, saves, closes and reopens one owned document in the same pinned session.\nCandidate draft: inspect both PDFs before and after reopening. Second-sheet numbering, frame bounds and standard edition are unverified and require separate review.`);
    return;
  }
  const pid = Number(args[0]), format = args[2];
  check(args.length === 3 && Number.isSafeInteger(pid) && pid > 0 && args[1] && ['A3', 'A4'].includes(format), usage);
  const expectedInstance = process.env.TFLEX_EXPECTED_INSTANCE_ID?.trim();
  check(expectedInstance, 'TFLEX_EXPECTED_INSTANCE_ID must identify the pinned CAD lifetime');
  const expectedHash = process.env.TFLEX_EXPECTED_BRIDGE_SHA256?.trim().toLowerCase();
  check(/^[0-9a-f]{64}$/.test(expectedHash ?? ''), 'TFLEX_EXPECTED_BRIDGE_SHA256 must be the installed bridge SHA-256');
  const runId = randomUUID(), directory = path.resolve(args[1], `subsequent-sheet-${runId}`);
  await mkdir(path.dirname(directory), {recursive: true}); await mkdir(directory);
  const journal = await open(path.join(directory, 'journal.jsonl'), 'ax');
  const report = {run_id: runId, pid, format, visual_review: 'pending', numbering: 'not verified; 2 is only in page name', standards_compliance: 'not verified'};
  let client, instance, context, pending;
  async function record(x) { await journal.appendFile(JSON.stringify({at: new Date().toISOString(), ...x}) + '\n'); await journal.sync(); }
  async function call(name, args = {}) {
    const reply = await client.request('tools/call', {name, arguments: args}), result = payload(reply);
    await record({name, args, result: name === 'tflex_connect' && result ? {...result, session_id: undefined} : result, is_error: !!reply.isError});
    check(!reply.isError && result?.status === 'succeeded', `${name}: ${result?.error_code ?? result?.status ?? 'missing result'}`);
    return result;
  }
  async function run(id, args = {}) {
    const request = {id, args, operation_id: randomUUID()};
    if (context?.document) Object.assign(request, {document_id: context.document.document_id, expected_revision: context.document.revision});
    await record({phase: 'intent', instance_id: instance, request, before: context}); pending = request;
    const reply = await client.request('tools/call', {name: 'tflex_run', arguments: request}), result = payload(reply);
    await record({phase: 'result', instance_id: instance, request, result, is_error: !!reply.isError});
    check(result?.operation_id === request.operation_id && result.instance_id === instance && !['running', 'outcome_unknown', 'committed_unverified'].includes(result.status), `${id}: unresolved UUID ${request.operation_id}`);
    pending = null;
    check(!reply.isError && result.status === 'succeeded', `${id}: ${result.error_code ?? result.status}`);
    const snapshot = result.context;
    check(snapshot?.instance_id === instance, `${id}: CAD lifetime changed`);
    if (id === 'close_test_document') check(snapshot.document === null && result.closed_document?.document_id === request.document_id && result.result_evidence?.state === 'closed', 'Owned document closure unconfirmed');
    else check(snapshot.document?.document_id && Number.isInteger(snapshot.document.revision) && (!request.document_id || request.document_id === snapshot.document.document_id), `${id}: document changed`);
    context = snapshot; return result;
  }
  function pinned(snapshot) { check(snapshot?.instance_id === instance && snapshot.document?.document_id === context.document.document_id && snapshot.document.revision === context.document.revision, 'Pinned context changed'); }
  async function inspect(page, expectedSize, template, phase) {
    pinned(await call('tflex_get_context'));
    const info = await call('tflex_drawing_frame_info', {page_name: page}); pinned(info.context);
    check(info.frames?.length === 1, `${page}: expected one frame`);
    const frame = info.frames[0], src = frame.source_diagnostic;
    check(frame.page === page && path.basename(frame.path ?? '').toLowerCase() === template.toLowerCase(), `${page}: unexpected stock frame`);
    if (page === first) check(src?.visible === true && src.link_is_empty === false && src.link_is_embedded === true && src.link_is_original_format === true && near(src.mapped_basis?.flat(), [0, 0, 1, 0, 0, 1]), 'First sheet frame diagnostic mismatch');
    const file = path.join(directory, `${phase}-${page === first ? '1' : '2'}.pdf`);
    const exported = await call('tflex_export_drawing_pdf', {page_name: page, path: file});
    check(exported.page_name === page && samePath(exported.path, file), 'Unexpected PDF export'); pinned(await call('tflex_get_context'));
    const {stdout} = await exec('pdfinfo', ['-box', file], {timeout: 10000, windowsHide: true});
    const pages = Number(stdout.match(/^Pages:\s+(\d+)/m)?.[1]), box = stdout.match(/^MediaBox:\s+([^\r\n]+)/m)?.[1].trim().split(/\s+/).map(Number);
    check(pages === 1 && box?.length === 4 && box.every(Number.isFinite), 'Invalid PDF page box');
    const size = [(box[2] - box[0]) * 25.4 / 72, (box[3] - box[1]) * 25.4 / 72];
    check(near(size, expectedSize, 0.1), `${page}: unexpected PDF dimensions`);
    return {page, frame, pdf: {...await evidence(file), size_mm: size}};
  }
  const firstTemplate = 'Конструкторский чертеж. Первый лист. ГОСТ 2.104-2006.grb';
  const secondTemplate = 'Конструкторский чертеж. Последующие листы. ГОСТ 2.104-2006.grb';
  async function inspectBoth(phase) { return [await inspect(first, [420, 297], firstTemplate, phase), await inspect(second, format === 'A3' ? [420, 297] : [210, 297], secondTemplate, phase)]; }
  try {
    await record({phase: 'start', run_id: runId, pid, format, expected_bridge_sha256: expectedHash});
    await exec('pdfinfo', ['-v'], {timeout: 10000, windowsHide: true});
    client = new McpClient(server, {env: {TFLEX_RESEARCH_MODE: '1'}}); await client.initialize();
    const {instances} = await call('tflex_discover_instances');
    const target = instances?.find(x => x.pid === pid && x.reachable); check(target?.instance_id === expectedInstance, 'Expected CAD lifetime unavailable');
    const connection = await call('tflex_connect', {process_id: pid}); instance = connection.instance_id;
    check(connection.pid === pid && instance === target.instance_id && connection.session_id && Array.isArray(connection.documents) && connection.documents.length === 0, 'CAD lifetime/session mismatch or CAD not empty');
    check(connection.versions?.bridge_sha256?.toLowerCase() === expectedHash, 'Loaded bridge hash mismatch');
    check(connection.subsequent_drawing_sheet_candidate === true, 'Installed bridge lacks subsequent-sheet candidate');
    report.instance_id = instance; report.bridge = connection.versions;
    await run('create_document',connection.drawing_annotations_version>=28?{prototype:'stock_3d_part'}:{});
    await run('activate_test_document'); check(context.document.active === true, 'Owned document not active');
    const diameter = 38, length = 20;
    await run('create_cylinder', {diameter_mm: diameter, height_mm: length, axis: 'Z', center_mm: [0, 0, 0], expected: {body_count: 1, size_mm: [diameter, diameter, length], volume_mm3: Math.PI * diameter ** 2 * length / 4}});
    await run('create_flange_drawing', {section_kind: 'simple', view_scale: 1, end_position_mm: [300, 180], section_position_mm: [100, 180], frame_fields: {designation: 'TEST.001', title: 'Проверка листов', format: 'A3', scale: '1:1', sheet_number: 1, sheet_count: 2}});
    const before = await call('tflex_drawing_frame_info', {page_name: first}); pinned(before.context);
    check(before.frames?.length === 1, 'Expected first sheet frame before adding sheet'); report.first_before = before.frames;
    const mutation = await run('add_subsequent_drawing_sheet', {test_mode: true, first_page_name: first, page_name: second, sheet_format: format});
    report.mutation_uuid = mutation.operation_id; report.mutation_evidence = mutation.subsequent_sheet_evidence;
    const ev = mutation.subsequent_sheet_evidence;
    const expectedBounds = format === 'A3' ? [0, 0, 420, 297] : [0, 0, 210, 297];
    check(ev?.verified === true && ev.page_name === second && ev.format === format &&
      near(ev.page_bounds_mm, expectedBounds, 0.001) && ev.first_frame_unchanged === true &&
      Number.isInteger(ev.page_count_before) && ev.page_count_after === ev.page_count_before + 1 &&
      Number.isInteger(ev.fragment_count_before) && ev.fragment_count_after === ev.fragment_count_before + 1 &&
      ev.numbering_verified === false && ev.frame_bounds_verified === false && ev.standard_edition_verified === false,
    'Subsequent sheet evidence does not match the requested page, counts or limitations');
    const view = await call('tflex_open_drawing_view', {page_name: second});
    check(view.page_name === second, 'Second drawing view did not open');
    pinned(await call('tflex_get_context'));
    report.built = await inspectBoth('built');
    const grb = path.join(directory, 'subsequent-sheet.grb'); await run('save_document', {path: grb}); report.grb = await evidence(grb);
    await run('close_test_document'); check((await call('tflex_list_documents')).documents?.length === 0, 'Owned document remains open');
    const opened = await run('open_document', {path: grb}); check(samePath(opened.args?.path, grb), 'Unexpected reopened path');
    await run('activate_test_document'); check(context.document.active === true, 'Reopened owned document not active');
    report.reopened = await inspectBoth('reopened'); check((await evidence(grb)).sha256 === report.grb.sha256, 'Saved GRB changed');
    await run('close_test_document'); check((await call('tflex_list_documents')).documents?.length === 0, 'Reopened document remains open');
    report.status = 'native_checks_passed_visual_review_pending';
  } catch (error) {
    report.status = 'stopped'; report.error = error.message;
    if (pending) report.unresolved = {instance_id: instance, request: pending, instruction: 'Inspect UUID before any retry; timeout does not cancel native work.'};
    if (context?.document) report.last_confirmed_document = context.document;
    process.exitCode = 1;
  } finally {
    try { if (instance && !pending) await call('tflex_disconnect'); } catch (error) { report.disconnect_error = error.message; process.exitCode = 1; }
    finally { client?.close(); await record({phase: 'report', ...report}); await journal.close(); }
    const json = JSON.stringify(report, null, 2) + '\n'; await writeFile(path.join(directory, 'report.json'), json, {flag: 'wx'}); console.log(json.trimEnd());
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
