import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cropTransform} from '../mcp/vision/regions.mjs';
import {batch} from '../mcp/vision/batch.mjs';
import {PNG} from '../mcp/node_modules/pngjs/lib/png.js';
test('rotate, enlarge and map all four crop corners back to the original sheet',()=>{
 const corners=[[11,23],[66,23],[66,42],[11,42]];
 for(const angle of [0,90,180,270]){
  const {width:w,height:h,source_from_image:m}=cropTransform([11,23,55,19],angle,4);
  for(const [i,[x,y]] of [[0,0],[w,0],[w,h],[0,h]].entries()){
   assert.deepEqual(m.map(([a,b,c])=>a*x+b*y+c),corners[(i+4-angle/90)%4]);
  }
 }
});
test('truncated singleton gets a contextual retry with unchanged revision',async()=>{
 const src=new PNG({width:60,height:45}),r={drawing_id:'a',revision:4},labels=[{id:'L2',box:[4,5,24,15]}];
 const a=await batch(null,r,src,labels,{tile:1,limit:1});
 const b=await batch(null,r,src,labels,{tile:1,limit:1,batch_id:a.batch_id,rows:[]});
 assert.equal(b.retry.revision,4);
 const c=await batch(null,r,src,labels,b.retry);
 assert.equal(c.fragments.length,2);
 assert.notEqual(a.batch_id,c.batch_id);
});
