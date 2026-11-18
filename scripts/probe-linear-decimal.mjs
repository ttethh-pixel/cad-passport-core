import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpClient, payload } from '../tests/mcp-client.mjs';

const usage = 'Usage: node scripts/probe-linear-decimal.mjs <dedicated-empty-cad-pid> <output-directory>';
const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
const sheet = 'ПС 28.00.009 — Торцевой вид и разрез';
const size = [10.5, 8, 6];
const length = size[0];
const expectedText = '10,5';
const selector = {mid_x_mm: 0, mid_y_mm: size[1] / 2, length_mm: length, offset_mm: -16};
const endpoints = [[-length / 2, selector.mid_y_mm], [length / 2, selector.mid_y_mm]];
const limitations = [
  'One horizontal 10.5 mm edge in a 1:1 end view, with the defaults of the installed CAD.',
  'The creation check identifies the exact outline. Reopen evidence exposes only the outline link count; it cannot identify that link by outline ID.',
  'The file is reopened in the same CAD process. The bridge reads drawing evidence after native regeneration.',
  'Use the PDF for visual review of the displayed text and placement. The probe checks native ValueText, not PDF glyphs or drawing conventions.',
];

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function near(actual, expected) {
  return Number.isFinite(actual) && Math.abs(actual - expected) < 0.001;
}

function samePoint(actual, expected) {
  return actual?.length === 2 && actual.every((value, index) => near(value, expected[index]));
}

function endView(evidence) {
  const views = evidence?.views?.filter(view => view.role === 'end_view');
  const view = views?.[0];
  check(views?.length === 1 && view.native_type === 'SimpleDrawingProjection' && view.source_page,
    'Expected one native end projection with a source page');
  // Projection outline bounds may include a small line-width margin.
  const matches = view.contours?.filter(contour => {
    if (contour.geometry_type !== 'Line' || contour.service || contour.bounds?.length !== 4) return false;
    const [left, bottom, right, top] = contour.bounds;
    return near((left + right) / 2, selector.mid_x_mm) && near((bottom + top) / 2, selector.mid_y_mm) &&
      right - left >= length - 0.001 && right - left <= length + 0.6 && top >= bottom && top - bottom <= 0.6;
  });
  check(matches?.length === 1, 'Expected one projected horizontal edge at y=4 with length 10.5 mm');
  check(evidence.drawing_views?.filter(item => item.page === sheet && item.shown_page === view.source_page &&
    item.visible === true && item.clipping === false).length === 1, 'Expected one visible end view on the sheet');
  return view;
}

function readDimension(evidence) {
  const view = endView(evidence);
  const dimension = evidence.dimensions?.[0];
  check(evidence.dimensions?.length === 1 && dimension?.native_type === 'LinearDimension' &&
    dimension.page === view.source_page && near(dimension.value, length) &&
    dimension.linked_to_view_outline === true && dimension.linked_outline_count === 1,
  'Expected one native 10.5 mm linear dimension with one outline link on the end projection page');
  return dimension;
}

async function fileEvidence(file) {
  const data = await readFile(file);
  check(data.length > 0, `Empty artifact ${file}`);
  return {file, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex')};
}

async function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage);
    console.log('Use a visible, empty test CAD with drawing annotations version 17 or newer.');
    console.log('Creates and closes an owned GRB, reopens it, reads the regenerated dimension, and exports a PDF.');
    console.log(limitations.join('\n'));
    return;
  }
  const [pidText, output] = args;
  const pid = Number(pidText);
  check(args.length === 2 && Number.isSafeInteger(pid) && pid > 0 && output, usage);

  const runId = randomUUID();
  const directory = path.resolve(output, `linear-decimal-${runId}`);
  await mkdir(path.dirname(directory), {recursive: true});
  await mkdir(directory);
  const journalPath = path.join(directory, 'journal.jsonl');
  const journal = await open(journalPath, 'ax');
  let client, context, instance, pending;

  async function record(entry) {
    await journal.appendFile(`${JSON.stringify({at: new Date().toISOString(), ...entry})}\n`);
    await journal.sync();
  }

  async function call(name, args = {}) {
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

  async function run(id, args = {}) {
    const request = {id, args, operation_id: randomUUID()};
    if (context?.document) {
      request.document_id = context.document.document_id;
      request.expected_revision = context.document.revision;
    }
    await record({phase: 'intent', instance_id: instance, request});
    pending = request;
    const response = await call('tflex_run', request);
    const {result} = response;
    check(result?.operation_id === request.operation_id && result?.instance_id === instance &&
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

  try {
    await record({phase: 'start', runId, pid, size_mm: size, expected_text: expectedText, selector, limitations});
    client = new McpClient(server, {env: {TFLEX_RESEARCH_MODE: '1'}});
    await client.initialize();
    const {instances} = requireSuccess('tflex_discover_instances', await call('tflex_discover_instances'));
    const target = instances.find(item => item.pid === pid && item.reachable);
    check(target?.instance_id, `Dedicated CAD PID ${pid} is not reachable`);
    const connection = requireSuccess('tflex_connect', await call('tflex_connect', {process_id: pid}));
    check(connection.pid === pid && connection.instance_id === target.instance_id, 'CAD lifetime changed after discovery');
    instance = connection.instance_id;
    check(Array.isArray(connection.documents) && connection.documents.length === 0, 'Dedicated CAD must be empty');
    check(connection.drawing_annotations_version >= 17, 'End-view linear dimensions require bridge annotations version 17 or newer');

    await run('create_document');
    await run('activate_test_document');
    check(context.document.active === true, 'The owned test document is not active');
    await run('create_block', {x_mm: size[0], y_mm: size[1], z_mm: size[2], center_mm: [0, 0, 0],
      expected: {body_count: 1, size_mm: size, volume_mm3: size[0] * size[1] * size[2]}});
    const {drawing_evidence: baseline} = await run('create_flange_drawing', {section_kind: 'simple', view_scale: 1,
      end_position_mm: [300, 180], section_position_mm: [100, 180]});
    endView(baseline);
    check(baseline.dimensions?.length === 0, 'Unexpected dimensions on the baseline');

    const {drawing_evidence: annotated} = await run('add_end_linear_dimension', {end_linear: selector});
    const before = readDimension(annotated);
    const binding = annotated.end_linear;
    const actual = binding?.outline_endpoints_in_projection_mm;
    check(binding?.verified === true && binding.linked_to_outline === true && binding.view_role === 'end_view' &&
      near(binding.view_scale, 1) && near(binding.value_mm, length) && actual?.length === 2 &&
      (actual.every((point, index) => samePoint(point, endpoints[index])) ||
        actual.every((point, index) => samePoint(point, endpoints[1 - index]))), 'Exact outline binding was not confirmed at creation');

    // A text mismatch is investigated through the full save/reopen cycle.
    const file = path.join(directory, 'linear-decimal.grb');
    await run('save_document', {path: file});
    const saved = await fileEvidence(file);
    await record({phase: 'saved', ...saved});
    await run('close_test_document');
    await run('open_document', {path: file});
    const {drawing_evidence: reopened} = await run('regenerate_flange_drawing');
    check(reopened?.regenerated === true, 'Native drawing regeneration was not confirmed');
    const after = readDimension(reopened);

    const pdfPath = path.join(directory, 'reopened.pdf');
    const exported = requireSuccess('tflex_export_drawing_pdf',
      await call('tflex_export_drawing_pdf', {page_name: sheet, path: pdfPath}));
    const pdf = await fileEvidence(pdfPath);
    check(pdf.bytes === exported.bytes, 'Exported PDF length differs from the bridge report');

    // Regeneration can dirty the document. Save a copy so the probe can close it and preserve the original GRB.
    const reopenCopy = path.join(directory, 'linear-decimal-regenerated.grb');
    await run('save_document', {path: reopenCopy});
    const regeneratedCopy = await fileEvidence(reopenCopy);
    await run('close_test_document');
    check((await fileEvidence(file)).sha256 === saved.sha256, 'Reopen changed the saved GRB');

    const passed = before.value_text === expectedText && after.value_text === expectedText;
    const summary = {status: passed ? 'native_checks_passed' : 'decimal_text_mismatch', runId, pid, instance_id: instance,
      expected_text: expectedText, before, after, exact_binding_at_creation: binding, saved, regeneratedCopy, pdf,
      journalPath, limitations};
    await record({phase: 'finished', ...summary});
    console.log(JSON.stringify(summary, null, 2));
    if (!passed) process.exitCode = 1;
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

main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
