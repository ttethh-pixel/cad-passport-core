import test from 'node:test';
import assert from 'node:assert/strict';
import {gridBrief,gridRecovery} from '../mcp/vision/grid-recovery.mjs';

function fixture(xs,ys,blind=false){
 const kind=blind?'blind_bore':'through_bore';
 const proof={view:'F',kind,...(blind&&{entry:'max',depth_px:24})};
 return {roles:{layout:{status:'candidate',plan:'P',front:'F',side:'S'}},material:{
  views:[{id:'P',box:[0,0,480,320]}],
  bores:xs.flatMap(x=>ys.map(y=>({kind,diameter_px:32,view:'P',center_px:[240+x*4,160-y*4],evidence:[{...proof}]})))
 }};
}
const stock=['block',120,80,12];
const plan=(...pts)=>({ops:[stock,...pts.map(([x,y])=>['hole',8,x,y])]});

test('grid recovers a symmetric group from a single corner-origin nominal',()=>{
 const sheet=fixture([-40,0,40],[-24,24]),input=plan([20,16]),copy=structuredClone(input);
 const out=gridRecovery(sheet,input);
 assert.equal(out.changed,true);
 assert.equal(out.evidence.review_only,true);
 assert.deepEqual(out.evidence.pitch_mm,[40,48]);
 assert.deepEqual(out.evidence.offset_mm,[-60,-40]);
 assert.equal(out.evidence.added,5);
 assert.deepEqual(out.plan.ops,plan([-40,-24],[-40,24],[0,-24],[0,24],[40,-24],[40,24]).ops);
 assert.deepEqual(input,copy);
});

test('grid interpolates unevenly sampled indices on an off-centre row without changing recorded nominals',()=>{
 const sheet=fixture([-36,-11,14,39],[12]);
 sheet.material.bores[0].center_px[0]+=1;
 const input=plan([-36,12],[14,12]);
 const out=gridRecovery(sheet,input);
 assert.deepEqual(out.plan.ops,plan([-36,12],[14,12],[-11,12],[39,12]).ops);
 assert.equal(gridRecovery(sheet,out.plan).changed,false);
 assert.equal(gridRecovery(sheet,plan([-36,12])).changed,false);
});

test('grid preserves depth and entry only with matching projected floors for every blind cut',()=>{
 const sheet=fixture([-20,20],[0],true);
 const input={ops:[stock,['blind',8,-20,0,6,'max','Z']]};
 assert.deepEqual(gridRecovery(sheet,input).plan.ops.at(-1),['blind',8,20,0,6,'max','Z']);
 for(const change of [{depth_px:17},{entry:'min'},{view:'P'},{kind:'through_bore'}]){
  const copy=structuredClone(sheet);
  Object.assign(copy.material.bores[1].evidence[0],change);
  assert.equal(gridRecovery(copy,input).changed,false);
 }
});

test('grid refuses missing walls, duplicate centres, incomplete occupancy, inconsistent callouts or bound drafts',()=>{
 const sheet=fixture([-40,0,40],[-20,20]),draft=plan([-40,-20]);
 for(const edit of [m=>m.bores.pop(),m=>m.bores[2].evidence=[],m=>m.bores[2]=m.bores[1],
   m=>m.conflicts=[{view:'P'}],m=>m.bores[0].diameter_px=50,m=>m.views[0].box[3]+=20]){
  const copy=structuredClone(sheet);
  edit(copy.material);
  assert.equal(gridRecovery(copy,draft).changed,false);
 }
 const label={view_id:'P',kind:'diameter',center_px:[80,240],diameter_mm:8,quantity:6};
 assert.equal(gridRecovery(sheet,draft,[label]).changed,true);
 for(const change of [{diameter_mm:9},{quantity:4},{depth_mm:6},{center_px:[80,100]}])
  assert.equal(gridRecovery(sheet,draft,[{...label,...change}]).changed,false);
 for(const blocked of [plan([0,-20]),plan([-40,-20],[-40,-20]),{...draft,constraints:['bound']},
  {...draft,size_mm:[120,80,15]},{...draft,frame:'side'},{ops:[stock,['hole',8,0,0,'X']]}])
  assert.equal(gridRecovery(sheet,blocked).changed,false);
});

test('local circle hints detect opposed rows, not a solid disk or an isometric-only sheet',()=>{
 const sheet=fixture([-20,20],[0]),width=480,height=320,data=new Uint8Array(width*height*4).fill(255);
 const draw=(u,v,radii,disk=false)=>{
  for(let y=v-24;y<=v+24;y++)for(let x=u-24;x<=u+24;x++){
   const d=Math.hypot(x-u,y-v);
   if(radii.some(r=>disk?d<=r:Math.abs(d-r)<=1.35))data.fill(0,4*(y*width+x),4*(y*width+x)+3);
  }
 };
 const src={width,height,data};
 for(const u of [160,320])draw(u,160,[10,16]);
 for(const v of [60,240])draw(54,v,[14],true);
 const hint=gridBrief(sheet,src);
 assert.match(hint,/\["X",2,-80,-?[01],160,\[20,32\]/);
 assert.doesNotMatch(hint,/"Y"/);
 assert.equal(gridRecovery(sheet,plan([-20,0]),[],src).changed,false);
 sheet.roles.layout.status='ambiguous';
 assert.equal(gridBrief(sheet,src),'');
});
