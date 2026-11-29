import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { McpClient, payload } from '../tests/mcp-client.mjs';

const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
const usage = 'Usage: node scripts/probe-roughness-absolute.mjs <dedicated-empty-cad-pid> <output-directory>';
const sheet = 'ПС 28.00.009 — Торцевой вид и разрез';
const candidate = {page_name: sheet, x_mm: 200, y_mm: 250, ra: '3.2', source: 'Owned educational fixture: probe-roughness-absolute', test_mode: true};
const limitations = [
  'One absolute Ra candidate in an owned educational fixture; its source is not an approved manufacturing requirement.',
  'Native inspection does not verify the requested position, attachment scope, appearance or normative compliance.',
  'Review the separate PDF visually for the symbol, position and print appearance; the export is not proof of ESKD compliance.',
  'Save, close and reopen use the same pinned CAD process lifetime and bridge session.',
];
function check(value, message) { if (!value) throw new Error(message); }
function samePath(a, b) { return typeof a === 'string' && path.isAbsolute(a) && path.normalize(a).toLowerCase() === path.normalize(b).toLowerCase(); }
function sameRa(value) { return Number(String(value).replace(',', '.')) === Number(candidate.ra); }
async function fileEvidence(file) {
  const data = await readFile(file);
  check(data.length > 0, `Empty artifact: ${file}`);
  return {file, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex')};
}

async function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage);
    console.log('Use an already running, visible, explicitly designated empty test CAD with the newly installed candidate bridge.');
    console.log('Creates and activates an owned document, adds one Ra candidate, saves and reopens it in the same session, then closes it.');
    console.log(limitations.join('\n'));
    return;
  }
  const pid = Number(args[0]);
  check(args.length === 2 && Number.isSafeInteger(pid) && pid > 0 && args[1], usage);
  const expectedBridgeHash=process.env.TFLEX_EXPECTED_BRIDGE_SHA256?.trim().toLowerCase();
  if(expectedBridgeHash)check(/^[0-9a-f]{64}$/.test(expectedBridgeHash),'TFLEX_EXPECTED_BRIDGE_SHA256 must be a SHA-256 digest');
  const runId = randomUUID();
  const directory = path.resolve(args[1], `roughness-absolute-${runId}`);
  await mkdir(path.dirname(directory), {recursive: true});
  await mkdir(directory);
  const journalPath = path.join(directory, 'journal.jsonl');
  const reportPath = path.join(directory, 'report.json');
  const journal = await open(journalPath, 'ax');
  const report = {run_id: runId, pid, journal_path: journalPath, candidate, limitations, printed_appearance: 'pending_visual_review'};
  let client, instance, context, pending;
  async function record(entry) {
    await journal.appendFile(JSON.stringify({at: new Date().toISOString(), ...entry}) + '\n');
    await journal.sync();
  }
  async function call(name, args = {}) {
    const reply = await client.request('tools/call', {name, arguments: args});
    const result = payload(reply);
    await record({name, args, result: name === 'tflex_connect' && result ? {...result, session_id: undefined} : result, is_error: Boolean(reply.isError)});
    check(!reply.isError && result?.status === 'succeeded', `${name}: ${result?.error_code ?? result?.error?.message ?? result?.status ?? 'missing result'}`);
    return result;
  }
  async function run(id, args = {}) {
    const request = {id, args, operation_id: randomUUID()};
    if (context?.document) Object.assign(request, {document_id: context.document.document_id, expected_revision: context.document.revision});
    await record({phase: 'intent', instance_id: instance, request});
    pending = request;
    const reply = await client.request('tools/call', {name: 'tflex_run', arguments: request});
    const result = payload(reply);
    await record({phase: 'result', request, result, is_error: Boolean(reply.isError)});
    check(result?.operation_id === request.operation_id && result.instance_id === instance &&
      !['running', 'outcome_unknown', 'committed_unverified'].includes(result.status), `${id}: unresolved outcome for ${request.operation_id}`);
    pending = null;
    check(!reply.isError && result.status === 'succeeded', `${id}: ${result.error_code ?? result.error?.message ?? result.status}`);
    const snapshot = result.context;
    check(snapshot?.instance_id === instance, `${id}: CAD lifetime changed`);
    if (id === 'close_test_document') {
      check(snapshot.document === null && result.closed_document?.document_id === request.document_id &&
        result.result_evidence?.state === 'closed', 'Owned document closure unconfirmed');
    } else {
      check(snapshot.document?.document_id && Number.isInteger(snapshot.document.revision) &&
        (!request.document_id || snapshot.document.document_id === request.document_id), `${id}: pinned document mismatch`);
    }
    context = snapshot;
    return result;
  }
  function pinned(snapshot) {
    check(snapshot?.instance_id === instance && snapshot.document?.document_id === context.document.document_id &&
      snapshot.document.revision === context.document.revision, 'CAD lifetime, document or revision changed during inspection');
  }
  async function inspect(phase) {
    pinned(await call('tflex_get_context'));
    const result = await call('tflex_inspect_technical_annotations', {page_name: sheet});
    pinned(result);
    check(result.page?.name === sheet && result.page.object_id && Array.isArray(result.roughness), `${phase}: unexpected inspection`);
    await record({phase, inspection: result});
    return result;
  }
  async function exportPdf(name) {
    const file=path.join(directory,name);
    pinned(await call('tflex_get_context'));
    const exported=await call('tflex_export_drawing_pdf',{page_name:sheet,path:file});
    pinned(await call('tflex_get_context'));
    check(exported.page_name===sheet&&samePath(exported.path,file),'Unexpected PDF export');
    const evidence=await fileEvidence(file);
    check(evidence.bytes===exported.bytes,'PDF size differs from bridge report');
    return evidence;
  }
  try {
    await record({phase: 'start', run_id: runId, pid, candidate, limitations});
    client = new McpClient(server, {env: {TFLEX_RESEARCH_MODE: '1'}});
    await client.initialize();
    const {instances} = await call('tflex_discover_instances');
    const target = instances?.find(item => item.pid === pid && item.reachable);
    check(target?.instance_id, `Dedicated CAD PID ${pid} is not reachable`);
    const connection = await call('tflex_connect', {process_id: pid});
    instance = connection.instance_id;
    check(connection.pid === pid && instance === target.instance_id && connection.session_id, 'CAD lifetime or session changed after discovery');
    check(Array.isArray(connection.documents) && connection.documents.length === 0, 'Dedicated CAD must be empty');
    check(connection.roughness_absolute_candidate === true && connection.technical_annotations_inspection_candidate === true, 'Installed bridge lacks the roughness candidate or its readback');
    if(expectedBridgeHash)check(connection.versions?.bridge_sha256?.toLowerCase()===expectedBridgeHash,'Loaded bridge hash differs from the expected build');
    report.instance_id = instance;
    report.bridge = connection.versions;
    await run('create_document');
    await run('activate_test_document');
    check(context.document.active === true, 'Owned test document is not active');
    const diameter = 38, length = 20;
    await run('create_cylinder', {diameter_mm: diameter, height_mm: length, axis: 'Z', center_mm: [0, 0, 0],
      expected: {body_count: 1, size_mm: [diameter, diameter, length], volume_mm3: Math.PI * diameter ** 2 * length / 4}});
    await run('create_flange_drawing', {section_kind: 'simple', view_scale: 1, end_position_mm: [300, 180], section_position_mm: [100, 180]});
    const before = await inspect('before');
    check(before.roughness.length === 0, 'Expected no roughness symbols before candidate');
    const mutation = await run('add_roughness_absolute', candidate);
    const ev = mutation.roughness_evidence;
    check(ev?.verified === true && ev.object_id && ev.ref?.kind === 'roughness_symbol' && ev.page_object_id === before.page.object_id &&
      ev.height_parameter_type === 'RaNom' && sameRa(ev.maximum_or_nominal) && ev.source === candidate.source &&
      ev.position_verified === false && ev.source_approval_verified === false, 'Candidate evidence did not match the request');
    report.mutation_uuid = mutation.operation_id;
    const after = await inspect('after');
    const symbol = after.roughness[0];
    check(after.roughness.length === 1 && symbol.object_id === ev.object_id && symbol.ref?.id === ev.ref.id &&
      symbol.ref?.kind === 'roughness_symbol' && symbol.height?.parameter_type === 'RaNom' &&
      sameRa(symbol.height.maximum_or_nominal), 'Expected exactly the created Ra symbol after mutation');
    report.pdf = await exportPdf('roughness.pdf');
    const grb = path.join(directory, 'roughness.grb');
    await run('save_document', {path: grb});
    report.grb = await fileEvidence(grb);
    await run('close_test_document');
    check((await call('tflex_list_documents')).documents?.length === 0, 'Owned document was not closed');
    const opened = await run('open_document', {path: grb});
    check(samePath(opened.args?.path, grb), 'Unexpected reopened GRB path');
    await run('activate_test_document');
    check(context.document.active === true, 'Reopened owned document is not active');
    const reopened = await inspect('after_reopen');
    const reloaded = reopened.roughness[0];
    check(reopened.roughness.length === 1 && reloaded.object_id === symbol.object_id &&
      reloaded.ref?.kind === 'roughness_symbol' &&
      reloaded.height?.parameter_type === symbol.height.parameter_type && sameRa(reloaded.height.maximum_or_nominal),
      'Reopened symbol identity or Ra height differs');
    report.reopened_pdf=await exportPdf('roughness-reopened.pdf');
    check((await fileEvidence(grb)).sha256 === report.grb.sha256, 'Saved GRB changed during inspection');
    await run('close_test_document');
    check((await call('tflex_list_documents')).documents?.length === 0, 'Reopened owned document was not closed');
    report.observations = {before, after, reopened};
    report.status = 'native_checks_passed';
  } catch (error) {
    report.status = 'stopped';
    report.error = error.message;
    if (pending) report.unresolved = {instance_id: instance, request: pending, instruction: 'Inspect this UUID before any retry; timeout does not cancel native work.'};
    if (context?.document) report.last_confirmed_document = context.document;
    process.exitCode = 1;
  } finally {
    try { if (instance && !pending) await call('tflex_disconnect'); }
    catch (error) { report.disconnect_error = error.message; process.exitCode = 1; }
    finally {
      client?.close();
      await record({phase: 'report', ...report});
      await journal.close();
    }
    const json = JSON.stringify(report, null, 2) + '\n';
    await writeFile(reportPath, json, {flag: 'wx'});
    console.log(json.trimEnd());
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
