import test from 'node:test';
import assert from 'node:assert/strict';
import {checkDimensionBoundsOverlaps} from '../mcp/dimension-bounds-overlaps.mjs';

const dimension = (object_id, bounds_mm, status = 'sheet_page') => ({
  object_id,
  sheet_bounds_candidate: {status, bounds_mm},
});

test('reports overlapping boxes once and identifies provisional projection coordinates', () => {
  const result = checkDimensionBoundsOverlaps([
    dimension('length', [0, 0, 10, 8]),
    dimension('diameter', [5, 2, 12, 5], 'candidate_unverified'),
    dimension('thickness', [1, 1, 3, 3]),
  ]);
  assert.equal(result.status, 'preliminary');
  assert.equal(result.checked_pair_count, 3);
  assert.equal(result.unassessed_pair_count, 0);
  assert.deepEqual(result.candidate_overlaps, [
    {object_ids: ['length', 'diameter'], bounds_sources: ['sheet_page', 'candidate_unverified'],
      overlap_bounds_mm: [5, 2, 10, 5]},
    {object_ids: ['length', 'thickness'], bounds_sources: ['sheet_page', 'sheet_page'],
      overlap_bounds_mm: [1, 1, 3, 3]},
  ]);
  assert.deepEqual(result.candidate_contacts, []);
  assert.deepEqual(result.unassessed_dimensions, []);
});

test('reports edge and corner contact while preserving positive-area overlaps and gaps', () => {
  for (const [bounds, contact] of [
    [[10, 1, 12, 7], [10, 1, 10, 7]],
    [[1, 10, 7, 12], [1, 10, 7, 10]],
    [[10, 10, 12, 12], [10, 10, 10, 10]],
    [[10.01, 3, 12, 7], null],
  ]) {
    const result = checkDimensionBoundsOverlaps([
      dimension('length', [0, 0, 10, 10]),
      dimension('diameter', bounds, 'candidate_unverified'),
    ]);
    assert.equal(result.checked_pair_count, 1);
    assert.deepEqual(result.candidate_overlaps, []);
    assert.deepEqual(result.candidate_contacts, contact ? [{
      object_ids: ['length', 'diameter'],
      bounds_sources: ['sheet_page', 'candidate_unverified'],
      contact_bounds_mm: contact,
    }] : []);
  }
});

test('unavailable and invalid sheet bounds stay unassessed even if other coordinates exist', () => {
  const result = checkDimensionBoundsOverlaps([
    dimension('length', [0, 0, 10, 10]),
    {...dimension('diameter', [0, 0, 10, 10], 'view_mapping_ambiguous'),
      bounds_in_page_mm: [0, 0, 10, 10]},
    dimension('radius', [0, 0, 10, Infinity], 'candidate_unverified'),
    dimension('depth', [0, 0, 0, 10]),
    dimension('width', [0, , 10, 10]),
    {object_id: 'angle'},
    dimension('  ', [0, 0, 10, 10]),
  ]);
  assert.equal(result.checked_pair_count, 0);
  assert.equal(result.unassessed_pair_count, 21);
  assert.deepEqual(result.candidate_overlaps, []);
  assert.deepEqual(result.candidate_contacts, []);
  assert.deepEqual(result.unassessed_dimensions, [
    {object_id: 'diameter', reason: 'view_mapping_ambiguous'},
    {object_id: 'radius', reason: 'bounds_invalid'},
    {object_id: 'depth', reason: 'bounds_invalid'},
    {object_id: 'width', reason: 'bounds_invalid'},
    {object_id: 'angle', reason: 'sheet_bounds_unavailable'},
    {dimension_index: 6, reason: 'object_id_unavailable'},
  ]);
});

test('a partial inventory counts unassessed pairs even when usable bounds have a gap', () => {
  const result = checkDimensionBoundsOverlaps([
    dimension('length', [0, 0, 10, 10]),
    dimension('diameter', [11, 11, 12, 12]),
    dimension('radius', null, 'page_unknown'),
  ]);
  assert.equal(result.checked_pair_count, 1);
  assert.equal(result.unassessed_pair_count, 2);
  assert.deepEqual(result.candidate_overlaps, []);
  assert.deepEqual(result.candidate_contacts, []);
  assert.deepEqual(result.unassessed_dimensions, [{object_id: 'radius', reason: 'page_unknown'}]);
});

test('an empty list is distinct from an unavailable dimension inventory', () => {
  assert.deepEqual(checkDimensionBoundsOverlaps(undefined),
    {status: 'unavailable', reason: 'dimensions_unavailable'});
  const result = checkDimensionBoundsOverlaps([]);
  assert.equal(result.checked_pair_count, 0);
  assert.equal(result.unassessed_pair_count, 0);
  assert.deepEqual(result.candidate_overlaps, []);
  assert.deepEqual(result.candidate_contacts, []);
  assert.deepEqual(result.unassessed_dimensions, []);
});
