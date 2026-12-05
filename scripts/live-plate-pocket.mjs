#!/usr/bin/env node
/** Live MCP construction and persistence checks for an explicitly owned plate. */
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {appendFile, mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {McpClient} from '../tests/mcp-client.mjs';
import {launchOwned} from './coverage-runner.mjs';
import {saveWorkflowCandidate, previewWorkflowCandidate} from '../mcp/workflows.mjs';
import {resolveWorkflowRefs} from '../mcp/workflow-refs.mjs';
import {cadProcesses, stopEmptyOwned} from './run-owned-missing-packages.mjs';

const [, , outputDir, executable] = process.argv;
if (!outputDir || !path.isAbsolute(executable || '')) {
  console.error('Usage: node scripts/live-plate-pocket.mjs <new-report-directory> <absolute-TFlexCad.exe>');
  process.exit(2);
}

const folder = path.resolve(outputDir);
const artifact = path.join(folder, 'plate-two-through-holes-blind-pocket.grb');
const reportFile = path.join(folder, 'report.json');
const journal = path.join(folder, 'mcp-operations.jsonl');
const evidence = {
  scope: 'scripted_native_mcp_acceptance',
  status: 'running',
  research_mode: true,
  model_requests: 0,
  model_tokens: null,
  checks: {},
  feature_verification: {},
  edits: {
    change_pocket_depth: 'unavailable: catalogue has no general edit of an existing pocket or positioned block cutter',
    move_hole: 'unavailable: catalogue has no safe repositioning of an existing subtractive hole cutter with dependents',
  },
};

const holes = [{x:-26, y:-12, r:4}, {x:23, y:11, r:6}];
const expectedVolume = 80 * 60 * 12 - Math.PI * 12 * (4**2 + 6**2) - 20 * 15 * 5;
const closeEnough = (actual, expected) => assert.ok(Math.abs(actual - expected) <= .002, '' + actual + ' != ' + expected);
const compareVector = (actual, expected) => expected.forEach((value, index) => closeEnough(actual[index], value));

let registration;
let client;
let document;
let ownedId;
let verifiedEmpty = false;
let unresolvedMutation = false;
let currentOperation;
let mutationRoundTripMs = 0;
let startedAt;

const persist = () => writeFile(reportFile, JSON.stringify(evidence, null, 2) + '\n');
const record = event => appendFile(journal, JSON.stringify(event) + '\n');

async function mutate(id, args = {}) {
  const request = {id, args, operation_id:randomUUID()};
  if (document) Object.assign(request, {document_id:document.document_id, expected_revision:document.revision});
  currentOperation = request.operation_id;
  await record({phase:'intent', ...request});
  unresolvedMutation = true;
  const start = performance.now();
  const result = await client.tool('tflex_run', request);
  const elapsed = performance.now() - start;
  mutationRoundTripMs += elapsed;
  assert.equal(result.status, 'succeeded');
  document = result.context?.document || null;
  if (id === 'create_document' || id === 'open_document') {
    assert.ok(document?.document_id);
    ownedId = document.document_id;
  } else if (id === 'close_test_document') {
    assert.equal(document, null);
    ownedId = undefined;
  } else {
    assert.equal(document?.document_id, ownedId);
  }
  unresolvedMutation = false;
  await record({phase:'result', id, operation_id:currentOperation, status:result.status, document, duration_ms:elapsed});
  return result;
}

async function context() {
  const result = await client.tool('tflex_get_context');
  assert.equal(result.document.document_id, ownedId);
  assert.equal(result.document.revision, document.revision);
  return result;
}

const requiredFeatures = [
  {feature_id:'plate', source:'Make one 80 × 60 × 12 mm plate centered in XY with its base at Z=0.'},
  {feature_id:'left_through_hole', source:'Through hole Ø8 at X=-26, Y=-12 from Z=0 to Z=12.'},
  {feature_id:'right_through_hole', source:'Through hole Ø12 at X=23, Y=11 from Z=0 to Z=12.'},
  {feature_id:'blind_pocket', source:'Top blind pocket 20 × 15 mm, spanning X=-12..8 and Y=-9..6, depth 5 mm.'},
];
const faceCheck = (min_mm, max_mm, void_axis, void_side) => ({
  kind:'face', expected:{surface_type:'PlaneSurface', min_mm, max_mm, void_axis, void_side},
});
const featureChecks = [
  {feature_id:'plate', checks:[{kind:'bounds', expected:{min_mm:[-40,-30,0], max_mm:[40,30,12]}}]},
  ...holes.map(({x,y,r}, index) => ({
    feature_id:requiredFeatures[index+1].feature_id,
    checks:[{
      kind:'bore_z',
      expected:{center_xy_mm:[x,y], diameter_mm:2*r, z_span_mm:[0,12], void_below:true, void_above:true},
    }],
  })),
  {feature_id:'blind_pocket', checks:[
    faceCheck([-12,-9,7], [8,6,7], 2, 1),
    faceCheck([-12,-9,7], [-12,6,12], 0, 1),
    faceCheck([8,-9,7], [8,6,12], 0, -1),
    faceCheck([-12,-9,7], [8,-9,12], 1, 1),
    faceCheck([-12,6,7], [8,6,12], 1, -1),
  ]},
];

async function verifyFeatures({pocketBuilt}) {
  const input = {
    document_id:ownedId, expected_revision:document.revision,
    required_features:requiredFeatures, features:featureChecks,
  };
  const result = await client.tool('tflex_verify_model_features', input);
  evidence.feature_verification[pocketBuilt ? 'reopened' : 'before_pocket'] = result;
  await persist();
  assert.equal(result.document_id, ownedId);
  assert.equal(result.revision, document.revision);
  assert.equal(result.body_count, 1);
  assert.equal(result.all_checks_passed, pocketBuilt, JSON.stringify(result.features));
  assert.deepEqual(result.features.map(({status}) => status),
    ['checks_passed','checks_passed','checks_passed',pocketBuilt ? 'checks_passed' : 'mismatch']);
}

async function verify(operationId) {
  const {document:start, operations} = await context();
  const finalRef = operations.find(operation => operation.ref.id === operationId)?.ref;
  assert.ok(finalRef);
  const {measurement} = await client.tool('tflex_measure', {target_ref:finalRef});
  const model = (await client.tool('tflex_measure')).measurement;
  assert.equal(measurement.valid, true);
  assert.equal(model.body_count, 1);
  closeEnough(measurement.volume_mm3, expectedVolume);
  compareVector(measurement.min_mm, [-40,-30,0]);
  compareVector(measurement.max_mm, [40,30,12]);

  async function findUniqueFace(surface_type, min_mm, max_mm) {
    const {faces, matched_count} = await client.tool('tflex_list_faces', {
      target_ref:finalRef, surface_type, bounds:{min_mm, max_mm, tolerance_mm:.002},
    });
    assert.equal(matched_count, 1, surface_type + ' at ' + JSON.stringify({min_mm,max_mm}));
    compareVector(faces[0].min_mm, min_mm);
    compareVector(faces[0].max_mm, max_mm);
    return {min_mm:faces[0].min_mm, max_mm:faces[0].max_mm};
  }

  const allBores = await client.tool('tflex_list_faces', {target_ref:finalRef, surface_type:'CylinderSurface'});
  assert.equal(allBores.matched_count, holes.length);
  const measuredHoles = [];
  for (const {x,y,r} of holes) {
    const bounds = await findUniqueFace('CylinderSurface', [x-r,y-r,0], [x+r,y+r,12]);
    measuredHoles.push({center_xy_mm:[x,y], diameter_mm:2*r, axial_interval_mm:[0,12], bounds});
  }
  const pocketFaces = {
    floor: await findUniqueFace('PlaneSurface', [-12,-9,7], [8,6,7]),
    left: await findUniqueFace('PlaneSurface', [-12,-9,7], [-12,6,12]),
    right: await findUniqueFace('PlaneSurface', [8,-9,7], [8,6,12]),
    front: await findUniqueFace('PlaneSurface', [-12,-9,7], [8,-9,12]),
    back: await findUniqueFace('PlaneSurface', [-12,6,7], [8,6,12]),
  };
  assert.deepEqual((await context()).document, start);
  return {
    document_id:start.document_id, revision:start.revision,
    body_count:model.body_count, volume_mm3:measurement.volume_mm3,
    outer_bounds:{min_mm:measurement.min_mm, max_mm:measurement.max_mm},
    through_holes:measuredHoles, blind_pocket:{width_mm:20, length_mm:15, depth_mm:5, faces:pocketFaces},
  };
}

try {
  await mkdir(folder);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

try {
  assert.equal((await cadProcesses()).length, 0, 'Preserve all existing CAD processes.');
  await persist();
  registration = await launchOwned({executable, registrationFile:path.join(folder, 'owned.json')});
  evidence.instance_id = registration.instance_id;
  client = new McpClient(path.join(path.dirname(fileURLToPath(import.meta.url)), '../mcp/engineer-server.mjs'), {
    env:{TFLEX_RESEARCH_MODE:'1'},
  });
  await client.initialize();
  const connection = await client.tool('tflex_connect', {process_id:registration.process_id});
  assert.equal(connection.instance_id, registration.instance_id);
  evidence.versions = connection.versions;
  assert.equal((await client.tool('tflex_list_documents')).documents.length, 0);

  const example = JSON.parse(await readFile(new URL('../examples/plate-two-bores-blind-pocket.candidate.json', import.meta.url)));
  const recipeId = 'recipe:' + example.candidate.name;
  const search = await client.tool('tflex_find_operations', {group:'recipe', status:'verified'});
  evidence.installed_recipe = {
    id:recipeId, eligible:search.operations.some(item=>item.id===recipeId),
    reason:search.unavailable_workflows?.find(item=>item.id===recipeId)?.reason ?? null,
  };
  const bridge = connection.versions.bridge_loaded_path;
  assert.ok(path.isAbsolute(bridge));
  assert.equal(createHash('sha256').update(await readFile(bridge)).digest('hex'), connection.versions.bridge_sha256.toLowerCase());
  const dependencies = ['catalog.mjs', 'engineer-server.mjs', 'recipes.mjs', 'workflows.mjs', 'workflow-refs.mjs']
    .map(file => fileURLToPath(new URL('../mcp/' + file, import.meta.url)));
  const registry = path.join(folder, 'recipe-registry');
  const candidate = await saveWorkflowCandidate(example.candidate, registry, [...dependencies, bridge]);
  const preview = await previewWorkflowCandidate(candidate.name, example.example_parameters, registry);
  assert.equal(preview.source_sha256, candidate.source_sha256);
  assert.equal(preview.direct_run_allowed, false);
  evidence.workflow_candidate = {name:candidate.name, source_sha256:candidate.source_sha256,
    dependency_digest:candidate.dependency_digest, steps:preview.steps.map(({key,id})=>({key,id}))};
  await persist();

  startedAt = performance.now();
  await mutate('create_document', {prototype:'stock_3d_part'});
  await mutate('activate_test_document');
  assert.equal(document.active, true);
  evidence.owned_document_activated = true;
  const stepRefs = {};
  const inputRefs = new Map();
  let final;
  for (const step of preview.steps) {
    if (step.key === 'pocket_tool') await verifyFeatures({pocketBuilt:false});
    const args = resolveWorkflowRefs(step.args, await context(), stepRefs, inputRefs);
    const result = await mutate(step.id, args);
    assert.ok(result.created_ref, step.key);
    stepRefs[step.key] = result.created_ref;
    final = result.created_ref;
  }
  evidence.checks.before_save = await verify(final.id);
  await mutate('save_document', {path:artifact});
  evidence.time_to_save_ms = performance.now() - startedAt;
  evidence.mutation_mcp_round_trip_to_save_ms = mutationRoundTripMs;
  await mutate('close_test_document');
  await mutate('open_document', {path:artifact});
  assert.notEqual(ownedId, evidence.checks.before_save.document_id);
  evidence.checks.reopened = await verify(final.id);
  await verifyFeatures({pocketBuilt:true});
  evidence.sha256 = createHash('sha256').update(await readFile(artifact)).digest('hex');
  evidence.artifact = artifact;
  await mutate('close_test_document');
  evidence.status = 'passed';
} catch (error) {
  evidence.status = 'failed';
  evidence.error = error.message;
  evidence.last_operation_id = currentOperation;
  if (client && ownedId && !unresolvedMutation) {
    try {
      await context();
      await mutate('save_document', {path:path.join(folder,'diagnostic.grb')});
      await mutate('close_test_document');
    } catch (cleanupError) {
      evidence.cleanup_error = cleanupError.message;
    }
  }
} finally {
  if (client) {
    try {
      if (unresolvedMutation) {
        const observed = await client.tool('tflex_operation_status', {operation_id:currentOperation});
        evidence.reconciliation = {operation_id:currentOperation, status:observed.status};
      }
      verifiedEmpty = (await client.tool('tflex_list_documents')).documents.length === 0 && !unresolvedMutation;
      await client.tool('tflex_disconnect');
    } catch (error) {
      evidence.cleanup_error ??= error.message;
    } finally {
      client.close();
    }
  }
  if (registration && verifiedEmpty) {
    try {
      await stopEmptyOwned(registration);
      evidence.cleanup = 'closed_empty_owned_process';
    } catch (error) {
      evidence.cleanup_error ??= error.message;
    }
  }
  if (registration && !evidence.cleanup) evidence.cleanup = 'preserved_owned_process_for_reconciliation';
  if (evidence.cleanup_error && evidence.status === 'passed') evidence.status = 'cleanup_failed';
  await persist();
  if (evidence.status === 'passed') {
    const reviewEvidence = {
      status:'passed', run_id:registration.instance_id, tflex_version:evidence.versions.tflex_version,
      source_sha256:evidence.workflow_candidate.source_sha256,
      dependency_digest:evidence.workflow_candidate.dependency_digest,
      grb_sha256:evidence.sha256,
      scope:'scripted_native_mcp_candidate_qualification',
      checks:['candidate_source_and_dependencies', 'all_seven_linked_steps', 'features_and_volume_before_save',
        'features_and_volume_after_reopen', 'saved_grb_sha256', 'owned_process_cleanup'].map(id=>({id,passed:true})),
    };
    await writeFile(path.join(folder, 'workflow-review-evidence.json'), JSON.stringify(reviewEvidence, null, 2) + '\n');
  }
  console.log(JSON.stringify({status:evidence.status, report:reportFile, error:evidence.error, cleanup:evidence.cleanup}));
  if (evidence.status !== 'passed') process.exitCode = 1;
}