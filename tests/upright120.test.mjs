import {offset121} from '../mcp/vision/offset121.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {upright120} from '../mcp/vision/upright120.mjs';

function drawing({horizontal=false,external=false,offset=false,one=false,broken=false,
  bars=true,heads=true,blank=false,ambiguous=false}={}){
 const width=180,height=180,data=new Uint8Array(width*height*4).fill(255);
 const dot=(x,y)=>data.fill(0,4*(width*y+x),4*(width*y+x)+3);
 if(!blank)for(let k=-5;k<=5;k++){
  dot(90+k,85);dot(90+k,95);dot(85,90+k);dot(95,90+k);
 }
 function dimension(turn){
  const pixel=(u,v)=>turn?dot(v,u):dot(u,v),x=offset?105:90;
  const lo=external?68:30,hi=180-lo;
  if(!external)for(let y=lo;y<=hi;y++){
   if(!offset&&Math.abs(y-90)<12||broken&&y>42&&y<78)continue;
   pixel(x,y);
  }
  for(const [y,s] of [[lo,1],[hi,-1]]){
   if(bars)for(let k=-12;k<=12;k++)pixel(x+k,y);
   if(!heads||one&&s<0)continue;
   for(let k=1;k<18;k++){
    const radius=k<=13?Math.floor(k/3):0;
    for(let i=-radius;i<=radius;i++)pixel(x+i,y+k*s*(external?-1:1));
   }
  }
 }
 dimension(horizontal);
 if(ambiguous)dimension(!horizontal);
 return {width,height,data};
}
const box=[82,82,17,17];

test('rotate interrupted, continuous offset and outside-arrow vertical dimensions',()=>{
 for(const options of [{},{offset:true},{external:true}]){
  assert.equal(upright120(drawing(options),box),90);
 }
});

test('reject a horizontal, competing, broken, blank or unsupported dimension',()=>{
 for(const options of [{horizontal:true},{ambiguous:true},{one:true},{blank:true},{broken:true},{bars:false},{heads:false}]){
  assert.equal(upright120(drawing(options),box),null,JSON.stringify(options));
 }
});

test('reject an invalid crop and a transparent or out-of-range image',()=>{
 const image=drawing();
 for(const b of [[-1,0,18,18],[175,175,12,12],[48,80,80,12],null])assert.equal(upright120(image,b),null);
 image.data.fill(0);
 assert.equal(upright120(image,box),null);
 assert.equal(upright120({},box),null);
});

test('reuse the offset arrow pair only with a compatible projection and two ends',()=>{
 const l={id:'L4',rotation:90,box,reading_box120:box};
 const views=[{id:'P1',axes:['X','Z'],box:[116,30,48,120]}];
 for(const options of [{offset:true,one:true},{offset:true,broken:true},{horizontal:true,offset:true},{}]){
   const sheet={roles:{views},material:{views},dimensions:{links:[]}};
   offset121(drawing(options),[l],sheet);
   assert.equal(sheet.dimensions.links.length,0);
 }
 const sheet={roles:{views},material:{views},dimensions:{links:[]}};
 offset121(drawing({offset:true}),[l],sheet);
 assert.equal(sheet.dimensions.links.length,1);
 const [link]=sheet.dimensions.links;
 assert.equal(link.kind,'overall');
 assert.equal(link.axis,'Z');
 assert.equal(link.status,'review');
 assert.deepEqual(link.anchors,[[105,30],[105,150]]);
});
