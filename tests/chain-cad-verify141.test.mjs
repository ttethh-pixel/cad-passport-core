import assert from 'node:assert/strict';
import {test} from 'node:test';
import {verifyChainCad141} from '../mcp/vision/chain-cad-verify141.mjs';

function fixture() {
  const stations = ['left', 'shoulder1', 'shoulder2', 'right'].map((id, index) => ({
    id, ref: `cad-node-${index}`
  }));
  const dimensions = [
    {label_id: 'overall', from_id: 'left', to_id: 'right', value_mm: 920},
    {label_id: 'part1', from_id: 'left', to_id: 'shoulder1', value_mm: 595},
    {label_id: 'part2', from_id: 'shoulder1', to_id: 'shoulder2', value_mm: 45},
    {label_id: 'part3', from_id: 'shoulder2', to_id: 'right', value_mm: 280}
  ].map((dimension, index) => ({...dimension, ref: `cad-dim-${index}`}));
  const expected = {document_id: 'contract-test', stations, dimensions};
  const reopened = {
    document_id: expected.document_id,
    reopened: true,
    stations: stations.map((station, index) => ({...station, point_mm: [[0, 595, 640, 920][index], 0, 0]})),
    dimensions: dimensions.map(dimension => {
      const [from_ref,to_ref] = [dimension.from_id,dimension.to_id].map(id => stations.find(row => row.id === id).ref);
      return {...dimension, from_ref, to_ref, support_refs: [from_ref,to_ref]};
    })
  };
  return {expected, reopened};
}

function blocked(result) {
  assert.equal(result.status, 'CHECK_CAD_CHAIN');
  assert.equal(result.ready_for_construction, false);
}

test('measures all four reopened distances from native 3D points', () => {
  const {expected, reopened} = fixture();
  const result = verifyChainCad141(expected, reopened);
  assert.equal(result.status, 'CAD_CHAIN_FOR_REVIEW');
  assert.equal(result.ready_for_construction, false);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.measurements.map(m => m.measured_mm), [920, 595, 45, 280]);
  assert.ok(result.measurements.every(m => m.matches));
});

test('missing shared station names the two affected dimensions', () => {
  const {expected, reopened} = fixture();
  reopened.stations.splice(1, 1);
  const result = verifyChainCad141(expected, reopened);
  blocked(result);
  assert.deepEqual(result.issues, [{code: 'MISSING_STATION', station_id: 'shoulder1', labels: ['part1', 'part2']}]);
});

test('a wrong CAD association is rejected even with expected station coordinates', () => {
  const {expected, reopened} = fixture();
  reopened.dimensions[2].from_id = 'left';
  const result = verifyChainCad141(expected, reopened);
  blocked(result);
  assert.deepEqual(result.issues, [{code: 'WRONG_CAD_DIMENSION_BASIS', label_id: 'part2',
    station_ids: ['shoulder1', 'shoulder2'], observed_station_ids: ['left', 'shoulder2']}]);
});

test('a shifted shared station changes two parts despite equal total length', () => {
  const {expected, reopened} = fixture();
  reopened.stations[1].point_mm[0] += 5;
  reopened.dimensions[1].value_mm = 600;
  reopened.dimensions[2].value_mm = 40;
  const result = verifyChainCad141(expected, reopened);
  blocked(result);
  assert.deepEqual(result.measurements.map(m => [m.label_id, m.measured_mm, m.matches]), [
    ['overall', 920, true], ['part1', 600, false], ['part2', 40, false], ['part3', 280, true]
  ]);
  assert.deepEqual(result.issues.map(x => x.label_id), ['part1', 'part2']);
});

test('duplicate station descriptors and repeated native node refs are blocked', () => {
  const {expected, reopened} = fixture();
  const [left] = reopened.stations;
  reopened.stations.push({...left});
  let result = verifyChainCad141(expected, reopened);
  blocked(result);
  assert.ok(result.issues.some(x => x.code === 'DUPLICATE_STATION' && x.station_id === left.id));
  reopened.stations.pop();
  reopened.stations.push({...left, id: 'foreign'});
  result = verifyChainCad141(expected, reopened);
  blocked(result);
  assert.ok(result.issues.some(x => x.code === 'DUPLICATE_STATION_REFERENCE' && x.station_id === left.id));
});

test('foreign native node references, non-finite coordinates and an unproven reopen are blocked', () => {
  const {expected, reopened} = fixture();
  reopened.stations[0].ref = 'foreign-ref';
  reopened.stations[1].point_mm[0] = Infinity;
  reopened.stations[2].point_mm[0] = '640';
  const result = verifyChainCad141(expected, reopened);
  blocked(result);
  assert.deepEqual(result.issues.map(x => x.code), [
    'WRONG_STATION_REFERENCE', 'INVALID_STATION_COORDINATES', 'INVALID_STATION_COORDINATES'
  ]);
  blocked(verifyChainCad141(expected, {...reopened, reopened: false}));
  blocked(verifyChainCad141(expected, {...reopened, document_id: 'foreign'}));
});

test('checks 3D distance, including transverse offsets, with unrounded tolerance', () => {
  const {expected, reopened} = fixture();
  reopened.stations[1].point_mm = [595.0009, 0, 0];
  assert.equal(verifyChainCad141(expected, reopened).status, 'CAD_CHAIN_FOR_REVIEW');
  reopened.stations[1].point_mm = [595.0011, 0, 0];
  blocked(verifyChainCad141(expected, reopened));
  reopened.stations[1].point_mm = [595, 0, 1];
  const result = verifyChainCad141(expected, reopened);
  blocked(result);
  assert.equal(result.measurements.find(x => x.label_id === 'part2').measured_mm, Math.hypot(45, 1));
});

test('requires the raw native dimension value and both native support IDs', () => {
  const {expected, reopened} = fixture();
  reopened.dimensions[1].value_mm = 600;
  delete reopened.dimensions[2].from_ref;
  const result = verifyChainCad141(expected, reopened);
  blocked(result);
  assert.deepEqual(result.issues.map(x => [x.code,x.label_id]), [
    ['CAD_NATIVE_VALUE_MISMATCH','part1'], ['WRONG_CAD_DIMENSION_BASIS','part2']
  ]);
});
