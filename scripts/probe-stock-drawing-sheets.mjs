import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { McpClient } from '../tests/mcp-client.mjs';

const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
const execute = promisify(execFile);
const fixture = [
  {page: 'Probe A3 1', format: 'A3', size_mm: [420, 297], sheet_number: 1, template_role: 'Первый лист'},
  {page: 'Probe A4 2', format: 'A4', size_mm: [210, 297], sheet_number: 2, template_role: 'Последующие листы'},
].map(sheet => ({...sheet, template: `Конструкторский чертеж. ${sheet.template_role}. ГОСТ 2.104-2006.grb`}));

const usage = `node scripts/probe-stock-drawing-sheets.mjs <test-cad-pid> <saved-test.grb> <output-directory> <T-FLEX-CAD-root>
node scripts/probe-stock-drawing-sheets.mjs --templates <T-FLEX-CAD-root>

Prepare a new owned drawing in a visible, dedicated T-FLEX CAD 17 with the assistant bridge.
Create exactly two drawing sheets, in order, using the stock construction-drawing format fragments
from Библиотеки/Служебные/Форматки. Insert each as an embedded fragment on its own page at (0,0)
with unit scale and zero rotation. Name the pages "Probe A3 1" and "Probe A4 2" and set the physical
formats to landscape A3 and portrait A4, respectively. Use the first-sheet fragment for the first page
and the subsequent-sheet fragment for the second. Set the designation to TEST.001, the first sheet's
number/count to 1/2, and the subsequent sheet's number to 2. Add no other fragments.
Save the test GRB, close it, and reopen it as the only open and active document in that dedicated CAD.

The probe reads the reopened document and exports each whole sheet to PDF. It requires pdfinfo on PATH.
Review both PDFs for the inner frame, title-block geometry, designation and printed numbering. Use the
report's fragment variables and PDF dimensions as diagnostics. Close the test document in CAD after review.
The --templates mode inventories the local stock source files without connecting to CAD.`;

function check(condition, message) {
  if (!condition) throw new Error(message);
}

async function evidence(file) {
  const data = await readFile(file);
  check(data.length > 0, `Empty file: ${file}`);
  return {file, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex')};
}

async function templates(root) {
  const directory = path.resolve(root, 'Библиотеки', 'Служебные', 'Форматки');
  return Promise.all(fixture.map(async sheet => ({...sheet, source: await evidence(path.join(directory, sheet.template))})));
}

async function inspectPdf(file) {
  const {stdout} = await execute('pdfinfo', ['-box', file], {timeout: 10000, windowsHide: true});
  const pages = Number(stdout.match(/^Pages:\s+(\d+)\s*$/m)?.[1]);
  const box = stdout.match(/^MediaBox:\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/m);
  check(pages === 1 && box, `Expected one page with a readable MediaBox: ${file}`);
  const [left, bottom, right, top] = box.slice(1).map(Number);
  return {...await evidence(file), pages, size_mm: [(right - left) * 25.4 / 72, (top - bottom) * 25.4 / 72]};
}

function checkFrame(frames, sheet, issues) {
  if (frames?.length !== 1) {
    issues.push(`${sheet.page}: expected one frame fragment, found ${frames?.length ?? 'unknown'}`);
    return;
  }
  const [frame] = frames;
  if (frame.page !== sheet.page || path.basename(frame.path ?? '').toLowerCase() !== sheet.template.toLowerCase())
    issues.push(`${sheet.page}: unexpected frame page or template name`);
  const source = frame.source_diagnostic;
  if (source?.visible !== true || source.link_is_empty !== false || source.link_is_embedded !== true ||
      source.link_is_original_format !== true)
    issues.push(`${sheet.page}: expected a visible, embedded stock fragment`);
  const identity = [0, 0, 1, 0, 0, 1];
  const basis = source?.mapped_basis?.flat();
  if (basis?.length !== identity.length || basis.some((value, i) => !Number.isFinite(value) || Math.abs(value - identity[i]) > 0.000001))
    issues.push(`${sheet.page}: expected the frame at the page origin with unit scale and zero rotation`);
}

const canonicalPath = value => path.resolve(value).toLowerCase();

async function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage);
    return;
  }
  if (args.length === 2 && args[0] === '--templates') {
    console.log(JSON.stringify(await templates(args[1]), null, 2));
    return;
  }

  const [pidText, input, output, root] = args;
  const pid = Number(pidText);
  check(args.length === 4 && Number.isSafeInteger(pid) && pid > 0 && input && output && root, usage);
  const file = path.resolve(input);
  check(path.extname(file).toLowerCase() === '.grb', 'Expected the path of the saved test GRB');
  const directory = path.resolve(output, `stock-drawing-sheets-${randomUUID()}`);
  await mkdir(path.dirname(directory), {recursive: true});
  await mkdir(directory);
  const reportPath = path.join(directory, 'report.json');
  const report = {pid, file, report_path: reportPath, sheets: [], issues: [], visual_review: 'pending'};
  let client, connected;

  async function call(name, args = {}) {
    const result = await client.tool(name, args);
    check(result?.status === 'succeeded', `${name}: ${result?.error_code ?? result?.status ?? 'no result'}`);
    return result;
  }

  try {
    await execute('pdfinfo', ['-v'], {timeout: 10000, windowsHide: true});
    report.input_before = await evidence(file);
    const sheets = await templates(root);
    client = new McpClient(server);
    await client.initialize();
    const {instances} = await call('tflex_discover_instances', {process_id: pid});
    const target = instances.find(instance => instance.pid === pid && instance.reachable);
    check(target?.instance_id, `Dedicated CAD PID ${pid} is not reachable`);
    const connection = await call('tflex_connect', {process_id: pid});
    connected = true;
    check(connection.pid === pid && connection.instance_id === target.instance_id, 'CAD lifetime changed after discovery');
    report.instance_id = connection.instance_id;
    report.versions = connection.versions;
    check(connection.documents?.length === 1, 'The dedicated CAD must have exactly one open document');
    const [document] = connection.documents;
    check(document.document_id && document.active === true && document.path && canonicalPath(document.path) === canonicalPath(file),
      'The active document in the dedicated CAD must be the supplied test GRB');
    const bound = await call('tflex_bind_document', {document_id: document.document_id});
    const revision = bound.document?.revision;
    check(Number.isInteger(revision), 'Could not read the test document revision');

    function checkPinned(context) {
      check(context?.instance_id === report.instance_id && context.document?.document_id === document.document_id &&
        context.document.revision === revision && context.document.path && canonicalPath(context.document.path) === canonicalPath(file),
      'The bound CAD lifetime, document or revision changed during the probe');
    }

    checkPinned(bound);
    report.document_id = document.document_id;
    report.revision = revision;
    for (const sheet of sheets) {
      const entry = {...sheet, expected_printed_fields: {designation: 'TEST.001', sheet_number: sheet.sheet_number,
        ...(sheet.sheet_number === 1 ? {sheet_count: sheets.length, format: sheet.format} : {})}};
      report.sheets.push(entry);
      const {frames, context} = await call('tflex_drawing_frame_info', {page_name: sheet.page});
      checkPinned(context);
      entry.frames = frames;
      checkFrame(frames, sheet, report.issues);

      const pdf = path.join(directory, `sheet-${sheet.sheet_number}-${sheet.format}.pdf`);
      const exported = await call('tflex_export_drawing_pdf', {page_name: sheet.page, path: pdf});
      check(exported.page_name === sheet.page && exported.path && canonicalPath(exported.path) === canonicalPath(pdf),
        `Export response did not identify ${sheet.page} and the expected PDF`);
      checkPinned(await call('tflex_get_context'));
      entry.pdf = await inspectPdf(pdf);
      if (entry.pdf.size_mm.some((value, i) => Math.abs(value - sheet.size_mm[i]) > 0.1))
        report.issues.push(`${sheet.page}: PDF dimensions do not match ${sheet.format} ${sheet.size_mm.join(' × ')} mm`);
    }

    report.input_after = await evidence(file);
    check(report.input_after.sha256 === report.input_before.sha256, 'The test GRB on disk changed during the probe');
    report.status = report.issues.length ? 'checks_failed' : 'visual_review_pending';
    if (report.issues.length) process.exitCode = 1;
  } catch (error) {
    report.status = 'stopped';
    report.error = error.message;
    process.exitCode = 1;
  } finally {
    try {
      if (connected) await call('tflex_disconnect');
    } catch (error) {
      report.disconnect_error = error.message;
      process.exitCode = 1;
    } finally {
      client?.close();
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
