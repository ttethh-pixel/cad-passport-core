import test from 'node:test';
import assert from 'node:assert/strict';
import {planDrawingViews} from '../mcp/drawing-view-plan.mjs';

test('five simple part classes have a reasoned proposal, not a CAD verification', () => {
  for (const part_class of ['cylinder','shaft','bushing','plate_with_hole','stepped_part']) {
    const result = planDrawingViews({part_class, axis:'Z'});
    assert.equal(result.status, 'proposal');
    assert.equal(result.views[0].role, 'main');
    assert.ok(result.views.every(view => view.purpose && view.direction.length === 3));
    assert.match(result.sufficiency, /Предварительный/);
    assert.ok(result.checks.some(check => /асимметричном/.test(check)));
    if (part_class === 'bushing') assert.ok(result.views.some(view => view.kind === 'simple_axial_section'));
    if (part_class === 'plate_with_hole') assert.ok(result.views.some(view => view.role === 'projected'));
  }
  assert.equal(planDrawingViews({part_class:'cylinder', axis:'Z'}).views.length, 1);
});

test('asymmetric shaft has distinct orthogonal end and projected directions', () => {
  for (const axis of ['X','Y','Z']) {
    const {views} = planDrawingViews({part_class:'shaft', axis, features:['non_axisymmetric','additional_faces']});
    assert.deepEqual(views.map(view => view.role), ['main','end','projected']);
    assert.equal(new Set(views.map(view => JSON.stringify(view.direction))).size, 3);
    for (const view of views.slice(1)) {
      assert.equal(view.parent_id,'main');
      assert.equal(view.direction.reduce((sum,n,i) => sum+n*views[0].direction[i],0),0);
    }
  }
});

test('invalid and unsupported input fails closed', () => {
  for (const value of [{}, {part_class:'shaft'}, {part_class:'shaft',axis:'Q'},
    {part_class:'shaft',axis:'Z',features:['unknown']}, {part_class:'shaft',axis:'Z',ready:true}]) {
    assert.throws(() => planDrawingViews(value), /Specify/);
  }
});

test('a plate section looks across the hole axis and a requested shaft end is retained', () => {
  for (const axis of ['X','Y','Z']) {
    const views = planDrawingViews({part_class:'plate_with_hole', axis, features:['internal_profile']}).views;
    const main = views.find(view => view.role === 'main');
    const section = views.find(view => view.role === 'section');
    assert.equal(main.direction.reduce((sum, n, i) => sum + n * section.direction[i], 0), 0);
    for (const part_class of ['cylinder','shaft']) {
      const result = planDrawingViews({part_class, axis, features:['required_end_view']});
      assert.ok(result.views.some(view => view.role === 'end'));
    }
  }
});
