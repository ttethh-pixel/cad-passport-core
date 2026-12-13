import test from 'node:test';
import assert from 'node:assert/strict';
import {materialEvidence} from '../mcp/vision/material110.mjs';
import {axialEvidence} from '../mcp/vision/axial111.mjs';
import {depth115} from '../mcp/vision/depth115.mjs';

const layout={plan:'P',front:'F',side:'S',status:'candidate'};
const plan=(...cuts)=>({size_mm:[50,40,20],ops:[['block',50,40,20],...cuts]});
const stock=['block',50,40,20];
const line=(id,p,q)=>({id,a:p,b:q,layer:'hidden',axis:p[0]===q[0]?'y':'x'});
function section(x,z,entry,d=40,id='f'){
 const start=entry==='max'?0:80,end=entry==='max'?z:80-z;
 const a=x-d/2,b=x+d/2;
 return [line(id+'1',[a,start],[a,end]),line(id+'2',[b,start],[b,end]),line(id+'3',[a,end],[b,end])];
}
function sheet({entry='max',offset=0,z=32,other=z,side=true,omit=false}={}){
 const views=[{id:'P',box:[0,120,200,160]},{id:'F',box:[0,0,200,80]},{id:'S',box:[240,0,160,80]}];
 const report={views,layout_candidates:[layout],features:[{view:'P',center:[100+offset,200],radius:20}]};
 const g={segments:[...section(100+offset,z,entry),...(side?section(320,other,entry,40,'s'):[])]};
 if(omit)g.segments=g.segments.filter(l=>l.axis==='y');
 const material=materialEvidence({report,g});
 const axial=axialEvidence({reading:{report,material}});
 return {roles:{layout},material,axial};
}
test('neighbouring sections repair the side and depth without touching the original',()=>{
 const src=plan(['blind',10,0,0,11,'max']),copy=structuredClone(src);
 const r=depth115(sheet({entry:'min'}),src);
 assert.ok(r.changed);
 assert.deepEqual(src,copy);
 assert.deepEqual(r.plan.ops,[stock,['blind',10,0,0,8,'min']]);
 assert.deepEqual(r.evidence.changes[0].rings[0].views,['F','S']);
 assert.ok(r.evidence.review_only);
 assert.equal(depth115(sheet({entry:'min'}),r.plan).changed,false);
});
test('two views add a missing blind cut at a measured horizontal offset',()=>{
 const r=depth115(sheet({offset:32}),plan());
 assert.deepEqual(r.plan.ops,[stock,['blind',10,8,0,8,'max']]);
});
test('an axis and one section are insufficient unless an attached depth confirms the floor',()=>{
 const s=sheet({side:false}),src=plan(['hole',10,0,0]);
 assert.equal(depth115(s,src).changed,false);
 const leader={kind:'diameter',view_id:'P',center_px:[100,200],diameter_mm:10,depth_mm:8.2};
 assert.deepEqual(depth115(s,src,[leader]).plan.ops,[stock,['blind',10,0,0,8.2,'max']]);
 assert.equal(depth115(s,src,[{...leader,depth_mm:12}]).changed,false);
});
test('missing floor, contradictory views, nonuniform scale, bindings and unsupported cuts never trigger a replacement',()=>{
 const s=sheet(),src=plan(['hole',10,0,0]);
 assert.equal(depth115(sheet({omit:true}),src).changed,false);
 assert.equal(depth115(sheet({other:45}),src).changed,false);
 for(const bad of [{...src,constraints:[1]},{...src,evidence:[{}]},plan(['hole',10,0,0,'X']),plan(['hole',10,0,0],['hole',10,0,0]),plan(['blind',null,0,0,8,'max']),null,{},plan(['pocket',10,[],'min'])])
  assert.equal(depth115(s,bad).changed,false);
 s.material.views[1].box[3]=90;
 assert.equal(depth115(s,src).changed,false);
});
test('retain a narrower through path below a wider counterbore only when independently supported',()=>{
 const s=sheet(),src=plan(['hole',5,0,0]);
 assert.equal(depth115(s,src).changed,false);
 s.material.bores.push({view:'P',kind:'through_bore',diameter_px:20,center_px:[100,200],
  evidence:['F','S'].map(view=>({view,kind:'through_bore',wall_ids:[view+'L',view+'R']}))});
 const r=depth115(s,src);
 assert.deepEqual(r.plan.ops,[stock,['hole',5,0,0],['blind',10,0,0,8,'max']]);
});
test('reject multiple floor observations within one view and keep a compatible nominal',()=>{
 const s=sheet();
 s.material.bores[0].evidence[0].depth_px=18;
 assert.equal(depth115(s,plan()).changed,false);
 const nominal=plan(['blind',10.2,0,0,8.25,'max']);
 assert.equal(depth115(sheet(),nominal).changed,false);
});
test('separated shoulder ledges require two orthogonal wall pairs and both circular contours',()=>{
 const s=sheet({omit:true}),p=plan(['hole',5,0,0]);
 s.material.bores=[];s.axial.hypotheses=[];
 const src={width:410,height:310,data:new Uint8Array(410*310*4).fill(255)};
 function ring(r){
  for(let i=0;i<720;i++){
   const x=Math.round(100+r*Math.cos(i*Math.PI/360)),y=Math.round(200+r*Math.sin(i*Math.PI/360));
   const j=(y*410+x)*4;
   src.data.fill(0,j,j+3);
  }
 }
 for(const [id,c] of [['F',100],['S',320]]){
  const boundaries=s.material.views.find(v=>v.id===id).boundaries=[];
  const add=(axis,coordinate_px,...interval_px)=>boundaries.push({
   id:id+boundaries.length,layer:'hidden',axis,coordinate_px,interval_px});
  add('x',32,c-20,c-10);add('x',32,c+10,c+20);
  for(const sign of [-1,1]){
   add('y',c+sign*20,0,32);
   add('y',c+sign*10,32,80);
  }
 }
 ring(20);
 assert.equal(depth115(s,p,[],src).changed,false);
 ring(10);
 const result=depth115(s,p,[],src);
 assert.deepEqual(result.plan.ops,[stock,['hole',5,0,0],['blind',10,0,0,8,'max']]);
 s.material.views.find(v=>v.id==='S').boundaries.shift();
 assert.equal(depth115(s,p,[],src).changed,false);
});
