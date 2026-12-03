import assert from 'node:assert/strict';
import test from 'node:test';
import {caseInputSha256, measureCadScenarioCoverage, measureNativeMutations, sha256} from '../scripts/measure-cad-scenario-coverage.mjs';

// These deterministic records are synthetic and the production CLI rejects their sample kind.
function fixture(taskCount = 100, checkpointCounts = [12]) {
  const hash = sha256('synthetic artifact');
  const manifest = {
    version: 1, kind: 'synthetic_test_sample', provenance: 'Generated unit fixture',
    reviewed_by: 'Unit fixture only',
    cases: Array.from({length: taskCount}, (_, index) => ({
      id: 'case-' + index,
      origin_id: 'synthetic-origin-' + index,
      prompt: 'Synthetic task ' + index,
      initial_state_sha256: hash,
      source_sha256: [],
      requirements: [{id: 'feature', criterion: 'Synthetic feature evidence'}]
    }))
  };
  const models = [{id: 'synthetic-model', provider: 'unit test', model: 'test-double', configuration_sha256: hash}];
  const checkpoints = checkpointCounts.map(scenarioCount => ({
    scenario_count: scenarioCount, scenario_ids: Array.from({length: scenarioCount}, (_, index) => index + 1),
    commit: 'a'.repeat(40), bridge_sha256: hash, cad_version: 'synthetic'
  }));
  const records = checkpoints.flatMap(build => manifest.cases.flatMap((task, index) =>
    ['codemode', 'stepwise'].map(mode => {
      const outcome = mode === 'stepwise' ? 'stepwise_completed' :
        index < 80 ? 'codemode_completed' : index < 90 ? 'fallback_completed' :
        index < 95 ? 'partial' : 'outcome_unknown';
      const pure = outcome === 'codemode_completed';
      return {
        model_id: models[0].id, scenario_count: build.scenario_count, case_id: task.id, mode, outcome,
        case_input_sha256: caseInputSha256(task), configuration_sha256: hash,
        commit: build.commit, bridge_sha256: hash, cad_version: build.cad_version,
        ...(outcome.endsWith('_completed') ? {evidence: {
          chat_transcript_sha256: sha256(JSON.stringify([build.scenario_count, task.id, mode])),
          model_requests: 1, codemode_calls: Number(pure), stepwise_calls: Number(!pure),
          tool_selection: 'verified', native_execution: 'verified',
          native_journal_sha256: hash, saved_grb_sha256: hash, reopened_verification_sha256: hash,
          requirements: [{id: 'feature', status: 'passed', evidence_sha256: hash}]
        }} : {reason: 'Synthetic unsuccessful attempt'})
      };
    })));
  function prepare() {
    const bytes = Buffer.from(JSON.stringify(manifest));
    const digest = sha256(bytes);
    return [bytes, digest, {version: 1, manifest_sha256: digest, models, checkpoints, runs: records}];
  }
  return {
    manifest, records, prepare,
    measure() {
      const [bytes, digest, data] = prepare();
      return measureCadScenarioCoverage(bytes, digest, data, {allowSynthetic: true});
    }
  };
}

test('a pinned sample excludes the synthetic fixture in production and rejects modified bytes', () => {
  const [bytes, digest, data] = fixture(2).prepare();
  assert.throws(() => measureCadScenarioCoverage(bytes, digest, data), /real CAD task sample/);
  const modified = Buffer.concat([bytes, Buffer.from('\n')]);
  assert.throws(() => measureCadScenarioCoverage(modified, digest, data, {allowSynthetic: true}), /SHA-256 mismatch/);
  assert.throws(() => measureCadScenarioCoverage(bytes, digest, {...data, manifest_sha256: 'f'.repeat(64)}, {allowSynthetic: true}),
    /different manifest/);
});

test('origin, identity and canonical input duplicates are rejected', () => {
  const byOrigin = fixture(2);
  byOrigin.manifest.cases[1].origin_id = byOrigin.manifest.cases[0].origin_id.toUpperCase();
  assert.throws(byOrigin.measure, /Duplicate case origin/);
  const byId = fixture(2);
  byId.manifest.cases[1].id = byId.manifest.cases[0].id;
  assert.throws(byId.measure, /Duplicate case ID/);
  const byInput = fixture(2);
  byInput.manifest.cases[1].prompt = 'Synthetic  task\t0';
  assert.throws(byInput.measure, /Duplicate case input/);
});

test('paired 100-case checkpoints separate pure success, fallback, partial and unknown', () => {
  const report = fixture().measure();
  const model = report.models[0];
  const [checkpoint] = model.checkpoints;
  assert.equal(report.sample_kind, 'synthetic_test_sample');
  assert.equal(checkpoint.status, 'measured');
  assert.equal(checkpoint.paired_records, 100);
  assert.equal(checkpoint.coverage.codemode.fraction, 0.8);
  assert.ok(checkpoint.coverage.codemode.wilson_95[0] < 0.8 && checkpoint.coverage.codemode.wilson_95[1] > 0.8);
  assert.equal(checkpoint.coverage.fallback.fraction, 0.1);
  assert.equal(checkpoint.coverage.stepwise.fraction, 1);
  assert.equal(checkpoint.codemode.counts.partial, 5);
  assert.equal(checkpoint.codemode.stages.native_execution_verified, 90);
  assert.equal(checkpoint.codemode.counts.outcome_unknown, 5);
  assert.deepEqual(checkpoint.paired_outcomes,
    {both_completed: 80, codemode_only: 0, stepwise_only: 20, neither_completed: 0});
  assert.equal(model.minimum_checkpoint_at_target, 12);
});

test('performance uses matched measurements from successful pure pairs only', () => {
  const data = fixture();
  const [code, step, secondCode, secondStep] = data.records;
  code.evidence.metrics = {time_to_save_s: 2, cad_native_mutation_s: 0.8, input_tokens: 100, output_tokens: 20};
  step.evidence.metrics = {time_to_save_s: 8, cad_native_mutation_s: 1.6, input_tokens: 200, output_tokens: 40};
  secondCode.evidence.metrics = {time_to_save_s: 6, input_tokens: null, output_tokens: 10};
  secondStep.evidence.metrics = {time_to_save_s: 10, input_tokens: 1000, output_tokens: 30};
  const fallback = data.records[160];
  fallback.evidence.metrics = {time_to_save_s: 1000, input_tokens: 1000, output_tokens: 1000};
  data.records[161].evidence.metrics = {time_to_save_s: 1000, input_tokens: 1000, output_tokens: 1000};
  const result = data.measure().models[0].checkpoints[0].paired_metrics;
  assert.deepEqual(result.time_to_save_s, {pairs: 2, codemode_sum: 8, stepwise_sum: 18,
    codemode_mean: 4, stepwise_mean: 9, stepwise_over_codemode: 2.25, reduction_fraction: 1 - 8 / 18});
  assert.equal(result.model_requests.pairs, 80);
  assert.equal(result.cad_native_mutation_s.pairs, 1);
  assert.equal(result.cad_native_mutation_s.stepwise_over_codemode, 2);
  assert.equal(result.total_tokens.pairs, 1);
  assert.equal(result.total_tokens.reduction_fraction, 0.5);
  assert.equal(result.input_tokens.pairs, 1);
  assert.equal(result.output_tokens.pairs, 2);
  assert.equal(result.provider_wall_s.reduction_fraction, null);
  code.evidence.metrics.input_tokens = -1;
  assert.throws(data.measure, /invalid metric input_tokens/);
});

test('small or unpaired samples suppress coverage and earlier unmeasured checkpoints leave the minimum unknown', () => {
  const [below] = fixture(99).measure().models[0].checkpoints;
  assert.equal(below.coverage, null);
  assert.deepEqual(below.blockers, ['sample_below_100']);
  const partial = fixture(100, [12, 18]);
  partial.records.shift();
  const model = partial.measure().models[0];
  assert.equal(model.checkpoints[0].coverage, null);
  assert.deepEqual(model.checkpoints[0].codemode.missing_case_ids, ['case-0']);
  assert.equal(model.lowest_measured_checkpoint_at_target, 18);
  assert.equal(model.minimum_checkpoint_at_target, null);
});

test('duplicate records, changed inputs and unchecked claimed successes fail validation', () => {
  const duplicate = fixture(1);
  const copy = structuredClone(duplicate.records[0]);
  copy.evidence.chat_transcript_sha256 = 'a'.repeat(64);
  duplicate.records.push(copy);
  assert.throws(duplicate.measure, /Duplicate run/);
  const transcript = fixture(1);
  transcript.records[1].evidence.chat_transcript_sha256 = transcript.records[0].evidence.chat_transcript_sha256;
  assert.throws(transcript.measure, /Duplicate chat transcript/);
  const changed = fixture(1);
  changed.records[1].case_input_sha256 = 'b'.repeat(64);
  assert.throws(changed.measure, /different case input/);
  changed.records[1].case_input_sha256 = changed.records[0].case_input_sha256;
  changed.records[1].configuration_sha256 = 'b'.repeat(64);
  assert.throws(changed.measure, /different model configuration/);
  const incomplete = fixture(1);
  incomplete.records[0].evidence.requirements = [];
  assert.throws(incomplete.measure, /missing requirement checks/);
  const fallback = fixture(1);
  fallback.records[0].evidence.stepwise_calls++;
  assert.throws(fallback.measure, /pure Codemode completion/);
  const unverifiedNative = fixture(1);
  unverifiedNative.records[0].outcome = 'partial';
  unverifiedNative.records[0].reason = 'Synthetic partial attempt';
  delete unverifiedNative.records[0].evidence.native_journal_sha256;
  assert.throws(unverifiedNative.measure, /native_journal_sha256/);
  const noModel = fixture(1);
  noModel.records[0].evidence.model_requests = 0;
  assert.throws(noModel.measure, /real model request count/);
  const unsaved = fixture(1);
  delete unsaved.records[0].evidence.reopened_verification_sha256;
  assert.throws(unsaved.measure, /reopened_verification_sha256/);
});

test('native mutation time uses final UUID records and remains unknown for unfinished work', () => {
  const instance_id = '8-123456';
  const first = '00000000-0000-4000-8000-000000000001';
  const second = '00000000-0000-4000-8000-000000000002';
  const initial = {operation_id: first, id: 'create_block', instance_id, status: 'running', time: '2026-12-03T01:00:00.1000000Z'};
  const finished = {...initial, status: 'succeeded', finished: '2026-12-03T01:00:00.3500000Z'};
  const other = {...initial, operation_id: second, id: 'save_document', time: '2026-12-03T01:00:03.0000000Z'};
  const saved = {...other, status: 'succeeded', finished: '2026-12-03T01:00:03.0500000Z'};
  const journal = (...rows) => Buffer.from(rows.map(row => JSON.stringify(row)).join('\n'));
  const ids = {instance_id, operation_ids: [first, second]};
  const complete = journal(initial, initial, finished, other, saved);
  const result = measureNativeMutations(complete, ids);
  assert.equal(result.cad_native_mutation_s, 0.3);
  assert.equal(result.native_journal_sha256, sha256(complete));
  assert.equal(measureNativeMutations(journal(initial, finished, other), ids).cad_native_mutation_s, null);
  assert.equal(measureNativeMutations(journal(initial, finished), ids).operations[1].status, 'missing');
  assert.throws(() => measureNativeMutations(journal(initial, finished, {...saved, instance_id: '9-123456'}), ids),
    /different CAD instance/);
  assert.throws(() => measureNativeMutations(journal(initial, finished, {...finished, finished: initial.time}), ids),
    /Conflicting native journal rows/);
  assert.throws(() => measureNativeMutations(complete, {...ids, operation_ids: [first, first]}), /Duplicate native/);
});
