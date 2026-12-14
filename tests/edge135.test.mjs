import test from 'node:test';
import assert from 'node:assert/strict';
import {edge135} from '../mcp/vision/edge135.mjs';

function setup({inner=false,rotate=false}={}){
 const size=160,data=Buffer.alloc(size*size*4,255),src={width:size,height:size,data};
 const xy=(x,y)=>rotate?[y,x]:[x,y];
 const rect=(x,y,w,h,white=false)=>{
  for(let i=x;i<x+w;i++)for(let j=y;j<y+h;j++){
   const [u,v]=xy(i,j),k=(v*size+u)*4;
   data.fill(white?255:0,k,k+3);
  }
 };
 const u=inner?89:118,z=inner?128:98;
 rect(u,8,1,21);
 rect(u-1,34,2,z-33);
 for(const y of [34,z])rect(47,y,u-46,1);
 rect(47,34,1,z-33);
 rect(58,73,7,7);
 const anchors=[xy(47,15),xy(u,15)];
 const key={label_id:'label',view_id:'projection',axis:rotate?'Y':'X'};
 const link={...key,kind:'step',anchors,arrow_evidence:[true,true],status:'review',nominal_mm:null};
 const datum={...key,status:'review',from:'edge',to:'unknown',evidence:[
  {kind:'edge',source:'raster_return',interval_px:[34,z],turn:1,point_px:anchors[0]},
  {kind:'unknown',source:'unverified_support',point_px:anchors[1]}]};
 const view={id:key.view_id,box:[...xy(14,34),...xy(105,95)],boundaries:[]};
 const sheet={material:{views:[view]},dimensions:{links:[link],datums123:[datum],ambiguous:[]}};
 const check=()=>{
  const input=structuredClone(sheet);
  edge135(src,sheet,[]);
  assert.deepEqual(sheet.dimensions.links,input.dimensions.links);
  assert.deepEqual(datum.evidence[0],input.dimensions.datums123[0].evidence[0]);
  assert.equal(datum.status,'review');
  return datum.evidence[1];
 };
 return {rect,datum,check,view,sheet,link};
}
for(const rotate of [true,false]){
 test('recessed silhouette, transpose='+rotate,()=>{
  const t=setup({rotate}),result=t.check();
  assert.equal(result.kind,'outer');
  assert.deepEqual(result.support_px,rotate?[34,118]:[118,34]);
  assert.equal(result.path.gap,5);
  assert.deepEqual(t.check(),result);
 });
 test('an enclosed step with two opposite returns, transpose='+rotate,()=>{
  const t=setup({rotate,inner:true});
  const e=t.check();
  assert.equal(e.kind,'edge');
  assert.equal(e.source,'closed_rail135');
 });
}
for(const [name,modify] of [
 ['hidden',({view})=>view.boundaries.push({axis:'y',layer:'hidden',coordinate_px:118})],
 ['hatch',({view})=>view.boundaries.push({axis:'y',layer:'hatch',coordinate_px:118})],
 ['axis',({view})=>view.boundaries.push({axis:'y',layer:'axis',coordinate_px:118})],
 ['adjacent view',({sheet})=>sheet.material.views.push({id:'next',box:[96,20,44,9]})],
 ['broken extension',({rect})=>rect(118,21,1,3,true)],
 ['broken edge',({rect})=>rect(117,57,2,6,true)],
 ['crossing line',({rect})=>rect(117,99,2,29)],
 ['shaded region',({rect})=>{for(let i=41;i<96;i+=3)rect(113,i,4,1)}],
 ['different wall on same extension',({rect})=>rect(117,107,2,18)],
 ['ambiguous link',({sheet})=>sheet.dimensions.ambiguous.push('label')],
 ['conditional support',({datum})=>datum.conditional126='review'],
 ['one arrow',({link})=>link.arrow_evidence[1]=false],
 ['conflicting support',({datum})=>datum.evidence[1].source='competing_supports'],
 ['stale anchors',({datum})=>datum.evidence[1].point_px=[115,15]]
]){
 test('reject '+name,()=>{const t=setup();modify(t);assert.equal(t.check().kind,'unknown')});
}
test('reject closed step interrupted on either side despite two apparent turns',()=>{
 for(const y of [34,128]){
  const t=setup({inner:true});
  t.rect(61,y,3,1,true);
  // A second stroke beyond each return makes this a crossing, not a corner.
  t.rect(90,y,20,1);
  assert.equal(t.check().kind,'unknown');
 }
});
