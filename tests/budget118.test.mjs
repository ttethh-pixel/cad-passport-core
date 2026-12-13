import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {graphics,ready} from '../mcp/vision/graphics.mjs';
import {circleBudget117} from '../mcp/vision/chroma117.mjs';
const cv=createRequire(new URL('../mcp/package.json',import.meta.url))('@techstark/opencv-js');

async function crossedRims({mixed=false,squares=false}={}){
 await ready;
 const w=800,centres=[],data=Buffer.alloc(4*w*w,255);
 const mask=cv.Mat.zeros(w,w,cv.CV_8UC1),white=new cv.Scalar(255);
 try{
  const pitch=squares?66:62;
  for(let y=18;y<w;y+=pitch)for(let x=18;x<w;x+=pitch){
   if(mixed&&Math.hypot(x-390,y-390)<100)continue;
   centres.push([x,y]);
   if(squares)cv.rectangle(mask,new cv.Point(x-12,y-12),new cv.Point(x+12,y+12),white,1);
   else cv.circle(mask,new cv.Point(x,y),13,white,2);
   for(const [dx,dy] of [[20,0],[0,20]])
    cv.line(mask,new cv.Point(x-dx,y-dy),new cv.Point(x+dx,y+dy),white,1);
  }
  if(mixed){
   cv.circle(mask,new cv.Point(390,390),73,white,2);
   cv.line(mask,new cv.Point(300,390),new cv.Point(480,390),white,1);
  }
  const pixels=mask.data;
  for(let i=0;i<pixels.length;i++)if(pixels[i])data.fill(0,i*4,i*4+3);
  return {src:{width:w,height:w,data},centres};
 }finally{mask.delete();}
}

async function run(src,mode){
 const keys=['TFLEX_STUDY_117','TFLEX_STUDY_118'],previous=keys.map(k=>process.env[k]);
 try{
  process.env.TFLEX_STUDY_117=mode==='previous'?'budget':'';
  process.env.TFLEX_STUDY_118=mode;
  return await graphics(src);
 }finally{
  keys.forEach((k,i)=>{if(previous[i]===undefined)delete process.env[k];else process.env[k]=previous[i];});
 }
}
const matches=(x,y,r)=>c=>Math.hypot(c.center[0]-x,c.center[1]-y)<=3&&Math.abs(c.radius-r)<=3;

test('second pass recovers every crossed rim through the full graphics pipeline beyond its first 120 peaks',async()=>{
 const {src,centres}=await crossedRims(),original=Buffer.from(src.data);
 const previous=await run(src,'previous'),next=await run(src,'budget');
 assert.equal(centres.length,169);
 assert.equal(previous.circles.length,0);
 assert.equal(previous.budget117.smallPass,undefined);
 assert.equal(next.budget117.votes,previous.budget117.votes);
 const extra=next.budget117.smallPass;
 assert.ok(extra.maxRadius<=48&&extra.checked>120&&extra.checked<=256);
 assert.equal(next.circles.length,centres.length);
 for(const [x,y] of centres)assert.equal(next.circles.filter(matches(x,y,13)).length,1);
 assert.deepEqual(src.data,original);
});

test('combined search keeps a large ring outside the extra pass while restoring the small rings',async()=>{
 const {src,centres}=await crossedRims({mixed:true}),next=await run(src,'combined');
 assert.ok(next.budget117.smallPass.maxRadius<73);
 assert.equal(next.circles.filter(matches(390,390,73)).length,1);
 assert.equal(next.circles.length,centres.length+1);
 for(const [x,y] of centres)assert.equal(next.circles.filter(matches(x,y,13)).length,1);
});

test('repeated squares can trigger a search but do not become circles',async()=>{
 const {src}=await crossedRims({squares:true}),next=await run(src,'budget');
 assert.ok(next.budget117.smallPass.repetitions>=8);
 assert.equal(next.circles.length,0);
});

test('an equally dense stripe and invalid input do not request a second pass',()=>{
 const mask={rows:800,cols:800,data:new Uint8Array(640000)},extra={};
 for(let y=0;y<60;y++)mask.data.fill(255,y*800,y*800+750);
 assert.equal(circleBudget117(45000,640000,35,mask,extra),75);
 assert.equal(circleBudget117(45000,640000,35,null,extra),35);
 assert.equal(circleBudget117(45000,640000,21,mask,extra),21);
 assert.deepEqual(extra,{});
});
