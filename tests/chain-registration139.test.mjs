import assert from 'node:assert/strict';
import test from 'node:test';
import {registerChain139} from '../mcp/vision/chain-registration139.mjs';

function raster(){
 const width=330,height=320,data=new Uint8Array(width*height*4).fill(255);
 const paint=(x,y)=>data.set([80,245,245,255],(y*width+x)*4);
 function rectangle([x,y,w,h],stations){
  for(let i=x;i<x+w;i++){paint(i,y);paint(i,y+h-1)}
  for(const i of [x,x+w-1,...stations])for(let j=y;j<y+h;j++)paint(i,j);
 }
 return {width,height,data,rectangle};
}

function sheet(views){
 return {material:{views:views.map(([id,box])=>({id,box,boundaries:[]}))},
  roles:{views:views.map(([id])=>({id,role:'unknown'}))}};
}
const query={view_id:'a',direction:'horizontal'};
const two=[['a',[33,32,141,43]],['b',[53,140,141,43]]];
const range1=[45,32,141,43],range2=[45,140,141,43];

test('recovers common visible stations when both coarse boxes are displaced',()=>{
 const src=raster(),s=sheet(two);
 for(const box of [range1,range2])src.rectangle(box,[79,103,156]);
 const result=registerChain139(src,s,query);
 assert(result&&result.certainty==='projection_review');
 assert.equal(result.orientation,'unresolved');
 assert.equal(result.peer_view_id,'b');
 assert.deepEqual(result.view_extent_px,[45,185]);
 assert.deepEqual(result.stations.map(x=>x.position_px),[79,103,156]);
 assert(!('role' in result));
});

test('aligned native boxes with no native station evidence are not rescued by colour',()=>{
 const src=raster();
 for(const box of [range1,range2])src.rectangle(box,[79,103,156]);
 assert.equal(registerChain139(src,sheet([['a',range1],['b',range2]]),query),null);
});

test('same coloured extents without two matching interior stations do not establish registration',()=>{
 const src=raster();
 src.rectangle(range1,[79,103,156]);src.rectangle(range2,[79,118,141]);
 assert.equal(registerChain139(src,sheet(two),query),null);
});

test('two equally plausible peers leave the certificate unresolved',()=>{
 const src=raster();
 const last=[45,236,141,43];
 for(const box of [range1,range2,last])src.rectangle(box,[79,103,156]);
 assert.equal(registerChain139(src,sheet([...two,['c',[36,236,141,43]]]),query),null);
});

test('colour-only contour remains evidence for review and does not become a material view',()=>{
 const src=raster(),s=sheet([['isolated',[250,140,48,60]]]);
 const recovered={id:'colour-candidate',box:range1,review_only:true};
 s.caption138={views:[recovered]};
 for(const box of [range1,range2])src.rectangle(box,[79,103,156]);
 src.rectangle([82,40,27,25],[89,98]);
 const result=registerChain139(src,s,{...query,view_id:recovered.id});
 assert(result&&result.source==='registered_colour_contours');
 assert.equal(result.orientation,'unresolved');
 assert.equal(s.material.views.length,1);
 assert.equal(s.roles.views.length,1);
});
