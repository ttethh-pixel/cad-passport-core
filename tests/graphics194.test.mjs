import test from 'node:test';
import assert from 'node:assert/strict';
import {circleVotes,graphics} from '../mcp/vision/graphics.mjs';

test('circle search preserves weak peaks on sparse and small images',()=>{
  assert.equal(circleVotes(30000,480000),21);
  assert.equal(circleVotes(40000,1000000),21);
  assert.equal(circleVotes(40001,1000000),35);
});

test('radial search retains full concentric outlines',async()=>{
  const width=400,height=320,data=new Uint8Array(width*height*4).fill(255);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const r=Math.hypot(x-200,y-160);
    if(Math.abs(r-65)<1.5||Math.abs(r-35)<1.5)data.fill(0,4*(y*width+x),4*(y*width+x)+3);
  }
  const {circles}=await graphics({width,height,data});
  for(const r of [35,65])assert.ok(circles.some(c=>Math.hypot(c.center[0]-200,c.center[1]-160)<=3&&Math.abs(c.radius-r)<=3));
});
