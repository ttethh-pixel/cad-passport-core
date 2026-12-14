import test from 'node:test';
import assert from 'node:assert/strict';
import {strokes133} from '../mcp/vision/strokes133.mjs';

function drawing(k,i,offset,kind='pair'){
 const size=32*k,mid=16*k,half=Math.round(1.5*k),data=new Uint8Array(size*size*4).fill(255);
 const on=(x,y)=>{
  const a=x-mid,b=y-mid,d=Math.abs(a)-half;
  if(kind==='hatch')return (a+b+size)%k<k/2;
  if(kind==='text')return Math.abs(a)<4*k&&Math.abs(b)<5*k&&
    (Math.abs(d)<.4*k||Math.abs(b)<.3*k||Math.abs(b)>4*k);
  if(kind==='merged'&&Math.abs(a)<=half+k/2)return true;
  if(kind==='single'?Math.abs(a)<k*.6:Math.abs(d)<=k*.5)return true;
  if(kind==='no-heads'||kind==='one-head'&&a<0)return Math.abs(b)<k*.25;
  if(kind==='offset-head'&&a<0)return d>=0&&Math.abs(b-k)<=d*.19;
  return d>=0&&d<8*k&&Math.abs(b)<=d*.19||d>=8*k&&Math.abs(b)<=k*.3;
 };
 for(let x=0;x<size;x++)for(let y=0;y<size;y++){
  if(kind==='broken'&&Math.abs(y-mid)>3*k)continue;
  const u=i?y:x,v=i?x:y;
  if(on(x,y))data.fill(0,4*(v*size+u),4*(v*size+u)+3);
 }
 const tile={width:size,height:size,data};
 const transform=[[1/k,0,13],[0,1/k,27]];
 const focus=[29+offset,43-offset];
 const result=strokes133(tile,transform,focus);
 return {result,tile,transform,mid,half};
}
test('two independent arrow profiles and distinct traces survive rotation and shifts',()=>{
 for(const k of [4,6,8])for(const i of [0,1])for(const shift of [-1,0,1]){
  const {result,mid,half}=drawing(k,i,shift);
  assert.equal(result.status,'PAIR_REVIEW',JSON.stringify({k,i,shift,result}));
  assert(result.review_only&&result.nominal_mm==null&&result.witness_sides===2);
  assert.deepEqual(result.anchors_px.map(p=>p[i]),[mid-half,mid+half]);
  for(const [n,p] of result.source_px.entries())for(const j of [0,1])
    assert(Math.abs(p[j]-((result.anchors_px[n][j]+.5)/k+[13,27][j]-.5))<1e-9);
 }
});
test('a second witness cannot be reconstructed from one thick stripe or from arrow tips',()=>{
 for(const kind of ['single','merged','hatch','text','broken','one-head','no-heads','offset-head'])
  for(const i of [0,1]){
   const {result}=drawing(6,i,0,kind);
   assert(!result.anchors_px&&!result.source_px&&result.review_only,kind);
   if(kind==='merged')assert.equal(result.status,'CHECK_SEPARATION');
  }
 const {tile,transform}=drawing(4,0,0);
 assert.equal(strokes133(tile,transform).status,'CHECK_FOCUS');
 assert.equal(strokes133(tile,[[1,0,0],[0,1,0]],[29,43]).status,'CHECK_SCALE');
});
