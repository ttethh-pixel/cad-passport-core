import test from 'node:test';
import assert from 'node:assert/strict';
import {checkProportions,viewReport} from '../mcp/vision/projection-review.mjs';
const layout={status:'candidate',extent_px:[400,220,160]},r={layout_candidates:[layout]};
test('normalized proportions cannot approve the scale of a larger copy',()=>{
 assert.deepEqual(checkProportions(r,[50,27.5,20]).warnings,['SCALE_UNVERIFIED']);
 assert.deepEqual(checkProportions(r,[50,27.5,20],10).warnings,['CHECK_PHYSICAL_SIZE_OR_SCALE']);
 assert.deepEqual(checkProportions(r,[40,22,16],10),{status:'review',warnings:[],sorted_extent_px:[160,220,400],sorted_size_mm:[16,22,40],residual_px:[0,0,0],px_per_mm:10});
});
test('axis permutation, changed ratio and multiple layouts are distinct',()=>{
 assert.deepEqual(checkProportions(r,[22,40,16],10).warnings,['CHECK_AXIS_ORDER']);
 assert.ok(checkProportions(r,[40,22,8]).warnings.includes('CHECK_PROPORTIONS'));
 assert.equal(checkProportions({layout_candidates:[layout,layout]},[40,22,16],10).status,'insufficient');
 assert.equal(viewReport({}).summary.layout,null);
 assert.throws(()=>checkProportions(r,[40,22,16],0));
 assert.throws(()=>checkProportions(r,[40,22,Infinity]));
});
