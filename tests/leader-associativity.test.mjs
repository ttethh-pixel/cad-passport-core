import assert from 'node:assert/strict';
import test from 'node:test';
import { createLeaderSettings, inspectDrawing } from '../scripts/probe-leader-associativity.mjs';
import { getArrowTipCrop } from '../scripts/probe-leader-arrow-types.mjs';

const page = 'Проекция_1';
const sheet = 'ПС 28.00.009 — Торцевой вид и разрез';
const basis = [[300, 180], [301, 180], [300, 181]];

function drawingEvidence({bound, arrow, shelf}) {
  return {
    views: [{role: 'end_view', native_type: 'SimpleDrawingProjection', source_page: page,
      contours: [{geometry_type: 'Circle', service: false, bounds: [-bound, -bound, bound, bound]}]}],
    drawing_views: [{page: sheet, shown_page: page, visible: true, clipping: false, mapped_basis: basis}],
    leaders: [{text: 'Контрольный контур', page, visible: true, linked_outline_count: 1,
      arrow_point: arrow, leader_point: shelf}],
  };
}

// Native observations from journal leader-associativity-bbcf1bfb-b0c2-4c25-9006-2cb8beb82d29.
// The original run failed because it treated the shelf offset as an absolute position.
const original = {
  bound: 19.25,
  arrow: [10.897952290669874, 15.563888841490844],
  shelf: [44.89795229066988, 45.563888841490844],
};
const rebuilt = {
  bound: 24.25,
  arrow: [13.765834472425105, 19.659649062935802],
  shelf: [47.765834472425105, 49.6596490629358],
};

test('the recorded shelf follows the arrow after diameter change and after reopening', () => {
  const before = inspectDrawing(drawingEvidence(original), 38);
  const after = inspectDrawing(drawingEvidence(rebuilt), 48, before);
  const afterReopen = inspectDrawing(drawingEvidence(rebuilt), 48, after);
  for (const evidence of [before, after, afterReopen]) {
    assert.deepEqual(Object.entries(evidence.checks).filter(([, passed]) => !passed), []);
    assert.deepEqual(evidence.shelf_offset_from_arrow_mm.map(Math.round), [34, 30]);
  }
  assert.ok(Math.abs(after.arrow_radial_displacement_mm - 5) < 0.001);
  assert.ok(Math.hypot(...after.shelf_displacement_mm) > 4.999);
  assert.deepEqual(afterReopen.shelf_displacement_mm, [0, 0]);
});

test('a shelf that stays at its old sheet position fails after the arrow moves', () => {
  const before = inspectDrawing(drawingEvidence(original), 38);
  const after = inspectDrawing(drawingEvidence({...rebuilt, shelf: original.shelf}), 48, before);
  assert.equal(after.checks.arrow_on_circle, true);
  assert.equal(after.checks.shelf_offset_from_arrow, false);
  assert.equal(after.checks.shelf_follows_arrow, false);
});

test('an optional arrow size adds one numeric parameter to end_leader', () => {
  const defaults = createLeaderSettings(undefined);
  assert.equal(Object.hasOwn(defaults, 'arrow_own_size'), false);
  assert.deepEqual(createLeaderSettings('3.25'), {...defaults, arrow_own_size: 3.25});
  for (const value of ['', ' ', '0', '-1', 'Infinity', 'NaN', '3 mm']) {
    assert.throws(() => createLeaderSettings(value), /TFLEX_TEST_LEADER_ARROW_OWN_SIZE must be a finite positive value/);
  }
});

test('a configured arrow size is checked against its own native value at each stage', () => {
  const size = createLeaderSettings('3.25').arrow_own_size;
  const originalDrawing = drawingEvidence(original);
  assert.equal(Object.hasOwn(inspectDrawing(originalDrawing, 38).checks, 'arrow_own_size'), false);

  Object.assign(originalDrawing.leaders[0], {arrow_own_size: size, arrow_size: 5, arrow_type: -1});
  const before = inspectDrawing(originalDrawing, 38, undefined, size);
  assert.equal(before.checks.arrow_own_size, true);

  const rebuiltDrawing = drawingEvidence(rebuilt);
  Object.assign(rebuiltDrawing.leaders[0], {arrow_own_size: size, arrow_size: 7, arrow_type: 4});
  const after = inspectDrawing(rebuiltDrawing, 48, before, size);
  assert.equal(after.checks.arrow_own_size, true);

  for (const storedSize of ['unknown', '3.25', 0, 4, undefined]) {
    const reopenedDrawing = drawingEvidence(rebuilt);
    Object.assign(reopenedDrawing.leaders[0], {arrow_own_size: storedSize, arrow_size: size});
    const afterReopen = inspectDrawing(reopenedDrawing, 48, after, size);
    assert.equal(afterReopen.checks.arrow_own_size, false);
  }
});

test('an explicitly selected arrow type requires the matching numeric native value', () => {
  const evidence = drawingEvidence(original);
  assert.equal(Object.hasOwn(inspectDrawing(evidence, 38).checks, 'arrow_type'), false);
  for (const value of [-1, 0, 3]) {
    evidence.leaders[0].arrow_type = value;
    assert.equal(inspectDrawing(evidence, 38, undefined, undefined, value).checks.arrow_type, true);
  }
  for (const value of [-1, 0, '3', 'unknown', undefined]) {
    evidence.leaders[0].arrow_type = value;
    assert.equal(inspectDrawing(evidence, 38, undefined, undefined, 3).checks.arrow_type, false);
  }
});

test('the A3 PDF crop is centered at the reported arrow tip in page coordinates', () => {
  const pdfInfo = 'Pages:           1\r\nPage rot:        0\r\nMediaBox:            0.00     0.00  1190.55   841.89\r\n';
  const point = [313.765834472425, 199.659649062936];
  assert.deepEqual(getArrowTipCrop(pdfInfo, point), {x: 7175, y: 2063, size: 473});
  assert.throws(() => getArrowTipCrop(pdfInfo.replace('0\r\nMediaBox', '90\r\nMediaBox'), point), /unrotated/);
  assert.throws(() => getArrowTipCrop(pdfInfo.replace('1190.55', '600.00'), point), /landscape A3/);
  assert.throws(() => getArrowTipCrop(pdfInfo, [419, 199]), /room for a 20 mm crop/);
});
