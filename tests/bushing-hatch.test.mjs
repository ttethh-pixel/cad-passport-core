import assert from 'node:assert/strict';
import test from 'node:test';
import {checkBushingHatch} from '../scripts/bushing-hatch-oracle.mjs';

const mismatch = {code: 'HATCH_GEOMETRY_MISMATCH'};
const unavailable = {code: 'HATCH_GEOMETRY_UNAVAILABLE'};

function contour(vertices) {
  return vertices.map((point, index) => ({type: 'Line', line: [...point, ...vertices[(index + 1) % vertices.length]]}));
}

function rectangle(bottom, top) {
  return contour([[-10, bottom], [10, bottom], [10, top], [-10, top]]);
}

function hatch(diameter) {
  const radius = diameter / 2;
  return {status: 'candidate_unverified', areas: [[rectangle(-20, -radius), rectangle(radius, 20)]]};
}

test('measures the two native material loops before and after the bore resize', () => {
  for (const [diameter, wallArea] of [[20, 200], [24, 160]]) {
    const radius = diameter / 2;
    assert.deepEqual(checkBushingHatch(hatch(diameter), diameter), {
      area_count: 1,
      contour_count: 2,
      total_area_mm2: 2 * wallArea,
      contours: [[-10, -20, 10, -radius], [-10, radius, 10, 20]].map(bounds_mm => ({
        bounds_mm, area_mm2: wallArea, segment_count: 4,
      })),
    });
  }
});

test('permits either cyclic direction and start, reversed line endpoints, and distinct area containers', () => {
  const evidence = hatch(24);
  const [lower, upper] = evidence.areas[0];
  const clockwise = [upper[1], upper[0], upper[3], upper[2]];
  const [x1, y1, x2, y2] = clockwise[2].line;
  clockwise[2].line = [x2, y2, x1, y1];
  evidence.areas = [[clockwise], [lower]];

  assert.equal(checkBushingHatch(evidence, 24).area_count, 2);
  assert.equal(checkBushingHatch(evidence, 24).total_area_mm2, 320);
});

test('rejects stale Ø20 contours when the requested bore is Ø24', () => {
  assert.throws(() => checkBushingHatch(hatch(20), 24), mismatch);
});

test('requires two individually placed material loops', () => {
  const duplicate = hatch(20);
  duplicate.areas[0][1] = duplicate.areas[0][0];
  const threeLoops = hatch(20);
  threeLoops.areas[0].push(rectangle(-1, 1));
  const oneLoop = hatch(20);
  oneLoop.areas[0].pop();
  for (const evidence of [duplicate, threeLoops, oneLoop]) {
    assert.throws(() => checkBushingHatch(evidence, 20), mismatch);
  }
});

test('requires four distinct rectangle edges with neighboring endpoints within tolerance', () => {
  const repeated = hatch(20);
  repeated.areas[0][0][1] = repeated.areas[0][0][0];
  const crossed = hatch(20);
  crossed.areas[0][0] = contour([[-10, -20], [10, -10], [10, -20], [-10, -10]]);
  const scrambled = hatch(20);
  const [a, b, c, d] = scrambled.areas[0][0];
  scrambled.areas[0][0] = [a, c, b, d];
  const open = hatch(20);
  open.areas[0][0][0].line[2] += 0.0009;
  open.areas[0][0][1].line[0] -= 0.0009;
  const missing = hatch(20);
  missing.areas[0][0].pop();

  for (const evidence of [repeated, crossed, scrambled, open, missing]) {
    assert.throws(() => checkBushingHatch(evidence, 20), mismatch);
  }
});

test('accepts endpoints within 0.001 mm and rejects larger deviations', () => {
  const evidence = hatch(20);
  const edge = evidence.areas[0][0][0];
  edge.line[2] += 0.001;
  assert.ok(Number.isFinite(checkBushingHatch(evidence, 20).total_area_mm2));

  edge.line[2] += 0.0001;
  assert.throws(() => checkBushingHatch(evidence, 20), mismatch);
});

test('rejects missing, non-line, or nonfinite geometry and unsupported scale or bore', () => {
  for (const evidence of [null, {status: 'unavailable'}, {...hatch(20), areas: [[]]}]) {
    assert.throws(() => checkBushingHatch(evidence, 20), unavailable);
  }
  for (const value of [NaN, Infinity, undefined, null, '10']) {
    const evidence = hatch(20);
    evidence.areas[0][0][0].line[0] = value;
    assert.throws(() => checkBushingHatch(evidence, 20), unavailable);
  }
  const sparse = hatch(20);
  delete sparse.areas[0][0][0].line[0];
  assert.throws(() => checkBushingHatch(sparse, 20), unavailable);

  const curved = hatch(20);
  curved.areas[0][0][0].type = 'Arc';
  assert.throws(() => checkBushingHatch(curved, 20), unavailable);
  assert.throws(() => checkBushingHatch(hatch(20), 20, 2), unavailable);
  assert.throws(() => checkBushingHatch(hatch(20), 22), unavailable);
});
