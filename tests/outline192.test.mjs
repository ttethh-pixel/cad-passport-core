import test from 'node:test';
import assert from 'node:assert/strict';
import {PNG} from '../mcp/node_modules/pngjs/lib/png.js';
import {traceOutline} from '../mcp/vision/outline192.mjs';

function sheet(){
 const src=new PNG({width:280,height:240});
 src.data.fill(255);
 function dot(x,y,gray=0){
  const i=4*(Math.round(x)+Math.round(y)*src.width);
  src.data.fill(gray,i,i+3);
 }
 function poly(ps,close=true,gray=0){
  for(let i=0;i<ps.length-(close?0:1);i++){
   const [x,y]=ps[i],[u,v]=ps[(i+1)%ps.length],steps=Math.ceil(Math.hypot(x-u,y-v));
   for(let k=0;k<=steps;k++)dot(x+(u-x)*k/steps,y+(v-y)*k/steps,gray);
  }
 }
 return {src,poly,dot};
}

const view={box:[31,47,180,120]};
const rect=[[31,47],[211,47],[211,167],[31,167]];
const area=ps=>Math.abs(ps.reduce((sum,[x,y],i)=>{
 const [a,b]=ps[(i+1)%ps.length];
 return sum+x*b-y*a;
},0)/2);

test('outline retains sheet coordinates, disregards a crossing leader and an inner loop',async()=>{
 const {src,poly,dot}=sheet();
 poly(rect);poly([[50,62],[90,62],[90,110],[50,110]]);
 poly([[5,95],[225,95]],false);dot(29,45);dot(215,170);
 const saved=Buffer.from(src.data);
 const r=await traceOutline(src,view,{});
 assert.equal(r.kind,'rectangle');
 assert.equal(r.points_px.length,4);
 assert.ok(r.points_px.every(([x,y])=>x>=31&&y>=47&&x<=211&&y<=167));
 assert.ok(area(r.points_px)>180*120*.95);
 assert.ok(r.confidence>0&&r.confidence<=1);
 assert.deepEqual(src.data,saved);
});

test('a concave part retains the missing material and reentrant corner',async()=>{
 const {src,poly}=sheet();
 poly([[31,47],[211,47],[211,69],[56,69],[56,167],[31,167]]);
 const result=await traceOutline(src,view);
 assert.equal(result.kind,'profile');
 assert.ok(result.points_px.some(([x,y])=>Math.hypot(x-56,y-69)<3));
 assert.ok(area(result.points_px)<180*120*.36);
 assert.ok(area(result.points_px)>180*120*.24);
});

test('closing neighbouring paper cells does not bridge a narrow exposed slot',async()=>{
 const {src,poly}=sheet();
 poly([[31,47],[98,47],[98,130],[101,130],[101,47],[211,47],[211,167],[31,167]]);
 const result=await traceOutline(src,view);
 assert.equal(result.kind,'profile');
 assert.ok(result.points_px.some(([x,y])=>y>=128&&y<=133&&x>=95&&x<=104));
});

test('disconnected loops, open edges and cropped boundaries fail closed',async()=>{
 const {src,poly,dot}=sheet();
 poly(rect);
 for(let x=53;x<=59;x++)dot(x,47,255);
 poly([[70,90],[90,90],[90,108],[70,108]]);
 assert.equal((await traceOutline(src,view)).kind,'unknown');
 const two=sheet();
 for(const x of [31,125])two.poly([[x,47],[x+86,47],[x+86,167],[x,167]]);
 assert.equal((await traceOutline(two.src,view)).kind,'unknown');
 assert.equal((await traceOutline(two.src,{box:[-1,0,270,30]})).kind,'unknown');
 assert.equal((await traceOutline(two.src,{...view,kind_hint:'possible_axonometric'})).kind,'unknown');
});

test('outer circumference and an inscribed polygon are different stock candidates',async()=>{
 const v={box:[40,20,200,200]};
 for(const [n,kind] of [[8,'profile'],[1400,'circle']]){
  const {src,poly}=sheet();
  poly(Array.from({length:n},(_,i)=>[140+100*Math.cos(i*2*Math.PI/n),120+100*Math.sin(i*2*Math.PI/n)]));
  const r=await traceOutline(src,v,{circles:[{center:[140,120],radius:100}]});
  assert.equal(r.kind,kind);
 }
});

test('a light but closed stroke is reported for review',async()=>{
 const {src,poly}=sheet();poly(rect,true,192);
 const result=await traceOutline(src,view);
 assert.equal(result.kind,'rectangle');
 assert.ok(result.warnings.includes('CHECK_LOW_CONTRAST'));
});
