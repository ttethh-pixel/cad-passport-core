import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, open, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { McpClient, payload } from '../tests/mcp-client.mjs';

const usage = 'Usage: node scripts/probe-flange-dimension-overlap.mjs <dedicated-empty-cad-pid> <output-directory> <existing-test-flange.grb>';
const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
const sheetName = 'ПС 28.00.009 — Торцевой вид и разрез';
const execute = promisify(execFile);
const popplerOptions = {timeout: 30000, windowsHide: true};
const dpi = 250;
const colors = {dimension: '#005fc4', overlap: '#c21b2c', contact: '#ad5200'};

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

async function fileEvidence(file) {
  const data = await readFile(file);
  check(data.length > 0, `Empty artifact: ${file}`);
  return {path: file, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex')};
}

export async function renderPdfComparison(layout, pdf, directory) {
  const [left, bottom, right, top] = layout.sheet_bounds_mm;
  const width = right - left;
  const height = top - bottom;
  const {stdout} = await execute('pdfinfo', ['-box', pdf], popplerOptions);
  const mediaBox = stdout.match(/^MediaBox:[ \t]+(.*)$/m)?.[1].trim().split(/\s+/).map(Number);
  check(/^Pages:[ \t]+1\s*$/m.test(stdout) && /^Page rot:[ \t]+0\s*$/m.test(stdout) &&
    mediaBox?.length === 4 && mediaBox.every(Number.isFinite),
  'Expected an unrotated, single-page PDF with a readable MediaBox');
  const pdfSize = [(mediaBox[2] - mediaBox[0]) * 25.4 / 72, (mediaBox[3] - mediaBox[1]) * 25.4 / 72];
  check(Math.abs(pdfSize[0] - width) < 0.1 && Math.abs(pdfSize[1] - height) < 0.1,
    'PDF page size differs from the CAD sheet');

  const raster = path.join(directory, 'drawing');
  await execute('pdftoppm', ['-f', '1', '-l', '1', '-r', String(dpi), '-png', '-singlefile', pdf, raster], popplerOptions);
  const png = `${raster}.png`;
  const overlap = layout.dimension_bounds_overlap;
  const numbers = new Map(layout.dimensions.map((dimension, index) => [dimension.object_id, index + 1]));
  const available = new Set([...numbers.keys()].filter(id =>
    !overlap.unassessed_dimensions.some(dimension => dimension.object_id === id)));
  const rectangle = ([x0, y0, x1, y1], color) => {
    const geometry = x0 === x1 || y0 === y1
      ? `<line x1="${x0 - left}" y1="${top - y0}" x2="${x1 - left}" y2="${top - y1}" stroke-linecap="round"/>`
      : `<rect x="${x0 - left}" y="${top - y1}" width="${x1 - x0}" height="${y1 - y0}"/>`;
    return `<g stroke="${color}" stroke-width="0.45">${geometry}</g>`;
  };

  const dimensions = layout.dimensions.filter(dimension => available.has(dimension.object_id)).map(dimension => {
    const bounds = dimension.sheet_bounds_candidate.bounds_mm;
    const id = dimension.object_id;
    return `<g><title>${escapeHtml(id)}</title>${rectangle(bounds, colors.dimension)}
      <text x="${bounds[0] - left}" y="${top - bounds[3] - 1}" fill="${colors.dimension}" font-size="3">${numbers.get(id)}</text></g>`;
  });
  function pairMarks(pairs, boundsKey, color) {
    return pairs.map(pair => `<g><title>${escapeHtml(pair.object_ids.join(' / '))}</title>
      ${rectangle(pair[boundsKey], color)}</g>`);
  }
  const overlaps = pairMarks(overlap.candidate_overlaps, 'overlap_bounds_mm', colors.overlap);
  const contacts = pairMarks(overlap.candidate_contacts, 'contact_bounds_mm', colors.contact);
  const ids = pairs => pairs.map(pair => pair.object_ids.map(id => numbers.get(id)).join(' + ')).join(', ') || 'нет';
  const rows = layout.dimensions.map(dimension => {
    const candidate = dimension.sheet_bounds_candidate;
    return `<tr><td>${numbers.get(dimension.object_id)}</td><td>${escapeHtml(dimension.object_id)}</td>
      <td>${escapeHtml(dimension.native_type)}</td><td>${escapeHtml(dimension.page ?? '—')}</td>
      <td>${escapeHtml(candidate?.status ?? 'unknown')}</td></tr>`;
  }).join('\n');
  const image = (await readFile(png)).toString('base64');
  const comparison = path.join(directory, 'pdf-comparison.html');
  await writeFile(comparison, `<!doctype html>
<html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Сопоставление размеров с PDF</title>
<style>
  body { font: 16px system-ui, sans-serif; margin: 1.5rem auto; padding: 0 1rem; max-width: 1250px; }
  label { margin: .3rem 1rem .3rem 0; display: inline-block; }
  svg { width: 100%; height: auto; border: 1px solid #9da4ad; display: block; }
  table { border-collapse: collapse; } th, td { text-align: left; padding: .35rem .7rem; border-bottom: 1px solid #ccd2da; }
</style>
<h1>Сопоставление размеров с PDF</h1>
<p>${escapeHtml(layout.page_name)} · <a href="drawing.pdf">Исходный PDF</a></p>
<p>Цветные линии показывают габариты размеров и их пересечения в координатах листа.
  Отключите слои для проверки текста, стрелок и выносных линий на PDF.</p>
<label style="color:${colors.dimension}"><input type="checkbox" checked data-layer="dimensions"> Габариты</label>
<label style="color:${colors.overlap}"><input type="checkbox" checked data-layer="overlaps"> Пересечения</label>
<label style="color:${colors.contact}"><input type="checkbox" checked data-layer="contacts"> Касания</label>
<svg viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Чертёж с габаритами размеров">
  <image href="data:image/png;base64,${image}" width="${width}" height="${height}" preserveAspectRatio="none"/>
  <g id="dimensions" fill="none">${dimensions.join('\n')}</g>
  <g id="overlaps" fill="none">${overlaps.join('\n')}</g>
  <g id="contacts" fill="none">${contacts.join('\n')}</g>
</svg>
<p>Проверено пар: ${overlap.checked_pair_count}. Недоступно пар: ${overlap.unassessed_pair_count}.</p>
<p>Кандидаты пересечений: ${ids(overlap.candidate_overlaps)}. Кандидаты касаний: ${ids(overlap.candidate_contacts)}.</p>
<table><thead><tr><th>№</th><th>ID размера</th><th>Тип</th><th>Страница</th><th>Габариты</th></tr></thead>
  <tbody>${rows}</tbody></table>
<script>
  for (const toggle of document.querySelectorAll('input[data-layer]')) {
    toggle.addEventListener('change', () => {
      document.getElementById(toggle.dataset.layer).style.display = toggle.checked ? '' : 'none';
    });
  }
</script>
</html>
`, {flag: 'wx'});
  return {size_mm: pdfSize, media_box_pt: mediaBox, render_dpi: dpi,
    raster: await fileEvidence(png), comparison: await fileEvidence(comparison)};
}

async function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage);
    console.log('Requires pdfinfo and pdftoppm on PATH and a visible CAD already running with no open documents.');
    console.log('Opens a copy of the existing test GRB, displays the flange sheet, and leaves the copy open for review.');
    console.log('Writes drawing.pdf, drawing.png, pdf-comparison.html, report.json and journal.jsonl to a unique subdirectory.');
    return;
  }

  const [pidText, output, input] = args;
  const pid = Number(pidText);
  check(args.length === 3 && Number.isSafeInteger(pid) && pid > 0 && output &&
    path.extname(input).toLowerCase() === '.grb', usage);
  const source = path.resolve(input);
  const runId = randomUUID();
  const directory = path.resolve(output, `flange-dimension-overlap-${runId}`);
  await mkdir(path.dirname(directory), {recursive: true});
  await mkdir(directory);
  const fixture = path.join(directory, 'fixture.grb');
  const pdf = path.join(directory, 'drawing.pdf');
  const reportPath = path.join(directory, 'report.json');
  const journalPath = path.join(directory, 'journal.jsonl');
  const journal = await open(journalPath, 'ax');
  const report = {run_id: runId, pid, report_path: reportPath, journal_path: journalPath, visual_review: 'pending'};
  let client, connected, pending, instance, document;

  async function record(entry) {
    await journal.appendFile(`${JSON.stringify({at: new Date().toISOString(), ...entry})}\n`);
    await journal.sync();
  }

  async function call(name, toolArgs = {}, observe = () => {}) {
    const response = await client.request('tools/call', {name, arguments: toolArgs});
    const result = payload(response);
    const logged = name === 'tflex_connect' && result ? {...result, session_id: undefined} : result;
    await record({name, args: toolArgs, result: logged, is_error: Boolean(response.isError)});
    observe(result);
    check(!response.isError && result?.status === 'succeeded',
      `${name}: ${result?.error?.message ?? result?.error_code ?? result?.text ?? result?.status ?? 'no result'}`);
    return result;
  }

  function pinned(context) {
    check(context?.instance_id === instance && context.document?.document_id === document.document_id &&
      Number.isInteger(context.document.revision), 'The CAD lifetime or pinned document changed');
    return context.document;
  }

  try {
    await record({phase: 'start', run_id: runId, pid, source});
    await execute('pdfinfo', ['-v'], popplerOptions);
    await execute('pdftoppm', ['-v'], popplerOptions);
    report.source = await fileEvidence(source);
    await copyFile(source, fixture, constants.COPYFILE_EXCL);
    report.fixture = await fileEvidence(fixture);
    check(report.source.sha256 === report.fixture.sha256, 'The fixture copy differs from the source GRB');

    client = new McpClient(server);
    await client.initialize();
    const {instances} = await call('tflex_discover_instances', {process_id: pid});
    const target = instances.find(item => item.pid === pid && item.reachable);
    check(target?.instance_id, `Dedicated CAD PID ${pid} is not reachable`);
    const connection = await call('tflex_connect', {process_id: pid});
    connected = true;
    check(connection.pid === pid && connection.instance_id === target.instance_id, 'CAD lifetime changed after discovery');
    instance = report.instance_id = connection.instance_id;
    report.bridge_versions = connection.versions;
    check(Array.isArray(connection.documents) && connection.documents.length === 0, 'Dedicated CAD must be empty');
    check(connection.flange_dimension_layout_diagnostic === true,
      'BRIDGE_UPDATE_REQUIRED: flange dimension layout diagnostic is unsupported');

    const request = {id: 'open_document', args: {path: fixture}, operation_id: randomUUID()};
    await record({phase: 'intent', instance_id: instance, request});
    pending = request;
    const opened = await call('tflex_run', request, result => {
      if (result?.operation_id === request.operation_id && result.instance_id === instance &&
          !['running', 'outcome_unknown'].includes(result.status)) pending = undefined;
    });
    check(!pending && opened.context?.instance_id === instance && opened.context.document?.document_id &&
      Number.isInteger(opened.context.document.revision), 'Opening the fixture did not establish a pinned document');
    document = report.document = opened.context.document;
    const view = await call('tflex_open_drawing_view', {page_name: sheetName});
    check(view.page_name === sheetName && pinned(view.context).active === true, 'The fixture sheet is not active');

    const before = pinned(await call('tflex_get_context'));
    const layout = report.diagnostic = await call('tflex_inspect_flange_dimension_layout');
    const after = pinned(await call('tflex_get_context'));
    check(layout.instance_id === instance && layout.document_id === document.document_id && layout.page_name === sheetName,
      'The diagnostic inspected a different CAD lifetime, document or sheet');
    check(layout.revision_read_start === before.revision && layout.revision_read_end === before.revision &&
      after.revision === before.revision, 'The document revision changed during the diagnostic');
    check(Array.isArray(layout.sheet_bounds_mm) && layout.sheet_bounds_mm.length === 4 &&
      layout.sheet_bounds_mm.every(Number.isFinite) && layout.sheet_bounds_mm[0] < layout.sheet_bounds_mm[2] &&
      layout.sheet_bounds_mm[1] < layout.sheet_bounds_mm[3], 'The diagnostic did not return usable sheet bounds');

    const diagnostic = layout.dimension_bounds_overlap;
    check(layout.dimensions?.length >= 2 && diagnostic?.status === 'preliminary' && diagnostic.checked_pair_count >= 1,
      'The fixture must provide at least two dimensions with comparable sheet bounds');
    // Both the diagnostic and the PDF refer to this pinned document and revision.
    report.pdf_export = await call('tflex_export_drawing_pdf', {page_name: sheetName, path: pdf});
    check(report.pdf_export.page_name === sheetName &&
      pinned(await call('tflex_get_context')).revision === before.revision, 'The sheet or document revision changed during PDF export');
    report.pdf = await fileEvidence(pdf);
    check(report.pdf.bytes === report.pdf_export.bytes, 'The exported PDF size differs from the bridge result');
    report.pdf_comparison = await renderPdfComparison(layout, pdf, directory);
    check((await fileEvidence(fixture)).sha256 === report.fixture.sha256 &&
      (await fileEvidence(source)).sha256 === report.source.sha256, 'The source or fixture GRB changed on disk');
    report.status = 'pdf_comparison_ready';
  } catch (error) {
    report.status = 'stopped';
    report.error = error.message;
    report.pending_request = pending;
    if (pending) report.recovery = `Inspect operation ${pending.operation_id} before retrying.`;
    process.exitCode = 1;
  } finally {
    try {
      if (connected && !pending) await call('tflex_disconnect');
    } catch (error) {
      report.disconnect_error = error.message;
      process.exitCode = 1;
    } finally {
      client?.close();
      await journal.close();
    }
  }

  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, {flag: 'wx'});
  console.log(JSON.stringify({status: report.status, report: reportPath, error: report.error,
    comparison: report.pdf_comparison?.comparison.path}));
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
