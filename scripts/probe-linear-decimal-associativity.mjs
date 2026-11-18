import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpClient, payload } from '../tests/mcp-client.mjs';

const usage = 'Usage: node scripts/probe-linear-decimal-associativity.mjs <dedicated-empty-cad-pid> <output-directory>';
const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
const sheet = 'ПС 28.00.009 — Торцевой вид и разрез';
const diameter = 24;
const original = {length: 10.5, text: '10,5'};
const updated = {length: 12.5, text: '12,5'};
const annotationVersion = 21;
const selector = {
  first: {mid_x_mm: -original.length / 2, mid_y_mm: 0, length_mm: diameter, end: false},
  second: {mid_x_mm: original.length / 2, mid_y_mm: 0, length_mm: diameter, end: false},
  expected_mm: original.length,
  offset_mm: 10,
};
const limitations = [
  'One horizontal dimension between two end contours in a simple 1:1 section of a centered Ø24 mm cylinder along Z.',
  'The bridge verifies both selected outlines at creation. Rebuild and reopen expose the number of links without dimension or linked-outline IDs.',
  'The same CAD process and session reopen the updated file so the bridge can recognize ownership and close it after saving a separate copy.',
  'The probe reads native ValueText after regeneration and exports a PDF for separate review of printed text and placement.',
];

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function near(actual, expected) {
  return Number.isFinite(actual) && Math.abs(actual - expected) < 0.001;
}

function sectionView(evidence, length, staleLength) {
  const views = evidence?.views?.filter(view => view.role === 'section');
  const view = views?.[0];
  check(views?.length === 1 && view.native_type === 'ProjectionWithSection' && view.source_page,
    'Expected one native section with a source page');

  // Projection outline bounds include a line-width margin.
  function verticalLines(x) {
    return view.contours?.filter(contour => {
      if (contour.geometry_type !== 'Line' || contour.service ||
          contour.bounds?.length !== 4 || !contour.bounds.every(Number.isFinite)) return false;
      const [left, bottom, right, top] = contour.bounds;
      return near((left + right) / 2, x) && near((bottom + top) / 2, 0) &&
        right >= left && right - left <= 0.6 &&
        top - bottom >= diameter - 0.001 && top - bottom <= diameter + 0.6;
    });
  }
  for (const x of [-length / 2, length / 2]) {
    check(verticalLines(x)?.length === 1, `Expected one vertical 24 mm section edge at x=${x}`);
  }
  if (staleLength !== undefined) {
    check(verticalLines(-staleLength / 2)?.length === 0 && verticalLines(staleLength / 2)?.length === 0,
      `Old section end edges survived at x=±${staleLength / 2}`);
  }

  check(evidence.drawing_views?.filter(item => item.page === sheet && item.shown_page === view.source_page &&
    item.visible === true && item.clipping === false).length === 1, 'Expected one visible section on the sheet');
  return view;
}

function readDimension(evidence, phase, length, staleLength) {
  const view = sectionView(evidence, length, staleLength);
  const dimension = evidence.dimensions?.[0];
  check(evidence.dimensions?.length === 1 && dimension?.native_type === 'LinearDimension' &&
    dimension.page === view.source_page && near(dimension.value, length) &&
    dimension.linked_to_view_outline === true && dimension.linked_outline_count === 2,
  `${phase}: expected one native ${length} mm linear dimension with two outline links on the section projection page`);
  return dimension;
}

function volume(length) {
  return Math.PI * (diameter / 2) ** 2 * length;
}

function verifyCylinder(state, length, phase, expectedId) {
  const {context, measurement} = state;
  const solids = context?.operations?.filter(operation => operation.top_level);
  const cylinder = solids?.[0];
  check(solids?.length === 1 && cylinder.type === 'Cylinder' && cylinder.ref?.kind === 'operation' &&
    cylinder.ref.document_id === context.document.document_id && cylinder.ref.revision === context.document.revision &&
    Number.isInteger(cylinder.ref.id) && (expectedId === undefined || cylinder.ref.id === expectedId),
  `${phase}: expected one top-level cylinder with a current reference`);
  check(measurement?.valid && measurement.body_count === 1 && near(measurement.volume_mm3, volume(length)) &&
    measurement.size_mm?.length === 3 && measurement.size_mm.every((value, axis) => near(value, axis === 2 ? length : diameter)),
  `${phase}: expected one healthy Ø${diameter} × ${length} mm cylinder`);
  return cylinder.ref;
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
    console.log(`Changes cylinder length from ${original.length} to ${updated.length} mm and checks the existing dimension after rebuild and reopen.`);
    console.log(limitations.join('\n'));
    return;
  }
  const [pidText, output] = args;
  const pid = Number(pidText);
  check(args.length === 2 && Number.isSafeInteger(pid) && pid > 0 && output, usage);

  const runId = randomUUID();
  const directory = path.resolve(output, `linear-decimal-associativity-${runId}`);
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
      !['running', 'outcome_unknown', 'committed_unverified'].includes(result.status),
    `${id}: unresolved outcome for ${request.operation_id}`);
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
    await record({phase: 'start', runId, pid, diameter_mm: diameter, original, updated, selector, limitations});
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
    const cylinder = await run('create_cylinder', {diameter_mm: diameter, height_mm: original.length, axis: 'Z', center_mm: [0, 0, 0],
      expected: {body_count: 1, size_mm: [diameter, diameter, original.length], volume_mm3: volume(original.length)}});
    check(Number.isInteger(cylinder.created_ref?.id), 'Cylinder creation returned no model object ID');
    const cylinderId = verifyCylinder(cylinder, original.length, 'Model creation', cylinder.created_ref.id).id;
    const {drawing_evidence: baseline} = await run('create_flange_drawing', {section_kind: 'simple', view_scale: 1,
      end_position_mm: [300, 180], section_position_mm: [100, 180]});
    sectionView(baseline, original.length);
    check(baseline.dimensions?.length === 0, 'Unexpected dimensions on the baseline');

    const annotation = await run('add_section_between_dimension', {section_between: selector});
    const before = readDimension(annotation.drawing_evidence, 'Created', original.length);
    const baselineFile = path.join(directory, 'baseline-10_5.grb');
    const baselineSave = await run('save_document', {path: baselineFile});
    const baselineArtifact = await fileEvidence(baselineFile);
    await record({phase: 'baseline_saved', ...baselineArtifact});

    const targetRef = verifyCylinder(baselineSave, original.length, 'Before resize', cylinderId);
    const resized = await run('test_resize_cylinder', {target_ref: targetRef, diameter_mm: diameter, height_mm: updated.length,
      expected: {body_count: 1, size_mm: [diameter, diameter, updated.length], volume_mm3: volume(updated.length),
        volume_delta_mm3: volume(updated.length) - volume(original.length)}});
    check(resized.created_ref?.id === cylinderId && resized.created_ref.document_id === targetRef.document_id,
      'Resize did not return the original cylinder');
    verifyCylinder(resized, updated.length, 'After resize', cylinderId);
    // Rebuild the existing views without invoking an annotation operation again.
    const rebuilt = await run('regenerate_flange_drawing');
    check(rebuilt.drawing_evidence?.regenerated === true, 'Drawing regeneration after resize was not confirmed');
    verifyCylinder(rebuilt, updated.length, 'After drawing rebuild', cylinderId);
    const after = readDimension(rebuilt.drawing_evidence, 'After drawing rebuild', updated.length, original.length);
    check(after.page === before.page, 'Rebuild changed the dimension projection page');

    // Carry text mismatches through the save/reopen cycle so the journal records all three values.
    const file = path.join(directory, 'updated-12_5.grb');
    await run('save_document', {path: file});
    const saved = await fileEvidence(file);
    await record({phase: 'saved', ...saved});
    await run('close_test_document');
    const opened = await run('open_document', {path: file});
    verifyCylinder(opened, updated.length, 'Reopened model');
    await run('activate_test_document');
    check(context.document.active === true, 'The reopened test document is not active');
    const reopened = await run('regenerate_flange_drawing');
    check(reopened.drawing_evidence?.regenerated === true, 'Drawing regeneration after reopening was not confirmed');
    verifyCylinder(reopened, updated.length, 'Reopened and regenerated model');
    const afterReopen = readDimension(reopened.drawing_evidence, 'Reopened and regenerated', updated.length, original.length);
    check(afterReopen.page === after.page, 'Reopening changed the dimension projection page');

    const pdfPath = path.join(directory, 'reopened.pdf');
    const exported = requireSuccess('tflex_export_drawing_pdf',
      await call('tflex_export_drawing_pdf', {page_name: sheet, path: pdfPath}));
    const pdf = await fileEvidence(pdfPath);
    check(pdf.bytes === exported.bytes, 'Exported PDF length differs from the bridge report');

    // Regeneration can dirty the document. Save a copy so the probe can close it and preserve the original GRB.
    const reopenCopy = path.join(directory, 'reopened-regenerated.grb');
    await run('save_document', {path: reopenCopy});
    const regeneratedCopy = await fileEvidence(reopenCopy);
    await run('close_test_document');
    check((await fileEvidence(file)).sha256 === saved.sha256, 'Reopen changed the saved GRB');
    check((await fileEvidence(baselineFile)).sha256 === baselineArtifact.sha256, 'The baseline GRB changed');

    const passed = before.value_text === original.text && after.value_text === updated.text && afterReopen.value_text === updated.text;
    const summary = {status: passed ? 'native_checks_passed' : 'decimal_text_mismatch', runId, pid, instance_id: instance,
      expected_text: {before: original.text, after: updated.text, afterReopen: updated.text}, before, after, afterReopen,
      cylinder_id: cylinderId, annotation_operation_id: annotation.operation_id, resize_operation_id: resized.operation_id,
      selector, baselineArtifact, saved, regeneratedCopy, pdf,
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
