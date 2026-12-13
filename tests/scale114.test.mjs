import test from 'node:test';
import assert from 'node:assert/strict';
import {scale114,scaleBrief114} from '../mcp/vision/scale114.mjs';

const intervals=[
 {start_px:0,end_px:160,outer_diameter_px:80},
 {start_px:160,end_px:400,outer_diameter_px:120}
];
const sheet={axial:{hypotheses:[{operation:'turn',normal:'X',view:'face',evidence:[{view:'main',intervals}]}]}};
const links=[
 {kind:'overall',axis:'X',label_id:'L2',nominal_mm:100,span_px:400,view_id:'main'},
 {kind:'overall',axis:'Z',label_id:'L8',nominal_mm:30,span_px:120,view_id:'main'}
];
const shaft=(f=1,r=1,h=0)=>({
 size_mm:[30*f*r,30*f*r,100*f],ops:[['turn',[[0,20*f*r,h*f],[40*f,20*f*r,h*f],
   [40*f,30*f*r,h*f],[100*f,30*f*r,h*f]]]]
});
test('scale conversion requires paired labels and paired rails, preserving the original',()=>{
 const model=shaft(.1,1,5),copy=structuredClone(model);
 const result=scale114(sheet,model,links);
 assert.equal(result.changed,true);
 assert.deepEqual(result.plan,shaft(1,1,5));
 assert.equal(result.evidence.unit_factor,10);
 assert.equal(result.evidence.review_only,true);
 assert.deepEqual(result.issues,[]);
 assert.deepEqual(model,copy);
 assert.equal(scale114(sheet,result.plan,links).changed,false);
});
test('converts inches, permits radii on solid shafts, leaves mixed bores for review',()=>{
 assert.deepEqual(scale114(sheet,shaft(1/25.4),links).plan,shaft());
 assert.deepEqual(scale114(sheet,shaft(1,.5),links).plan,shaft());
 assert.equal(scale114(sheet,shaft(1,.5,2),links).changed,false);
});
test('silent on non-turn stock, bad data and unresolved stations',()=>{
 for(const plan of [null,{}, {ops:[['cylinder',20,50]]},{ops:[['turn',[]]]},
    {ops:[['turn',[[0,'L3',0],[1,2,0]]]]}]){
  assert.deepEqual(scale114(sheet,plan,links),{plan,changed:false,evidence:null,issues:[]});
 }
 assert.equal(scaleBrief114({}),'');
 assert.match(scaleBrief114(sheet),/отношение/);
 assert.doesNotMatch(scaleBrief114(sheet),/160|400|120/);
});
test('station dimensions conflict with stated envelope, unlike an uncertain raster aspect',()=>{
 const conflict={...shaft(.1),size_mm:[30,30,100]};
 assert.equal(scale114(sheet,conflict).issues[0].code,'TURN_SIZE_MISMATCH');
 assert.deepEqual(scale114(sheet,conflict,links).plan,shaft());
 const image=scale114(sheet,shaft(1,2));
 assert.equal(image.evidence.code,'VERIFY_VIEW_SCALE');
 assert.deepEqual(image.issues,[]);
});
test('inconsistent nominal, duplicate label, wrong view or mismatched shoulder prevents correction',()=>{
 for(const sources of [[],[links[0]],[links[0],{...links[1],label_id:'L2'}],
  [...links,{...links[0],nominal_mm:200}],[links[0],{...links[1],view_id:'other'}]]){
  assert.equal(scale114(sheet,shaft(.1),sources).changed,false);
 }
 const bad=shaft(.1);
 bad.ops[0][1][1][0]=bad.ops[0][1][2][0]=5;
 assert.equal(scale114(sheet,bad,links).changed,false);
});
test('no correction when downstream operations or bindings could change meaning',()=>{
 for(const plan of [{...shaft(.1),evidence:[{op:1}]},{...shaft(.1),constraints:['a']},
    {...shaft(.1),ops:[...shaft(.1).ops,['hole',1,0,0]]}]){
  assert.equal(scale114(sheet,plan,links).changed,false);
 }
});
test('diameter in a face view must reach the outer rim at its actual centre',()=>{
 const source={...sheet,material:{views:[{id:'face',box:[100,200,120,120]}]}};
 const d={kind:'diameter',nominal_mm:30,span_px:120,view_id:'face',label_id:'L5'};
 for(const [center_px,ok] of [[[160,260],true],[[150,260],false],[null,false]]){
  assert.equal(scale114(source,shaft(.1),[links[0],{...d,center_px}]).changed,ok);
 }
});
