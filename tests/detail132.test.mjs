import {detail132} from '../mcp/vision/detail132.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

function fixture(i,h,type,hasPdf){
 const size=160,data=new Uint8Array(size*size*4).fill(255);
 const src={width:size,height:size,data};
 const pair=(a,b)=>i?[b,a]:[a,b];
 const f=72,focus_px=pair(f,f);
 const box=[...pair(88,72-h),...pair(20,h)];
 const labels=[{id:'A',rotation:i*90,box}];
 const source_box_px=[...pair(69,71-h),...pair(41,h+8)];
 const sheet={dimensions:{links:[],detail128:{review_only:true,requests:[{label_id:'A',focus_px,source_box_px}]}}};
 for(let v=-h;v<=h;v++)for(let u=-h;u<=h;u++){
   if(type==='partial'&&Math.abs(v)>1)continue;
   const ink=type==='single'?u===0:type==='bar'?Math.abs(u)<=h*.4:Math.abs(u)<=Math.floor(h/8);
   if(!ink)continue;
   const [x,y]=pair(f+u,f+v),n=4*(size*y+x);
   data.fill(0,n,n+3);
 }
 if(type==='duplicate')labels.push({...labels[0]});
 if(type==='bound')sheet.dimensions.links.push({label_id:'A'});
 if(type==='out')sheet.dimensions.detail128.requests[0].source_box_px=[-1,0,12,32];
 detail132(src,sheet,labels,hasPdf);
 return sheet.dimensions;
}

test('detail request preserves the caption and both sides of a stroke, never a measurement',()=>{
 for(const i of [0,1])for(const h of [8,12,16])for(const pdf of [true,false]){
  const d=fixture(i,h,'pair',pdf);
  assert.equal(d.detail132.accepted,1);
  const r=d.detail128.requests[0],b=r.source_box_px;
  assert.equal(r.direction,i?'vertical':'horizontal');
  assert(r.review_only);
  assert(!d.links.length&&r.nominal_mm==null);
  for(const region of [r.stroke_box_px,r.text_box_px])
   assert([0,1].every(k=>region[k]>=b[k]&&region[k]+region[k+2]<=b[k]+b[k+2]));
  if(pdf)assert.deepEqual(r.next,{tool:'tflex_detect_labels',pdf_box:b});
  else assert.deepEqual(r.next,{request:'SOURCE_DETAIL'});
 }
});
test('refuse a thin singleton, broad contour, interrupted stroke or ambiguous caption',()=>{
 for(const issue of ['single','bar','partial','duplicate','out','bound']){
  const d=fixture(0,14,issue,true);
  assert.equal(d.detail132.accepted,0,issue);
  assert(!d.detail128&&d.detail132.held.length===1);
 }
});
