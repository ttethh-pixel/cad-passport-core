import test from 'node:test';
import assert from 'node:assert/strict';
import {sparse119} from '../mcp/vision/sparse119.mjs';

function sheet({circle=true,depth=38,iso=true,alpha=255,flip=false}={}){
 const width=460,height=340,data=new Uint8ClampedArray(width*height*4).fill(255);
 function dot(x,y){
  const j=4*((flip?height-1-y:y)*width+x);
  data.fill(0,j,j+3);data[j+3]=alpha;
 }
 function box(x,y,w,h){
  for(let i=x;i<x+w;i++){dot(i,y);dot(i,y+h-1);}
  for(let j=y;j<y+h;j++){dot(x,j);dot(x+w-1,j);}
 }
 box(6,6,448,328);
 box(40,44,101,38);
 box(320,185,depth,101);
 if(circle)for(let i=0;i<720;i++){
  const t=i*Math.PI/360;
  dot(90+Math.round(50*Math.cos(t)),235+Math.round(50*Math.sin(t)));
 }
 else box(40,185,101,101);
 // A centreline and leader both extend beyond the circular face.
 for(let i=0;i<141;i++)dot(20+i,235);
 for(let i=0;i<40;i++)dot(140+i,235-i);
 if(iso)for(let i=0;i<50;i++){
  dot(339+i,16+i);dot(339-i,16+i);
  dot(289+i,66+i);dot(389-i,66+i);
  dot(339+i,17+i);dot(339-i,17+i);
  dot(289+i,67+i);dot(389-i,67+i);
 }
 return {width,height,data};
}
test('two aligned profiles trim the connected leader and preserve an isolated oblique view',()=>{
 const a=sheet(),before=a.data.slice();
 assert.deepEqual(sparse119(a,[]),[[40,185,101,101],[40,44,101,38],[320,185,38,101],[289,16,101,101]]);
 assert.deepEqual(a.data,before);
 assert.deepEqual(sparse119(sheet({flip:true}),[])[0],[40,54,101,101]);
});
test('require a supported circle, common depth, fourth component and visible ink',()=>{
 for(const option of [{circle:false},{depth:72},{iso:false},{alpha:0}])
  assert.equal(sparse119(sheet(option),[]),null);
 for(const bad of [{},null,{width:200,height:340,data:[]}])assert.equal(sparse119(bad,[]),null);
});
