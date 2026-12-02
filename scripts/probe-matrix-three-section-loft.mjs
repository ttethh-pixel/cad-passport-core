import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, open, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpClient, payload } from '../tests/mcp-client.mjs';
import { validateOwnership } from './coverage-runner.mjs';

const fixture = 'examples/coverage-4-family2.json';
const source = new URL('../' + fixture, import.meta.url);
const toleranceMm = 0.001;
const toleranceMm3 = 0.01;
const envelopeAllowanceMm = 0.005;
const near = (actual, expected, tolerance = toleranceMm) =>
  Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance;
const equal = (actual, expected) => Array.isArray(actual) && actual.length === expected.length &&
  actual.every((value, index) => near(value, expected[index]));
const bounds = (entity, min, max) => equal(entity.min_mm, min) && equal(entity.max_mm, max);
const digest = data => createHash('sha256').update(data).digest('hex');
const sha = async file => digest(await readFile(file));

function frustum(low, high) {
  const r = low.radius;
  const R = high.radius;
  return Math.PI * (high.z - low.z) * (r ** 2 + r * R + R ** 2) / 3;
}

function rimAt(edges, { z, radius }) {
  const rims = edges.filter(edge => edge.curve_samples_mm?.length === 65 &&
    edge.curve_samples_mm.every(point => near(point[2], z)));
  assert.equal(rims.length, 1, 'one native BRep rim at Z=' + z);
  const [rim] = rims;
  const points = rim.curve_samples_mm;
  assert(equal(points[0], points.at(-1)), 'closed rim at Z=' + z);
  const errors = points.map(([x, y]) => Math.abs(Math.hypot(x, y) - radius));
  const maxRadialError = Math.max(...errors);
  assert(maxRadialError <= toleranceMm,
    'radial error at Z=' + z + ': ' + maxRadialError + ' mm');
  let turns = 0;
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i - 1];
    const [u, v] = points[i];
    turns += Math.atan2(x * v - y * u, x * u + y * v) / (2 * Math.PI);
  }
  assert(near(Math.abs(turns), 1, 1e-6), 'rim winds once around the Z axis');
  return {
    edge_ref: rim.ref, z_mm: z, nominal_radius_mm: radius, samples: points.length,
    curve_type: rim.curve_type, signed_turns: turns, max_radial_error_mm: maxRadialError,
  };
}

function cap(faces, edges, section) {
  const { z } = section;
  const facesAtZ = faces.filter(face => near(Math.abs(face.plane_normal?.[2]), 1, 1e-6) &&
    near(face.plane_origin_mm?.[2], z));
  assert.equal(facesAtZ.length, 1, 'one native planar cap at Z=' + z);
  return { face: facesAtZ[0], rim: rimAt(edges, section) };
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
  const [registration, expectedSha, variant, ...extra] = process.argv.slice(2);
  const nonlinear = variant === '--nonlinear';
  if (!path.isAbsolute(registration ?? '') || !/^[a-f0-9]{64}$/i.test(expectedSha ?? '') ||
      (variant && !nonlinear) || extra.length) {
    throw Error('Usage: node scripts/probe-matrix-three-section-loft.mjs <absolute owned.json> <bridge SHA-256> [--nonlinear]');
  }

  const sections = [{ z: 0, radius: 2 }, { z: 6, radius: nonlinear ? 4 : 3.5 }, { z: 12, radius: 5 }];

  const owned = validateOwnership(JSON.parse(await readFile(registration, 'utf8')));
  const directory = path.dirname(registration);
  const file = path.join(directory, nonlinear ? 'loft-three-sections-nonlinear.grb' : 'loft-circles-1-three-sections.grb');
  const diagnosticFile = path.join(directory, 'diagnostic.grb');
  const reportFile = path.join(directory, 'report.json');
  const [lowerSection, middleSection, upperSection] = sections;
  // Keeping the upper half at exactly Z=6 created an unreliable cap at the existing spline seam.
  const upperOffsetZ = 6.25;
  const upperCutSection = {
    z: upperOffsetZ,
    radius: middleSection.radius + (upperSection.radius - middleSection.radius) *
      (upperOffsetZ - middleSection.z) / (upperSection.z - middleSection.z),
  };
  const cuts = [
    { name: 'lower', side: 'negative_normal', low: lowerSection, high: middleSection },
    { name: 'upper', side: 'positive_normal', low: upperCutSection, high: upperSection },
  ];
  const sourceData = await readFile(source);
  const scene = JSON.parse(sourceData).scenes.find(item => item.id === 'loft-circles-1');
  const [lower, upper, loft] = scene.steps;
  assert.equal(scene.steps.length, 3);
  assert.deepEqual([lower.key, upper.key, loft.id], ['lower', 'upper', 'loft_profiles']);
  function profileArgs(section) {
    return { diameter_mm: 2 * section.radius, plane: 'Top', profile_translation_mm: [0, 0, section.z] };
  }
  for (const [step, section] of [[lower, sections[0]], [upper, sections[2]]]) {
    assert.equal(step.id, 'create_circle_profile');
    assert.deepEqual(step.args, profileArgs(section));
  }
  const expectedVolume = frustum(lowerSection, middleSection) + frustum(middleSection, upperSection);
  const gapVolume = frustum(middleSection, upperCutSection);
  for (const cut of cuts) cut.file = path.join(directory, 'section-' + cut.name + '.grb');
  for (const output of [file, diagnosticFile, reportFile, ...cuts.map(cut => cut.file)]) await assertAbsent(output);
  const journal = await open(path.join(directory, 'mcp.jsonl'), 'wx');
  const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
  const client = new McpClient(server, { env: { TFLEX_RESEARCH_MODE: '1' }, timeout: 30000 });
  const report = {
    status: 'failed', scenario: 23, instance_id: owned.instance_id, cleanup: null, fixture: scene.id,
    variant: nonlinear ? 'supplemental_nonlinear_middle_diameter' : 'matrix_nominal',
    source: fixture, source_sha256: digest(sourceData), specification: 'docs/CAD-SCENARIO-MATRIX.md',
    expected_sections: sections.map(({ z, radius }) => ({ z_mm: z, diameter_mm: 2 * radius })),
    volume_method: 'Sum of two frustum volumes calculated from the three nominal circles.',
    rim_measurement: 'The native edge evaluator supplies 65 points. Radial distance, planarity, closure and winding are checked.',
    bounds_measurement: 'Native bounding boxes can extend past the evaluated spline. A separate envelope allowance applies to the boxes.',
    expected_volume_mm3: expectedVolume, expected_cut_gap_volume_mm3: gapVolume,
    tolerance_mm: toleranceMm, envelope_allowance_mm: envelopeAllowanceMm, tolerance_mm3: toleranceMm3,
    artifact: file, cuts: [], geometry_failures: [], provider_requests: 0,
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

  function fresh(ref, kind) {
    assert.equal(ref?.kind, kind);
    assert.equal(ref.document_id, document.document_id);
    return { ...ref, revision: document.revision };
  }

  async function requireEmpty() {
    assert.deepEqual((await call('tflex_list_documents')).documents, []);
  }

  async function collect(target_ref, low, high, volume, intermediate) {
    const { measurement } = await call('tflex_measure', { target_ref });
    assert.equal(measurement.valid, true);
    assert.equal(measurement.body_count, 1);
    const radius = Math.max(low.radius, high.radius);
    const { faces } = await call('tflex_list_faces', { target_ref, include_bore_evidence: true });
    const { edges } = await call('tflex_list_edges', { target_ref, include_curve_evidence: true });
    const caps = [];
    const failures = [];
    const nominalMin = [-radius, -radius, low.z];
    const nominalMax = [radius, radius, high.z];
    const minPadding = nominalMin.map((value, axis) => value - measurement.min_mm[axis]);
    const maxPadding = nominalMax.map((value, axis) => measurement.max_mm[axis] - value);
    const padding = [...minPadding, ...maxPadding];
    if (!padding.every(value => value >= -toleranceMm && value <= envelopeAllowanceMm)) {
      failures.push('solid envelope deviates from nominal between Z=' + low.z + ' and Z=' + high.z);
    }
    if (!near(measurement.volume_mm3, volume, toleranceMm3)) {
      failures.push('frustum volume: expected ' + volume + ', measured ' + measurement.volume_mm3);
    }
    for (const section of [low, high]) {
      try {
        caps.push(cap(faces, edges, section));
      } catch (error) {
        failures.push(String(error));
      }
    }
    let intermediateRim;
    if (intermediate) {
      try {
        intermediateRim = rimAt(edges, intermediate);
      } catch (error) {
        failures.push(String(error));
      }
    }
    for (const failure of failures) report.geometry_failures.push({ target_ref, failure });
    return { measurement, min_padding_mm: minPadding, max_padding_mm: maxPadding, caps, intermediate_rim: intermediateRim, faces, edges };
  }

  async function verifyLoft(profileIds, loftId) {
    const context = await call('tflex_get_context');
    assert.equal(context.document.document_id, document.document_id);
    assert.equal(context.document.revision, document.revision);
    const [top, ...extra] = context.operations.filter(operation => operation.top_level);
    assert(top && !extra.length, 'single top-level loft');
    assert.equal(top.type, 'LoftOperation');
    assert.equal(top.ref.id, loftId);
    assert.equal(top.loft_section_count, sections.length, 'native loft section count');
    assert.equal(top.loft_tolerance, 1e-8, 'native loft accuracy setting');
    assert.equal(top.loft_simplify, true, 'native loft analytic simplification setting');
    assert.equal(top.loft_faces, 'Grid', 'native face split setting');
    const profiles = [];
    for (const [index, section] of sections.entries()) {
      const profile = context.profiles.find(item => item.ref.id === profileIds[index]);
      const target_ref = fresh(profile?.ref, 'profile');
      const { measurement } = await call('tflex_measure', { target_ref });
      assert.equal(measurement.valid, true);
      const { radius, z } = section;
      assert(bounds(measurement, [-radius, -radius, z], [radius, radius, z]), 'source profile at Z=' + z);
      profiles.push({ profile, measurement });
    }
    return {
      document: context.document, operation: top, profiles,
      ...await collect(fresh(top.ref, 'operation'), lowerSection, upperSection, expectedVolume, middleSection),
    };
  }

  async function openArtifact(expectedHash) {
    await requireEmpty();
    assert.equal(await sha(file), expectedHash, 'source GRB hash before open');
    await run('open_document', { path: file });
    await run('activate_test_document');
    assert.equal(document.active, true);
    assert.equal(path.resolve(document.path).toLowerCase(), path.resolve(directory).toLowerCase());
  }

  async function verifyCut(cut, sourceRef) {
    const z = cut.side === 'negative_normal' ? cut.high.z : cut.low.z;
    const { created_ref: frame } = await run('create_points_lcs', {
      origin_mm: [0, 0, z], x_point_mm: [1, 0, z], y_point_mm: [0, 1, z],
    });
    const { created_ref: plane } = await run('create_lcs_plane', {
      lcs_ref: fresh(frame, 'lcs'), orientation: 'XY', offset_mm: 0,
    });
    const plane_ref = fresh(plane, 'plane');
    const { measurement: measuredPlane } = await call('tflex_measure', { target_ref: plane_ref });
    assert.equal(measuredPlane.valid, true);
    assert(equal(measuredPlane.origin_mm, [0, 0, z]), 'cut plane origin');
    assert(equal(measuredPlane.normal, [0, 0, 1]), 'cut plane normal');
    const { created_ref: cutRef } = await run('cut_by_plane', {
      target_ref: fresh(sourceRef, 'operation'), plane_ref, keep_side: cut.side,
    });
    const expected_volume_mm3 = frustum(cut.low, cut.high);
    const physical = await collect(fresh(cutRef, 'operation'), cut.low, cut.high, expected_volume_mm3);
    await run('save_document', { path: cut.file });
    return {
      side: cut.side, measured_plane: measuredPlane, expected_volume_mm3, ...physical,
      artifact: cut.file, artifact_sha256: await sha(cut.file),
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
    await requireEmpty();
    await run('create_document', { prototype: 'stock_3d_part' });
    await run('activate_test_document');
    assert.equal(document.active, true);
    const buildStart = performance.now();
    const createdProfiles = [];
    for (const section of sections) {
      const { created_ref } = await run('create_circle_profile', profileArgs(section));
      createdProfiles.push(fresh(created_ref, 'profile'));
    }
    const { created_ref: finished } = await run(loft.id, {
      profile_refs: createdProfiles.map(ref => fresh(ref, 'profile')),
    });
    report.native_build_wall_ms = performance.now() - buildStart;
    const profileIds = createdProfiles.map(ref => ref.id);
    assert.equal(new Set(profileIds).size, sections.length);
    report.before_save = await verifyLoft(profileIds, finished.id);
    await run('save_document', { path: file });
    report.artifact_sha256 = await sha(file);
    await run('close_test_document');
    for (const cut of cuts) {
      await openArtifact(report.artifact_sha256);
      const reopened = await verifyLoft(profileIds, finished.id);
      report.reopened ??= reopened;
      report.cuts.push(await verifyCut(cut, reopened.operation.ref));
      assert.equal(await sha(file), report.artifact_sha256, 'uncut GRB remains intact');
      await run('close_test_document');
    }
    await requireEmpty();
    const cutVolume = report.cuts.reduce((sum, cut) => sum + cut.measurement.volume_mm3, 0);
    if (!near(cutVolume + gapVolume, report.reopened.measurement.volume_mm3, toleranceMm3)) {
      report.geometry_failures.push({ failure: 'cut volumes plus intervening nominal frustum volume' });
    }
    report.cleanup = 'document_saved_closed';
    assert.equal(report.geometry_failures.length, 0, JSON.stringify(report.geometry_failures).slice(0, 2500));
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
        await requireEmpty();
        report.cleanup = 'document_saved_closed';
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
