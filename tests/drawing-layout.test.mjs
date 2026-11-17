import test from 'node:test';
import assert from 'node:assert/strict';
import {checkDrawingLayout, suggestDrawingLayout} from '../mcp/drawing-layout.mjs';

const sheet = [-20, -20, 80, 80];
const view = {id: 'front', bounds_mm: [0, 0, 10, 10]};
const layout = {sheet, views: [view]};

test('rejects sparse rectangles and preserves small clearances at large coordinates', () => {
  assert.throws(()=>checkDrawingLayout({...layout,sheet:[,0,10,10]}),/sheet:/);
  const base=1e16;
  const result=checkDrawingLayout({sheet:[base,0,base+100,100],clearance_mm:0.25,views:[{id:'edge',bounds_mm:[base,10,base+10,20]}]});
  assert.ok(result.issues.some(issue=>issue.code==='OUTSIDE_USABLE_SHEET'));
});

test('sheet, view and reserved rectangles each require four finite ordered coordinates', () => {
  for (const bounds of [null, [0, 0, 10], [0, 0, 10, 10, 10], [0, 0, '10', 10],
    [NaN, 0, 10, 10], [0, 0, Infinity, 10], [0, -Infinity, 10, 10],
    [10, 0, 10, 10], [0, 10, 10, 10], [10, 0, 1, 10], [0, 10, 10, 1]]) {
    assert.throws(() => checkDrawingLayout({...layout, sheet: bounds}), /^Error: sheet:/);
    assert.throws(() => checkDrawingLayout({...layout, views: [{...view, bounds_mm: bounds}]}),
      /^Error: views\.front:/);
    assert.throws(() => checkDrawingLayout({...layout, reserved: [{id: 'title', bounds_mm: bounds}]}),
      /^Error: reserved\.title:/);
  }
});

test('view and reserved zone IDs are unique across both collections', () => {
  for (const input of [
    {...layout, views: [view, view]},
    {...layout, reserved: [view]},
    {...layout, reserved: [{...view, id: ' '}]},
  ]) {
    assert.throws(() => checkDrawingLayout(input), /IDs must be nonempty and unique/);
  }
});

test('rectangle boundaries may reach any side of the usable sheet at exactly the requested clearance', () => {
  for (const clearance_mm of [0, 0.25, 5]) {
    const inset = [sheet[0] + clearance_mm, sheet[1] + clearance_mm,
      sheet[2] - clearance_mm, sheet[3] - clearance_mm];
    assert.deepEqual(checkDrawingLayout({...layout, clearance_mm,
      views: [{...view, bounds_mm: inset}]}).issues, []);

    for (const edge of [0, 1, 2, 3]) {
      const outside = [...inset];
      outside[edge] += edge < 2 ? -0.125 : 0.125;
      assert.deepEqual(checkDrawingLayout({...layout, clearance_mm,
        views: [{...view, bounds_mm: outside}]}).issues,
      [{code: 'OUTSIDE_USABLE_SHEET', view_id: 'front'}], `edge ${edge}, clearance ${clearance_mm}`);
    }
  }
});

function checkPairs(otherBounds, clearance_mm, conflict) {
  const pair = {id: 'end', bounds_mm: otherBounds};
  const zone = {id: 'title', bounds_mm: otherBounds};
  for (const views of [[view, pair], [pair, view]]) {
    const result = checkDrawingLayout({sheet, clearance_mm, views});
    assert.equal(result.has_conflicts, conflict);
    assert.deepEqual(result.issues, conflict
      ? [{code: 'VIEW_CONFLICT', view_ids: views.map(({id}) => id)}] : []);
  }

  const result = checkDrawingLayout({...layout, clearance_mm, reserved: [zone]});
  assert.equal(result.has_conflicts, conflict);
  assert.deepEqual(result.issues, conflict
    ? [{code: 'RESERVED_ZONE_CONFLICT', view_id: 'front', zone_id: 'title'}] : []);
}

test('edge and corner contact have zero intersection area while overlap and containment conflict', () => {
  checkPairs([10, 3, 20, 7], 0, false);
  checkPairs([3, 10, 7, 20], 0, false);
  checkPairs([10, 10, 20, 20], 0, false);
  checkPairs([9.875, 3, 20, 7], 0, true);
  checkPairs([2, 2, 3, 3], 0, true);
  checkPairs([0, 0, 10, 10], 0, true);
});

test('clearance is inclusive at equality and a sufficient gap on either axis separates a pair', () => {
  checkPairs([10, 3, 20, 7], 0.25, true);
  checkPairs([10, 10, 20, 20], 0.25, true);
  checkPairs([10.125, 3, 20, 7], 0.25, true);
  checkPairs([10.25, 3, 20, 7], 0.25, false);
  checkPairs([10.375, 3, 20, 7], 0.25, false);
  checkPairs([10.125, 10.125, 20, 20], 0.25, true);
  checkPairs([10.125, 10.25, 20, 20], 0.25, false);
});

test('clearance rejects negative, nonfinite and coercible inputs', () => {
  for (const clearance_mm of [-0.125, NaN, Infinity, -Infinity, null, '0.25']) {
    assert.throws(() => checkDrawingLayout({...layout, clearance_mm}), /finite and nonnegative/);
  }
});

test('translation and uniform rescaling preserve conflicts at representable distances', () => {
  const input = {
    sheet, clearance_mm: 0.25,
    views: [view, {id: 'end', bounds_mm: [10.125, 0, 20, 10]},
      {id: 'detail', bounds_mm: [-20, 20, -10, 30]}],
    reserved: [{id: 'title', bounds_mm: [1, -10, 4, -0.125]}],
  };
  const expected = [
    {code: 'RESERVED_ZONE_CONFLICT', view_id: 'front', zone_id: 'title'},
    {code: 'OUTSIDE_USABLE_SHEET', view_id: 'detail'},
    {code: 'VIEW_CONFLICT', view_ids: ['front', 'end']},
  ];
  for (const [scale, offset] of [[1, 0], [1, 2 ** 40], [1, -(2 ** 40)],
    [2 ** -500, 0], [2 ** 500, 0]]) {
    const transform = bounds => bounds.map(value => value * scale + offset);
    const transformItems = items => items.map(item => ({...item, bounds_mm: transform(item.bounds_mm)}));
    assert.deepEqual(checkDrawingLayout({sheet: transform(input.sheet),
      clearance_mm: input.clearance_mm * scale, views: transformItems(input.views),
      reserved: transformItems(input.reserved)}).issues, expected, `scale ${scale}, offset ${offset}`);
  }
});

test('suggested layouts meet preflight clearance at sheet and reserved edges', () => {
  const cases = [
    {sheet: [10, 10, 100, 100], clearance_mm: 0.2},
    {sheet: [0, 0, 100, 100], clearance_mm: 0.2,
      reserved: [{id: 'title', bounds_mm: [0, 0, 10, 100]}]},
    {sheet: [1e16, 0, 1e16 + 100, 100], clearance_mm: 0.25},
    {sheet: [0, 0, 100, 100], clearance_mm: 0.2,
      views: [{id: 'front', size_mm: [80, 10]}, {id: 'end', size_mm: [80, 10]}]},
  ];
  for (const {sheet, clearance_mm, reserved = [], views = [{id: 'front', size_mm: [10, 10]}]} of cases) {
    const {chosen} = suggestDrawingLayout({views, scales: [1], clearance_mm,
      formats: [{id: 'test', usable_bounds_mm: sheet, reserved}]});
    assert.ok(chosen);
    assert.deepEqual(checkDrawingLayout({sheet, views: chosen.views, reserved, clearance_mm}).issues, []);
  }
});

test('a larger view can be placed above or to the right of a smaller view', () => {
  const sheet = [0, 0, 100, 100];
  const clearance_mm = 5;
  const views = [{id: 'large', size_mm: [60, 30], anchor_mm: [35, 0]},
    {id: 'small', size_mm: [20, 20], anchor_mm: [15, 0]}];
  for (const [position, axis] of [['above', 1], ['right', 0]]) {
    const {chosen} = suggestDrawingLayout({views, scales: [1], clearance_mm,
      formats: [{id: 'test', usable_bounds_mm: sheet}],
      relations: [{view_id: 'large', relative_to: 'small', position}]});
    assert.ok(chosen, position);
    const [large, small] = chosen.views;
    assert.ok(large.bounds_mm[axis] - small.bounds_mm[axis + 2] >= clearance_mm);
    assert.equal(large.anchor_mm[1 - axis], small.anchor_mm[1 - axis]);
    assert.deepEqual(checkDrawingLayout({sheet, views: chosen.views, clearance_mm}).issues, []);
  }
});

test('projection anchor candidates include the bounds of every view in an alignment chain', () => {
  const sheet = [0, 0, 125, 40];
  const views = [[50, 20, 0], [40, 12, 0], [30, 10, 7], [5, 33, 0]]
    .map(([width, height, anchorY], index) => ({
      id: String(index), size_mm: [width, height], anchor_mm: [0, anchorY],
    }));
  const relations = views.slice(1).map(({id}, index) => ({
    view_id: id, relative_to: views[index].id, position: 'right',
  }));
  const {chosen} = suggestDrawingLayout({views, relations, clearance_mm: 0, scales: [1],
    formats: [{id: 'test', usable_bounds_mm: sheet}]});
  assert.ok(chosen);
  assert.deepEqual(chosen.views.map(({anchor_mm}) => anchor_mm[1]), [7, 7, 7, 7]);
  assert.deepEqual(checkDrawingLayout({sheet, views: chosen.views}).issues, []);
});

test('layout search rejects sparse input arrays', () => {
  const view = {id: 'front', size_mm: [10, 10], anchor_mm: [0, 0]};
  const input = {views: [view], scales: [1], formats: [{id: 'test', usable_bounds_mm: [0, 0, 100, 100]}]};
  assert.throws(() => suggestDrawingLayout({...input, scales: Array(1)}), /Invalid layout inputs/);
  assert.throws(() => suggestDrawingLayout({...input, views: Array(1)}), /Views require/);
  assert.throws(() => suggestDrawingLayout({...input, views: [{...view, size_mm: [10, ,]}]}), /positive sizes/);
  assert.throws(() => suggestDrawingLayout({...input, views: [{...view, anchor_mm: [, 0]}]}), /Anchor/);
  assert.throws(() => suggestDrawingLayout({...input, formats: Array(1)}), /Format IDs/);
  assert.throws(() => suggestDrawingLayout({...input, relations: Array(1)}), /Invalid view relations/);
});

test('a truncated search reports the number of candidates actually examined', () => {
  const views = Array.from({length: 8}, (_, index) => ({id: String(index), size_mm: [45, 45]}));
  const {chosen, results} = suggestDrawingLayout({views, clearance_mm: 0, scales: [1],
    formats: [{id: 'test', usable_bounds_mm: [0, 0, 135, 90]}]});
  assert.equal(chosen, null);
  assert.deepEqual(results[0].attempts, [{scale: 1, examined: 20000, truncated: true}]);
});
