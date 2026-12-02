import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, open, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpClient, payload } from '../tests/mcp-client.mjs';
import { validateOwnership } from './coverage-runner.mjs';

const toleranceMm = 0.01;
const volumeToleranceMm3 = 0.2;
const signs = [-1, 1];
const near = (actual, expected, tolerance = toleranceMm) =>
  Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance;
const equal = (actual, expected, tolerance) => Array.isArray(actual) &&
  actual.length === expected.length && actual.every((value, index) => near(value, expected[index], tolerance));
const bounds = (entity, low, high) => equal(entity.min_mm, low) && equal(entity.max_mm, high);
const along = (vector, axis) => vector && near(Math.abs(vector[axis]), 1, 1e-6);
const sha = async file => createHash('sha256').update(await readFile(file)).digest('hex');

function nominalVolume() {
  const base = (120 * 70 - 2 * 15 * 30) * 30;
  const tower = Math.PI * 30 ** 2 * 70;
  const channel = Math.PI * (7.5 ** 2 * 50 + 15 ** 2 * 50);
  const strip = (radius, halfWidth) => 2 * (halfWidth * Math.sqrt(radius ** 2 - halfWidth ** 2) +
    radius ** 2 * Math.asin(halfWidth / radius));
  const slot = (strip(30, 10) - strip(15, 10)) * 30;

  // At fixed Y, the tower hides the rib up to the circular boundary in X.
  // The visible rib section contains a triangle and a narrow trapezoid.
  const samples = 1000;
  const step = 10 / samples;
  let rib = 0;
  for (let index = 0; index <= samples; index++) {
    const y = -5 + step * index;
    const boundary = Math.sqrt(30 ** 2 - y ** 2);
    const area = 15 * 50 / 2 + (30 - boundary) * (50 + 50 * boundary / 30) / 2;
    const weight = index === 0 || index === samples ? 1 : index % 2 === 0 ? 2 : 4;
    rib += weight * area;
  }
  return base + tower + 2 * rib * step / 3 - channel - slot;
}

function verifyFeatures(faces) {
  const planes = faces.filter(face => face.plane_normal);
  function only(matches, label) {
    assert.equal(matches.length, 1, label);
    return matches[0];
  }
  function plane(label, axis, low, high, voidSide) {
    return only(planes.filter(face => along(face.plane_normal, axis) && bounds(face, low, high) &&
      (voidSide === undefined || (face.planar_void_axis === axis && face.planar_void_side === voidSide))), label);
  }
  function cylinder(label, diameter, bottom, top) {
    return only(faces.filter(face => near(face.cylinder_diameter_mm, diameter) &&
      along(face.cylinder_axis, 2) && equal(face.cylinder_axis_origin_mm?.slice(0, 2), [0, 0]) &&
      near(face.min_mm?.[2], bottom) && near(face.max_mm?.[2], top)), label);
  }
  function openBore(label, diameter, bottom, top) {
    const face = cylinder(label, diameter, bottom, top);
    assert(equal(face.bore_axial_span_mm, [bottom, top]), label + ' circular wall');
    assert.equal(face.bore_axis_void_below, true, label + ' lower axial opening');
    assert.equal(face.bore_axis_void_above, true, label + ' upper axial opening');
    return face;
  }

  const base = {
    bottom: plane('base bottom', 2, [-60, -35, 0], [60, 35, 0]),
    top: signs.map(sign => {
      const [yMin, yMax] = [sign * 35, sign * 5].sort((a, b) => a - b);
      return plane('base top ' + sign, 2, [-60, yMin, 30], [60, yMax, 30]);
    }),
    outer_y: signs.map(sign => plane('base side Y=' + sign * 35, 1,
      [-60, sign * 35, 0], [60, sign * 35, 30])),
  };
  const notches = signs.map(sign => {
    const [xMin, xMax] = [sign * 45, sign * 60].sort((a, b) => a - b);
    const back = plane('notch back ' + sign, 0, [sign * 45, -15, 0], [sign * 45, 15, 30], sign);
    const walls = signs.map(side => plane('notch side ' + sign + '/' + side, 1,
      [xMin, side * 15, 0], [xMax, side * 15, 30], -side));
    const caps = planes.filter(face => along(face.plane_normal, 2) &&
      [0, 30].some(z => bounds(face, [xMin, -15, z], [xMax, 15, z])));
    assert.equal(caps.length, 0, 'notch open through Z ' + sign);
    return { back, walls };
  });

  const tower = cylinder('tower outer wall', 60, 30, 100);
  const slopeAngle = Math.atan2(15, 50);
  const ribs = signs.map(sign => {
    const [xMin, xMax] = [sign * 30, sign * 45].sort((a, b) => a - b);
    const direction = [sign * Math.cos(slopeAngle), 0, Math.sin(slopeAngle)];
    return only(planes.filter(face => bounds(face, [xMin, -5, 30], [xMax, 5, 80]) &&
      (equal(face.plane_normal, direction, 0.001) ||
        equal(face.plane_normal, direction.map(value => -value), 0.001))), 'rib slope and thickness ' + sign);
  });

  // The counterbore splits the floor and each wall into two portions.
  const innerY = Math.sqrt(15 ** 2 - 10 ** 2);
  const wallOuterY = Math.sqrt(30 ** 2 - 10 ** 2);
  const slot = signs.map(exit => {
    const [floorMin, floorMax] = [exit * innerY, exit * 30].sort((a, b) => a - b);
    const [wallMin, wallMax] = [exit * innerY, exit * wallOuterY].sort((a, b) => a - b);
    return {
      floor: plane('slot floor ' + exit, 2, [-10, floorMin, 70], [10, floorMax, 70]),
      walls: signs.map(side => plane('slot wall ' + exit + '/' + side, 0,
        [side * 10, wallMin, 70], [side * 10, wallMax, 100])),
    };
  });
  const channel = {
    lower: openBore('lower through channel', 15, 0, 50),
    counterbore: openBore('upper counterbore', 30, 50, 100),
    shoulder: plane('counterbore shoulder', 2, [-15, -15, 50], [15, 15, 50]),
  };
  return { base, notches, tower, ribs, slot, channel };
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
    throw Error('Usage: node scripts/probe-matrix-support.mjs <absolute owned.json> <bridge SHA-256>');
  }

  const owned = validateOwnership(JSON.parse(await readFile(registration, 'utf8')));
  const directory = path.dirname(registration);
  const file = path.join(directory, 'matrix-support.grb');
  const diagnosticFile = path.join(directory, 'diagnostic.grb');
  const reportFile = path.join(directory, 'report.json');
  for (const output of [file, diagnosticFile, reportFile]) await assertAbsent(output);
  const journal = await open(path.join(directory, 'mcp.jsonl'), 'wx');
  const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
  const client = new McpClient(server, { env: { TFLEX_RESEARCH_MODE: '1' }, timeout: 30000 });
  const report = {
    status: 'failed', scenario: 6, instance_id: owned.instance_id, cleanup: null,
    source: 'docs/SUPPORT-CONSTRUCTION.md', provider_requests: 0,
    tolerance_mm: toleranceMm, volume_tolerance_mm3: volumeToleranceMm3, expected_volume_mm3: nominalVolume(),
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

  function fresh(ref) {
    assert.equal(ref.document_id, document.document_id, 'reference belongs to another document');
    return { ...ref, revision: document.revision };
  }

  async function operation(id, args) {
    return (await run(id, args)).created_ref;
  }

  const box = (name, [x_mm, y_mm, z_mm], center_mm) =>
    operation('create_block', { name, x_mm, y_mm, z_mm, center_mm });
  const cyl = (name, diameter_mm, height_mm, z) =>
    operation('create_cylinder', { name, diameter_mm, height_mm, center_mm: [0, 0, z], axis: 'Z' });
  const combine = (type, target, tool) => operation('boolean', {
    type, target_ref: fresh(target), tool_ref: fresh(tool),
  });

  async function build() {
    let support = await box('Support base', [120, 70, 30], [0, 0, 15]);
    for (const sign of [1, -1]) {
      const tool = await box('Side notch cutter ' + sign, [16, 30, 32], [sign * 53, 0, 15]);
      support = await combine('Subtract', support, tool);
    }
    support = await combine('Unite', support, await cyl('Tower', 60, 70, 65));
    for (const sign of [1, -1]) {
      const points = [[0, -30], [-sign * 45, -30], [-sign * 30, -80]];
      const profile = await operation('create_polygon_profile', {
        name: 'Rib profile ' + sign, points_mm: sign > 0 ? points : points.reverse(),
      });
      const extrusion = await operation('extrude', {
        name: 'Rib ' + sign, profile_ref: fresh(profile), depth_mm: 10,
      });
      const { measurement } = await call('tflex_measure', { target_ref: fresh(extrusion) });
      const orientation = measurement.max_mm[1] <= toleranceMm ? -1 : 1;
      assert(measurement.max_mm[1] <= toleranceMm || measurement.min_mm[1] >= -toleranceMm,
        'unexpected extrusion orientation');
      const transformed = await operation('transform_operation', {
        target_ref: fresh(extrusion), translation_mm: [0, orientation * 5, 0],
        rotation_deg: [orientation * 90, 0, 0],
      });
      const rib = transformed ?? extrusion;
      const { measurement: physical } = await call('tflex_measure', { target_ref: fresh(rib) });
      const [xMin, xMax] = [sign * 45, 0].sort((a, b) => a - b);
      assert(bounds(physical, [xMin, -5, 30], [xMax, 5, 80]), 'individual rib position ' + sign);
      support = await combine('Unite', support, rib);
    }
    support = await combine('Subtract', support, await cyl('Through bore cutter', 15, 102, 50));
    support = await combine('Subtract', support, await cyl('Counterbore cutter', 30, 51, 75.5));
    const slot = await box('Top slot cutter', [20, 62, 31], [0, 0, 85.5]);
    return combine('Subtract', support, slot);
  }

  async function verify() {
    const context = await call('tflex_get_context');
    assert.equal(context.document.document_id, document.document_id);
    assert.equal(context.document.revision, document.revision);
    const [top, ...other] = context.operations.filter(item => item.top_level);
    assert(top && !other.length, 'single top-level operation');
    const { measurement } = await call('tflex_measure', { target_ref: top.ref });
    assert.equal(measurement.body_count, 1);
    assert.equal(measurement.valid, true);
    assert(bounds(measurement, [-60, -35, 0], [60, 35, 100]), 'overall support bounds');
    assert(near(measurement.volume_mm3, report.expected_volume_mm3, volumeToleranceMm3), 'independent nominal volume');
    const { faces } = await call('tflex_list_faces', {
      target_ref: top.ref, include_bore_evidence: true, include_channel_evidence: true,
    });
    return {
      document_id: context.document.document_id, revision: context.document.revision,
      measurement, top_operation_id: top.ref.id, operation_ids: context.operations.map(item => item.ref.id).sort(),
      features: verifyFeatures(faces),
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
    assert.deepEqual((await call('tflex_list_documents')).documents, []);
    await run('create_document', { prototype: 'stock_3d_part' });
    await run('activate_test_document');
    assert.equal(document.active, true, 'owned 3D document is active');
    const start = performance.now();
    const built = await build();
    report.native_build_wall_ms = performance.now() - start;
    report.before_save = await verify();
    assert.equal(report.before_save.top_operation_id, built.id);
    await run('save_document', { path: file });
    report.artifact_sha256 = await sha(file);
    await run('close_test_document');
    assert.deepEqual((await call('tflex_list_documents')).documents, []);
    await run('open_document', { path: file });
    report.reopened = await verify();
    assert.equal(report.reopened.top_operation_id, report.before_save.top_operation_id);
    assert.deepEqual(report.reopened.operation_ids, report.before_save.operation_ids);
    assert(near(report.reopened.measurement.volume_mm3, report.before_save.measurement.volume_mm3), 'volume after reopen');
    assert.equal(await sha(file), report.artifact_sha256);
    await run('close_test_document');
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
      }
    }
    report.pending_uuid = pending;
    client.close();
    await journal.close();
    await writeFile(reportFile, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify({
      status: report.status, cleanup: report.cleanup, error: report.error,
      cleanup_error: report.cleanup_error, pending_uuid: pending,
    }));
  }
}

try {
  await main();
} catch (error) {
  console.error(JSON.stringify({ status: 'failed', error: String(error) }));
  process.exitCode = 1;
}
