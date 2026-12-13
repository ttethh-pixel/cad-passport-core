import test from 'node:test';
import assert from 'node:assert/strict';
import {graphics} from '../mcp/vision/graphics.mjs';

function raster(predicate){
 const width=410,height=350,data=Buffer.alloc(width*height*4,255);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const i=(y*width+x)*4;
  if(predicate(x-182,y-168))data.fill(0,i,i+3);
 }
 return {width,height,data};
}
test('Circle candidate survives crossed axes without duplicate rings',async()=>{
 const src=raster((x,y)=>Math.abs(Math.hypot(x,y)-85)<1.6||x===0||y===0);
 const {circles}=await graphics(src);
 const found=circles.filter(c=>Math.hypot(c.center[0]-182,c.center[1]-168)<6&&Math.abs(c.radius-85)<=5);
 assert.equal(found.length,1);
});
test('Contour fallback does not close a semicircle or turn a filled disc into a ring',async()=>{
 const shapes=[(x,y)=>Math.hypot(x,y)<85,(x,y)=>y>0&&Math.abs(Math.hypot(x,y)-85)<1.6,
  (x,y)=>Math.abs(Math.max(Math.abs(x),Math.abs(y))-80)<2];
 for(const fn of shapes){
  const g=await graphics(raster(fn));
  assert.equal(g.circles.filter(c=>c.origin==='contour').length,0);
 }
});
