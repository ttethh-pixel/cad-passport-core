import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, open, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpClient, payload } from '../tests/mcp-client.mjs';
import { selectEdges, validateOwnership } from './coverage-runner.mjs';

const fixtureUrl = new URL('../examples/coverage-3-edges.json', import.meta.url);
const scenarioIds = ['block-single-edge-chamfer', 'block-single-edge-fillet'];
const min = [-5, -4, -3];
const max = [5, 4, 3];
const size = [10, 8, 6];
const toleranceMm = 0.001;
const toleranceMm3 = 0.003;
const stockVolume = size.reduce((volume, length) => volume * length, 1);
const originalRim = [[5, -4, 3], [5, 4, 3]];
const near = (actual, expected, tolerance = toleranceMm) =>
  Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance;
const equal = (actual, expected, tolerance) => Array.isArray(actual) &&
  actual.length === expected.length && actual.every((value, i) => near(value, expected[i], tolerance));
const matchesBounds = (entity, [low, high]) => equal(entity.min_mm, low) && equal(entity.max_mm, high);
const sha = async file => createHash('sha256').update(await readFile(file)).digest('hex');
const along = (vector, axis) => vector && near(Math.abs(vector[axis]), 1, 1e-6);
const dot = (left, right) => left.reduce((sum, component, index) => sum + component * right[index], 0);

function one(entities, matches, label) {
  const found = entities.filter(matches);
  assert.equal(found.length, 1, label);
  return found[0];
}

function edgeAt(edges, bounds, label) {
  return one(edges, edge => matchesBounds(edge, bounds), label);
}

function planeAt(faces, axis, bounds, label) {
  return one(faces, face => along(face.plane_normal, axis) &&
    near(face.plane_origin_mm?.[axis], bounds[0][axis]) && matchesBounds(face, bounds), label);
}

function stockEdgeBounds() {
  const boxes = [];
  for (const axis of [0, 1, 2]) {
    const u = (axis + 1) % 3;
    const v = (axis + 2) % 3;
    for (const uValue of [min[u], max[u]]) {
      for (const vValue of [min[v], max[v]]) {
        const low = [...min];
        const high = [...max];
        low[u] = high[u] = uValue;
        low[v] = high[v] = vValue;
        boxes.push([low, high]);
      }
    }
  }
  return boxes;
}

function verifyGeometry(faces, edges, feature) {
  const { chamfer, setback, angle } = feature;
  const sideTop = max[2] - setback;
  const topRight = max[0] - setback;
  assert.equal(faces.length, 7, 'six stock faces and one finished face');
  assert.equal(edges.length, 15, 'only the selected corner changes the edge topology');
  assert(!edges.some(edge => matchesBounds(edge, originalRim)), 'the original sharp edge must be gone');

  // The two opposite faces remain rectangular. The two ends retain stock bounds.
  const stockFaces = {
    left: planeAt(faces, 0, [min, [-5, 4, 3]], 'X− stock face'),
    bottom: planeAt(faces, 2, [min, [5, 4, -3]], 'Z− stock face'),
    front: planeAt(faces, 1, [min, [5, -4, 3]], 'Y− end face'),
    back: planeAt(faces, 1, [[-5, 4, -3], max], 'Y+ end face'),
    right: planeAt(faces, 0, [[5, -4, -3], [5, 4, sideTop]], 'X+ face trimmed below the finished corner'),
    top: planeAt(faces, 2, [[-5, -4, 3], [topRight, 4, 3]], 'Z+ face trimmed beside the finished corner'),
  };

  const sideBoundary = edgeAt(edges, [[5, -4, sideTop], [5, 4, sideTop]], 'X+ full-length finish boundary');
  const topBoundary = edgeAt(edges, [[topRight, -4, 3], [topRight, 4, 3]], 'Z+ full-length finish boundary');
  const setbacks_mm = {
    from_top_on_side: max[2] - sideBoundary.max_mm[2],
    from_side_on_top: max[0] - topBoundary.max_mm[0],
  };
  assert(near(setbacks_mm.from_top_on_side, setback), 'setback on the X+ face');
  assert(near(setbacks_mm.from_side_on_top, setback), 'setback on the Z+ face');

  const ends = [min[1], max[1]].map(y => ({
    side_edge: edgeAt(edges, [[5, y, -3], [5, y, sideTop]], 'shortened vertical end edge at Y=' + y),
    top_edge: edgeAt(edges, [[-5, y, 3], [topRight, y, 3]], 'shortened horizontal end edge at Y=' + y),
    finish_edge: edgeAt(edges, [[topRight, y, sideTop], [5, y, 3]], 'finish end edge at Y=' + y),
  }));
  const changed = box => box.some(point => near(point[0], max[0]) && near(point[2], max[2]));
  const unaffectedEdges = stockEdgeBounds().filter(box => !changed(box)).map(box =>
    edgeAt(edges, box, 'unchanged stock edge ' + JSON.stringify(box)));
  assert.equal(unaffectedEdges.length, 7);

  const finishBounds = [[topRight, -4, sideTop], max];
  let finishFace;
  let measured;
  if (chamfer) {
    const normal = [Math.sin(angle * Math.PI / 180), 0, Math.cos(angle * Math.PI / 180)];
    finishFace = one(faces, face => matchesBounds(face, finishBounds) &&
      (equal(face.plane_normal, normal, 1e-6) || equal(face.plane_normal, normal.map(value => -value), 1e-6)),
    'full-length chamfer plane at the specified slope');
    const point = [topBoundary.min_mm[0], 0, topBoundary.min_mm[2]];
    assert(near(dot(finishFace.plane_normal, finishFace.plane_origin_mm), dot(finishFace.plane_normal, point)),
      'chamfer plane passes through the top setback');
    const planeAngle = Math.atan2(Math.abs(finishFace.plane_normal[0]), Math.abs(finishFace.plane_normal[2]));
    measured = { angle_deg: planeAngle * 180 / Math.PI, setbacks_mm };
    assert(near(measured.angle_deg, angle, 0.001), 'chamfer angle');
  } else {
    finishFace = one(faces, face => matchesBounds(face, finishBounds) &&
      along(face.cylinder_axis, 1) && near(face.cylinder_diameter_mm, 2 * setback) &&
      near(face.cylinder_axis_origin_mm?.[0], topRight) && near(face.cylinder_axis_origin_mm?.[2], sideTop),
    'full-length fillet cylinder at the expected center and radius');
    measured = { radius_mm: finishFace.cylinder_diameter_mm / 2, setbacks_mm };
  }
  return { measured, finish_face: finishFace, stock_faces: stockFaces, side_boundary: sideBoundary,
    top_boundary: topBoundary, end_edges: ends, unaffected_edges: unaffectedEdges };
}

async function assertAbsent(file) {
  try {
    await lstat(file);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  throw Error('Output already exists: ' + file);
}

async function main() {
  const [registration, expectedSha] = process.argv.slice(2);
  if (!path.isAbsolute(registration ?? '') || !/^[a-f0-9]{64}$/i.test(expectedSha ?? '')) {
    throw Error('Usage: node scripts/probe-matrix-single-edge.mjs <absolute owned.json> <bridge SHA-256>');
  }

  const owned = validateOwnership(JSON.parse(await readFile(registration, 'utf8')));
  const { scenes } = JSON.parse(await readFile(fixtureUrl, 'utf8'));
  const directory = path.dirname(registration);
  const reportFile = path.join(directory, 'report.json');
  const diagnosticFile = path.join(directory, 'diagnostic.grb');
  for (const file of [reportFile, diagnosticFile, ...scenarioIds.map(id => path.join(directory, id + '.grb'))]) {
    await assertAbsent(file);
  }

  const journal = await open(path.join(directory, 'mcp.jsonl'), 'wx');
  const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
  const client = new McpClient(server, { env: { TFLEX_RESEARCH_MODE: '1' }, timeout: 30000 });
  const report = {
    status: 'failed', scenario: 16, instance_id: owned.instance_id, cleanup: null,
    source: 'examples/coverage-3-edges.json', tolerance_mm: toleranceMm, tolerance_mm3: toleranceMm3,
    provider_requests: 0, cases: [],
  };
  let document, connected = false, ownedConnection = false, pending = null;

  async function log(data) {
    await journal.write(JSON.stringify({ time: new Date().toISOString(), ...data }) + '\n');
    await journal.sync();
  }

  async function invoke(name, args = {}) {
    const raw = await client.request('tools/call', { name, arguments: args });
    const data = payload(raw);
    await log({ name, args, data, error: raw.isError === true });
    return { data, error: raw.isError === true };
  }

  function requireSuccess(name, reply) {
    assert.equal(reply.error, false, JSON.stringify(reply.data).slice(0, 2500));
    assert.equal(reply.data.status, 'succeeded', name);
    return reply.data;
  }

  async function call(name, args) {
    return requireSuccess(name, await invoke(name, args));
  }

  async function run(id, args = {}) {
    const request = {
      id, args, operation_id: randomUUID(),
      ...(document && { document_id: document.document_id, expected_revision: document.revision }),
    };
    await log({ intent: request });
    pending = request.operation_id;
    const reply = await invoke('tflex_run', request);
    if (['succeeded', 'failed', 'verification_failed', 'committed_unverified'].includes(reply.data.status)) {
      pending = null;
    }
    const result = requireSuccess(id, reply);
    const updated = id === 'close_test_document' ? undefined : result.context?.document;
    assert(id === 'close_test_document' || updated, 'mutation returned no document: ' + id);
    if (request.document_id && updated) {
      assert.equal(updated.document_id, request.document_id, 'mutation changed document: ' + id);
    }
    document = updated;
    return result;
  }

  function currentRef(ref, kind) {
    assert.equal(ref?.kind, kind);
    assert.equal(ref.document_id, document.document_id);
    assert.equal(ref.revision, document.revision);
    return ref;
  }

  async function observe(target_ref, expectedVolume) {
    const { measurement } = await call('tflex_measure', { target_ref });
    assert.equal(measurement.body_count, 1);
    assert.equal(measurement.valid, true);
    assert(matchesBounds(measurement, [min, max]), 'centered stock envelope');
    assert(equal(measurement.size_mm, size), 'stock dimensions');
    assert(near(measurement.volume_mm3, expectedVolume, toleranceMm3),
      'analytic volume in mm³: expected ' + expectedVolume + ', measured ' + measurement.volume_mm3);
    return measurement;
  }

  async function verify(feature) {
    const context = await call('tflex_get_context');
    assert.equal(context.document.document_id, document.document_id);
    assert.equal(context.document.revision, document.revision);
    const top = context.operations.filter(operation => operation.top_level);
    assert.equal(top.length, 1, 'single top-level operation');
    assert.equal(top[0].type, 'EdgeBlending');
    const target_ref = currentRef(top[0].ref, 'operation');
    const measurement = await observe(target_ref, feature.volume);
    const { faces } = await call('tflex_list_faces', { target_ref, include_bore_evidence: true });
    const { edges } = await call('tflex_list_edges', { target_ref });
    return {
      ...verifyGeometry(faces, edges, feature), measurement,
      top_operation_id: target_ref.id, operation_ids: context.operations.map(operation => operation.ref.id).sort(),
    };
  }

  try {
    await client.initialize();
    const connection = await call('tflex_connect', { process_id: owned.process_id });
    connected = true;
    assert.equal(connection.instance_id, owned.instance_id);
    assert.equal(connection.versions.bridge_sha256.toLowerCase(), expectedSha.toLowerCase());
    ownedConnection = true;
    report.bridge = connection.versions;

    for (const id of scenarioIds) {
      const scene = one(scenes, candidate => candidate.id === id, id);
      const source = one(scene.steps, step => step.key === 'source', id + ' source');
      const query = one(scene.steps, step => step.key === 'rim', id + ' edge selector');
      const finish = one(scene.steps, step => step.key === 'finish', id + ' finish');
      const chamfer = id.endsWith('-chamfer');
      const setback = chamfer ? finish.args.width_mm : finish.args.radius_mm;
      const angle = finish.args.angle_deg;
      assert.equal(source.id, 'create_block');
      assert.equal(query.tool, 'tflex_list_edges');
      assert.equal(finish.id, chamfer ? 'chamfer_edges' : 'fillet_edges');
      assert.equal(setback, 0.5);
      if (chamfer) assert.equal(angle, 45);
      const removedArea = setback ** 2 * (chamfer ? 1 / 2 : 1 - Math.PI / 4);
      const volume = stockVolume - size[1] * removedArea;
      assert(near(volume, scene.expected.volume_mm3, 1e-9), id + ' fixture volume');
      const feature = { chamfer, setback, angle, volume };
      const evidence = { id, expected_volume_mm3: volume };
      report.cases.push(evidence);

      assert.deepEqual((await call('tflex_list_documents')).documents, []);
      await run('create_document', { prototype: 'stock_3d_part' });
      await run('activate_test_document');
      const created = currentRef((await run(source.id, source.args)).created_ref, 'operation');
      const initialFile = path.join(directory, id + '-stock.grb');
      await assertAbsent(initialFile);
      await run('save_document', { path: initialFile });
      evidence.source_sha256 = await sha(initialFile);
      const builtDocument = document.document_id;
      await run('close_test_document');
      await run('open_document', { path: initialFile });
      await run('activate_test_document');
      assert.notEqual(document.document_id, builtDocument);
      const initialContext = await call('tflex_get_context');
      const [basis, ...extra] = initialContext.operations.filter(op => op.top_level);
      assert(basis && !extra.length && basis.type === 'Block');
      const stock = currentRef(basis.ref, 'operation');
      assert.equal(stock.id, created.id);
      evidence.stock = await observe(stock, stockVolume);
      const { edges } = await call(query.tool, { target_ref: stock });
      assert.equal(edges.length, 12, 'unmodified stock edges');
      const selected = selectEdges(edges, stock, query.selector);
      assert.equal(selected.length, 1);
      const edge = edgeAt(edges, originalRim, 'unique 8 mm stock edge at X=5, Z=3');
      assert.deepEqual(selected[0], edge.ref);
      evidence.selected_edge = edge;
      const start = performance.now();
      const finished = currentRef((await run(finish.id, { ...finish.args, edge_refs: selected })).created_ref,
        'operation');
      evidence.edge_operation_wall_ms = performance.now() - start;

      evidence.before_save = await verify(feature);
      assert.equal(evidence.before_save.top_operation_id, finished.id);
      const file = path.join(directory, id + '.grb');
      await run('save_document', { path: file });
      evidence.artifact_sha256 = await sha(file);
      await run('close_test_document');
      assert.deepEqual((await call('tflex_list_documents')).documents, []);
      await run('open_document', { path: file });
      evidence.reopened = await verify(feature);
      assert.equal(evidence.reopened.top_operation_id, evidence.before_save.top_operation_id);
      assert.deepEqual(evidence.reopened.operation_ids, evidence.before_save.operation_ids);
      assert(near(evidence.reopened.measurement.volume_mm3, evidence.before_save.measurement.volume_mm3, toleranceMm3),
        'volume after reopen');
      assert.equal(await sha(file), evidence.artifact_sha256);
      assert.equal(await sha(initialFile), evidence.source_sha256);
      await run('close_test_document');
    }
    assert.deepEqual((await call('tflex_list_documents')).documents, []);
    report.cleanup = 'document_saved_closed';
    report.status = 'passed';
  } catch (error) {
    report.error = String(error);
    process.exitCode = 1;
    if (ownedConnection && !pending) {
      try {
        const { documents } = await call('tflex_list_documents');
        if (document && documents.length === 1 && documents[0].document_id === document.document_id) {
          const current = (await call('tflex_get_context')).document;
          assert.equal(current.document_id, document.document_id, 'diagnostic document changed');
          document = current;
          await assertAbsent(diagnosticFile);
          await run('save_document', { path: diagnosticFile });
          await run('close_test_document');
        }
        if (!(await call('tflex_list_documents')).documents.length) report.cleanup = 'document_saved_closed';
      } catch (cleanup) {
        report.cleanup_error = String(cleanup);
      }
    }
  } finally {
    if (connected && !pending) {
      try {
        await call('tflex_disconnect');
      } catch (error) {
        report.disconnect_error = String(error);
        report.status = 'failed';
        process.exitCode = 1;
      }
    }
    report.pending_uuid = pending;
    client.close();
    await journal.close();
    await writeFile(reportFile, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify({
      status: report.status, cleanup: report.cleanup, error: report.error,
      cleanup_error: report.cleanup_error, disconnect_error: report.disconnect_error, pending_uuid: pending,
    }));
  }
}

try {
  await main();
} catch (error) {
  console.error(JSON.stringify({ status: 'failed', error: String(error) }));
  process.exitCode = 1;
}
