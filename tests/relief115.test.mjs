import test from 'node:test';
import assert from 'node:assert/strict';
import {relief115} from '../mcp/vision/relief115.mjs';

const edge=(axis,u,l,r,layer='inner',material_side=null)=>({axis,coordinate_px:u,interval_px:[l,r],layer,material_side});
const shape=[[-15,-10],[15,-10],[15,10],[-15,10]];
const stock=['block',80,60,20];
function sample(kind,entry='max',mode='hidden'){
 const face={id:'P',box:[20,160,400,300],boundaries:[
  edge('x',260,145,295),edge('x',360,145,295),edge('y',145,260,360),edge('y',295,260,360)]};
 function elevation(id,x,w,left,right){
  const top=entry==='max',end=top?20:120,step=top?45:95;
  const bounds=[Math.min(end,step),Math.max(end,step)];
  const walls=kind==='boss'?
   [edge('x',end,left,right,'outer'),edge('x',step,x,left,'outer'),edge('x',step,right,x+w,'outer'),
    edge('y',left,...bounds,'outer'),edge('y',right,...bounds,'outer')]:
   [edge('x',end,x,left),edge('x',end,right,x+w),edge('x',step,left,right,mode,mode==='hidden'?null:top?'max':'min'),
    edge('y',left,...bounds,mode,mode==='hidden'?null:'min'),edge('y',right,...bounds,mode,mode==='hidden'?null:'max')];
  return {id,box:[x,20,w,100],boundaries:walls};
 }
 return {roles:{layout:{status:'candidate',plan:'P',front:'F',side:'S'}},material:{views:[
  face,elevation('F',20,400,145,295),elevation('S',510,300,610,710)]}};
}
test('infer one interior rectangular boss and split the height without changing the envelope',()=>{
 const p={ops:[stock],size_mm:[80,60,20]},s=sample('boss'),before=structuredClone([p,s]);
 const result=relief115(s,p);
 assert.equal(result.changed,true);
 assert.deepEqual(result.plan.ops,[['block',80,60,15],['boss',5,shape,'max']]);
 assert.deepEqual(result.plan.size_mm,p.size_mm);
 assert.ok(result.evidence.pixel_estimate&&result.evidence.review_only);
 assert.deepEqual([p,s],before);
 assert.equal(relief115(s,result.plan).changed,false);
});
test('closed pocket from hidden lines and a hatched section, constrained by a step label',()=>{
 for(const entry of ['min','max']){
  const s=sample('pocket',entry,'inner');
  s.material.views[2]=sample('pocket',entry).material.views[2];
  const p={ops:[stock,['boss',4,shape,'max'],['hole',5,28,0]],size_mm:[80,60,24]};
  const step={kind:'step',view_id:'F',axis:'Z',anchors:(entry==='max'?[20,45]:[120,95]).map(z=>[440,z]),nominal_mm:5.1};
  const result=relief115(s,p,[step]);
  assert.deepEqual(result.plan.ops,[stock,['pocket',5.1,shape,entry],['hole',5,28,0]]);
  assert.deepEqual(result.plan.size_mm,[80,60,20]);
  assert.equal(result.evidence.pixel_estimate,false);
  assert.equal(relief115(s,p,[{...step,nominal_mm:8}]).changed,false);
 }
});
test('reject an open contour, missing or inconsistent wall, conflicting sign or height',()=>{
 const p={ops:[stock,['boss',5,shape,'min']]};
 for(const modify of [
  v=>v[0].boundaries.pop(),v=>v[2].boundaries.pop(),
  v=>v[2]=sample('boss').material.views[2],
  v=>v[2]=sample('pocket','min').material.views[2],
  v=>v[1].boundaries[2].coordinate_px+=12,
  v=>v[1].boundaries[3].layer='inner',
  v=>v[1].boundaries[4].material_side='min']){
  const s=sample('pocket');modify(s.material.views);
  const r=relief115(s,p);
  assert.equal(r.plan,p);
  assert.equal(r.evidence.code,'RELIEF_UNRESOLVED');
 }
});
test('preserve links, overlapping machining and a confirmed contour',()=>{
 const s=sample('pocket'),base={ops:[stock,['pocket',5,shape,'max']]};
 assert.equal(relief115(s,base).evidence.code,'RELIEF_CONFIRMED');
 for(const p of [{ops:[stock],evidence:[1]},{ops:[stock],constraints:['E']},
  {ops:[stock,['hole',5,0,0]]},{ops:[stock,['blind',5,24,0,2,'max']]},
  {ops:[stock,['pocket',1,[[1,2],[4,5],[6,7]],'max']]},{ops:null},null]){
  assert.equal(relief115(s,p).plan,p);
 }
});
test('a continuous outer edge at the supposed cap argues against a boss',()=>{
 const s=sample('boss');
 s.material.views[1].boundaries.push(edge('x',20,20,420));
 assert.equal(relief115(s,{ops:[stock]}).changed,false);
});
test('reject a conflicting overall dimension or an isometric view',()=>{
 const s=sample('boss'),p={ops:[stock]};
 assert.equal(relief115(s,p,[{axis:'Y',kind:'overall',nominal_mm:66}]).changed,false);
 s.roles.views=[{id:'F',isometric:true}];
 assert.equal(relief115(s,p).changed,false);
});
test('repeated contours, ambiguous layout, insufficient and invalid inputs stay unmodified',()=>{
 const s=sample('boss'),p={ops:[stock]};
 s.material.views[0].boundaries.push(edge('x',220,100,320),edge('x',390,100,320),
  edge('y',100,220,390),edge('y',320,220,390));
 assert.equal(relief115(s,p).changed,false);
 for(const sheet of [null,{}, {material:s.material,roles:{layout:{...s.roles.layout,status:'deferred'}}}]){
  assert.equal(relief115(sheet,p).plan,p);
 }
});
