import test from 'node:test';
import assert from 'node:assert/strict';
import {axialFallback} from '../mcp/vision/axialFallback111.mjs';

// Synthetic two-shoulder contour with deliberately unequal end diameters.
function shaft({rotate=false,missing=false,offset=0,open=false}={}){
 const width=rotate?180:310,height=rotate?310:180;
 const data=new Uint8Array(width*height*4).fill(255);
 function pixel(x,y){
  const p=4*(rotate?x*width+y:y*width+x);
  data.fill(190,p,p+3);
 }
 const rails=[[25,105,18,80],[105,160,40,80+offset],[160,260,25,80]];
 for(const [a,b,r,c] of rails)for(let x=a;x<=b;x++){
  pixel(x,c-r);
  pixel(x,c+r);
 }
 for(const [x,r,s] of [[105,18,40],[160,25,40]])for(let j=r;j<=s;j++){
  pixel(x,80+j);
  if(!missing)pixel(x,80-j);
 }
 for(let i=-18;i<=18;i++)pixel(25,80+i);
 if(!open)for(let i=-25;i<=25;i++)pixel(260,80+i);
 return {width,height,data};
}
for(const rotate of [true,false]){
 test('symmetric raster stations with no layout, '+(rotate?'vertical':'horizontal'),()=>{
  const {hypotheses,text}=axialFallback(shaft({rotate}));
  assert.equal(hypotheses.length,1);
  const [h]=hypotheses;
  assert.equal(h.from,rotate?'top':'left');
  assert.equal(h.span_px,235);
  assert.deepEqual(h.intervals.map(t=>t.outer_diameter_px),[36,80,50]);
  assert.equal(h.normal,null);
  assert.equal(h.inner_diameter_px,null);
  assert.equal(h.review_only,true);
  assert.match(text,/пикселях/);
  assert.match(text,/шире → уже/);
  assert.doesNotMatch(text,/\d/);
 });
}
test('a missing shoulder, shifted axis, or open cap prevents a turn proposal',()=>{
 for(const options of [{missing:true},{offset:8},{open:true}]){
  assert.equal(axialFallback(shaft(options)).text,'');
 }
 assert.deepEqual(axialFallback(null),{hypotheses:[],text:''});
});
