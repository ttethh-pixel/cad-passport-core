import assert from 'node:assert/strict';
import {test} from 'node:test';
import {validateOperation} from '../mcp/catalog.mjs';
import {planRoundEndedPrism} from '../mcp/round-ended-prism.mjs';

const equalEnds = {
  centers_mm: [[2, -3], [12, -3]],
  radii_mm: [2, 2],
  axial_start_mm: -4,
  axial_end_mm: 2
};

function near(actual, expected, tolerance = 1e-10) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
}

test('equal-radius ends produce exact capsule primitives and acceptance dimensions', () => {
  const result = planRoundEndedPrism(equalEnds);

  assert.deepEqual(result.cylinder_args, [
    {diameter_mm: 4, height_mm: 6, center_mm: [2, -3, -1], axis: 'Z'},
    {diameter_mm: 4, height_mm: 6, center_mm: [12, -3, -1], axis: 'Z'}
  ]);
  assert.deepEqual(result.tangent_points_mm, [[2, -5], [12, -5], [12, -1], [2, -1]]);
  assert.deepEqual(result.polygon_args, {plane: 'Top', points_mm: [[-2, 5], [-12, 5], [-12, 1], [-2, 1]]});
  assert.deepEqual(result.extrude_args, {depth_mm: 6, start_mm: -4});
  assert.deepEqual(result.expected.min_mm, [0, -5, -4]);
  assert.deepEqual(result.expected.max_mm, [14, -1, 2]);
  assert.deepEqual(result.expected.size_mm, [14, 4, 6]);
  near(result.expected.area_mm2, 40 + 4 * Math.PI);
  near(result.expected.volume_mm3, 6 * (40 + 4 * Math.PI));

  for (const args of result.cylinder_args) validateOperation('create_cylinder', args);
  validateOperation('create_polygon_profile', result.polygon_args);
  validateOperation('extrude', {
    ...result.extrude_args, profile_ref: {document_id: 'fixture', revision: 1, kind: 'profile', id: 1}
  });
});

test('rotated unequal radii give two common external tangents and exact hull area', () => {
  const centers_mm = [[-2, 3], [4, 11]];
  const radii_mm = [7, 2];
  const input = {centers_mm, radii_mm, axial_start_mm: 2, axial_end_mm: 5};
  const result = planRoundEndedPrism(input);
  const points = result.tangent_points_mm;

  // Each straight side is perpendicular to both radial vectors and has length sqrt(10² - 5²).
  for (const [first, second] of [[points[0], points[1]], [points[3], points[2]]]) {
    const tangent = second.map((coordinate, axis) => coordinate - first[axis]);
    near(Math.hypot(...tangent), Math.sqrt(75));
    for (const [index, point] of [first, second].entries()) {
      const radius = point.map((coordinate, axis) => coordinate - centers_mm[index][axis]);
      near(Math.hypot(...radius), radii_mm[index]);
      near(radius[0] * tangent[0] + radius[1] * tangent[1], 0);
    }
  }
  // Independently add the chord trapezoid and the 240° and 120° circular caps.
  const longChord = 7 * Math.sqrt(3);
  const shortChord = 2 * Math.sqrt(3);
  const webArea = (longChord + shortChord) / 2 * 7.5;
  const firstCap = 49 / 2 * (4 * Math.PI / 3 + Math.sqrt(3) / 2);
  const secondCap = 4 / 2 * (2 * Math.PI / 3 - Math.sqrt(3) / 2);
  near(result.expected.area_mm2, webArea + firstCap + secondCap);
  near(result.expected.volume_mm3, 3 * (webArea + firstCap + secondCap));
  assert.deepEqual(result.expected.min_mm, [-9, -4, 2]);
  assert.deepEqual(result.expected.max_mm, [6, 13, 5]);

  const reversed = planRoundEndedPrism({
    ...input, centers_mm: [...centers_mm].reverse(), radii_mm: [...radii_mm].reverse()
  });
  near(reversed.expected.area_mm2, result.expected.area_mm2);
  assert.deepEqual(reversed.expected.min_mm, result.expected.min_mm);
  assert.deepEqual(reversed.expected.max_mm, result.expected.max_mm);
});

test('partially overlapping disks are allowed', () => {
  const result = planRoundEndedPrism({...equalEnds, centers_mm: [[0, 0], [3, 0]]});
  near(result.expected.area_mm2, 12 + 4 * Math.PI);
});

test('rejects coincident centers, containment and both tangencies', () => {
  for (const [distance, radii_mm, message] of [
    [0, [2, 2], /distinct centers/],
    [2, [5, 1], /nested/],
    [4, [5, 1], /internally tangent/],
    [6, [5, 1], /Externally tangent/]
  ]) {
    assert.throws(() => planRoundEndedPrism({
      ...equalEnds, centers_mm: [[0, 0], [distance, 0]], radii_mm
    }), message);
  }
});

test('rejects invalid inputs and overflowing derived metrics', () => {
  for (const [override, message] of [
    [{centers_mm: [[0, NaN], [10, 0]]}, /finite/],
    [{radii_mm: [-1, 2]}, /positive/],
    [{radii_mm: [2, Infinity]}, /finite/],
    [{axial_end_mm: -4}, /greater/],
    [{axial_start_mm: 3, axial_end_mm: 2}, /greater/],
    [{axial_end_mm: Number.MAX_VALUE}, /numeric range/]
  ]) {
    assert.throws(() => planRoundEndedPrism({...equalEnds, ...override}), message);
  }
});
