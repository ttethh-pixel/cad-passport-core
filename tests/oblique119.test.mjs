import test from 'node:test';
import assert from 'node:assert/strict';
import {oblique119} from '../mcp/vision/oblique119.mjs';

function sample({radius=90,depth=30,inner=true,rectangle=false,fill=false}={}){
 const h=Math.round(radius/Math.sqrt(3)),width=4*radius,height=2*h+depth+60;
 const src={width,height,data:new Uint8Array(width*height*4).fill(255)};
 const pixel=(x,y)=>src.data.fill(0,(y*width+x)*4,(y*width+x)*4+3);
 const left=radius,top=30,cy=top+h;
 for(let x=-radius;x<=radius;x++){
  const X=left+radius+x,dy=rectangle?h:Math.round(h*Math.sqrt(1-(x/radius)**2));
  if(fill)for(let y=cy-dy;y<=cy+depth+dy;y++)pixel(X,y);
  else if(rectangle){pixel(X,top);pixel(X,cy+depth+h);}
 }
 if(!rectangle)for(let i=0;i<=2000;i++){
  const a=Math.PI*i/2000,X=left+radius+Math.round(radius*Math.cos(a)),dy=Math.round(h*Math.sin(a));
  pixel(X,cy-dy);pixel(X,cy+depth+dy);
  if(inner)pixel(X,cy+dy);
 }
 for(let y=cy-(rectangle?h:0);y<=cy+depth+(rectangle?h:0);y++){
  pixel(left,y);pixel(left+2*radius,y);
 }
 return {src,views:[[left+radius/2,top,1.2*radius,13],[left+radius/3,cy+depth+h-14,1.3*radius,15]],
   box:[left,top,2*radius+1,2*h+depth+1]};
}

test('a connected pair of elliptical bases restores the whole contour without moving other views',()=>{
 for(const options of [{},{radius:54,depth:15},{radius:132,depth:80}]){
  const {src,views,box}=sample(options),other=[2,8,26,20];
  const input=[views[1],other,views[0]],copy=structuredClone(input);
  const found=oblique119(src,input);
  assert.deepEqual(found,[box,other]);
  assert.equal(found[1],other);
  assert.deepEqual(input,copy);
  assert.equal(oblique119(src,found),null);
 }
});

test('a single ellipse, missing front rim, solid region and rectangular outline are rejected',()=>{
 for(const options of [{depth:0},{inner:false},{fill:true},{rectangle:true}]){
  const {src,views}=sample(options);
  assert.equal(oblique119(src,views),null);
 }
});

test('do not merge disconnected strokes, overlap another view, or trust malformed image bounds',()=>{
 const {src,views}=sample();
 assert.equal(oblique119(src,[...views,[130,80,20,20]]),null);
 assert.equal(oblique119(src,[views[0],[-1,0,1,2]]),null);
 assert.equal(oblique119({...src,data:new Uint8Array(3)},views),null);
 assert.equal(oblique119(null,views),null);
 src.data.fill(255,src.width*4*90,src.width*4*100);
 assert.equal(oblique119(src,views),null);
});
