#!/usr/bin/env node
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const checkpoints = [12, 18, 24];
const modes = ['codemode', 'stepwise'];
const outcomes = ['codemode_completed', 'fallback_completed', 'stepwise_completed',
  'partial', 'failed', 'blocked', 'outcome_unknown', 'unsupported_input'];
const completed = new Set(outcomes.slice(0, 3));
const timingMetrics = ['time_to_save_s', 'provider_wall_s', 'cad_tool_wall_s', 'cad_native_mutation_s'];
const tokenMetrics = ['input_tokens', 'output_tokens'];
const pairedMetrics = ['model_requests', ...timingMetrics, ...tokenMetrics, 'total_tokens'];

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

const mutationOutcomes = new Set(['succeeded', 'failed', 'verification_failed', 'committed_unverified']);

export function measureNativeMutations(journal, {instance_id: instance, operation_ids: ids}) {
  requireValue(typeof instance === 'string' && /^\d+-\d+$/.test(instance), 'Invalid CAD instance ID');
  requireArray(ids, 'Native operation IDs');
  requireValue(ids.length > 0 && ids.every(id => typeof id === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)), 'Invalid native operation UUID');
  const selected = new Set(ids);
  requireValue(selected.size === ids.length, 'Duplicate native operation UUID');
  const seen = new Map();
  for (const line of journal.toString('utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    requireObject(row, 'Native journal row');
    requireValue(row.instance_id === instance, 'Native journal contains a different CAD instance');
    const id = row.operation_id;
    if (!selected.has(id)) continue;
    const previous = seen.get(id);
    requireValue(!previous || (row.id === previous.id && row.time === previous.time &&
      (!mutationOutcomes.has(previous.status) ||
        (row.status === previous.status && row.finished === previous.finished))),
    'Conflicting native journal rows for ' + id);
    seen.set(id, row);
  }
  const operations = ids.map(operation_id => {
    const row = seen.get(operation_id);
    if (!row) return {operation_id, status: 'missing', duration_s: null};
    if (!mutationOutcomes.has(row.status)) return {operation_id, id: row.id, status: row.status, duration_s: null};
    const start = Date.parse(row.time);
    const finish = Date.parse(row.finished);
    requireValue(Number.isFinite(start) && Number.isFinite(finish) && finish >= start,
      'Invalid native timestamps for ' + operation_id);
    return {operation_id, id: row.id, status: row.status, duration_s: (finish - start) / 1000};
  });
  const complete = operations.every(operation => operation.duration_s !== null);
  return {instance_id: instance, native_journal_sha256: sha256(journal),
    cad_native_mutation_s: complete ? operations.reduce((sum, operation) => sum + operation.duration_s, 0) : null,
    operations};
}

function requireValue(condition, message) {
  if (!condition) throw Error(message);
}

function requireObject(value, label) {
  requireValue(value && typeof value === 'object' && !Array.isArray(value), label + ' must be an object');
}

function requireArray(value, label) {
  requireValue(Array.isArray(value), label + ' must be an array');
}

function requireText(value, label) {
  requireValue(typeof value === 'string' && value.trim().length > 0, label + ' must be non-empty text');
}

function requireId(value, label) {
  requireValue(typeof value === 'string' && /^[a-z0-9][a-z0-9._:-]{0,127}$/i.test(value),
    label + ' must be an identifier');
}

function requireSha(value, label) {
  requireValue(typeof value === 'string' && /^[0-9a-f]{64}$/.test(value),
    label + ' must be a lowercase SHA-256');
}

function indexUnique(map, value, key, label) {
  requireValue(!map.has(key), 'Duplicate ' + label);
  map.set(key, value);
}

// Identical input bytes and prompt cannot be counted twice under different case IDs.
export function caseInputSha256(task) {
  return sha256(JSON.stringify([task.prompt.replace(/\s+/g, ' ').trim(),
    task.initial_state_sha256, [...task.source_sha256].sort()]));
}

function readManifest(bytes, expectedSha, allowSynthetic) {
  requireSha(expectedSha, 'Expected manifest hash');
  requireValue(sha256(bytes) === expectedSha, 'Manifest SHA-256 mismatch');
  let manifest;
  try { manifest = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')); }
  catch { throw Error('Invalid manifest JSON'); }
  requireObject(manifest, 'Manifest');
  requireValue(manifest.version === 1, 'Unsupported manifest version');
  requireValue(manifest.kind === 'real_cad_task_sample' ||
    (allowSynthetic && manifest.kind === 'synthetic_test_sample'), 'Manifest must describe a real CAD task sample');
  requireText(manifest.provenance, 'Sample provenance');
  requireText(manifest.reviewed_by, 'Sample reviewer');
  requireArray(manifest.cases, 'Manifest cases');

  const tasks = new Map();
  const origins = new Set();
  const inputs = new Set();
  for (const [index, task] of manifest.cases.entries()) {
    const label = 'Manifest case ' + (index + 1);
    requireObject(task, label);
    requireId(task.id, label + ' ID');
    requireId(task.origin_id, label + ' origin ID');
    requireText(task.prompt, label + ' prompt');
    requireSha(task.initial_state_sha256, label + ' initial state hash');
    requireArray(task.source_sha256, label + ' source hashes');
    for (const hash of task.source_sha256) requireSha(hash, label + ' source hash');
    requireValue(new Set(task.source_sha256).size === task.source_sha256.length, label + ' has duplicate source hashes');
    requireArray(task.requirements, label + ' requirements');
    requireValue(task.requirements.length > 0, label + ' needs at least one requirement');

    const requirements = new Set();
    for (const requirement of task.requirements) {
      requireObject(requirement, label + ' requirement');
      requireId(requirement.id, label + ' requirement ID');
      requireText(requirement.criterion, label + ' requirement criterion');
      requireValue(!requirements.has(requirement.id), label + ' has duplicate requirement IDs');
      requirements.add(requirement.id);
    }
    const inputSha = caseInputSha256(task);
    const origin = task.origin_id.toLowerCase();
    requireValue(!origins.has(origin), 'Duplicate case origin');
    requireValue(!inputs.has(inputSha), 'Duplicate case input');
    indexUnique(tasks, {inputSha, requirements}, task.id, 'case ID');
    origins.add(origin);
    inputs.add(inputSha);
  }
  return {kind: manifest.kind, tasks};
}

function readRunEvidence(evidence, task, outcome, mode, label) {
  requireObject(evidence, label + ' evidence');
  requireSha(evidence.chat_transcript_sha256, label + ' transcript hash');
  const minimumRequests = completed.has(outcome) ? 1 : 0;
  requireValue(Number.isSafeInteger(evidence.model_requests) && evidence.model_requests >= minimumRequests,
    label + ' needs valid real model request count');
  if (evidence.metrics !== undefined) {
    requireObject(evidence.metrics, label + ' metrics');
    for (const [name, value] of Object.entries(evidence.metrics)) {
      requireValue(timingMetrics.includes(name) || tokenMetrics.includes(name), label + ' unknown metric ' + name);
      const valid = timingMetrics.includes(name) ? Number.isFinite(value) : Number.isSafeInteger(value);
      requireValue(value === null || (valid && value >= 0), label + ' invalid metric ' + name);
    }
  }
  for (const key of ['codemode_calls', 'stepwise_calls']) {
    requireValue(Number.isInteger(evidence[key]) && evidence[key] >= 0, label + ' invalid ' + key);
  }
  for (const key of ['tool_selection', 'native_execution']) {
    requireValue(['verified', 'failed', 'not_verified'].includes(evidence[key]), label + ' invalid ' + key);
  }
  requireValue(mode !== 'stepwise' || evidence.codemode_calls === 0, label + ' stepwise run contains Codemode calls');
  requireArray(evidence.requirements, label + ' observed requirements');
  const observed = new Set();
  for (const check of evidence.requirements) {
    requireObject(check, label + ' requirement check');
    requireValue(task.requirements.has(check.id), label + ' refers to an unknown requirement');
    requireValue(!observed.has(check.id), label + ' has duplicate requirement checks');
    requireValue(['passed', 'failed', 'not_verified'].includes(check.status), label + ' invalid requirement status');
    if (check.status !== 'not_verified') requireSha(check.evidence_sha256, label + ' requirement evidence hash');
    requireValue(!completed.has(outcome) || check.status === 'passed', label + ' completed run has an unmet requirement');
    observed.add(check.id);
  }
  if (evidence.native_execution === 'verified') {
    requireSha(evidence.native_journal_sha256, label + ' native_journal_sha256');
    requireValue(completed.has(outcome) || evidence.requirements.some(check => check.status === 'passed'),
      label + ' native verification needs a passed CAD check');
  }
  if (!completed.has(outcome)) return;

  requireValue(observed.size === task.requirements.size, label + ' completed run is missing requirement checks');
  requireValue(evidence.native_execution === 'verified', label + ' completed run lacks native verification');
  for (const key of ['saved_grb_sha256', 'reopened_verification_sha256']) {
    requireSha(evidence[key], label + ' ' + key);
  }
  if (outcome === 'codemode_completed') {
    requireValue(mode === 'codemode' && evidence.codemode_calls > 0 && evidence.stepwise_calls === 0,
      label + ' pure Codemode completion requires a Codemode call and no stepwise calls');
    requireValue(evidence.tool_selection === 'verified', label + ' pure Codemode completion lacks verified tool selection');
  } else if (outcome === 'fallback_completed') {
    requireValue(mode === 'codemode' && evidence.stepwise_calls > 0, label + ' fallback completion requires stepwise calls in Codemode');
  } else {
    requireValue(mode === 'stepwise' && evidence.stepwise_calls > 0, label + ' stepwise completion requires stepwise calls');
  }
}

function readEvaluation(data, expectedSha, tasks) {
  requireObject(data, 'Run file');
  requireValue(data.version === 1, 'Unsupported run file version');
  requireValue(data.manifest_sha256 === expectedSha, 'Runs use a different manifest');
  requireArray(data.models, 'Models');
  requireArray(data.checkpoints, 'Checkpoints');
  requireArray(data.runs, 'Runs');

  const models = new Map();
  for (const model of data.models) {
    requireObject(model, 'Model');
    requireId(model.id, 'Model ID');
    requireText(model.provider, 'Model provider');
    requireText(model.model, 'Model name');
    requireSha(model.configuration_sha256, 'Model configuration hash');
    indexUnique(models, model, model.id, 'model');
  }
  requireValue(models.size > 0, 'Declare at least one model to evaluate');

  const builds = new Map();
  for (const build of data.checkpoints) {
    requireObject(build, 'Checkpoint');
    requireValue(checkpoints.includes(build.scenario_count), 'Invalid scenario checkpoint');
    requireArray(build.scenario_ids, 'Checkpoint scenario IDs');
    requireValue(build.scenario_ids.length === build.scenario_count &&
      build.scenario_ids.every((id, index) => id === index + 1), 'Checkpoint scenario IDs must match matrix order');
    requireValue(typeof build.commit === 'string' && /^[0-9a-f]{40}$/.test(build.commit), 'Invalid checkpoint commit');
    requireSha(build.bridge_sha256, 'Checkpoint bridge hash');
    requireText(build.cad_version, 'Checkpoint CAD version');
    indexUnique(builds, build, build.scenario_count, 'checkpoint');
  }

  const records = new Map();
  const transcripts = new Set();
  for (const [index, run] of data.runs.entries()) {
    const label = 'Run ' + (index + 1);
    requireObject(run, label);
    requireValue(models.has(run.model_id), label + ' refers to an undeclared model');
    requireValue(builds.has(run.scenario_count), label + ' refers to an undeclared checkpoint');
    requireValue(tasks.has(run.case_id), label + ' refers to an unknown case');
    requireValue(modes.includes(run.mode), label + ' has an invalid mode');
    requireValue(outcomes.includes(run.outcome), label + ' has an invalid outcome');
    const task = tasks.get(run.case_id);
    requireValue(run.case_input_sha256 === task.inputSha, label + ' used different case input');
    requireValue(run.configuration_sha256 === models.get(run.model_id).configuration_sha256, label + ' used a different model configuration');
    const build = builds.get(run.scenario_count);
    requireValue(run.commit === build.commit && run.bridge_sha256 === build.bridge_sha256 &&
      run.cad_version === build.cad_version, label + ' used a different checkpoint build');
    if (!completed.has(run.outcome)) requireText(run.reason, label + ' reason');
    if (run.evidence !== undefined || completed.has(run.outcome)) {
      readRunEvidence(run.evidence, task, run.outcome, run.mode, label);
      requireValue(!transcripts.has(run.evidence.chat_transcript_sha256), 'Duplicate chat transcript');
      transcripts.add(run.evidence.chat_transcript_sha256);
    }
    const key = runKey(run.model_id, run.scenario_count, run.case_id, run.mode);
    indexUnique(records, run, key, 'run for model/checkpoint/case/mode');
  }
  return {models, builds, records};
}

function runKey(model, checkpoint, caseId, mode) {
  return JSON.stringify([model, checkpoint, caseId, mode]);
}

function coverage(successes, total) {
  const fraction = successes / total;
  const zSquared = 1.959963984540054 ** 2;
  const denominator = 1 + zSquared / total;
  const center = (fraction + zSquared / (2 * total)) / denominator;
  const margin = Math.sqrt(zSquared * (fraction * (1 - fraction) / total +
    zSquared / (4 * total ** 2))) / denominator;
  return {successes, fraction, wilson_95: [Math.max(0, center - margin), Math.min(1, center + margin)]};
}

function countOutcomes(runs) {
  const counts = Object.fromEntries(outcomes.map(outcome => [outcome, 0]));
  const stages = {tool_selection_verified: 0, native_execution_verified: 0};
  const exceptions = [];
  const missing = [];
  for (const {caseId, run} of runs) {
    if (!run) missing.push(caseId);
    else {
      counts[run.outcome]++;
      if (run.evidence?.tool_selection === 'verified') stages.tool_selection_verified++;
      if (run.evidence?.native_execution === 'verified') stages.native_execution_verified++;
      if (!completed.has(run.outcome)) exceptions.push({case_id: caseId, outcome: run.outcome, reason: run.reason});
    }
  }
  return {counts, stages, missing_case_ids: missing, exceptions};
}

function metricValue(evidence, metric) {
  if (metric === 'model_requests') return evidence.model_requests;
  if (metric === 'total_tokens') {
    const input = evidence.metrics?.input_tokens;
    const output = evidence.metrics?.output_tokens;
    return input == null || output == null ? null : input + output;
  }
  return evidence.metrics?.[metric] ?? null;
}

function summarizeCheckpoint(records, taskIds, modelId, checkpoint, build) {
  const comparisons = Object.fromEntries(pairedMetrics.map(metric => [metric, {
    pairs: 0, codemode_sum: 0, stepwise_sum: 0
  }]));
  const lookup = (caseId, mode) => records.get(runKey(modelId, checkpoint, caseId, mode));
  const codemode = countOutcomes(taskIds.map(caseId => ({caseId, run: lookup(caseId, 'codemode')})));
  const stepwise = countOutcomes(taskIds.map(caseId => ({caseId, run: lookup(caseId, 'stepwise')})));
  const pairs = {both_completed: 0, codemode_only: 0, stepwise_only: 0, neither_completed: 0};
  let pairedRecords = 0;
  for (const caseId of taskIds) {
    const code = lookup(caseId, 'codemode');
    const step = lookup(caseId, 'stepwise');
    if (!code || !step) continue;
    pairedRecords++;
    const pure = code.outcome === 'codemode_completed';
    const manual = step.outcome === 'stepwise_completed';
    if (pure && manual) {
      pairs.both_completed++;
      for (const metric of pairedMetrics) {
        const codeValue = metricValue(code.evidence, metric);
        const stepValue = metricValue(step.evidence, metric);
        if (codeValue === null || stepValue === null) continue;
        const comparison = comparisons[metric];
        comparison.pairs++;
        comparison.codemode_sum += codeValue;
        comparison.stepwise_sum += stepValue;
      }
    } else if (pure) pairs.codemode_only++;
    else if (manual) pairs.stepwise_only++;
    else pairs.neither_completed++;
  }
  const total = taskIds.length;
  const blockers = [];
  if (total < 100) blockers.push('sample_below_100');
  if (!build) blockers.push('checkpoint_not_declared');
  if (pairedRecords !== total) blockers.push('missing_paired_run_records');
  const measured = blockers.length === 0;
  return {
    scenario_count: checkpoint, build: build ?? null, status: measured ? 'measured' : 'unmeasured',
    blockers, paired_records: pairedRecords, codemode, stepwise, paired_outcomes: pairs,
    paired_metrics: Object.fromEntries(Object.entries(comparisons).map(([metric, comparison]) => {
      const {pairs, codemode_sum, stepwise_sum} = comparison;
      return [metric, {...comparison,
        codemode_mean: pairs > 0 ? codemode_sum / pairs : null,
        stepwise_mean: pairs > 0 ? stepwise_sum / pairs : null,
        stepwise_over_codemode: codemode_sum > 0 ? stepwise_sum / codemode_sum : null,
        reduction_fraction: stepwise_sum > 0 ? 1 - codemode_sum / stepwise_sum : null
      }];
    })),
    coverage: measured ? {
      codemode: coverage(codemode.counts.codemode_completed, total),
      fallback: coverage(codemode.counts.fallback_completed, total),
      stepwise: coverage(stepwise.counts.stepwise_completed, total)
    } : null
  };
}

export function measureCadScenarioCoverage(manifestBytes, expectedSha, runs, {allowSynthetic = false} = {}) {
  const {kind, tasks} = readManifest(manifestBytes, expectedSha, allowSynthetic);
  const {models, builds, records} = readEvaluation(runs, expectedSha, tasks);
  const taskIds = [...tasks.keys()];
  return {
    version: 1, sample_kind: kind, manifest_sha256: expectedSha, sample_size: taskIds.length,
    target_coverage: 0.8,
    models: [...models.values()].map(model => {
      const results = checkpoints.map(count => summarizeCheckpoint(records, taskIds, model.id, count, builds.get(count)));
      const firstReached = results.findIndex(result => result.coverage?.codemode.fraction >= 0.8);
      return {
        ...model, checkpoints: results,
        lowest_measured_checkpoint_at_target: firstReached < 0 ? null : results[firstReached].scenario_count,
        minimum_checkpoint_at_target: firstReached < 0 || results.slice(0, firstReached).some(result => result.status !== 'measured')
          ? null : results[firstReached].scenario_count
      };
    })
  };
}

async function main(args) {
  if (args[0] === '--native-time') {
    requireValue(args.length === 3, 'Usage: node scripts/measure-cad-scenario-coverage.mjs --native-time JOURNAL SELECTION');
    const [journal, selectionBytes] = await Promise.all([readFile(args[1]), readFile(args[2])]);
    const selection = JSON.parse(selectionBytes.toString('utf8').replace(/^\uFEFF/, ''));
    requireObject(selection, 'Native journal selection');
    console.log(JSON.stringify(measureNativeMutations(journal, selection), null, 2));
    return;
  }
  requireValue(args.length === 3, 'Usage: node scripts/measure-cad-scenario-coverage.mjs MANIFEST SHA256 RUNS');
  const [manifestPath, hash, runsPath] = args;
  const [manifest, runBytes] = await Promise.all([readFile(manifestPath), readFile(runsPath)]);
  let runs;
  try { runs = JSON.parse(runBytes.toString('utf8').replace(/^\uFEFF/, '')); }
  catch { throw Error('Invalid run JSON'); }
  console.log(JSON.stringify(measureCadScenarioCoverage(manifest, hash, runs), null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { await main(process.argv.slice(2)); }
  catch (error) {
    console.error(JSON.stringify({status: 'invalid_input', message: error.message}));
    process.exitCode = 2;
  }
}
