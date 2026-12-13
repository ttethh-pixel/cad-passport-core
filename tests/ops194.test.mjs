import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizePoints,pointIssues,operationVariants} from '../mcp/vision/ops194.mjs';
const triangle=[[0,0],[5,0],[0,8]];
test('canonicalize only complete polygon representations without changing source',()=>{
 for(const p of [triangle.flat(),[triangle],triangle.map(([x,y])=>({x,y})),[...triangle,triangle[0]]]){
  const draft={ops:[['pocket',3,p,'max']]},before=structuredClone(draft);
  const fixed=normalizePoints(draft);
  assert.deepEqual(fixed.ops[0][2],triangle);
  assert.deepEqual(draft,before);
  assert.equal(normalizePoints(fixed),fixed);
 }
});
test('incomplete and crossing contours need a new reading for each affected operation',()=>{
 const d={ops:[['cylinder',9,16],['boss',4,[[0,0]],'max'],['pocket',3,[[1,2],[3,4]],'min'],
  ['boss',4,[[0,0],[3,4],[3,0],[0,2]],'max']]};
 assert.equal(normalizePoints(d),d);
 assert.deepEqual(pointIssues(d).map(x=>[x.op,x.reason]),[[2,'POINTS'],[3,'POINTS'],[4,'INVALID_CONTOUR']]);
});
test('never invalidate source references or fillet indices',()=>{
 for(const d of [{ops:[['profile',3,triangle.flat()]],evidence:[{op:1}]},
  {ops:[['profile',3,triangle.flat(),[[0,'fillet',1]]]]}])assert.equal(normalizePoints(d),d);
});
test('separate height and footprint hypotheses each retain other operations',()=>{
 const ops=[['block',30,20,6],['hole',3,0,0]];
 const variants=operationVariants(ops,[{origin:'draft',size_mm:[30,20,6],ops},
  {origin:'stock',size_mm:[32,20,5],ops:[['block',32,20,5]]}]);
 assert.deepEqual(variants.map(c=>c.size_mm),[[30,20,5],[32,20,6]]);
 for(const c of variants){
  assert.deepEqual(c.ops[0],['block',...c.size_mm]);
  assert.deepEqual(c.ops[1],ops[1]);
  assert.notEqual(c.ops[1],ops[1]);
 }
});
test('allow one diameter reading only when location is unambiguous',()=>{
 const ops=[['block',30,20,6],['hole',3,2,0]];
 const options=[{origin:'draft',ops,size_mm:[30,20,6]},
  {origin:'possible_bore',ops:[['block',28,15,8],['hole',4,2.01,0]]}];
 assert.deepEqual(operationVariants(ops,options)[0].ops,[ops[0],['hole',4,2,0]]);
 options.push({origin:'possible_bore',ops:[ops[0],['hole',7,2,0]]});
 assert.deepEqual(operationVariants(ops,options),[]);
});
