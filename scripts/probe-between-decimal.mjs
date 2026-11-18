import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpClient, payload } from '../tests/mcp-client.mjs';

const usage = 'Usage: node scripts/probe-between-decimal.mjs <dedicated-empty-cad-pid> <output-directory>';
const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
const sheet = 'ПС 28.00.009 — Торцевой вид и разрез';
const diameter = 24;
const length = 10.5;
const expectedText = '10,5';
const annotationVersion = 21;
const selector = {
  first: {mid_x_mm: -length / 2, mid_y_mm: 0, length_mm: diameter, end: false},
  second: {mid_x_mm: length / 2, mid_y_mm: 0, length_mm: diameter, end: false},
  expected_mm: length,
  offset_mm: 10,
};
const limitations = [
  'One simple 1:1 section of a centered 24 mm diameter by 10.5 mm long cylinder along Z.',
  'The bridge checks both selected outlines after commit. Reopen evidence reports only the outline link count.',
  'The same CAD process reopens the file and the bridge reads drawing evidence after native regeneration.',
  'The probe checks native ValueText. Review the exported PDF separately for printed text and placement.',
];

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function near(actual, expected) {
  return Number.isFinite(actual) && Math.abs(actual - expected) < 0.001;
}

function sectionView(evidence) {
  const views = evidence?.views?.filter(view => view.role === 'section');
  const view = views?.[0];
  check(views?.length === 1 && view.native_type === 'ProjectionWithSection' && view.source_page,
    'Expected one native section with a source page');

  for (const line of [selector.first, selector.second]) {
    // Projection outline bounds include a line-width margin.
    const matches = view.contours?.filter(contour => {
      if (contour.geometry_type !== 'Line' || contour.service ||
          contour.bounds?.length !== 4 || !contour.bounds.every(Number.isFinite)) return false;
      const [left, bottom, right, top] = contour.bounds;
      return near((left + right) / 2, line.mid_x_mm) && near((bottom + top) / 2, line.mid_y_mm) &&
        right >= left && right - left <= 0.6 &&
        top - bottom >= diameter - 0.001 && top - bottom <= diameter + 0.6;
    });
    check(matches?.length === 1, `Expected one vertical 24 mm section edge at x=${line.mid_x_mm}`);
  }

  check(evidence.drawing_views?.filter(item => item.page === sheet && item.shown_page === view.source_page &&
    item.visible === true && item.clipping === false).length === 1, 'Expected one visible section on the sheet');
  return view;
}

function readDimension(evidence, phase) {
  const view = sectionView(evidence);
  const dimension = evidence.dimensions?.[0];
  check(evidence.dimensions?.length === 1 && dimension?.native_type === 'LinearDimension' &&
    dimension.page === view.source_page && near(dimension.value, length) &&
    dimension.linked_to_view_outline === true && dimension.linked_outline_count === 2,
  `${phase}: expected one native 10.5 mm linear dimension with two outline links on the section projection page`);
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
    console.log(`Use a visible, empty test CAD with drawing annotations version ${annotationVersion} or newer.`);
    console.log('Creates and closes an owned GRB, reopens it, reads the regenerated dimension, and exports a PDF.');
    console.log(limitations.join('\n'));
    return;
  }
  const [pidText, output] = args;
  const pid = Number(pidText);
  check(args.length === 2 && Number.isSafeInteger(pid) && pid > 0 && output, usage);

  const runId = randomUUID();
  const directory = path.resolve(output, `between-decimal-${runId}`);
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
    await record({phase: 'start', runId, pid, diameter_mm: diameter, height_mm: length,
      expected_text: expectedText, selector, limitations});
    client = new McpClient(server, {env: {TFLEX_RESEARCH_MODE: '1'}});
    await client.initialize();
    const {instances} = requireSuccess('tflex_discover_instances', await call('tflex_discover_instances'));
    const target = instances.find(item => item.pid === pid && item.reachable);
    check(target?.instance_id, `Dedicated CAD PID ${pid} is not reachable`);
    const connection = requireSuccess('tflex_connect', await call('tflex_connect', {process_id: pid}));
    check(connection.pid === pid && connection.instance_id === target.instance_id, 'CAD lifetime changed after discovery');
    instance = connection.instance_id;
    check(Array.isArray(connection.documents) && connection.documents.length === 0, 'Dedicated CAD must be empty');
    check(connection.drawing_annotations_version >= annotationVersion,
      `This probe requires bridge drawing annotations version ${annotationVersion} or newer`);

    await run('create_document');
    await run('activate_test_document');
    check(context.document.active === true, 'The owned test document is not active');
    await run('create_cylinder', {diameter_mm: diameter, height_mm: length, axis: 'Z', center_mm: [0, 0, 0],
      expected: {body_count: 1, size_mm: [diameter, diameter, length], volume_mm3: Math.PI * (diameter / 2) ** 2 * length}});
    const {drawing_evidence: baseline} = await run('create_flange_drawing', {section_kind: 'simple', view_scale: 1,
      end_position_mm: [300, 180], section_position_mm: [100, 180]});
    sectionView(baseline);
    check(baseline.dimensions?.length === 0, 'Unexpected dimensions on the baseline');

    const annotation = await run('add_section_between_dimension', {section_between: selector});
    const before = readDimension(annotation.drawing_evidence, 'Created');

    // A text mismatch is investigated through the full save/reopen cycle.
    const file = path.join(directory, 'between-decimal.grb');
    await run('save_document', {path: file});
    const saved = await fileEvidence(file);
    await record({phase: 'saved', ...saved});
    await run('close_test_document');
    await run('open_document', {path: file});
    const {drawing_evidence: reopened} = await run('regenerate_flange_drawing');
    check(reopened?.regenerated === true, 'Native drawing regeneration was not confirmed');
    const after = readDimension(reopened, 'Reopened');

    const pdfPath = path.join(directory, 'reopened.pdf');
    const exported = requireSuccess('tflex_export_drawing_pdf',
      await call('tflex_export_drawing_pdf', {page_name: sheet, path: pdfPath}));
    const pdf = await fileEvidence(pdfPath);
    check(pdf.bytes === exported.bytes, 'Exported PDF length differs from the bridge report');

    // Regeneration can dirty the document. Save a copy so the probe can close it and preserve the original GRB.
    const reopenCopy = path.join(directory, 'between-decimal-regenerated.grb');
    await run('save_document', {path: reopenCopy});
    const regeneratedCopy = await fileEvidence(reopenCopy);
    await run('close_test_document');
    check((await fileEvidence(file)).sha256 === saved.sha256, 'Reopen changed the saved GRB');

    const passed = before.value_text === expectedText && after.value_text === expectedText;
    const summary = {status: passed ? 'native_checks_passed' : 'decimal_text_mismatch', runId, pid, instance_id: instance,
      expected_text: expectedText, before, after, annotation_operation_id: annotation.operation_id,
      selector, saved, regeneratedCopy, pdf,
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
