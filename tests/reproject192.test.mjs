import test from 'node:test';
import assert from 'node:assert/strict';
import {reproject} from '../mcp/vision/reproject192.mjs';

function sheet(){
 const width=240,height=230,data=new Uint8Array(width*height*4).fill(255);
 const src={width,height,data};
 const views=[[20,20,100,50],[20,105,100,80],[145,20,80,50]].map((box,i)=>({id:'P'+i,box}));
 const black=(x,y)=>data.fill(0,4*(y*width+x),4*(y*width+x)+3);
 for(const {box:[x,y,w,h]} of views){
  for(let i=0;i<=w;i++){black(x+i,y);black(x+i,y+h);}
  for(let i=0;i<=h;i++){black(x,y+i);black(x+w,y+i);}
 }
 const layout={status:'candidate',front:'P0',plan:'P1',side:'P2'};
 const report={views,layout_candidates:[layout]};
 return {src,report,black};
}
const stock=['block',20,16,10];
test('absolute source scale is shared by the three views, with no fit of each crop',()=>{
 const {src,report}=sheet();
 const project=(base,scale)=>reproject([base],report,scale,src);
 const r=project(stock,5);
 assert.equal(r.status,'review');
 assert.equal(r.grid,96);
 assert.equal(r.volume_mm3_estimate,3200);
 assert.ok(r.score>.99);
 assert.ok(r.warnings.includes('GRID_APPROXIMATION'));
 assert.ok(project(stock,6.25).score<.7);
 const short=project(['block',20,16,5],5);
 assert.equal(short.views.plan.score,r.views.plan.score);
 assert.ok(short.views.front.score<.55&&short.views.side.score<.55);
});
test('a through bore must be visible in the plan, a blind cavity can be hidden',()=>{
 const {src,report,black}=sheet();
 const bore=[stock,['hole',8,0,0]];
 const empty=reproject(bore,report,5,src);
 for(let j=0;j<720;j++)black(Math.round(70+20*Math.cos(j*Math.PI/360)),Math.round(145+20*Math.sin(j*Math.PI/360)));
 const g={circles:[{center:[70,145],radius:20,support:1,layer:'inner'}]};
 const visible=reproject(bore,report,5,src,g);
 assert.equal(visible.views.plan.inner_rims,1);
 assert.equal(visible.views.plan.unmatched_rims,0);
 assert.ok(visible.views.plan.score>empty.views.plan.score+.15);
 const blind=reproject([stock,['blind',8,0,0,5,'min']],report,5,src,g);
 assert.ok(blind.warnings.includes('CHECK_UNMATCHED_RIM_IN_SECTION'));
 assert.ok(blind.volume_mm3_estimate>visible.volume_mm3_estimate);
 assert.ok(blind.warnings.includes('VERIFY_DEPTH_AND_MATERIAL'));
 assert.ok(Math.abs(visible.volume_mm3_estimate-(3200-160*Math.PI))<10);
});
test('profiles use z=0 as base, successive pocket and boss preserve material accounting',()=>{
 const {src,report}=sheet();
 const p=[[-10,-8],[10,-8],[10,8],[-10,8]],half=[[-10,-8],[0,-8],[0,8],[-10,8]];
 const r=reproject([['profile',10,p],['pocket',6,half,'max'],['boss',2,half,'min']],report,5,src);
 assert.equal(r.status,'review');
 assert.equal(r.volume_mm3_estimate,2560);
 assert.deepEqual(r.views.front.projected_px,[100,60]);
 const repeat=reproject([stock,['pocket',5,half,'max'],['pocket',5,half,'max']],report,5,src);
 assert.ok(repeat.warnings.includes('NO_CHANGE_AT_GRID_RESOLUTION'));
});
test('drilling supports all three axes, repeated holes and hollow cylinders',()=>{
 const {src,report}=sheet();
 const run=ops=>reproject(ops,report,5,src);
 for(const [axis,depth] of [['X',20],['Y',16],['Z',10]]){
  const r=run([stock,['hole',4,0,0,axis]]);
  assert.ok(Math.abs(r.volume_mm3_estimate-(3200-4*Math.PI*depth))<8);
 }
 const ring=run([['ring',20,6,10]]);
 const drilled=run([['cylinder',20,10],['hole',6,0,0]]);
 assert.equal(ring.volume_mm3_estimate,drilled.volume_mm3_estimate);
 const pattern=run([['ring',20,6,10],['pattern',2,0,0,6,13]]);
 assert.ok(pattern.volume_mm3_estimate<ring.volume_mm3_estimate);
});
test('unreadable inputs, excessively large plans and unknown commands fail closed',()=>{
 const {src,report}=sheet();
 for(const ops of [[stock,['other']],[],[stock,['hole','M8',0,0]],[stock,['pattern',2,0,0,101,12]],Array(40).fill(stock),[['profile',1,[[0,0],[1,1],[2,1]],[[0,'fillet',1]]]]]){
  const r=reproject(ops,report,5,src);
  assert.equal(r.status,'unsupported');
  assert.equal(r.score,0);
 }
 assert.equal(reproject([stock],report,0,src).status,'unsupported');
 assert.equal(reproject([stock],{...report,layout_candidates:[]},5,src).status,'unsupported');
 src.data.fill(255);
 assert.equal(reproject([stock],report,5,src).status,'unsupported');
 src.data.fill(0);for(let i=3;i<src.data.length;i+=4)src.data[i]=255;
 assert.equal(reproject([stock],report,5,src).status,'unsupported');
});
