import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectDimensionSpecifications} from '../mcp/dimension-specification.mjs';

const observation = {value_matches: true, association_preserved: true, source: 'owned test record', expected: 10.5, observed: 10.5, tolerance: 0, dimension_ref: 'stage-ref'};
const dimension = (id, overrides = {}) => ({id, kind: 'linear', classification: 'actual', document_id: 'doc', revision: 2,
  model_element_ref: 'element', view_ref: 'view', supports: ['face-A', 'face-B'], direction: [1, 0, 0],
  nominal: 10.5, unit: 'mm', source: 'drawing requirement 1', dimension_ref: 'dimension-' + id,
  contour_refs: ['edge-A', 'edge-B'], evidence: {initial: observation, rebuild: observation, reopen: observation}, ...overrides});

test('complete declarations remain unverified and missing stages remain explicit', () => {
  const result = inspectDimensionSpecifications([dimension('a'), dimension('b', {supports: ['face-C', 'face-D'], evidence: {initial: observation}})]);
  assert.equal(result.status, 'unverified'); assert.equal(result.cad_verified, false);
  assert.deepEqual(result.entries[0].unchecked_stages, []);
  assert.deepEqual(result.entries[1].unchecked_stages, ['rebuild', 'reopen']);
  assert.deepEqual(result.duplicate_candidates, []);
  const missingValues = inspectDimensionSpecifications([dimension('c', {evidence: {initial: {value_matches: true, association_preserved: true, source: 'claim'}}})]);
  assert.deepEqual(missingValues.entries[0].unchecked_stages, ['initial', 'rebuild', 'reopen']);
  const inconsistent = inspectDimensionSpecifications([dimension('d', {evidence: {initial: {...observation, observed: 11}}})]);
  assert.ok(inconsistent.entries[0].unchecked_stages.includes('initial'));
});

test('same span is a candidate across views and reversed supports, not inferred from equal numbers', () => {
  const result = inspectDimensionSpecifications([
    dimension('a'), dimension('b', {view_ref: 'other', supports: ['face-B', 'face-A'], direction: [-1, 0, 0], classification: 'reference'}),
    dimension('c', {supports: ['face-C', 'face-D']}), dimension('d', {revision: 3}),
  ]);
  assert.deepEqual(result.duplicate_candidates, [{indices: [0, 1], ids: ['a', 'b'], status: 'candidate'}]);
  assert.equal(result.duplicates_exhaustively_checked, false);
});

test('missing references, support pair, direction, source, classification and units are errors', () => {
  const result = inspectDimensionSpecifications([dimension('a', {supports: ['face-A', 'face-A'], direction: [0, 0, 0],
    classification: 'unknown', source: '', dimension_ref: '', model_element_ref: '', view_ref: '', unit: 'deg'})]);
  assert.equal(result.status, 'error');
  for (const code of ['missing_two_distinct_supports', 'missing_direction', 'missing_classification', 'missing_source',
    'missing_dimension_ref', 'missing_model_element_ref', 'missing_view_ref', 'invalid_unit']) assert.ok(result.entries[0].issues.includes(code), code);
});

test('extended declarations do not imply their geometry, grouping or text has been verified', () => {
  const specs = ['diameter', 'radius', 'angle', 'chamfer', 'thread', 'hole'].map(kind =>
    dimension(kind, {kind, unit: kind === 'angle' ? 'deg' : 'mm'}));
  const result = inspectDimensionSpecifications(specs);
  assert.equal(result.status, 'unverified'); assert.equal(result.duplicate_candidates.length, 0);
  assert.ok(result.entries.every(entry => entry.status === 'unverified'));
});
