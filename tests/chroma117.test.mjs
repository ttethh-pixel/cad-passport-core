import test from 'node:test';
import assert from 'node:assert/strict';
import {chroma117,circleBudget117} from '../mcp/vision/chroma117.mjs';

function image(width=320,height=240){
 return {width,height,data:Buffer.alloc(width*height*4,255)};
}
const cyan=[0,255,255,255],dark=[18,18,18,255],white=[255,255,255,255];
const pixel=(s,x,y)=>Array.from(s.data.subarray((y*s.width+x)*4,(y*s.width+x+1)*4));
function rect(s,x,y,w,h,color=cyan){
 for(let v=y;v<=y+h;v++)for(let u=x;u<=x+w;u++)
  if(u===x||u===x+w||v===y||v===y+h)s.data.set(color,4*(v*s.width+u));
 return s;
}
function views(color){
 return rect(rect(image(),35,40,95,65,color),170,40,88,65,color);
}
test('geometry copy enhances bright hues without using their names or modifying protected text',()=>{
 for(const c of [cyan,[255,210,0,255],[75,0,164,230],[255,0,230,255]]){
  const s=views(c),box=[44,40,10,8],before=Buffer.from(s.data);
  const r=chroma117(s,[{box}]);
  assert.equal(r.evidence.code,'CHROMA_MASK');
  assert.ok(r.evidence.review_only);
  assert.deepEqual(pixel(r.src,40,40),[0,0,0,255]);
  assert.deepEqual(pixel(r.src,45,40),c);
  assert.deepEqual(pixel(r.src,50,80),white);
  assert.deepEqual(s.data,before);
  assert.deepEqual(box,[44,40,10,8]);
 }
});
test('uniform weak gray ink is recovered but opaque black, transparent, saturated pages and competing palettes stay unchanged',()=>{
 const faded=views([207,207,207,255]),r=chroma117(faded);
 assert.equal(r.evidence.palette,'faded');
 assert.deepEqual(pixel(r.src,40,40),[0,0,0,255]);
 const filled=image();filled.data.fill(100);
 const mixed=rect(rect(image(),30,40,90,60,cyan),170,40,90,60,[255,0,0,255]);
 for(const s of [image(),views(dark),views([0,0,255,0]),filled,mixed,rect(image(),33,48,118,90)]){
  assert.equal(chroma117(s).src,s);
 }
});
test('geometry layer excludes a confirmed frame with attached grid but keeps an isolated long edge',()=>{
 const s=rect(views(),4,4,311,231);
 rect(s,190,210,125,25);rect(s,190,218,125,8);
 const before=Buffer.from(s.data),r=chroma117(s);
 assert.equal(r.evidence.frames,1);
 assert.deepEqual(pixel(r.src,20,4),white);
 assert.deepEqual(pixel(r.src,205,218),white);
 assert.deepEqual(pixel(r.src,35,60),[0,0,0,255]);
 assert.deepEqual(s.data,before);
 const lone=rect(views(),4,5,311,0);
 const q=chroma117(lone);
 assert.equal(q.evidence.frames,0);
 assert.deepEqual(pixel(q.src,60,5),[0,0,0,255]);
});
test('frame contact with central workpiece and invalid or excessive mask parameters veto changes',()=>{
 const touching=rect(views(),4,4,311,231);
 rect(touching,4,70,31,0);
 assert.equal(chroma117(touching).src,touching);
 for(const s of [null,{width:5000,height:5000,data:[]},{width:240,height:320,data:Buffer.alloc(42)}])
  assert.equal(chroma117(s).src,s);
 const s=views();
 for(const labels of [[{}],[{box:[-1,2,4,8]}],new Array(3).fill({box:[0,0,s.width,s.height]})])
  assert.equal(chroma117(s,labels).src,s);
});
test('the budget keeps small and extreme masks unchanged and guards an array of small circles',()=>{
 const w=800,n=w*w,mask={rows:w,cols:w,data:new Uint8Array(n)};
 assert.equal(circleBudget117(45000,n,35),35);
 for(const [count,area,votes] of [[9000,n,21],[45000,n,21],[90000,n,35],[45000,500000,35],[60000,n-1,35]])
  assert.equal(circleBudget117(count,area,votes,mask),votes);
 // Equal pixel counts alone cannot distinguish these synthetic sheets.
 for(let y=0;y<60;y++)mask.data.fill(255,y*w,y*w+750);
 assert.equal(circleBudget117(45000,n,35,mask),75);
 mask.data.fill(0);
 for(let y=18;y<w;y+=53)for(let x=18;x<w;x+=53)
  for(const r of [11,15])for(let i=0;i<360;i++){
   const a=i*Math.PI/180;
   mask.data[(y+Math.round(r*Math.sin(a)))*w+x+Math.round(r*Math.cos(a))]=255;
  }
 const count=mask.data.reduce((s,v)=>s+Number(v>0),0),before=mask.data.slice();
 assert.ok(count>=42000&&count<=n*.09);
 assert.equal(circleBudget117(count,n,35,mask),35);
 assert.deepEqual(mask.data,before);
});
