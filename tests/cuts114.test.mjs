import test from 'node:test';
import assert from 'node:assert/strict';
import {cuts114} from '../mcp/vision/cuts114.mjs';

const base=['block',40,28,8],hole=['hole',6,0,0],plan={ops:[base,hole,hole]};
function plate(){
 const seed={origin:'sheet_rims',family:'plate',frame:'plan',view:'A',size_px:[400,280,80],
  ops_px:[['block',400,280,80],['hole',60,100,20],['hole',60,-100,20]],
  preview:{views:{plan:{id:'A',score:.97,inner_rims:2,unmatched_rims:0},front:{id:'B',score:1},side:{id:'C',score:.99}}}};
 const bores=[320,120].map(x=>({view:'A',kind:'through_bore',center_px:[x,240],diameter_px:60,
  evidence:['B','C'].map(view=>({view,kind:'through_bore'}))}));
 return {roles:{layout:{status:'candidate',plan:'A',front:'B',side:'C'}},hypotheses:[seed],
  material:{views:[{id:'A',box:[20,120,400,280]},{id:'B',box:[20,10,400,80]}],bores}};
}
test('duplicate drilling is replaced by the complete inventory, with explicit review',()=>{
 const copy=structuredClone(plan);
 const r=cuts114(plate(),plan);
 assert.equal(r.changed,true);
 assert.deepEqual(r.plan.ops,[base,['hole',6,10,2],['hole',6,-10,2]]);
 assert.equal(r.evidence.review_only,true);
 assert.equal(r.evidence.grid_mm,1);
 assert.ok(r.plan.unresolved.length);
 assert.deepEqual(plan,copy);
 assert.equal(cuts114(plate(),r.plan).changed,false);
});
test('a missing side wall, an unmatched rim, a conflict or an incomplete set prevents repair',()=>{
 for(const edit of [
  s=>s.material.bores.pop(),
  s=>s.material.bores[0].evidence.pop(),
  s=>s.material.bores[0].kind='blind_bore',
  s=>s.material.conflicts=[s.material.bores[0]],
  s=>s.hypotheses[0].preview.views.plan.unmatched_rims=1,
  s=>s.hypotheses[0].ops_px[1]=s.hypotheses[0].ops_px[2],
  s=>s.roles.layout.status='ambiguous',
  s=>s.hypotheses[0].preview.views.side.score=.7]){
  const s=plate();edit(s);
  assert.equal(cuts114(s,plan).changed,false);
 }
});
test('retain linked sizes and existing machining evidence',()=>{
 for(const a of [null,{}, {ops:[base,null]}, {ops:[base,['hole',6,50,0,'X']]},
  {ops:[base,['pocket',8,[],'min']]},{...plan,evidence:[{}]}, {...plan,constraints:[{}]}, {...plan,size_mm:[2,2,2]}])
  assert.equal(cuts114(plate(),a).changed,false);
 for(const link of [{kind:'overall',axis:'X',nominal_mm:34},
  {kind:'diameter',view_id:'A',center_px:[120,240],diameter_mm:5}])
  assert.equal(cuts114(plate(),plan,[link]).changed,false);
});
test('an out-of-stock hole requires a complete projected alternative',()=>{
 const r=cuts114(plate(),{ops:[base,['hole',6,80,12]]});
 assert.equal(r.evidence.code,'PROJECTED_CHANNELS');
 assert.equal(r.plan.ops.length,3);
});
test('two concentric rings require an actual shoulder and distinct wall pairs',()=>{
 const s=plate(),src={width:450,height:410,data:Buffer.alloc(450*410*4,255)};
 const dot=(x,y)=>src.data.fill(0,4*(y*450+x),4*(y*450+x)+3);
 s.material.bores=[];
 s.hypotheses[0].preview.views.plan.inner_rims=4;
 const draw=()=>cuts114(s,plan,[],src);
 for(const x of [120,320]){
  for(let i=0;i<400;i++)for(const r of [20,30])dot(x+Math.round(r*Math.cos(i)),240+Math.round(r*Math.sin(i)));
  for(let y=10;y<90;y++)for(const sign of [-1,1])dot(x+sign*(y<40?30:20),y);
 }
 assert.equal(draw().changed,false);
 for(const x of [120,320])for(let j=-30;j<=30;j++)dot(x+j,40);
 const r=draw();
 assert.equal(r.evidence.code,'STEPPED_CHANNELS');
 assert.deepEqual(r.plan.ops.slice(1,3),[['hole',4,10,2],['blind',6,10,2,3,'max']]);
});
