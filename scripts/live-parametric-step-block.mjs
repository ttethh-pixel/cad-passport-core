import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { open, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpClient, payload } from '../tests/mcp-client.mjs';
import { validateOwnership } from './coverage-runner.mjs';

const fixture = fileURLToPath(new URL('../tests/fixtures/stock-50x30x10.step', import.meta.url));
const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
const initial = [50, 30, 10];
const updated = [64, 30, 10];
const parameterNames = ['StockWidth', 'StockLength', 'StockThickness'];
const blockName = 'STEP stock reconstructed';
const sha = async file => createHash('sha256').update(await readFile(file)).digest('hex');
const near = (a, b) => Number.isFinite(a) && Math.abs(a - b) < 0.002;
const same = (a, b) => a?.length === b.length && b.every((value, axis) => near(a[axis], value));

function verifyFaces(faces, minimum, maximum) {
  assert.equal(faces.length, 6);
  for (let axis = 0; axis < 3; axis++) {
    for (const side of [minimum, maximum]) {
      const low = minimum.slice();
      const high = maximum.slice();
      low[axis] = high[axis] = side[axis];
      const matches = faces.filter(face => face.surface_type === 'PlaneSurface' &&
        same(face.min_mm, low) && same(face.max_mm, high));
      assert.equal(matches.length, 1, 'Unique plane at each axis-aligned boundary');
    }
  }
}

const drawingIds = drawing => drawing.axes.map(axis => axis.observations.map(row =>
  [row.view_id, row.dimension_id, [...row.supports].sort()]).sort());

async function main([phase, output, registration, expectedSha, ...extra]) {
  assert(phase === 'both' && output && path.isAbsolute(registration || '') &&
    /^[a-f0-9]{64}$/i.test(expectedSha || '') && !extra.length,
  'Usage: node scripts/live-parametric-step-block.mjs both <existing-run-directory> <absolute-owned.json> <bridge-sha256>');
  const owned = validateOwnership(JSON.parse(await readFile(registration, 'utf8')));
  const directory = path.resolve(output);
  const baseline = path.join(directory, 'block-before.grb');
  const edited = path.join(directory, 'block-after.grb');
  const journal = await open(path.join(directory, phase + '-mcp.jsonl'), 'wx');
  const client = new McpClient(server, { env: { TFLEX_RESEARCH_MODE: '1' }, timeout: 120000 });
  const report = { status: 'failed', phase, instance_id: owned.instance_id, cleanup: null };
  let document, connected = false, pending = null;

  async function log(entry) {
    await journal.write(JSON.stringify({ time: new Date().toISOString(), ...entry }) + '\n');
    await journal.sync();
  }

  async function invoke(name, args = {}) {
    const reply = await client.request('tools/call', { name, arguments: args });
    const data = payload(reply);
    await log({ name, args, data, error: reply.isError === true });
    return { data, error: reply.isError === true };
  }

  async function call(name, args) {
    const { data, error } = await invoke(name, args);
    assert(!error && data.status === 'succeeded', name + ' ' + JSON.stringify(data).slice(0, 2000));
    return data;
  }

  const revision = () => ({ document_id: document.document_id, expected_revision: document.revision });
  async function mutate(name, args, closing = false) {
    const request = { ...args, operation_id: randomUUID(), ...(document && revision()) };
    await log({ intent: { name, request } });
    pending = request.operation_id;
    const { data, error } = await invoke(name, request);
    assert.equal(data.operation_id, pending, 'Mutation receipt must match request UUID');
    assert(!['running', 'outcome_unknown'].includes(data.status), 'Unresolved mutation');
    pending = null;
    assert(!error && data.status === 'succeeded', JSON.stringify(data).slice(0, 3000));
    if (data.context?.instance_id) assert.equal(data.context.instance_id, owned.instance_id);
    const after = data.context?.document;
    if (closing) assert.equal(after, null);
    else {
      assert(after?.document_id && Number.isInteger(after.revision), 'Missing pinned-document evidence');
      if (document) assert.equal(after.document_id, document.document_id);
    }
    document = after;
    return data;
  }

  const run = (id, args = {}, closing) => mutate('tflex_run', { id, args }, closing);
  const close = () => run('close_test_document', {}, true);
  const create = () => run('create_document', { prototype: 'stock_3d_part' });
  const reopen = file => run('open_document', { path: file });
  async function save(file) {
    await run('save_document', { path: file });
    return { file, sha256: await sha(file) };
  }

  async function inspectModel(type, size, expectedCenter) {
    const context = await call('tflex_get_context');
    assert.equal(context.instance_id, owned.instance_id);
    assert.equal(context.document.document_id, document.document_id);
    assert.equal(context.document.revision, document.revision);
    assert.equal(context.operations.length, 1, 'Exactly one operation in the model tree');
    const [operation] = context.operations;
    assert.equal(operation.type, type);
    assert.equal(operation.top_level, true);
    if (type === 'Block') {
      assert.equal(operation.name, blockName);
      for (const [i, axis] of ['X', 'Y', 'Z'].entries()) {
        const parameter = operation.stock_parameters?.[axis];
        assert.equal(parameter?.name, parameterNames[i]);
        assert(parameter.id);
        assert(near(parameter.value_mm, size[i]));
      }
    }
    assert.equal(operation.ref.document_id, document.document_id);
    assert.equal(operation.ref.revision, document.revision);
    const { measurement } = await call('tflex_measure', { target_ref: operation.ref });
    assert.equal(measurement.valid, true);
    assert.equal(measurement.body_count, 1);
    assert(same(measurement.size_mm, size), JSON.stringify(measurement.size_mm));
    assert(near(measurement.volume_mm3, size.reduce((volume, length) => volume * length, 1)));
    assert(same(measurement.max_mm.map((high, i) => high - measurement.min_mm[i]), size));
    const center = measurement.max_mm.map((high, i) => (high + measurement.min_mm[i]) / 2);
    if (expectedCenter) assert(same(center, expectedCenter));
    const { faces } = await call('tflex_list_faces', { target_ref: operation.ref });
    verifyFaces(faces, measurement.min_mm, measurement.max_mm);
    return { operation, measurement, center, faces };
  }

  async function inspectDrawing(size) {
    const drawing = await call('tflex_verify_drawing_projection', { ...revision(), model_axis: 'ALL' });
    assert.equal(drawing.verification, 'verified', JSON.stringify(drawing.axes).slice(0, 2500));
    assert.deepEqual(drawing.axes.map(axis => axis.model_axis), ['X', 'Y', 'Z']);
    drawing.axes.forEach((axis, i) => {
      assert(axis.observations.length > 0);
      for (const row of axis.observations) {
        assert.equal(row.verification, 'verified');
        assert.equal(row.source_document_id, document.document_id);
        assert.equal(row.source_revision, document.revision);
        assert(row.view_id && row.dimension_id && new Set(row.supports).size === 2);
        for (const field of ['expected_mm', 'measured_mm', 'nominal_mm'])
          assert(near(row[field], size[i]), axis.model_axis + ' ' + field);
      }
    });
    return drawing;
  }

  try {
    await client.initialize();
    const connection = await call('tflex_connect', { process_id: owned.process_id });
    assert.equal(connection.instance_id, owned.instance_id);
    assert.equal(connection.versions.bridge_sha256.toLowerCase(), expectedSha.toLowerCase());
    report.versions = connection.versions;
    assert.deepEqual((await call('tflex_list_documents')).documents, []);
    connected = true;
    report.input = { file: fixture, sha256: await sha(fixture) };

    await create();
    await run('import_step', { path: fixture });
    report.imported = await inspectModel('ImportedOperation', initial);
    report.source_analysis = await save(path.join(directory, 'source-step-analysis.grb'));
    await run('close_step_analysis', {}, true);
    await create();
    const [x_mm, y_mm, z_mm] = report.imported.measurement.size_mm;
    const { parametric_block_evidence: buildEvidence } = await run('create_parametric_block',
      { x_mm, y_mm, z_mm, center_mm: report.imported.center, name: blockName });
    assert.equal(buildEvidence.verified, true);
    assert.equal(buildEvidence.after.parameters.X.name, 'StockWidth');
    assert(near(buildEvidence.after.parameters.X.value_mm, initial[0]));
    report.parameters = buildEvidence.after.parameters;
    report.model = await inspectModel('Block', initial, report.imported.center);
    assert.deepEqual(report.model.operation.stock_parameters, report.parameters);
    for (const key of ['min_mm', 'max_mm'])
      assert(same(report.model.measurement[key], report.imported.measurement[key]));
    assert(near(report.model.measurement.volume_mm3, report.imported.measurement.volume_mm3));
    const batch = await mutate('tflex_codemode_drawing', { sheet_format: 'A3', view_scale: 1 });
    report.drawing_batch = { operation_id: batch.operation_id, drawing: batch.drawing };
    report.drawing = await inspectDrawing(initial);
    report.artifact = await save(baseline);
    const previous = structuredClone(report);
    await close();
    assert.equal(report.input.sha256, previous.input.sha256);
    await reopen(baseline);
    report.before = {
      model: await inspectModel('Block', initial, previous.imported.center),
      drawing: await inspectDrawing(initial),
    };
    assert.equal(report.before.model.operation.ref.id, previous.model.operation.ref.id);
    assert.deepEqual(report.before.model.operation.stock_parameters, previous.parameters);
    assert.deepEqual(drawingIds(report.before.drawing), drawingIds(previous.drawing));
    const edit = await run('resize_parametric_block', { target_ref: report.before.model.operation.ref,
      axis: 'X', expected_mm: initial[0], value_mm: updated[0] });
    const evidence = edit.parametric_block_evidence;
    assert.equal(evidence.verified, true);
    assert.equal(evidence.axis, 'X');
    for (const [state, size] of [['before', initial], ['after', updated]]) {
      const width = evidence[state].parameters.X;
      assert.equal(width.name, 'StockWidth');
      assert.equal(width.id, previous.parameters.X.id);
      assert(near(width.value_mm, size[0]));
    }
    report.edit = evidence;
    report.after = {
      model: await inspectModel('Block', updated, previous.imported.center),
      drawing: await inspectDrawing(updated),
    };
    assert.equal(report.after.model.operation.ref.id, report.before.model.operation.ref.id);
    assert.deepEqual(report.after.model.operation.stock_parameters, evidence.after.parameters);
    assert.deepEqual(drawingIds(report.after.drawing), drawingIds(report.before.drawing));
    report.artifact = await save(edited);
    await close();
    await reopen(edited);
    report.reopened = {
      model: await inspectModel('Block', updated, previous.imported.center),
      drawing: await inspectDrawing(updated),
    };
    assert.equal(report.reopened.model.operation.ref.id, report.after.model.operation.ref.id);
    assert.deepEqual(report.reopened.model.operation.stock_parameters, evidence.after.parameters);
    assert.deepEqual(drawingIds(report.reopened.drawing), drawingIds(report.after.drawing));
    assert.equal(await sha(edited), report.artifact.sha256);
    assert.equal(await sha(baseline), previous.artifact.sha256);
    assert.equal(await sha(fixture), report.input.sha256);
    await close();
    assert.deepEqual((await call('tflex_list_documents')).documents, []);
    report.cleanup = 'empty';
    report.status = 'passed';
  } catch (error) {
    report.error = error.stack ?? String(error);
    process.exitCode = 1;
    if (connected && !pending) {
      try {
        const { documents } = await call('tflex_list_documents');
        if (document && documents.length === 1 &&
            documents[0].document_id === document.document_id) {
          document = (await call('tflex_get_context')).document;
          assert.equal(document.document_id, documents[0].document_id);
          report.diagnostic = await save(path.join(directory, phase + '-diagnostic.grb'));
          await close();
        }
        if (!(await call('tflex_list_documents')).documents.length) report.cleanup = 'empty';
      } catch (cleanupError) {
        report.cleanup_error = cleanupError.message;
      }
    }
  } finally {
    client.close();
    await journal.close();
    report.pending_uuid = pending;
    await writeFile(path.join(directory, phase + '-report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify({ status: report.status, phase, cleanup: report.cleanup,
      error: report.error, cleanup_error: report.cleanup_error, pending_uuid: pending }));
  }
}

main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
