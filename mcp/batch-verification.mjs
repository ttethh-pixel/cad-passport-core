/** Read-only validation. Approval is supplied by a human-owned manifest, never created here. */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hash = value => createHash('sha256').update(value).digest('hex');
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const canonical = value => Array.isArray(value) ? value.map(canonical) : plain(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const digest = value => hash(JSON.stringify(canonical(value)));
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const safeId = value => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,95}$/.test(value);
const need = (condition, message) => { if (!condition) throw Error(message); };
const equal = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

async function currentSources(projectRoot) {
  const files = [path.join(projectRoot, 'scripts', 'coverage-runner.mjs')];
  const collect = async (folder, extension) => {
    for (const item of await readdir(folder, { withFileTypes: true })) {
      if (['bin', 'obj', 'node_modules', '.git'].includes(item.name.toLowerCase())) continue;
      const file = path.join(folder, item.name);
      if (item.isDirectory()) await collect(file, extension);
      else if (item.isFile() && extension.test(item.name)) files.push(file);
    }
  };
  await collect(path.join(projectRoot, 'mcp'), /\.(?:js|mjs)$/i);
  await collect(path.join(projectRoot, 'bridge'), /\.(?:cs|csproj)$/i);
  return Promise.all([...new Set(files.map(file => path.resolve(file)))].sort().map(async file => ({ path: file, sha256: hash(await readFile(file)) })));
}

function checkMeasurement(value, expected) {
  need(plain(value) && value.valid === true, 'Invalid measured geometry');
  const kind = expected.kind || 'solid';
  if (expected.kind) need(value.result_kind === kind, 'Measured result kind differs');
  const near = (a, b, tolerance) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tolerance;
  const vector = (key, tolerance) => need(Array.isArray(value[key]) && value[key].length === 3 && value[key].every((x, i) => near(x, expected[key][i], tolerance)), 'Measurement differs: ' + key);
  if (kind === 'solid') {
    need(Number.isInteger(expected.body_count) && expected.body_count > 0 && expected.volume_mm3 > 0 && Array.isArray(expected.size_mm) && expected.size_mm.length === 3 && expected.size_mm.every(x => x > 0), 'Empty solid is not geometry verification');
    need(value.body_count === expected.body_count && near(value.volume_mm3, expected.volume_mm3, expected.tolerance_mm3 ?? 0.002), 'Measured bodies or volume differ');
    vector('size_mm', expected.tolerance_mm ?? 0.001);
    for (const key of ['min_mm', 'max_mm']) if (expected[key]) vector(key, expected.tolerance_mm ?? 0.001);
  } else if (kind === 'curve' || kind === 'surface') {
    const quantity = kind === 'curve' ? 'length_mm' : 'area_mm2'; const count = kind === 'curve' ? 'wire_count' : 'surface_count';
    need(!('volume_mm3' in expected) && !('body_count' in expected), 'Nonvolume expected result cannot use solid volume or body count');
    need(value.volume_applicable === false, 'Nonvolume native measurement contract missing');
    need(Number.isInteger(expected[count]) && expected[count] > 0 && value[count] === expected[count], 'Native ' + count + ' differs');
    need(Number.isFinite(expected[quantity]) && expected[quantity] > 0 && Number.isFinite(value[quantity]) && value[quantity] > 0 && near(value[quantity], expected[quantity], kind === 'curve' ? (expected.tolerance_mm ?? 0.001) : (expected.tolerance_mm2 ?? 0.002)), 'Native ' + quantity + ' differs');
    for (const key of ['min_mm', 'max_mm', 'size_mm']) need(Array.isArray(expected[key]) && expected[key].length === 3 && expected[key].every(Number.isFinite), 'Finite native bounds required');
    need(expected.size_mm.every(x => x >= 0) && expected.size_mm.filter(x => x > 0).length >= (kind === 'surface' ? 2 : 1) && expected.min_mm.every((x, i) => x <= expected.max_mm[i] && near(expected.max_mm[i] - x, expected.size_mm[i], expected.tolerance_mm ?? 0.001)), 'Empty or inconsistent nonvolume bounds');
    for (const key of ['min_mm', 'max_mm', 'size_mm']) vector(key, expected.tolerance_mm ?? 0.001);
  } else if (kind === 'node') vector('point_mm', expected.tolerance_mm ?? 0.001);
  else if (kind === 'plane') {
    need(Array.isArray(expected.normal), 'Plane mode requires expected normal');
    vector('normal', expected.tolerance_direction ?? 0.000001);
    need(near(value.normal.reduce((sum, x) => sum + x * x, 0), 1, expected.tolerance_direction ?? 0.000001), 'Plane normal is not unit');
    if (expected.origin_mm) vector('origin_mm', expected.tolerance_mm ?? 0.001);
    if (expected.axis_x) {
      vector('axis_x', expected.tolerance_direction ?? 0.000001);
      const tol = expected.tolerance_direction ?? 0.000001;
      need(near(value.axis_x.reduce((sum, x) => sum + x * x, 0), 1, tol) && near(value.axis_x.reduce((sum, x, i) => sum + x * value.normal[i], 0), 0, tol), 'Plane axis is not unit or perpendicular to normal');
    }
  } else if (kind === 'lcs') {
    vector('origin_mm', expected.tolerance_mm ?? 0.001);
    for (const key of ['axis_x', 'axis_y', 'axis_z']) { need(Array.isArray(expected[key]), 'LCS mode requires full expected basis'); vector(key, expected.tolerance_direction ?? 0.000001); }
    const [x, y, z] = [value.axis_x, value.axis_y, value.axis_z]; const tol = expected.tolerance_direction ?? 0.000001;
    const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
    need([x, y, z].every(a => near(dot(a, a), 1, tol)) && near(dot(x, y), 0, tol) && near(dot(x, z), 0, tol) && near(dot(y, z), 0, tol), 'LCS is not orthonormal');
    need(near(x[0] * (y[1] * z[2] - y[2] * z[1]) - x[1] * (y[0] * z[2] - y[2] * z[0]) + x[2] * (y[0] * z[1] - y[1] * z[0]), 1, tol), 'LCS is not right handed');
  } else throw Error('Unsupported measured result kind');
}

/** Never writes files or changes catalog status. Invalid packages always return zero recommendations. */
export async function verifyBatchManifest(manifest, { projectRoot = root, baseDirectory = projectRoot, requireApproval = true, now = new Date() } = {}) {
  try {
    need(plain(manifest) && manifest.version === 1 && safeId(manifest.id), 'Invalid batch manifest');
    const load = async (record, label) => {
      need(plain(record) && typeof record.path === 'string' && hex(record.sha256), label + ' path and SHA256 required');
      const bytes = await readFile(path.resolve(baseDirectory, record.path)); need(hash(bytes) === record.sha256, label + ' hash differs'); return JSON.parse(bytes);
    };
    const evidence = await load(manifest.evidence, 'Evidence'); const suite = await load(manifest.suite, 'Suite');
    need(evidence.status === 'passed' && typeof evidence.run_id === 'string' && evidence.run_id && evidence.version === 1, 'Run is not passed');
    need(evidence.version_source === 'bridge_connect' && typeof evidence.tflex_version === 'string' && evidence.tflex_version && evidence.versions?.tflex_version === evidence.tflex_version, 'Actual T-FLEX version missing');
    need(evidence.runtime?.node_version === process.version, 'Node runtime differs');
    need(evidence.suite_sha256 === manifest.suite.sha256, 'Run suite differs');
    need(evidence.ownership?.owned === true && evidence.ownership.registered_by === 'coverage-runner' && evidence.ownership.purpose === 'tflex-coverage-owned-instance' && evidence.ownership.tflex_version === evidence.tflex_version && evidence.ownership_sha256 === digest(evidence.ownership), 'Owned-run provenance missing');
    const sources = await currentSources(path.resolve(projectRoot)); const sourceHash = digest({ node_version: process.version, sources });
    need(equal(evidence.sources, sources) && evidence.source_sha256 === sourceHash, 'Source dependencies changed or omitted');
    const buildPath = path.join(path.resolve(projectRoot), 'bridge', 'Bin', 'Release', 'TflexAssistantBridge.dll'); const bridgeHash = hash(await readFile(buildPath));
    need(hex(evidence.loaded_bridge_sha256) && evidence.loaded_bridge_sha256 === bridgeHash && evidence.expected_bridge?.sha256 === bridgeHash && path.resolve(evidence.expected_bridge.path) === buildPath && evidence.versions?.bridge_sha256?.toLowerCase() === bridgeHash, 'Loaded bridge differs or is missing');
    need(Array.isArray(evidence.checks) && evidence.checks.length > 0 && evidence.checks.every(check => check.passed === true), 'Failed, unknown or missing checks');
    need(plain(evidence.mutations) && Object.keys(evidence.mutations).length > 0, 'Mutation journal missing');
    const mutationIds = new Set();
    for (const row of Object.values(evidence.mutations)) {
      need(row.status === 'succeeded' && row.result?.status === 'succeeded' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(row.operation_id || '') && row.operation_id === row.request?.operation_id && row.operation_id === row.result?.operation_id && row.request_sha256 === digest(row.request), 'Unknown, failed or corrupt mutation');
      need(!mutationIds.has(row.operation_id), 'Duplicate mutation UUID'); mutationIds.add(row.operation_id);
    }
    need(suite.version === 1 && Array.isArray(suite.scenes) && new Set(suite.scenes.map(scene => scene.id)).size === suite.scenes.length, 'Invalid suite');
    need(Array.isArray(manifest.entries) && manifest.entries.length > 0, 'Explicit mode-scoped entries required');
    const scoped = []; const seenModes = new Set(); const usedDocuments = new Set(); const checkedScenes = new Set();
    for (const entry of manifest.entries) {
      need(safeId(entry.operation_id) && Array.isArray(entry.modes) && entry.modes.length > 0, 'Explicit operation modes required');
      for (const mode of entry.modes) {
        need(safeId(mode.id) && plain(mode.parameters) && Object.keys(mode.parameters).length > 0 && Array.isArray(mode.scene_ids) && mode.scene_ids.length > 0 && new Set(mode.scene_ids).size === mode.scene_ids.length, 'Explicit mode arguments and scenes required');
        const key = entry.operation_id + ':' + mode.id; need(!seenModes.has(key), 'Duplicate operation mode'); seenModes.add(key);
        for (const sceneId of mode.scene_ids) {
          const scene = suite.scenes.find(scene => scene.id === sceneId); need(scene, 'Unknown scene: ' + sceneId);
          const sceneSteps = scene.steps.filter(step => step.id === entry.operation_id); need(sceneSteps.length > 0, 'Scene does not exercise operation');
          const rows = evidence.passes?.filter(row => row.scene_id === sceneId); need(Array.isArray(rows) && rows.length === 2 && new Set(rows.map(row => row.pass)).size === 2 && rows.some(row => row.pass === 1) && rows.some(row => row.pass === 2), 'Two independent passes required');
          for (const row of rows) {
            const prefix = row.pass + ':' + sceneId;
            need(row.key === prefix && row.status === 'passed' && row.source_closed === true && row.reopened_closed === true && row.document_id && row.reopened_document_id && row.document_id !== row.reopened_document_id, 'Actual saved/closed/reopened/closed pass missing');
            need(sceneSteps.some(step => { const mutation = evidence.mutations[prefix + ':step:' + step.key]; return mutation?.request.id === entry.operation_id && mutation.request.document_id === row.document_id && Object.entries(mode.parameters).every(([key, value]) => equal(mutation.request.args?.[key], value)); }), 'Mode arguments were not exercised in both passes');
            if (!checkedScenes.has(sceneId)) {
              need(!usedDocuments.has(row.document_id) && !usedDocuments.has(row.reopened_document_id), 'Pass documents are not independent'); usedDocuments.add(row.document_id); usedDocuments.add(row.reopened_document_id);
              for (const [suffix, id] of [['create', 'create_document'], ['save', 'save_document'], ['close', 'close_test_document'], ['open', 'open_document'], ['close-reopened', 'close_test_document']]) need(evidence.mutations[prefix + ':' + suffix]?.request.id === id, 'Lifecycle journal missing: ' + suffix);
              const created = evidence.mutations[prefix + ':create']; const saved = evidence.mutations[prefix + ':save']; const opened = evidence.mutations[prefix + ':open'];
              need(created.result.context?.document?.document_id === row.document_id && opened.result.context?.document?.document_id === row.reopened_document_id, 'Lifecycle result document identity differs');
              need(saved.request.document_id === row.document_id && path.resolve(saved.request.args?.path || '') === path.resolve(row.saved_path) && path.resolve(opened.request.args?.path || '') === path.resolve(row.saved_path), 'Save/open artifact binding differs');
              for (const [suffix, documentId] of [['close', row.document_id], ['close-reopened', row.reopened_document_id]]) {
                const closed = evidence.mutations[prefix + ':' + suffix];
                need(closed.request.document_id === documentId && closed.result.closed_document?.document_id === documentId && closed.result.context?.document === null && closed.result.result_evidence?.verified === true && closed.result.result_evidence?.state === 'closed', 'Native owned-document closure not confirmed');
              }
              for (const label of [prefix + ':before-save', prefix + ':after-open']) need(evidence.checks.some(check => check.label === label), 'Lifecycle geometry checks missing');
              need(hex(row.artifact_sha256) && hash(await readFile(row.saved_path)) === row.artifact_sha256, 'Saved artifact changed');
              checkMeasurement(row.before_save, scene.expected); checkMeasurement(row.after_open, scene.expected);
              if (scene.result_step) {
                const result = evidence.mutations[prefix + ':step:' + scene.result_step]?.result; const kind = scene.expected.kind || 'solid';
                need(result?.result_evidence?.verified === true && result.result_evidence.expected_kind === kind && result.result_evidence.actual_kind === kind, 'Native result evidence missing or mismatched');
                if (kind === 'curve' || kind === 'surface' || kind === 'plane') checkMeasurement(result.measurements?.result?.after, scene.expected);
              }
            }
          }
          checkedScenes.add(sceneId);
        }
        scoped.push({ operation_id: entry.operation_id, mode: mode.id, parameters: mode.parameters, scene_ids: mode.scene_ids });
      }
    }
    const review = manifest.review; const reviewed = review?.approved === true;
    if (requireApproval || reviewed) {
      need(reviewed && typeof review.reviewer === 'string' && review.reviewer.trim() && safeId(review.review_id) && Number.isFinite(Date.parse(review.reviewed_utc)) && Date.parse(review.reviewed_utc) <= now.getTime(), 'Explicit named human approval required');
      need(review.source_sha256 === sourceHash && review.evidence_sha256 === manifest.evidence.sha256, 'Review does not approve exact evidence and sources');
    }
    return { status: reviewed && requireApproval ? 'approved' : 'candidate', recommended: reviewed && requireApproval, batch_id: manifest.id, run_id: evidence.run_id, source_sha256: sourceHash, evidence_sha256: manifest.evidence.sha256, bridge_sha256: bridgeHash, tflex_version: evidence.tflex_version, scoped_modes: scoped, ...(reviewed && requireApproval ? { review, recommendations: scoped } : { recommendations: [], required_review: ['Named reviewer, review_id and reviewed_utc', 'approved=true for exact source_sha256 and evidence_sha256', 'Review each explicit operation/mode/scene scope'] }) };
  } catch (error) { return { status: 'invalid', recommended: false, recommendations: [], error: error.message }; }
}

export async function inspectBatchManifest(manifestPath, options = {}) {
  try { return await verifyBatchManifest(JSON.parse(await readFile(manifestPath, 'utf8')), { baseDirectory: path.dirname(path.resolve(manifestPath)), ...options }); }
  catch (error) { return { status: 'invalid', recommended: false, recommendations: [], error: error.message }; }
}
export async function reportCandidate(manifestPath, options = {}) { return inspectBatchManifest(manifestPath, { ...options, requireApproval: false }); }

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [action, manifestPath] = process.argv.slice(2);
  if (action !== 'report-candidate' || !manifestPath) { console.error('Usage: node batch-verification.mjs report-candidate <manifest.json>'); process.exitCode = 1; }
  else { const report = await reportCandidate(manifestPath); console.log(JSON.stringify(report, null, 2)); if (report.status === 'invalid') process.exitCode = 1; }
}
