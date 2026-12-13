import test from 'node:test';
import assert from 'node:assert/strict';
import {lost113,select113} from '../mcp/vision/select113.mjs';

const ops=[['block',40,30,5],['hole',6,10,0]];
const check={op:2,code:'RIM_MATCH',sources:['rim','wall'],center_delta_px:1,diameter_delta_px:1};
const review={holes:{features:[{op:2}],checks:[check]}};
function candidate(origin,edge,commands=ops){
 return {origin,ops:commands,variant_id:origin,guard:{blocked:false,reasons:[]},feature_review:review,
  preview:{status:'review',views:Object.fromEntries(['plan','front','side'].map((id,i)=>[id,{id,span_fit:1,edge_support:edge[i],inner_rims:1,unmatched_rims:0}]))}};
}
function result(...candidates){
 return {candidates,summary:{},comparison:{variant_ids:candidates.map(x=>x.origin),deferred:[]}};
}
test('protect measured holes against loss or relocation but not ambiguous readings',()=>{
 assert.deepEqual(lost113(ops,ops.slice(0,1),review),[2]);
 assert.deepEqual(lost113(ops,[ops[0],['hole',6,0,0]],review),[2]);
 assert.deepEqual(lost113(ops,ops,review),[]);
 assert.deepEqual(lost113(ops,[],{holes:{features:[{op:2}],checks:[check,{op:2,code:'HOLE_DEPTH'}]}}),[]);
});
test('preserve the supported draft even if the initial shortlist excludes it',()=>{
 const r=result(candidate('draft',[1,1,1]),candidate('stock',[1,1,1],ops.slice(0,1)));
 r.comparison.variant_ids=['stock'];
 select113(r,()=>true);
 assert.deepEqual(r.comparison.variant_ids,['draft']);
 assert.ok(r.candidates[1].guard.blocked);
});
test('compare matching views independently, retain tradeoffs and incomplete previews',()=>{
 const r=result(candidate('draft',[.9,.9,.9]),candidate('weak',[.7,.7,.9]),candidate('trade',[.6,.8,1]),candidate('partial',[.4,.4,.4]));
 delete r.candidates[3].preview.views.side;
 select113(r,()=>true);
 assert.deepEqual(r.comparison.variant_ids,['draft','trade','partial']);
 assert.equal(r.comparison.view_checks.length,3);
});
