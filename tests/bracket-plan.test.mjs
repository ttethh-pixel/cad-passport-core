import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {bracketDimensionKeys, planBracket} from '../mcp/bracket-plan.mjs';
import {validateOperation} from '../mcp/catalog.mjs';

const {dimensions} = JSON.parse(readFileSync(new URL('../docs/DRAWING-BRACKET-PLAN.json', import.meta.url)));

test('canonical bracket reproduces the proven 29 steps and bounds', () => {
  assert.deepEqual([...bracketDimensionKeys].sort(), Object.keys(dimensions).sort());
  const {steps, min_mm, max_mm, size_mm} = planBracket(dimensions);
  assert.equal(steps.length, 29);
  assert.equal(createHash('sha256').update(JSON.stringify(steps)).digest('hex'),
    '47b7fbbef042c8503b8b9571b3e65c2190b2b0c984c06aafa315e41c51422249');
  assert.deepEqual(min_mm, [-21, -44, 0]);
  assert.deepEqual(max_mm, [96, 44, 80]);
  assert.deepEqual(size_mm, [117, 88, 80]);

  const keyToRef = new Map();
  for (const {key, id, args} of steps) {
    assert.equal(key, args.name);
    assert.ok(!keyToRef.has(key));
    const resolved = Object.fromEntries(Object.entries(args).map(([arg, value]) => {
      if (value?.$step) {
        assert.ok(keyToRef.has(value.$step), value.$step);
        return [arg, keyToRef.get(value.$step)];
      }
      return [arg, value];
    }));
    validateOperation(id, resolved);
    keyToRef.set(key, {
      document_id: 'test', revision: 1,
      kind: id === 'create_polygon_profile' ? 'profile' : 'operation',
      id: keyToRef.size + 1
    });
  }
});

test('changed dimensions drive every section of the plan', () => {
  const d = {
    axis_distance: 85, overall_height: 92, lower_arm_height: 34, left_outer_radius: 24,
    arm_width: 40, left_bore_diameter: 30, left_bore_depth: 28, stem_diameter: 46,
    stem_through_bore: 24, counterbore_diameter: 34, counterbore_depth: 26,
    flange_center_diameter: 58, flange_thickness: 20, mounting_hole_distance: 76,
    mounting_hole_diameter: 12, flange_ear_radius: 11, channel_width: 18, channel_height: 17,
    channel_floor_height: 9
  };
  const {steps, min_mm, max_mm, size_mm} = planBracket(d);
  assert.deepEqual(steps.map(step => step.key), planBracket(dimensions).steps.map(step => step.key));
  assert.deepEqual(min_mm, [-24, -49, 0]);
  assert.deepEqual(max_mm, [114, 49, 92]);
  assert.deepEqual(size_mm, [138, 98, 92]);
  const args = key => steps.find(step => step.key === key).args;
  assert.deepEqual(args('left_boss'), {
    name: 'left_boss', diameter_mm: 48, height_mm: 34, center_mm: [0, 0, 17], axis: 'Z'
  });
  assert.deepEqual(args('arm_blank'), {
    name: 'arm_blank', x_mm: 85, y_mm: 40, z_mm: 34, center_mm: [42.5, 0, 17]
  });
  assert.deepEqual(args('stem'), {name: 'stem', diameter_mm: 46, height_mm: 72, center_mm: [85, 0, 36], axis: 'Z'});
  assert.deepEqual(args('flange'), {name: 'flange', diameter_mm: 58, height_mm: 20, center_mm: [85, 0, 82], axis: 'Z'});
  assert.deepEqual(args('flange_tangent_plus'), {
    name: 'flange_tangent_plus', profile_ref: {$step: 'flange_profile_plus'}, start_mm: 72, depth_mm: 20
  });
  assert.deepEqual(args('left_bore'), {
    name: 'left_bore', diameter_mm: 30, height_mm: 28, center_mm: [0, 0, 20], axis: 'Z'
  });
  assert.deepEqual(args('through_bore'), {
    name: 'through_bore', diameter_mm: 24, height_mm: 94, center_mm: [85, 0, 46], axis: 'Z'
  });
  assert.deepEqual(args('counterbore'), {
    name: 'counterbore', diameter_mm: 34, height_mm: 26, center_mm: [85, 0, 79], axis: 'Z'
  });
  assert.deepEqual(args('channel'), {name: 'channel', x_mm: 85, y_mm: 18, z_mm: 17, center_mm: [42.5, 0, 17.5]});
  assert.deepEqual(args('mount_plus'), {
    name: 'mount_plus', diameter_mm: 12, height_mm: 22, center_mm: [85, 38, 82], axis: 'Z'
  });
  assert.deepEqual(args('mount_minus').center_mm, [85, -38, 82]);
  assert.deepEqual(args('bracket').expected, {body_count: 1, size_mm, tolerance_mm: 0.01});

  const plus = args('flange_profile_plus').points_mm;
  const minus = args('flange_profile_minus').points_mm;
  assert.deepEqual(plus, minus.map(([u, v]) => [u, -v]).reverse());
  const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10);
  for (const [earPoint, flangePoint] of [[plus[0], plus[3]], [plus[1], plus[2]]]) {
    const earRadius = [earPoint[0] + 85, earPoint[1] + 38];
    const flangeRadius = [flangePoint[0] + 85, flangePoint[1]];
    const tangent = earPoint.map((value, axis) => value - flangePoint[axis]);
    near(Math.hypot(...earRadius), 11);
    near(Math.hypot(...flangeRadius), 29);
    near(earRadius[0] * tangent[0] + earRadius[1] * tangent[1], 0);
    near(flangeRadius[0] * tangent[0] + flangeRadius[1] * tangent[1], 0);
  }
});

test('bracket rejects dimensions that change the proven operation topology', () => {
  const cases = [
    [{arm_width: 0}, /arm_width.*positive/],
    [{axis_distance: Infinity}, /axis_distance.*finite/],
    [{mounting_hole_diameter: '10'}, /mounting_hole_diameter.*positive/],
    [{arm_width: 43}, /arm.*overhanging/],
    [{axis_distance: 42}, /distinct rounded ends/],
    [{overall_height: 48}, /exposed.*stem/],
    [{flange_center_diameter: 42}, /narrower stem/],
    [{left_bore_diameter: 42}, /blind bore/],
    [{left_bore_depth: 30}, /blind bore/],
    [{stem_through_bore: 32}, /stepped bore/],
    [{counterbore_diameter: 42}, /stepped bore/],
    [{counterbore_depth: 18}, /shoulder in the exposed stem/],
    [{counterbore_depth: 50}, /shoulder in the exposed stem/],
    [{channel_width: 22}, /channel.*both bores/],
    [{arm_width: 16}, /channel.*inside the arm/],
    [{channel_floor_height: 5}, /channel.*both bores/],
    [{channel_height: 23}, /channel.*inside the arm/],
    [{mounting_hole_distance: 72}, /partially overlap/],
    [{flange_ear_radius: 26}, /partially overlap/],
    [{mounting_hole_distance: 32}, /partially overlap/],
    [{mounting_hole_distance: 52}, /clear the stem/],
    [{mounting_hole_diameter: 20}, /inside the ears/],
    [{axis_distance: Number.MAX_VALUE}, /numeric range/]
  ];
  for (const [overrides, message] of cases) {
    assert.throws(() => planBracket({...dimensions, ...overrides}), message, JSON.stringify(overrides));
  }
  const missing = {...dimensions};
  delete missing.axis_distance;
  assert.throws(() => planBracket(missing), /axis_distance/);
  assert.throws(() => planBracket(), /dimensions must be an object/);
});
