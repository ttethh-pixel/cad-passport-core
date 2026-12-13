import test from 'node:test';
import assert from 'node:assert/strict';
import {materialEvidence} from '../mcp/vision/material110.mjs';
import {localSection116} from '../mcp/vision/local-section.mjs';

const layout={plan:'P',front:'F',side:'S',status:'candidate'};
const rect=[[-10,-8],[10,-8],[10,8],[-10,8]];
const pocket=['pocket',4,rect,'max'];
const plate=['block',60,40,20];
const plan=(...ops)=>({ops:[plate,...ops]});
const label=(d=6,x=0)=>({view_id:'P',kind:'diameter',center_px:[120+4*x,220],diameter_mm:6,depth_mm:d});

function sheet({height=20,x=0,gap=4,d=6,other=d,both=true,entry='max',floor=true}={}){
 const views=[{id:'P',box:[0,140,240,160]},{id:'F',box:[0,0,240,height*4]},{id:'S',box:[280,0,160,height*4]}];
 const segments=[];
 function group(u,len){
  const start=entry==='max'?gap*4:(height-gap)*4,end=start+(entry==='max'?4:-4)*len;
  const add=(axis,a,b)=>segments.push({id:'s'+segments.length,axis,a,b,layer:'hidden'});
  for(const delta of [-12,12])add('y',[u+delta,start],[u+delta,end]);
  if(floor)add('x',[u-12,end],[u+12,end]);
 }
 group(120+4*x,d);
 if(both)group(360,other);
 const report={views,layout_candidates:[layout],features:[{view:'P',center:[120+4*x,220],radius:12}]};
 return {roles:{layout},material:materialEvidence({report,g:{segments}})};
}

test('a nested bore starts at the pocket floor but the cutter starts at the outer plane',()=>{
 const p=plan(pocket,['blind',6,0,0,6,'max','Z']),before=structuredClone(p);
 const result=localSection116(sheet(),p,[label()]);
 assert.equal(result.changed,true);
 assert.deepEqual(result.plan.ops,[plate,pocket,['blind',6,0,0,10,'max','Z']]);
 assert.deepEqual(p,before);
 const [proof]=result.evidence.changes;
 assert.equal(proof.material_depth_mm,6);
 assert.equal(proof.remaining_mm,10);
 assert.equal(proof.entry_offset_mm,4);
 assert.equal(result.evidence.review_only,true);
 assert.equal(localSection116(sheet(),result.plan,[label()]).changed,false);
});

test('the gap below a downward boss applies only outside its footprint',()=>{
 const boss=['boss',4,rect,'min'];
 for(const x of [0,18]){
  const p=plan(boss,['hole',6,x,0]);
  const r=localSection116(sheet({x,height:24,entry:'min',gap:x?4:0}),p,[label(6,x)]);
  assert.deepEqual(r.plan.ops[2],['blind',6,x,0,x?10:6,'min']);
  assert.equal(r.evidence.changes[0].remaining_mm,x?14:18);
 }
});

test('one section needs a leader with depth, two sections can use a raster rim',()=>{
 const p=plan(pocket,['hole',6,0,0]),src={width:480,height:340,data:new Uint8Array(480*340*4).fill(255)};
 for(let j=0;j<360;j++){
  const a=j*Math.PI/180,x=Math.round(120+12*Math.cos(a)),y=Math.round(220+12*Math.sin(a));
  const i=4*(y*480+x);
  src.data.fill(0,i,i+3);
 }
 assert.equal(localSection116(sheet({both:false}),p,[],src).changed,false);
 assert.equal(localSection116(sheet({both:false}),p,[label(6.2)]).plan.ops[2][4],10.2);
 const result=localSection116(sheet(),p,[],src);
 assert.equal(result.plan.ops[2][4],10);
 assert.equal(result.evidence.changes[0].pixel_estimate,true);
});

test('reject ambiguous footprints, mixed operation order, missing floors, conflicting scales and labels',()=>{
 const bore=['hole',6,0,0],p=plan(pocket,bore);
 for(const bad of [plan(pocket,['hole',6,7,0]),plan(pocket,['hole',6,9,0]),plan(bore,pocket),
  plan(pocket,bore,['hole',4,2,0]),plan(pocket,['hole',6,0,0,'Y']),plan(['boss',3,[],'max'],bore),
  {...p,size_mm:[60,40,21]},{...p,constraints:[{}]},{...p,evidence:[{}]},null,{}]){
  const x=bad?.ops?.[2]?.[2]??0;
  assert.equal(localSection116(sheet({x}),bad,[label(6,x)]).changed,false);
 }
 for(const s of [sheet({floor:false}),sheet({other:9}),sheet({height:22}),sheet({gap:0}),sheet({d:16})])
  assert.equal(localSection116(s,p,[label()]).changed,false);
 for(const links of [[label(7)],[label(6),label(6.1)],[{...label(),diameter_mm:7}],[]])
  assert.equal(localSection116(sheet(),p,links).changed,false);
});

test('report a missed cut or an unintended breakthrough without inventing a depth',()=>{
 const p=plan(pocket,['blind',6,0,0,3,'max'],['blind',6,6.5,0,16,'min']);
 const result=localSection116(sheet({floor:false}),p);
 assert.equal(result.changed,false);
 assert.deepEqual(result.evidence.unresolved_ops,[3,4]);
 assert.equal(result.plan,p);
});

test('an independently measured opposite entry or different floor vetoes the proposal',()=>{
 const p=plan(pocket,['hole',6,0,0]),s=sheet();
 for(const observation of [{entry:'min'},{entry:'max',depth_px:62}]){
  s.material.bores=[{view:'P',center_px:[120,220],diameter_px:24,kind:'blind_bore',evidence:[observation]}];
  assert.equal(localSection116(s,p,[label()]).changed,false);
 }
});

test('a pocket on the reverse face limits the available floor even on cylindrical stock',()=>{
 const p={ops:[['cylinder',60,20],['pocket',4,rect,'min'],['blind',6,0,0,19,'max']]};
 const s=sheet({gap:0});
 s.material.views[0].box=[0,100,240,240];
 s.material.views[2].box=[240,0,240,80];
 const r=localSection116(s,p,[label()]);
 assert.equal(r.plan.ops[2][4],6);
 assert.equal(r.evidence.changes[0].remaining_mm,10);
});
