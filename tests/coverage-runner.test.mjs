import test from 'node:test';
import {helicalSpec,helicalFixture} from './helical-fixture.mjs';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { runCoverage, validateScenes, selectEdges, selectFace, coverageSourceFiles, checkMeasurement, checkExpectedShape } from '../scripts/coverage-runner.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
test('scoped continuation executes only the missing second pass and retains predecessor evidence',async t=>{
 const f=await fixture(t);const prior=await runCoverage(f.options);assert.equal(prior.status,'passed');
 const originalBytes=await readFile(f.scenesFile),original=JSON.parse(originalBytes),originalFile=path.join(f.folder,'original-suite.json');await writeFile(originalFile,originalBytes);
 const predecessor=structuredClone(prior);predecessor.status='outcome_unknown';predecessor.passes=predecessor.passes.filter(row=>row.pass===1);
 const proofFile=path.join(f.folder,'predecessor.json'),proofBytes=Buffer.from(JSON.stringify(predecessor));await writeFile(proofFile,proofBytes);
 original.execution_passes=[2];original.continuation={source_evidence:proofFile,source_sha256:hash(proofBytes),source_suite:originalFile};await writeFile(f.scenesFile,JSON.stringify(original));
 const count=f.state.mutations.filter(row=>row.id==='create_document').length;
 const continuedDirectory=path.join(f.folder,'continued');f.state.runDirectory=continuedDirectory;
 const result=await runCoverage({...f.options,runDirectory:continuedDirectory});
 assert.equal(result.status,'continued',result.error);assert.equal(result.passes.length,1);assert.equal(result.passes[0].pass,2);
 assert.equal(f.state.mutations.filter(row=>row.id==='create_document').length,count+1);
 assert.equal(result.continuation.original_unknown_mutations_unchanged,true);assert.deepEqual(await readFile(proofFile),proofBytes);
});
test('continuation refuses completed cases and tampered source artifacts before any CAD calls',async t=>{
 const f=await fixture(t);const prior=await runCoverage(f.options),originalBytes=await readFile(f.scenesFile),suite=JSON.parse(originalBytes),originalFile=path.join(f.folder,'original-suite.json');await writeFile(originalFile,originalBytes);
 const proofFile=path.join(f.folder,'predecessor.json');let bytes=Buffer.from(JSON.stringify(prior));await writeFile(proofFile,bytes);
 suite.execution_passes=[2];suite.continuation={source_evidence:proofFile,source_sha256:hash(bytes),source_suite:originalFile};await writeFile(f.scenesFile,JSON.stringify(suite));const clients=f.state.clients;
 await assert.rejects(runCoverage({...f.options,runDirectory:path.join(f.folder,'no-repeat')}),/already completed/);assert.equal(f.state.clients,clients);
 prior.passes=prior.passes.filter(row=>row.pass===1);bytes=Buffer.from(JSON.stringify(prior));await writeFile(proofFile,bytes);suite.continuation.source_sha256=hash(bytes);await writeFile(f.scenesFile,JSON.stringify(suite));
 await writeFile(prior.passes[0].saved_path,'modified artifact');await assert.rejects(runCoverage({...f.options,runDirectory:path.join(f.folder,'no-tamper')}),/artifact changed/);assert.equal(f.state.clients,clients);
 assert.throws(()=>validateScenes({...suite,execution_passes:[1]}),/second-pass/);
});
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

function cubeFaces(target) {
  const rows=[];const ids=[91,15,7,62,31,2];
  for(let axis=0;axis<3;axis++)for(const sign of [-1,1]){
    const lo=[-2.5,-2.5,-2.5],hi=[2.5,2.5,2.5];lo[axis]=hi[axis]=sign*2.5;const normal=[0,0,0];normal[axis]=sign;
    rows.push({ref:{...target,kind:'face',body_index:0,face_index:ids[rows.length]},surface_type:'PlaneSurface',min_mm:lo,max_mm:hi,size_mm:hi.map((v,i)=>v-lo[i]),plane_normal:normal,plane_origin_mm:lo});
  }
  return rows.reverse(); // native list order and native face indexes are not semantic sides
}

async function fixture(t, { foreign = false } = {}) {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'tflex-coverage-test-'));
  t.after(async () => { assert.ok(path.resolve(folder).startsWith(path.resolve(os.tmpdir()) + path.sep)); await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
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
        if(name==='tflex_inspect_helix') {
          const doc=state.docs.get(state.pinned);const object=doc.operations.find(o=>o.id===args.target_ref?.id);
          assert.ok(object?.construction);assert.equal(args.target_ref.document_id,doc.id);assert.equal(args.target_ref.revision,doc.revision);assert.deepEqual(args.construction,object.construction);
          const proof=helicalFixture(args.construction);if(state.badHelixInspection)state.badHelixInspection(proof,doc);
          return {status:'succeeded',target_ref:args.target_ref,context:context(),helical_verification:proof};
        }
        if (name === 'tflex_list_edges') return { status: 'succeeded', edges: cubeEdges(args.target_ref) };
        if(name==='tflex_list_faces') {const d=state.docs.get(state.pinned);assert.equal(args.target_ref.document_id,d.id);assert.equal(args.target_ref.revision,d.revision);const faces=cubeFaces(args.target_ref);if(state.badFaces)state.badFaces(faces,args);return{status:'succeeded',faces};}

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
        const disk = JSON.parse(await readFile(path.join(state.runDirectory||runDirectory, 'state.json'), 'utf8'));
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
            d.operations.push({ id: d.operations.length + 1, name: args.args.name, kind, typedMeasurement: state.badTypedMeasurement || state.operationMeasurements?.[args.id] || (args.id==='create_helical_sweep'?{valid:true,result_kind:'solid',body_count:1,volume_mm3:22.0539804282}:typedMeasurement),construction:args.id==='create_helical_sweep'?args.args:undefined });
          }
        }
        const result = { status: 'succeeded', operation_id: args.operation_id, request_hash: 'mock', context: state.pinned ? context() : null, measurement: state.pinned ? measure() : null };
        if (!['create_document', 'open_document', 'save_document', 'close_test_document'].includes(args.id)) {
          const current = context(); const object = state.docs.get(state.pinned).operations.at(-1); result.created_ref = [...current.operations, ...current.nodes, ...current.planes, ...current.lcss, ...current.paths].find(o => o.ref.id === object.id).ref;
          const kind = object.typedMeasurement?.result_kind || (result.created_ref.kind === 'operation' ? 'solid' : result.created_ref.kind === 'path' ? 'curve' : result.created_ref.kind);
          result.result_evidence = { expected_kind: kind, actual_kind: kind, verified: !state.unverifiedResult };
          if(args.id==='create_helical_sweep') {result.helical_verification=helicalFixture(args.args);if(state.badHelixCreation)state.badHelixCreation(result.helical_verification);result.measurement=object.typedMeasurement;result.measurements={result:{after:object.typedMeasurement}};}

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

const helixScene=()=>({version:1,scenes:[{id:'helical-right-z',steps:[{key:'helix',id:'create_helical_sweep',args:helicalSpec()}],result_step:'helix',expected:{kind:'helical_solid',body_count:1,volume_mm3:22.0539804282,tolerance_mm3:.002,construction:helicalSpec()}}]});
test('helical runner requires creation WORLD proof and fresh read-only inspection after actual reopen in both independent passes',async t=>{
 const f=await fixture(t);await writeFile(f.scenesFile,JSON.stringify(helixScene()));const r=await runCoverage(f.options);assert.equal(r.status,'passed',r.error);
 const inspections=f.state.calls.filter(c=>c.name==='tflex_inspect_helix');assert.equal(inspections.length,4);assert.ok(inspections.some(c=>c.args.target_ref.document_id.startsWith('opened-')));
 assert.equal(r.checks.filter(c=>c.quantity==='independent_sampled_world_brep_helix').length,7);assert.equal(r.passes.length,2);assert.equal(f.state.docs.size,0);
 assert.equal(f.state.mutations.filter(m=>m.id==='create_helical_sweep').length,2);
});
test('helical runner refuses aggregate-only/ring creation and corrupted reopened WORLD BRep despite correct volume',async t=>{
 for(const mode of ['missing-create','ring-reopen']){const f=await fixture(t);await writeFile(f.scenesFile,JSON.stringify(helixScene()));
 if(mode==='missing-create')f.state.badHelixCreation=d=>{delete d.helix_evidence;};else f.state.badHelixInspection=(d,doc)=>{if(doc.id.startsWith('opened-'))for(const e of d.helix_evidence.edge_samples)for(const p of e.samples)p.point_mm[2]=0;};
 const r=await runCoverage(f.options);assert.equal(r.status,'failed');assert.match(r.error,/physical helix unverified/);assert.equal(f.state.mutations.filter(m=>m.id==='create_helical_sweep').length,1);}
});
test('helical preflight rejects absent threshold, mismatched construction and padded bounds',()=>{
 for(const modify of [s=>{delete s.scenes[0].expected.construction.max_sampled_deviation_mm;},s=>{s.scenes[0].expected.construction.origin_mm=[1,0,0];},s=>{s.scenes[0].expected.size_mm=[8.6,8.6,5.6];}]){const s=helixScene();modify(s);assert.throws(()=>validateScenes(s));}
});

test('face selector chooses one native bbox side, independent of list order and face index',()=>{
 const target={document_id:'owned',revision:7,id:20,kind:'operation'},faces=cubeFaces(target);
 for(const [axis,side,value]of [['Z','max',2.5],['Z','min',-2.5],['X','max',2.5]]){const selected=selectFace(faces,target,{planes:[{axis,side}],expected_count:1});assert.equal(selected.kind,'face');assert.ok(!Array.isArray(selected));const actual=faces.find(f=>f.ref.face_index===selected.face_index);assert.equal(actual.min_mm['XYZ'.indexOf(axis)],value);assert.equal(actual.max_mm['XYZ'.indexOf(axis)],value);}
 const copy=selectFace(faces,target,{planes:[{axis:'Z',side:'max'}],expected_count:1});copy.revision=0;assert.ok(faces.every(f=>f.ref.revision===7));
});
test('face selector rejects stale/foreign/duplicate refs, ambiguous topology and corrupt physical bounds',()=>{
 const target={document_id:'owned',revision:7,id:20,kind:'operation'},selector={planes:[{axis:'Z',side:'max'}],expected_count:1};
 const changes=[f=>{f[0].ref.document_id='user';},f=>{f[0].ref.revision--;},f=>{f[0].ref.id++;},f=>{f[0].ref.face_index=-1;},f=>{f.push(structuredClone(f[0]));},f=>{const top=f.find(x=>x.min_mm[2]===2.5&&x.max_mm[2]===2.5);f.push({...structuredClone(top),ref:{...top.ref,face_index:1000}});},f=>{f[0].max_mm[0]=Infinity;},f=>{f[0].size_mm[0]+=1;},f=>{delete f[0].size_mm;},f=>{f[0].plane_normal=[0,0,2];},f=>{delete f[0].plane_origin_mm;}];
 for(const change of changes){const faces=cubeFaces(target);change(faces);assert.throws(()=>selectFace(faces,target,selector));}
 assert.throws(()=>selectFace(cubeFaces(target),target,{...selector,expected_count:2}),/expected_count=1/);
 assert.throws(()=>selectFace(cubeFaces(target),target,{...selector,expression:'choose first face'}),/selector/);
});
function faceSuite({withPlane=false,stale=false}={}) {
 const steps=[{key:'cube',id:'create_block',args:{x_mm:5,y_mm:5,z_mm:5}}];
 if(withPlane)steps.push({key:'plane',id:'create_standard_plane',args:{plane:'Top'}});
 steps.push({key:'top',tool:'tflex_list_faces',args:{target_ref:{$step:'cube'}},selector:{planes:[{axis:'Z',side:'max'}],expected_count:1}});
 if(stale)steps.push({key:'unrelated',id:'create_standard_plane',args:{plane:'Front'}});
 steps.push({key:'result',id:'shell_body',args:{target_ref:{$step:'cube'},thickness_mm:.5,side:'inward',remove_face_refs:[{$query:'top'}]}});
 return{version:1,scenes:[{id:'open-shell',steps,result_step:'result',expected:{body_count:1,volume_mm3:53,size_mm:[5,5,5],native_body_check_clean:true}}]};
}
test('runtime face query refreshes parent reference after owned plane creation and passes single ref through array wrapper',async t=>{
 const f=await fixture(t);await writeFile(f.scenesFile,JSON.stringify(faceSuite({withPlane:true})));
 f.state.operationMeasurements={shell_body:{valid:true,result_kind:'solid',body_count:1,volume_mm3:53,size_mm:[5,5,5],geometry_diagnostics:[]}};
 const r=await runCoverage(f.options);assert.equal(r.status,'passed',r.error);assert.equal(r.passes.length,2);assert.equal(f.state.docs.size,0);
 const calls=f.state.calls.filter(c=>c.name==='tflex_list_faces');assert.equal(calls.length,2);assert.ok(calls.every(c=>c.args.target_ref.revision===2));
 const shells=f.state.mutations.filter(m=>m.id==='shell_body');assert.equal(shells.length,2);assert.ok(shells.every(m=>m.args.remove_face_refs.length===1&&m.args.remove_face_refs[0].kind==='face'&&m.args.remove_face_refs[0].revision===m.expected_revision));
 assert.ok(Object.values(r.queries).every(q=>!Array.isArray(q.selected)&&q.selected.kind==='face'));
});
test('runtime refuses stale face queries and foreign/ambiguous native faces before shell mutation without replay',async t=>{
 for(const mode of ['stale','foreign','ambiguous','corrupt']){const f=await fixture(t);await writeFile(f.scenesFile,JSON.stringify(faceSuite({stale:mode==='stale'})));
 if(mode==='foreign')f.state.badFaces=faces=>{faces[0].ref.document_id='user-document';};
 if(mode==='ambiguous')f.state.badFaces=faces=>{const top=faces.find(f=>f.min_mm[2]===2.5&&f.max_mm[2]===2.5);faces.push({...structuredClone(top),ref:{...top.ref,face_index:1000}});};
 if(mode==='corrupt')f.state.badFaces=faces=>{faces[0].size_mm[0]+=3;};
 const r=await runCoverage(f.options);assert.equal(r.status,'failed');assert.match(r.error,/STALE_QUERY_REFERENCE|Foreign|AMBIGUOUS_FACE_SELECTION|bounds/);assert.equal(f.state.mutations.filter(m=>m.id==='shell_body').length,0);assert.equal(f.state.mutations.filter(m=>m.id==='create_block').length,1);}
});
test('native Check cleanliness is explicit and never inferred from absent diagnostics or positive volume',()=>{
 const expected={body_count:1,volume_mm3:10,size_mm:[2,2,2],native_body_check_clean:true};
 assert.throws(()=>checkMeasurement({valid:true,body_count:1,volume_mm3:10,size_mm:[2,2,2]},expected,'kernel'),/diagnostics/);
 assert.throws(()=>checkMeasurement({valid:true,body_count:1,volume_mm3:10,size_mm:[2,2,2],geometry_diagnostics:[{state:13803}]},expected,'kernel'),/diagnostics/);
 assert.ok(checkMeasurement({valid:true,body_count:1,volume_mm3:10,size_mm:[2,2,2],geometry_diagnostics:[]},expected,'kernel').every(c=>c.passed));
 assert.throws(()=>checkExpectedShape({...expected,native_body_check_clean:false}));
});
test('Family4 suite preflights all sixteen distinct native modes and uses semantic face queries after plane setup',async()=>{
 const suite=JSON.parse(await readFile(new URL('../examples/coverage-7-family4.json',import.meta.url),'utf8'));assert.equal(suite.scenes.length,16);assert.doesNotThrow(()=>validateScenes(suite));
 assert.equal(suite.scenes.filter(s=>s.steps.at(-1).id==='shell_body').length,8);assert.equal(suite.scenes.filter(s=>s.steps.at(-1).id==='cut_by_plane').length,4);assert.equal(suite.scenes.filter(s=>s.steps.at(-1).id==='taper_face').length,4);
 for(const s of suite.scenes){assert.equal(s.expected.native_body_check_clean,true);assert.equal(s.expected.body_count,1);assert.ok(s.expected.volume_mm3>0);for(const step of s.steps)if(step.tool==='tflex_list_faces'){assert.equal(step.selector.expected_count,1);assert.deepEqual(step.args.target_ref,{$step:'source'});}if(s.steps.at(-1).id==='taper_face')assert.ok(s.steps.findIndex(x=>x.key==='plane')<s.steps.findIndex(x=>x.key==='neutral'));}
});
