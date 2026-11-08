import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { verifyBatchManifest, inspectBatchManifest, reportCandidate } from '../mcp/batch-verification.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const digest = value => sha(JSON.stringify(canonical(value)));
async function fixture(t) {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'batch-validation-fixture-'));
  t.after(async () => { assert.ok(path.resolve(folder).startsWith(path.resolve(os.tmpdir()) + path.sep)); await rm(folder, { recursive: true, force: true }); });
  for (const dir of ['mcp', 'bridge/Properties', 'bridge/Bin/Release', 'scripts', 'proof']) await mkdir(path.join(folder, dir), { recursive: true });
  const sourceNames = ['scripts/coverage-runner.mjs', 'mcp/catalog.mjs', 'mcp/core3d-definitions.mjs', 'bridge/Engineering.cs', 'bridge/Properties/AssemblyInfo.cs', 'bridge/TflexCodexBridge.csproj'];
  for (const file of sourceNames) await writeFile(path.join(folder, file), 'UNIT FIXTURE: synthetic source; not live CAD evidence: ' + file);
  const sources = await Promise.all(sourceNames.map(file => path.join(folder, file)).sort().map(async file => ({ path: file, sha256: sha(await readFile(file)) })));
  const sourceHash = digest({ node_version: process.version, sources });
  const buildPath = path.join(folder, 'bridge/Bin/Release/TflexAssistantBridge.dll'); await writeFile(buildPath, 'UNIT FIXTURE: not an executable DLL'); const bridgeHash = sha(await readFile(buildPath));
  const suite = { version: 1, scenes: [{ id: 'cylinder-z', steps: [{ key: 'body', id: 'create_cylinder', args: { diameter_mm: 2, height_mm: 3, axis: 'Z' } }], expected: { body_count: 1, volume_mm3: 3 * Math.PI, size_mm: [2, 2, 3] } }] };
  const suitePath = path.join(folder, 'proof/suite.json'); await writeFile(suitePath, JSON.stringify(suite)); const suiteHash = sha(await readFile(suitePath));
  const ownership = { purpose: 'tflex-coverage-owned-instance', owned: true, registered_by: 'coverage-runner', tflex_version: '17.unit.fixture', process_id: 999999 };
  const evidence = { version: 1, note: 'UNIT FIXTURE ONLY; never live evidence', status: 'passed', run_id: randomUUID(), suite_sha256: suiteHash, sources, source_sha256: sourceHash, runtime: { node_version: process.version }, version_source: 'bridge_connect', tflex_version: ownership.tflex_version, versions: { tflex_version: ownership.tflex_version, bridge_sha256: bridgeHash }, ownership, ownership_sha256: digest(ownership), loaded_bridge_sha256: bridgeHash, expected_bridge: { path: buildPath, sha256: bridgeHash }, mutations: {}, checks: [], passes: [] };
  const measure = { valid: true, body_count: 1, volume_mm3: 3 * Math.PI, size_mm: [2, 2, 3] };
  for (const pass of [1, 2]) {
    const prefix = pass + ':cylinder-z'; const doc = 'unit-created-' + pass; const reopened = 'unit-reopened-' + pass;
    const saved = path.join(folder, 'proof/pass-' + pass + '.grb'); await writeFile(saved, 'UNIT FIXTURE: no CAD data');
    const operations = [['create', 'create_document', {}, null], ['step:body', 'create_cylinder', suite.scenes[0].steps[0].args, doc], ['save', 'save_document', { path: saved }, doc], ['close', 'close_test_document', {}, doc], ['open', 'open_document', { path: saved }, null], ['close-reopened', 'close_test_document', {}, reopened]];
    for (const [suffix, id, args, document_id] of operations) {
      const operation_id = randomUUID(); const request = { id, args, operation_id, ...(document_id ? { document_id } : {}) };
      const result = { status: 'succeeded', operation_id };
      if (suffix === 'create' || suffix === 'open') result.context = { document: { document_id: suffix === 'create' ? doc : reopened } };
      if (suffix === 'close' || suffix === 'close-reopened') Object.assign(result, { context: { document: null }, closed_document: { document_id }, result_evidence: { verified: true, state: 'closed' } });
      evidence.mutations[prefix + ':' + suffix] = { status: 'succeeded', operation_id, request, request_sha256: digest(request), result };
    }
    evidence.passes.push({ key: prefix, pass, scene_id: 'cylinder-z', status: 'passed', document_id: doc, reopened_document_id: reopened, source_closed: true, reopened_closed: true, saved_path: saved, artifact_sha256: sha(await readFile(saved)), before_save: { ...measure }, after_open: { ...measure } });
    for (const phase of ['before-save', 'after-open']) evidence.checks.push({ label: prefix + ':' + phase, passed: true });
  }
  const evidencePath = path.join(folder, 'proof/evidence.json'); const manifestPath = path.join(folder, 'manifest.json');
  const manifest = { version: 1, id: 'unit-fixture-only', evidence: { path: evidencePath, sha256: '' }, suite: { path: suitePath, sha256: suiteHash }, entries: [{ operation_id: 'create_cylinder', modes: [{ id: 'axis-z-d2-h3', parameters: { axis: 'Z', diameter_mm: 2, height_mm: 3 }, scene_ids: ['cylinder-z'] }] }], review: { approved: true, reviewer: 'UNIT FIXTURE reviewer, no actual approval', review_id: 'unit-review', reviewed_utc: '2026-01-01T00:00:00Z', source_sha256: sourceHash, evidence_sha256: '' } };
  const persist = async () => { await writeFile(evidencePath, JSON.stringify(evidence)); manifest.evidence.sha256 = sha(await readFile(evidencePath)); manifest.review.evidence_sha256 = manifest.evidence.sha256; await writeFile(manifestPath, JSON.stringify(manifest)); };
  await persist(); return { folder, manifest, evidence, suite, sourceHash, manifestPath, evidencePath, persist, options: { projectRoot: folder, now: new Date('2026-11-08T00:00:00Z') } };
}

test('valid synthetic reviewed package returns only exact operation mode, never entire operation group', async t => {
  const f = await fixture(t); const report = await verifyBatchManifest(f.manifest, f.options);
  assert.equal(report.status, 'approved', report.error); assert.equal(report.recommended, true);
  assert.deepEqual(report.recommendations, [{ operation_id: 'create_cylinder', mode: 'axis-z-d2-h3', parameters: { axis: 'Z', diameter_mm: 2, height_mm: 3 }, scene_ids: ['cylinder-z'] }]);
});

test('candidate report never recommends or creates an approval even when supplied approved manifest', async t => {
  const f = await fixture(t); const before = await readFile(f.manifestPath, 'utf8');
  const report = await reportCandidate(f.manifestPath, f.options); assert.equal(report.status, 'candidate'); assert.equal(report.recommended, false); assert.deepEqual(report.recommendations, []); assert.ok(report.required_review.length);
  assert.equal(await readFile(f.manifestPath, 'utf8'), before);
  delete f.manifest.review; const unapproved = await verifyBatchManifest(f.manifest, f.options); assert.equal(unapproved.status, 'invalid'); assert.match(unapproved.error, /approval/);
});

test('review must explicitly approve exact hashes with named reviewer and nonfuture timestamp', async t => {
  for (const patch of [{ approved: false }, { reviewer: '' }, { reviewed_utc: 'invalid' }, { reviewed_utc: '2099-01-01' }, { source_sha256: 'a'.repeat(64) }, { evidence_sha256: 'b'.repeat(64) }]) {
    const f = await fixture(t); Object.assign(f.manifest.review, patch); const report = await verifyBatchManifest(f.manifest, f.options); assert.equal(report.status, 'invalid'); assert.equal(report.recommended, false);
  }
});

test('failed unknown corrupt runs and any failed check cannot be recommended', async t => {
  for (const mutate of [e => { e.status = 'outcome_unknown'; }, e => { e.checks[0].passed = false; }, e => { e.checks = []; }, e => { Object.values(e.mutations)[1].status = 'running'; }, e => { Object.values(e.mutations)[1].request.args.axis = 'X'; }, e => { e.version_source = 'declared_registration'; }, e => { e.versions.tflex_version = 'other'; }]) {
    const f = await fixture(t); mutate(f.evidence); await f.persist(); const report = await verifyBatchManifest(f.manifest, f.options); assert.equal(report.status, 'invalid'); assert.deepEqual(report.recommendations, []);
  }
});

test('stale helpers, added dependency, omitted source, runtime or loaded binary invalidate exact package', async t => {
  for (const kind of ['helper', 'added', 'omitted', 'runtime', 'loaded', 'build']) {
    const f = await fixture(t);
    if (kind === 'helper') await writeFile(path.join(f.folder, 'mcp/core3d-definitions.mjs'), 'changed');
    if (kind === 'added') await writeFile(path.join(f.folder, 'mcp/new-helper.js'), 'new dependency');
    if (kind === 'omitted') f.evidence.sources.pop();
    if (kind === 'runtime') f.evidence.runtime.node_version = 'v0.0.0';
    if (kind === 'loaded') f.evidence.loaded_bridge_sha256 = 'a'.repeat(64);
    if (kind === 'build') await writeFile(path.join(f.folder, 'bridge/Bin/Release/TflexAssistantBridge.dll'), 'new build');
    await f.persist(); const report = await verifyBatchManifest(f.manifest, f.options); assert.equal(report.status, 'invalid'); assert.equal(report.recommended, false);
  }
});

test('each mode must be actually exercised in both independent saved closed reopened cleaned passes', async t => {
  for (const kind of ['one-pass', 'same-doc', 'not-closed', 'same-reopen', 'missing-lifecycle', 'unexercised', 'unknown-scene', 'wrong-op', 'bad-geometry']) {
    const f = await fixture(t);
    if (kind === 'one-pass') f.evidence.passes.pop();
    if (kind === 'same-doc') f.evidence.passes[1].document_id = f.evidence.passes[0].document_id;
    if (kind === 'not-closed') f.evidence.passes[1].reopened_closed = false;
    if (kind === 'same-reopen') f.evidence.passes[1].reopened_document_id = f.evidence.passes[1].document_id;
    if (kind === 'missing-lifecycle') delete f.evidence.mutations['2:cylinder-z:close'];
    if (kind === 'unexercised') f.manifest.entries[0].modes[0].parameters.axis = 'X';
    if (kind === 'unknown-scene') f.manifest.entries[0].modes[0].scene_ids = ['not-built'];
    if (kind === 'wrong-op') f.manifest.entries[0].operation_id = 'create_block';
    if (kind === 'bad-geometry') f.evidence.passes[1].after_open.volume_mm3 = 0;
    await f.persist(); const report = await verifyBatchManifest(f.manifest, f.options); assert.equal(report.status, 'invalid', kind); assert.equal(report.recommended, false);
  }
});

test('artifact evidence and suite tampering plus malformed JSON are rejected', async t => {
  for (const kind of ['artifact', 'evidence', 'suite', 'json']) {
    const f = await fixture(t);
    await writeFile(kind === 'artifact' ? f.evidence.passes[0].saved_path : kind === 'evidence' ? f.evidencePath : kind === 'suite' ? f.manifest.suite.path : f.manifestPath, 'corrupt');
    const result = await inspectBatchManifest(f.manifestPath, f.options); assert.equal(result.status, 'invalid'); assert.deepEqual(result.recommendations, []);
  }
});

async function metricFixture(t, kind) {
  const f = await fixture(t); const scene = f.suite.scenes[0];
  const expected = kind === 'curve' ? { kind, wire_count: 1, length_mm: 5, min_mm: [0, 0, 0], max_mm: [3, 4, 0], size_mm: [3, 4, 0] } : kind === 'surface' ? { kind, surface_count: 1, area_mm2: 20, min_mm: [0, 0, 0], max_mm: [5, 0, 4], size_mm: [5, 0, 4] } : { kind, normal: [0, 0, 1], origin_mm: [1, 2, 8], axis_x: [1, 0, 0] };
  const id = { curve: 'create_polyline_path', surface: 'extrude_curve_surface', plane: 'create_lcs_plane' }[kind];
  const args = kind === 'curve' ? { points_mm: [[0, 0, 0], [3, 4, 0]] } : kind === 'surface' ? { depth_mm: 4 } : { orientation: 'XY', offset_mm: 5 };
  Object.assign(scene, { result_step: 'body', expected }); scene.steps = [{ key: 'body', id, args }];
  const actual = { ...expected, valid: true, result_kind: kind, volume_applicable: false };
  for (const pass of [1, 2]) {
    const mutation = f.evidence.mutations[pass + ':cylinder-z:step:body']; mutation.request.id = id; mutation.request.args = args; mutation.request_sha256 = digest(mutation.request);
    Object.assign(mutation.result, { result_evidence: { verified: true, expected_kind: kind, actual_kind: kind }, measurements: { result: { after: structuredClone(actual) } } });
    f.evidence.passes[pass - 1].before_save = structuredClone(actual); f.evidence.passes[pass - 1].after_open = structuredClone(actual);
  }
  f.manifest.entries = [{ operation_id: id, modes: [{ id: 'exact-fixture-' + kind, parameters: args, scene_ids: [scene.id] }] }];
  await writeFile(f.manifest.suite.path, JSON.stringify(f.suite)); f.manifest.suite.sha256 = sha(await readFile(f.manifest.suite.path)); f.evidence.suite_sha256 = f.manifest.suite.sha256;
  await f.persist(); return f;
}

test('reviewed synthetic F3 packages validate actual native length area and plane placement only in exact tested mode', async t => {
  for (const kind of ['curve', 'surface', 'plane']) {
    const f = await metricFixture(t, kind); const report = await verifyBatchManifest(f.manifest, f.options);
    assert.equal(report.status, 'approved', report.error); assert.equal(report.recommendations.length, 1);
    assert.equal(report.recommendations[0].mode, 'exact-fixture-' + kind);
    const candidate = await reportCandidate(f.manifestPath, f.options); assert.equal(candidate.recommended, false); assert.deepEqual(candidate.recommendations, []);
  }
});

test('F3 actual measurements cannot be replaced with input oracles despite passing generic checks', async t => {
  for (const kind of ['curve', 'surface']) for (const failure of ['zero', 'wrong-count', 'bounds', 'missing-contract', 'wrong-kind', 'native-only-zero', 'missing-evidence']) {
    const f = await metricFixture(t, kind); const quantity = kind === 'curve' ? 'length_mm' : 'area_mm2'; const count = kind === 'curve' ? 'wire_count' : 'surface_count';
    const native = f.evidence.mutations['2:cylinder-z:step:body'].result;
    if (failure === 'zero') f.evidence.passes[1].after_open[quantity] = 0;
    if (failure === 'wrong-count') f.evidence.passes[1].after_open[count] = 2;
    if (failure === 'bounds') f.evidence.passes[1].after_open.min_mm = [99, 99, 99];
    if (failure === 'missing-contract') delete f.evidence.passes[1].after_open.volume_applicable;
    if (failure === 'wrong-kind') f.evidence.passes[1].after_open.result_kind = 'solid';
    if (failure === 'native-only-zero') native.measurements.result.after[quantity] = 0;
    if (failure === 'missing-evidence') native.result_evidence.verified = false;
    await f.persist(); const report = await verifyBatchManifest(f.manifest, f.options);
    assert.equal(report.status, 'invalid', kind + ':' + failure); assert.equal(report.recommended, false); assert.deepEqual(report.recommendations, []);
  }
});

test('F3 plane wrong origin axis direction nonunit or nonperpendicular frame is rejected', async t => {
  for (const patch of [{ origin_mm: [1, 2, 3] }, { axis_x: [-1, 0, 0] }, { axis_x: [2, 0, 0] }, { normal: [0, 0, -1] }, { normal: [0, 0, 2] }]) {
    const f = await metricFixture(t, 'plane'); Object.assign(f.evidence.passes[1].after_open, patch); await f.persist();
    assert.equal((await verifyBatchManifest(f.manifest, f.options)).status, 'invalid');
  }
  const f = await metricFixture(t, 'plane');
  f.suite.scenes[0].expected.axis_x = [0, 0, 1];
  for (const row of f.evidence.passes) { row.before_save.axis_x = [0, 0, 1]; row.after_open.axis_x = [0, 0, 1]; }
  for (const pass of [1, 2]) f.evidence.mutations[pass + ':cylinder-z:step:body'].result.measurements.result.after.axis_x = [0, 0, 1];
  await writeFile(f.manifest.suite.path, JSON.stringify(f.suite)); f.manifest.suite.sha256 = sha(await readFile(f.manifest.suite.path)); f.evidence.suite_sha256 = f.manifest.suite.sha256; await f.persist();
  const invalid = await verifyBatchManifest(f.manifest, f.options); assert.equal(invalid.status, 'invalid'); assert.match(invalid.error, /perpendicular/);
});

test('new Family3 imported dependency invalidates historical source fingerprints automatically', async t => {
  const f = await metricFixture(t, 'curve'); await writeFile(path.join(f.folder, 'mcp/family3-definitions.mjs'), 'UNIT FIXTURE new dependency');
  const report = await verifyBatchManifest(f.manifest, f.options); assert.equal(report.status, 'invalid'); assert.match(report.error, /Source dependencies/);
});
