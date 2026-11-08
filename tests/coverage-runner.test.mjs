import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { runCoverage, validateScenes, selectEdges, coverageSourceFiles, checkMeasurement, checkExpectedShape } from '../scripts/coverage-runner.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const scene = () => ({ version: 1, scenes: [{ id: 'cube5', parameters: { side: 5 }, steps: [{ key: 'cube', id: 'create_block', args: { x_mm: { $param: 'side' }, y_mm: { $param: 'side' }, z_mm: { $param: 'side' }, name: 'owned_cube' } }], expected: { body_count: 1, size_mm: [5, 5, 5], volume_mm3: 125 } }] });

function cubeEdges(target) {
  const boxes = [];
  for (const z of [-2.5, 2.5]) {
    for (const x of [-2.5, 2.5]) boxes.push([[x, -2.5, z], [x, 2.5, z]]);
    for (const y of [-2.5, 2.5]) boxes.push([[-2.5, y, z], [2.5, y, z]]);
  }
  for (const x of [-2.5, 2.5]) for (const y of [-2.5, 2.5]) boxes.push([[x, y, -2.5], [x, y, 2.5]]);
  return boxes.map(([min_mm, max_mm], i) => ({ ref: { ...target, kind: 'edge', body_index: 0, edge_index: i }, min_mm, max_mm }));
}

async function fixture(t, { foreign = false } = {}) {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'tflex-coverage-test-'));
  t.after(async () => { assert.ok(path.resolve(folder).startsWith(path.resolve(os.tmpdir()) + path.sep)); await rm(folder, { recursive: true, force: true }); });
  const registrationFile = path.join(folder, 'owned.json'); const scenesFile = path.join(folder, 'scenes.json'); const runDirectory = path.join(folder, 'run');
  const executable = path.join(folder, 'TFlexCad.exe'); const source = path.join(folder, 'source.cs');
  await writeFile(executable, 'unit fixture, never executable'); await writeFile(source, 'unit source');
  const registration = { version: 1, purpose: 'tflex-coverage-owned-instance', owned: true, registered_by: 'coverage-runner', process_id: 76543, process_start_ticks: '1234567', instance_id: '76543-1234567', tflex_version: '17.1.33.0', executable_path: executable, executable_sha256: hash(await readFile(executable)) };
  await writeFile(registrationFile, JSON.stringify(registration)); await writeFile(scenesFile, JSON.stringify(scene()));
  const state = { docs: new Map(), pinned: null, nextDoc: 0, calls: [], mutations: [], persistedBeforeSend: [], resultById: new Map(), crashOn: null, crashOnce: false, unresolved: false, clients: 0, closeNoop: false, reuseClosedId: false, lastClosedId: null };
  if (foreign) state.docs.set('user-document', { id: 'user-document', revision: 0, operations: [] });
  const context = () => {
    const d = state.docs.get(state.pinned); if (!d) throw new Error('No pinned document');
    const entries = d.operations.map(o => ({ name: o.name, ref: { id: o.id, document_id: d.id, revision: d.revision, kind: o.kind || 'operation' } }));
    return { status: 'succeeded', document: { document_id: d.id, revision: d.revision }, operations: entries.filter(o => o.ref.kind === 'operation'), profiles: [], nodes: entries.filter(o => o.ref.kind === 'node'), planes: entries.filter(o => o.ref.kind === 'plane'), lcss: entries.filter(o => o.ref.kind === 'lcs'), paths: entries.filter(o => o.ref.kind === 'path') };
  };
  const measure = () => ({ valid: true, body_count: 1, size_mm: [5, 5, 5], volume_mm3: 125, min_mm: [-2.5, -2.5, -2.5], max_mm: [2.5, 2.5, 2.5], units: 'mm', volume_units: 'mm3' });
  const clientFactory = async () => {
    state.clients++;
    return {
      initialize: async () => {}, close: () => {},
      call: async (name, args) => {
        state.calls.push({ name, args });
        if (name === 'tflex_connect') return { status: 'succeeded', pid: registration.process_id, instance_id: registration.instance_id, tflex_version: registration.tflex_version, versions: { tflex_version: registration.tflex_version, bridge_sha256: state.missingBridgeHash ? undefined : state.loadedBridgeHash || registration.executable_sha256 }, documents: [...state.docs].map(([id]) => ({ document_id: id })) };
        if (name === 'tflex_disconnect') return { status: 'succeeded' };
        if (name === 'tflex_list_documents') return { status: 'succeeded', documents: [...state.docs].map(([id]) => ({ document_id: id })) };
        if (name === 'tflex_bind_document') { assert.ok(state.docs.has(args.document_id)); state.pinned = args.document_id; return context(); }
        if (name === 'tflex_get_context') return context();
        if (name === 'tflex_list_edges') return { status: 'succeeded', edges: cubeEdges(args.target_ref) };
        if (name === 'tflex_measure') {
          const object = state.docs.get(state.pinned).operations.find(o => o.id === args.target_ref?.id);
          return { status: 'succeeded', context: context(), measurement: state.readMeasurement || object?.typedMeasurement || measure() };
        }
        if (name === 'tflex_operation_status' || name === 'tflex_operation_reconcile') {
          const result = state.unresolved ? { status: 'running', operation_id: args.operation_id } : state.resultById.get(args.operation_id) || { status: 'not_found' };
          return name === 'tflex_operation_status' ? result : { status: 'succeeded', operation: result };
        }
        assert.equal(name, 'tflex_run');
        // Inspect real disk state at the exact point the transport sees the mutation.
        const disk = JSON.parse(await readFile(path.join(runDirectory, 'state.json'), 'utf8'));
        const intent = Object.values(disk.mutations).find(row => row.operation_id === args.operation_id);
        assert.equal(intent.status, 'intent'); assert.equal(intent.request.operation_id, args.operation_id);
        state.persistedBeforeSend.push(args.operation_id); state.mutations.push(structuredClone(args));
        if (args.id === 'create_document') {
          const id = 'owned-' + (++state.nextDoc); state.docs.set(id, { id, revision: 0, operations: [] }); state.pinned = id;
        } else if (args.id === 'open_document') {
          const saved = JSON.parse(await readFile(args.args.path, 'utf8'));
          const id = state.reuseClosedId ? state.lastClosedId : 'opened-' + (++state.nextDoc); state.docs.set(id, { ...saved, id }); state.pinned = id;
        } else {
          assert.equal(args.document_id, state.pinned); assert.equal(args.expected_revision, state.docs.get(state.pinned).revision);
          if (args.id === 'close_test_document') { state.lastClosedId = state.pinned; if (!state.closeNoop) { state.docs.delete(state.pinned); state.pinned = null; } }
          else if (args.id === 'save_document') await writeFile(args.args.path, JSON.stringify(state.docs.get(state.pinned)));
          else {
            const d = state.docs.get(state.pinned); d.revision++;
            const kind = ({ create_node: 'node', create_standard_plane: 'plane', create_lcs_plane: 'plane', create_points_lcs: 'lcs', create_polyline_path: 'path' })[args.id];
            const normals = { Front: [0, 1, 0], Back: [0, -1, 0], Top: [0, 0, 1], Bottom: [0, 0, -1], Left: [1, 0, 0], Right: [-1, 0, 0] };
            const typedMeasurement = kind === 'node' ? { valid: true, result_kind: kind, point_mm: args.args.position_mm } : kind === 'plane' ? { valid: true, result_kind: kind, normal: normals[args.args.plane] } : kind === 'lcs' ? { valid: true, result_kind: kind, origin_mm: args.args.origin_mm, axis_x: [1, 0, 0], axis_y: [0, 1, 0], axis_z: [0, 0, 1] } : undefined;
            d.operations.push({ id: d.operations.length + 1, name: args.args.name, kind, typedMeasurement: state.badTypedMeasurement || state.operationMeasurements?.[args.id] || typedMeasurement });
          }
        }
        const result = { status: 'succeeded', operation_id: args.operation_id, request_hash: 'mock', context: state.pinned ? context() : null, measurement: state.pinned ? measure() : null };
        if (!['create_document', 'open_document', 'save_document', 'close_test_document'].includes(args.id)) {
          const current = context(); const object = state.docs.get(state.pinned).operations.at(-1); result.created_ref = [...current.operations, ...current.nodes, ...current.planes, ...current.lcss, ...current.paths].find(o => o.ref.id === object.id).ref;
          const kind = object.typedMeasurement?.result_kind || (result.created_ref.kind === 'operation' ? 'solid' : result.created_ref.kind === 'path' ? 'curve' : result.created_ref.kind);
          result.result_evidence = { expected_kind: kind, actual_kind: kind, verified: !state.unverifiedResult };
        }
        state.resultById.set(args.operation_id, result);
        if (state.crashOn === args.id && !state.crashOnce && (!state.crashOccurrence || state.mutations.filter(row => row.id === args.id).length === state.crashOccurrence)) { state.crashOnce = true; throw new Error('Mock transport lost AFTER CAD accepted mutation'); }
        return result;
      }
    };
  };
  const options = { registrationFile, scenesFile, runDirectory, clientFactory, sourceFiles: [source], bridgeArtifactPath: executable, processProbe: async () => ({ pid: registration.process_id, start_ticks: registration.process_start_ticks, path: executable, version: registration.tflex_version }) };
  return { folder, registration, state, options, registrationFile, scenesFile, runDirectory, source };
}

test('coverage requires launcher-owned registration and exact live process identity before connecting', async t => {
  const f = await fixture(t);
  await writeFile(f.registrationFile, JSON.stringify({ ...f.registration, owned: false }));
  await assert.rejects(runCoverage(f.options), /owned-test-instance/); assert.equal(f.state.clients, 0);
  await writeFile(f.registrationFile, JSON.stringify(f.registration));
  await assert.rejects(runCoverage({ ...f.options, processProbe: async () => ({ pid: f.registration.process_id, start_ticks: 'another-start', path: f.registration.executable_path, version: f.registration.tflex_version }) }), /replaced/);
  assert.equal(f.state.clients, 0);
});

test('coverage refuses a dedicated instance containing any user document', async t => {
  const f = await fixture(t, { foreign: true });
  const result = await runCoverage(f.options);
  assert.equal(result.status, 'failed'); assert.match(result.error, /FOREIGN_DOCUMENT_PRESENT/); assert.equal(f.state.mutations.length, 0);
});

test('coverage compares actual loaded bridge hash with artifact bytes before any mutation', async t => {
  for (const missing of [true, false]) {
    const f = await fixture(t); f.state.missingBridgeHash = missing; f.state.loadedBridgeHash = 'a'.repeat(64);
    const result = await runCoverage(f.options); assert.equal(result.status, 'failed'); assert.match(result.error, /LOADED_BRIDGE_MISMATCH/);
    assert.equal(f.state.mutations.length, 0); assert.equal(result.expected_bridge.sha256, f.registration.executable_sha256);
    assert.equal(result.loaded_bridge_sha256, missing ? null : 'a'.repeat(64));
  }
  const f = await fixture(t); const passed = await runCoverage(f.options); assert.equal(passed.status, 'passed');
  assert.equal(passed.loaded_bridge_sha256, passed.expected_bridge.sha256);
  const changedArtifact = path.join(f.folder, 'changed.dll'); await writeFile(changedArtifact, 'different build bytes');
  const changed = await runCoverage({ ...f.options, bridgeArtifactPath: changedArtifact }); assert.equal(changed.status, 'failed'); assert.match(changed.error, /Bridge build artifact changed/);
});

test('coverage performs two independent own-document passes with durable intents and saved/reopened measurements', async t => {
  const f = await fixture(t); const result = await runCoverage(f.options);
  assert.equal(result.status, 'passed'); assert.equal(result.passes.length, 2);
  assert.notEqual(result.passes[0].document_id, result.passes[1].document_id);
  assert.equal(f.state.mutations.filter(row => row.id === 'create_document').length, 2);
  assert.equal(f.state.mutations.filter(row => row.id === 'save_document').length, 2);
  assert.equal(f.state.mutations.filter(row => row.id === 'close_test_document').length, 4);
  assert.equal(f.state.mutations.filter(row => row.id === 'open_document').length, 2);
  assert.ok(result.passes.every(row => row.source_closed && row.reopened_closed && row.document_id !== row.reopened_document_id));
  assert.equal(f.state.docs.size, 0, 'next package receives an empty owned CAD instance');
  assert.equal(f.state.persistedBeforeSend.length, f.state.mutations.length);
  assert.ok(result.passes.every(row => /^[a-f0-9]{64}$/.test(row.artifact_sha256)));
  assert.equal(result.tflex_version, '17.1.33.0'); assert.equal(result.version_source, 'bridge_connect');
  const before = f.state.mutations.length;
  const resumed = await runCoverage(f.options); assert.equal(resumed.status, 'passed'); assert.equal(f.state.mutations.length, before, 'completed run should not rebuild');
});

test('coverage recovers accepted mutation through status without resending its UUID', async t => {
  const f = await fixture(t); f.state.crashOn = 'create_document';
  const interrupted = await runCoverage(f.options); assert.equal(interrupted.status, 'outcome_unknown');
  const original = f.state.mutations[0].operation_id;
  const resumed = await runCoverage(f.options); assert.equal(resumed.status, 'passed');
  assert.equal(f.state.mutations.filter(row => row.operation_id === original).length, 1);
  assert.equal(f.state.mutations.filter(row => row.id === 'create_document').length, 2);
  assert.ok(f.state.calls.some(call => call.name === 'tflex_operation_status' && call.args.operation_id === original));
});

test('coverage stops on unresolved outcome even after status and reconcile', async t => {
  const f = await fixture(t); f.state.crashOn = 'create_document'; f.state.unresolved = true;
  const first = await runCoverage(f.options); assert.equal(first.status, 'outcome_unknown');
  const second = await runCoverage(f.options); assert.equal(second.status, 'outcome_unknown');
  assert.equal(f.state.mutations.length, 1); assert.ok(f.state.calls.some(call => call.name === 'tflex_operation_reconcile'));
});

test('coverage resumes an uncertain accepted close without binding or modifying the closed source', async t => {
  const f = await fixture(t); f.state.crashOn = 'close_test_document';
  const interrupted = await runCoverage(f.options); assert.equal(interrupted.status, 'outcome_unknown');
  const close = f.state.mutations.find(row => row.id === 'close_test_document');
  assert.ok(close); assert.ok(!f.state.docs.has(close.document_id));
  const resumed = await runCoverage(f.options); assert.equal(resumed.status, 'passed');
  assert.equal(f.state.mutations.filter(row => row.operation_id === close.operation_id).length, 1);
  assert.equal(f.state.mutations.filter(row => row.id === 'create_block').length, 2);
});

test('coverage recovers final cleanup close without rebinding the disposed reopened document', async t => {
  const f = await fixture(t); f.state.crashOn = 'close_test_document'; f.state.crashOccurrence = 2;
  const interrupted = await runCoverage(f.options); assert.equal(interrupted.status, 'outcome_unknown');
  const closed = f.state.mutations.filter(row => row.id === 'close_test_document')[1];
  assert.ok(!f.state.docs.has(closed.document_id));
  const resumed = await runCoverage(f.options); assert.equal(resumed.status, 'passed', resumed.error);
  assert.equal(f.state.mutations.filter(row => row.operation_id === closed.operation_id).length, 1);
  assert.equal(f.state.docs.size, 0);
});

test('coverage does not report pass when close claims success but source document remains open', async t => {
  const f = await fixture(t); f.state.closeNoop = true;
  const result = await runCoverage(f.options);
  assert.equal(result.status, 'failed'); assert.match(result.error, /still open/);
  assert.equal(result.passes.length, 0); assert.equal(f.state.mutations.filter(row => row.id === 'open_document').length, 0);
});

test('coverage does not report actual reopen when the original document identity is returned', async t => {
  const f = await fixture(t); f.state.reuseClosedId = true;
  const result = await runCoverage(f.options);
  assert.equal(result.status, 'failed'); assert.match(result.error, /Fresh reopened/); assert.equal(result.passes.length, 0);
});

test('coverage preflights later steps and never executes scene lifecycle or bad dimensions', async t => {
  const f = await fixture(t); const invalid = scene();
  invalid.scenes[0].steps.push({ key: 'invalid', id: 'create_block', args: { x_mm: -1, y_mm: 5, z_mm: 5 } });
  await writeFile(f.scenesFile, JSON.stringify(invalid));
  await assert.rejects(runCoverage(f.options), /range/); assert.equal(f.state.clients, 0);
  invalid.scenes[0].steps[1] = { key: 'newdoc', id: 'create_document', args: {} };
  assert.throws(() => validateScenes(invalid), /cannot create/);
});

test('coverage refuses changed suite, implementation or saved artifact when resuming evidence', async t => {
  const f = await fixture(t); const first = await runCoverage(f.options); assert.equal(first.status, 'passed');
  await writeFile(first.passes[0].saved_path, 'tampered artifact');
  const changed = await runCoverage(f.options); assert.equal(changed.status, 'failed'); assert.match(changed.error, /artifact changed/);
  await writeFile(f.source, 'changed implementation');
  const sourceChanged = await runCoverage(f.options); assert.equal(sourceChanged.status, 'failed'); assert.match(sourceChanged.error, /source changed/);
});

test('deterministic edge selector chooses top rim or one two-plane edge without index assumptions', () => {
  const target = { document_id: 'owned', revision: 7, kind: 'operation', id: 4 };
  const edges = cubeEdges(target).reverse();
  const top = selectEdges(edges, target, { planes: [{ axis: 'Z', side: 'max' }], expected_count: 4 });
  assert.equal(top.length, 4); assert.ok(top.every(ref => ref.revision === 7 && ref.kind === 'edge'));
  const single = selectEdges(edges, target, { planes: [{ axis: 'Z', side: 'max' }, { axis: 'X', side: 'max' }], expected_count: 1 });
  assert.equal(single.length, 1);
  const chosen = edges.find(edge => edge.ref.edge_index === single[0].edge_index);
  assert.deepEqual(chosen.min_mm, [2.5, -2.5, 2.5]); assert.deepEqual(chosen.max_mm, [2.5, 2.5, 2.5]);
});

test('edge selector rejects ambiguity, stale/foreign refs and arbitrary predicates', () => {
  const target = { document_id: 'owned', revision: 7, kind: 'operation', id: 4 };
  const selector = { planes: [{ axis: 'Z', side: 'max' }], expected_count: 4 };
  assert.throws(() => selectEdges(cubeEdges(target), target, { ...selector, expected_count: 1 }), /AMBIGUOUS/);
  const stale = cubeEdges(target); stale[0].ref.revision--;
  assert.throws(() => selectEdges(stale, target, selector), /stale/);
  const foreign = cubeEdges(target); foreign[0].ref.document_id = 'user-model';
  assert.throws(() => selectEdges(foreign, target, selector), /Foreign/);
  assert.throws(() => selectEdges(cubeEdges(target), target, { ...selector, expression: 'edge.Z > 0' }), /selector/);
});

test('query scene preflight allows only named read tools and typed selected edge refs', () => {
  const suite = scene();
  suite.scenes[0].steps.push({ key: 'rim', tool: 'tflex_list_edges', args: { target_ref: { $step: 'cube' } }, selector: { planes: [{ axis: 'Z', side: 'max' }], expected_count: 4 } });
  suite.scenes[0].steps.push({ key: 'round', id: 'fillet_edges', args: { edge_refs: { $query: 'rim' }, radius_mm: 0.5 } });
  assert.doesNotThrow(() => validateScenes(suite));
  const invalid = structuredClone(suite); invalid.scenes[0].steps[1].tool = 'tflex_run';
  assert.throws(() => validateScenes(invalid), /read|query|explicit/);
});

test('runtime queries persist evidence and pass deterministic selected edges to mutation', async t => {
  const f = await fixture(t); const suite = scene();
  suite.scenes[0].steps.push(
    { key: 'context', tool: 'tflex_get_context', args: {} },
    { key: 'before', tool: 'tflex_measure', args: { target_ref: { $step: 'cube' } }, expected: suite.scenes[0].expected },
    { key: 'rim', tool: 'tflex_list_edges', args: { target_ref: { $step: 'cube' } }, selector: { planes: [{ axis: 'Z', side: 'max' }], expected_count: 4 } },
    { key: 'round', id: 'fillet_edges', args: { edge_refs: { $query: 'rim' }, radius_mm: 0.5 } });
  await writeFile(f.scenesFile, JSON.stringify(suite)); const result = await runCoverage(f.options);
  assert.equal(result.status, 'passed', result.error); assert.equal(Object.keys(result.queries).length, 6);
  const rounds = f.state.mutations.filter(row => row.id === 'fillet_edges'); assert.equal(rounds.length, 2);
  assert.ok(rounds.every(row => row.args.edge_refs.length === 4 && row.args.edge_refs.every(ref => ref.document_id === row.document_id && ref.revision === row.expected_revision)));
});

test('runtime rejects stale edge query after intervening mutation and ambiguous selection before fillet', async t => {
  for (const stale of [false, true]) {
    const f = await fixture(t); const suite = scene();
    suite.scenes[0].steps.push({ key: 'rim', tool: 'tflex_list_edges', args: { target_ref: { $step: 'cube' } }, selector: { planes: [{ axis: 'Z', side: 'max' }], expected_count: stale ? 4 : 1 } });
    if (stale) suite.scenes[0].steps.push({ key: 'other', id: 'create_block', args: { x_mm: 5, y_mm: 5, z_mm: 5 } });
    suite.scenes[0].steps.push({ key: 'round', id: 'fillet_edges', args: { edge_refs: { $query: 'rim' }, radius_mm: 0.5 } });
    await writeFile(f.scenesFile, JSON.stringify(suite)); const result = await runCoverage(f.options);
    assert.equal(result.status, 'failed'); assert.match(result.error, stale ? /STALE_QUERY_REFERENCE/ : /AMBIGUOUS/);
    assert.equal(f.state.mutations.filter(row => row.id === 'fillet_edges').length, 0);
  }
});

const typedSuite = (id, args, expected) => ({ version: 1, scenes: [{ id: 'typed', parameters: {}, steps: [{ key: 'object', id, args }], result_step: 'object', expected }] });

test('node plane and LCS require native typed evidence and survive actual close reopen measurement', async t => {
  const variants = [
    ['create_node', { position_mm: [1, 2, 3] }, { kind: 'node', point_mm: [1, 2, 3] }],
    ['create_standard_plane', { plane: 'Top' }, { kind: 'plane' }],
    ['create_points_lcs', { origin_mm: [1, 2, 3], x_point_mm: [2, 2, 3], y_point_mm: [1, 3, 3] }, { kind: 'lcs', origin_mm: [1, 2, 3], axis_x: [1, 0, 0], axis_y: [0, 1, 0], axis_z: [0, 0, 1] }]
  ];
  for (const [id, args, expected] of variants) {
    const f = await fixture(t); await writeFile(f.scenesFile, JSON.stringify(typedSuite(id, args, expected)));
    const result = await runCoverage(f.options); assert.equal(result.status, 'passed', result.error);
    assert.equal(result.passes.length, 2); assert.ok(result.passes.every(row => row.after_open.result_kind === expected.kind && row.reopened_closed)); assert.equal(f.state.docs.size, 0);
  }
});

test('typed checks reject missing native evidence, invalid basis, empty solid and unsupported result kind', async t => {
  const args = { origin_mm: [0, 0, 0], x_point_mm: [1, 0, 0], y_point_mm: [0, 1, 0] };
  for (const invalid of ['evidence', 'basis', 'empty']) {
    const f = await fixture(t); f.state.unverifiedResult = invalid === 'evidence';
    if (invalid === 'basis') f.state.badTypedMeasurement = { valid: true, result_kind: 'lcs', origin_mm: [0, 0, 0], axis_x: [1, 0, 0], axis_y: [1, 0, 0], axis_z: [0, 0, 1] };
    if (invalid === 'empty') f.state.badTypedMeasurement = { valid: true, body_count: 0, volume_mm3: 0, size_mm: [0, 0, 0] };
    await writeFile(f.scenesFile, JSON.stringify(typedSuite('create_points_lcs', args, { kind: 'lcs', origin_mm: [0, 0, 0] })));
    const result = await runCoverage(f.options); assert.equal(result.status, 'failed'); assert.equal(result.passes.length, 0);
    assert.match(result.error, invalid === 'evidence' ? /Native result evidence/ : invalid === 'basis' ? /basis_xy/ : /result kind differs/);
  }
  assert.throws(() => validateScenes(typedSuite('create_node', { position_mm: [0, 0, 0] }, { kind: 'mesh' })), /UNSUPPORTED_RESULT_KIND/);
  const empty = scene(); empty.scenes[0].expected = { body_count: 0, volume_mm3: 0, size_mm: [0, 0, 0] };
  assert.throws(() => validateScenes(empty), /positive expected/);
});

test('runtime refuses literal foreign reference even for a read-only query', async t => {
  const f = await fixture(t); const suite = scene();
  suite.scenes[0].steps.push({ key: 'foreign', tool: 'tflex_measure', args: { target_ref: { kind: 'operation', document_id: 'user-document', revision: 0, id: 1 } } });
  await writeFile(f.scenesFile, JSON.stringify(suite));
  const result = await runCoverage(f.options); assert.equal(result.status, 'failed'); assert.match(result.error, /STALE_QUERY_REFERENCE/);
  assert.ok(!f.state.calls.some(row => row.name === 'tflex_measure' && row.args.target_ref?.document_id === 'user-document'));
});

test('failed read geometry remains fully recorded without retrying or repeating successful mutation', async t => {
  const f = await fixture(t); f.state.readMeasurement = { valid: false, body_count: 0, volume_mm3: 0, size_mm: [0, 0, 0] };
  const result = await runCoverage(f.options); assert.equal(result.status, 'failed'); assert.match(result.error, /before-save: invalid measurement/);
  const measure = result.reads.find(row => row.tool === 'tflex_measure');
  assert.equal(measure.purpose, 'before-save'); assert.equal(measure.scope, '1:cube5'); assert.deepEqual(measure.args, {});
  assert.deepEqual(measure.response.measurement, f.state.readMeasurement);
  assert.equal(measure.observed_document.document_id, 'owned-1'); assert.equal(measure.observed_document.revision, 1);
  assert.ok(measure.started_utc && measure.finished_utc); assert.equal(measure.status, 'received');
  assert.deepEqual(result.reads.map(row => row.sequence), result.reads.map((_, i) => i + 1));
  assert.equal(f.state.calls.filter(row => row.name === 'tflex_measure').length, 1);
  assert.equal(f.state.mutations.filter(row => row.id === 'create_block').length, 1);
  assert.equal(result.mutations['1:cube5:step:cube'].result.measurement.valid, true);
  const disk = JSON.parse(await readFile(path.join(f.runDirectory, 'evidence.json'), 'utf8'));
  assert.deepEqual(disk.reads, JSON.parse(JSON.stringify(result.reads)));
});

test('recursive source fingerprint includes nested MCP dependencies and compiled C# but excludes binaries and data', async t => {
  const f = await fixture(t);
  for (const dir of ['mcp/nested', 'bridge/Properties', 'bridge/Bin', 'bridge/obj']) await mkdir(path.join(f.folder, dir), { recursive: true });
  for (const file of ['mcp/catalog.mjs', 'mcp/core3d-definitions.mjs', 'mcp/nested/helper.js', 'bridge/Engineering.cs', 'bridge/Properties/AssemblyInfo.cs', 'bridge/TflexCodexBridge.csproj', 'bridge/Bin/generated.cs', 'bridge/obj/generated.cs', 'mcp/private.json', 'bridge/model.grb']) await writeFile(path.join(f.folder, file), 'fixture');
  const files = await coverageSourceFiles(f.folder);
  for (const file of ['mcp/core3d-definitions.mjs', 'mcp/nested/helper.js', 'bridge/Properties/AssemblyInfo.cs', 'bridge/TflexCodexBridge.csproj']) assert.ok(files.includes(path.join(f.folder, file)));
  assert.ok(!files.some(file => /(?:generated\.cs|private\.json|model\.grb)$/.test(file)));
  const options = { ...f.options, sourceFiles: files }; const passed = await runCoverage(options); assert.equal(passed.status, 'passed'); assert.equal(passed.runtime.node_version, process.version);
  await writeFile(path.join(f.folder, 'mcp/core3d-definitions.mjs'), 'modified imported definition');
  const before = f.state.mutations.length; const stale = await runCoverage(options);
  assert.equal(stale.status, 'failed'); assert.match(stale.error, /source changed/); assert.equal(f.state.mutations.length, before);
});

test('plane measurement checks orientation and unit normal using direction tolerance', async t => {
  const f = await fixture(t); await writeFile(f.scenesFile, JSON.stringify(typedSuite('create_standard_plane', { plane: 'Front' }, { kind: 'plane', normal: [0, 1, 0], tolerance_direction: 0.000001 })));
  const passed = await runCoverage(f.options); assert.equal(passed.status, 'passed', passed.error);
  for (const normal of [[0, -1, 0], [0, 2, 0], null]) {
    const bad = await fixture(t); bad.state.badTypedMeasurement = { valid: true, result_kind: 'plane', normal };
    await writeFile(bad.scenesFile, JSON.stringify(typedSuite('create_standard_plane', { plane: 'Front' }, { kind: 'plane', normal: [0, 1, 0] })));
    const result = await runCoverage(bad.options); assert.equal(result.status, 'failed'); assert.match(result.error, /normal/); assert.equal(result.passes.length, 0);
  }
});

test('curve and sheet checks verify positive native length or area, exact counts and finite bounds', () => {
  const curve = { kind: 'curve', wire_count: 1, length_mm: 7, min_mm: [1, 2, 3], max_mm: [4, 6, 3], size_mm: [3, 4, 0] };
  const surface = { kind: 'surface', surface_count: 1, area_mm2: 20, min_mm: [1, 2, 3], max_mm: [4, 2, 7], size_mm: [3, 0, 4] };
  for (const expected of [curve, surface]) {
    assert.doesNotThrow(() => checkExpectedShape(expected));
    const actual = { ...expected, result_kind: expected.kind, valid: true, volume_applicable: false };
    assert.ok(checkMeasurement(actual, expected, 'synthetic').every(row => row.passed));
    for (const patch of [{ valid: false }, { volume_applicable: true }, { result_kind: 'solid' }, { size_mm: [99, 4, 0] }, expected.kind === 'curve' ? { length_mm: 0 } : { area_mm2: 0 }, expected.kind === 'curve' ? { wire_count: 2 } : { surface_count: 0 }]) assert.throws(() => checkMeasurement({ ...actual, ...patch }, expected, 'synthetic'));
    const quantity = expected.kind === 'curve' ? 'length_mm' : 'area_mm2';
    assert.throws(() => checkExpectedShape({ ...expected, [quantity]: 0 }), /Positive/);
    assert.throws(() => checkExpectedShape({ ...expected, volume_mm3: 0 }), /Nonvolume/);
    assert.throws(() => checkExpectedShape({ ...expected, min_mm: undefined }), /bounds|coordinate/);
  }
  assert.throws(() => checkExpectedShape({ ...curve, size_mm: [0, 0, 0], max_mm: curve.min_mm }), /nonempty/);
  const plane = { kind: 'plane', normal: [0, 0, 1], origin_mm: [1, 2, 8], axis_x: [1, 0, 0] };
  assert.ok(checkMeasurement({ valid: true, result_kind: 'plane', normal: plane.normal, origin_mm: plane.origin_mm, axis_x: plane.axis_x }, plane, 'plane').every(row => row.passed));
  assert.throws(() => checkMeasurement({ valid: true, result_kind: 'plane', normal: plane.normal, origin_mm: [1, 2, 3], axis_x: plane.axis_x }, plane, 'plane'), /origin_mm/);
});

test('Family3 scene runtime measures persistent path plane and sheet references after independent actual reopen', async t => {
  const suite = JSON.parse(await readFile(new URL('../examples/coverage-5-family3.json', import.meta.url), 'utf8'));
  for (const scene of suite.scenes) {
    const f = await fixture(t); const expected = scene.expected;
    const measurement = { ...expected, result_kind: expected.kind, valid: true, volume_applicable: false };
    const operation = scene.steps.find(step => step.key === scene.result_step).id;
    f.state.operationMeasurements = { [operation]: measurement };
    await writeFile(f.scenesFile, JSON.stringify({ version: 1, scenes: [scene] }));
    const result = await runCoverage(f.options); assert.equal(result.status, 'passed', scene.id + ': ' + result.error);
    assert.equal(result.passes.length, 2); assert.ok(result.passes.every(row => row.after_open.result_kind === expected.kind && row.reopened_closed));
    assert.equal(f.state.docs.size, 0);
    assert.ok(f.state.calls.filter(row => row.name === 'tflex_measure').every(row => row.args.target_ref && row.args.target_ref.document_id));
  }
});
