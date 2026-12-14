import test from 'node:test';
import assert from 'node:assert/strict';
import {raster131} from '../mcp/vision/raster131.mjs';
import {local122} from '../mcp/vision/local122.mjs';

function drawing({vertical=false,ink=230,core=5,shift=0}={}){
 const width=220,height=220,data=Buffer.alloc(width*height*4,255);
 const put=(u,v,t)=>{const k=4*(vertical?(u+shift)*width+v:v*width+u+shift);data.fill(t,k,k+3)};
 for(let u=24;u<=164;u++)put(u,35,core);
 for(const x of [24,164]){
  for(let v=26;v<=70;v++)put(x,v,ink);
  for(let d=1;d<=14;d++)for(let v=-Math.floor(d/4);v<=Math.floor(d/4);v++)
   put(x+(x===24?1:-1)*d,35+v,v?ink:core);
 }
 const labels=[{id:'caption',box:vertical?[23,85+shift,10,18]:[85+shift,23,18,10],rotation:vertical?90:0}];
 const local122={local_links:[{label_id:'seed',view_id:'V',anchors:[[101,132],[178,132]]}],questions:[]};
 const sheet={roles:{layout:null,views:[{id:'V',axes:null}]},
  material:{views:[{id:'V',box:vertical?[70,24+shift,70,140]:[24+shift,70,140,70]}]},
  dimensions:{links:[],local122}};
 return [{width,height,data},sheet,labels];
}

test('a faint witness supplements local evidence, never invents global dimensions',()=>{
 for(const vertical of [false,true])for(const shift of [0,13,25]){
  const [src,sheet,labels]=drawing({vertical,shift}),before=Buffer.from(src.data);
  assert.equal(local122(src,labels,sheet).local_links.length,0);
  raster131(src,sheet,labels);
  raster131(src,sheet,labels);
  const local=sheet.dimensions.local122;
  assert.equal(local.local_links.length,2);
  const extra=local.local_links[1];
  assert(extra.raster131.review_only&&!extra.axis&&!extra.nominal_mm);
  assert.equal(extra.span_px,140);
  assert.deepEqual(local.questions[0].label_ids,['caption']);
  assert.deepEqual(sheet.dimensions.links,[]);
  assert.deepEqual(before,src.data);
 }
});
test('single-threshold, pale, assigned, unseeded and pending cases stay untouched',()=>{
 for(const opt of [{ink:241},{core:200},{ink:255},{assigned:1},{seedless:1},{pending:1},{frame:1}]){
  const [src,sheet,labels]=drawing(opt);
  if(opt.assigned)sheet.roles.layout='candidate';
  if(opt.seedless)sheet.dimensions.local122.local_links=[];
  if(opt.pending)sheet.dimensions.local122.pending=[{label_id:'adjacent',anchors:[[24,35],[164,35]]}];
  if(opt.frame)sheet.dimensions.frame_review=[{label_id:'caption'}];
  const before=structuredClone(sheet);
  raster131(src,sheet,labels);
  assert.deepEqual(sheet,before);
 }
});
