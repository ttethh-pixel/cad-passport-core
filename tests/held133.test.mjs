import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {held133,context133} from '../mcp/vision/held133.mjs';
const {PNG}=createRequire(new URL('../mcp/package.json',import.meta.url))('pngjs');

function sample(i=0,flip=false){
 const point=(u,t)=>i?[t,u]:[u,t];
 const width=360,height=360,data=Buffer.alloc(width*height*4,255);
 const mark=(u,t)=>{
  const [x,y]=point(u,t);
  data.fill(0,4*(x+width*y),4*(x+width*y)+3);
 };
 for(let u=50;u<=190;u++)mark(u,140);
 for(let n=3;n<=8;n++)for(let t=1;t<=(n>=6?2:1);t++)for(let dir of [-1,1]){
   mark(50+n,140+dir*t);mark(190-n,140+dir*t);
 }
 const anchors=[point(50,140),point(190,140)];
 const label_id='q',view_id='front',axis=i?'Z':'X';
 const box=[...point(108,130),...point(24,20)];
 const l={view_id,axis,label_id,box,kind:'step',nominal_mm:null,origin:'paired_shaft',status:'review',anchors};
 const evidence=[{point_px:anchors[0],kind:'outer',source:'single_witness',trace:{side:0,length:33,gap:6}},
  {point_px:anchors[1],kind:'axis',source:'projected_center',projections:[{view_id:'peer',transfer:'aligned',raster:false,centers_px:[point(190,275)],radius_px:10}]}];
 if(flip){anchors.reverse();evidence.reverse()}
 const a={label_id,view_id,axis,status:'review',from:evidence[0].kind,to:evidence[1].kind,conditional126:'ALTERNATE_SHAFT_REVIEW',evidence};
 const dimensions={links:[l],ambiguous:[label_id],datums123:[a],
  alternate_review:[{...l,kind:'overall',anchors:[point(50,100),point(300,100)]}]};
 const views=[{id:view_id,role:'front',axes:['X','Z'],shared:[{axis:i?'y':'x',with:'peer'}]},
  {id:'peer',role:i?'side':'plan',axes:i?['Y','Z']:['X','Y']}];
 const sheet={dimensions,roles:{views},material:{views:views.map(({id},k)=>({id,box:[...point(50,60+k*180),...point(251,60)]}))}};
 return {src:{width,height,data},sheet,labels:[{id:label_id,rotation:i*90,reading_box120:box}]};
}
test('only independent transverse centre, outer witness and both tapered arrows release a reading',()=>{
 for(const i of [0,1])for(const flip of [false,true]){
  const {src,sheet,labels}=sample(i,flip);
  sheet.roles.views.reverse();
  held133(src,sheet,labels);
  assert.deepEqual(sheet.dimensions.ambiguous,[]);
  assert.equal(sheet.dimensions.links[0].status,'review');
  assert.equal(sheet.dimensions.links[0].nominal_mm,null);
  assert.equal(sheet.dimensions.held133.released.length,1);
  assert.throws(()=>context133(src,sheet,'q'),/UNKNOWN_HELD/);
 }
});
test('reject unknown axes, swapped views, missing geometry and a second row touching the label',()=>{
 for(const change of [
   ({sheet:s})=>s.roles.views[0].axes=null,
   ({sheet:s})=>s.roles.views[0].role='side',
   ({sheet:s})=>s.roles.views[1].axes=['Y','Z'],
   ({sheet:s})=>s.dimensions.datums123[0].evidence[0].trace.gap=90,
   ({sheet:s})=>s.dimensions.datums123[0].evidence[1].projections[0].raster=true,
   ({sheet:s})=>s.dimensions.alternate_review[0].anchors=[[51,136],[250,136]],
   ({sheet:s})=>s.dimensions.truncated=true,
   ({labels:l})=>l[0].rotation=90,
   ({src:s})=>s.data.fill(255)
 ]){
   const f=sample();change(f);
   held133(f.src,f.sheet,f.labels);
   assert.deepEqual(f.sheet.dimensions.ambiguous,['q']);
 }
});
test('collapse duplicate spans but show both text boxes, preserving original pixels and raster transform',()=>{
 const {src,sheet,labels}=sample();
 const before=Buffer.from(src.data),d=sheet.dimensions;
 const h=d.alternate_review[0];
 d.alternatives126=[{label_id:'q',hits:[{...h,label_id:'neighbor',box:[8,20,25,12],anchors:[...h.anchors].reverse()}]}];
 d.datums123[0].evidence[0].kind='unknown';
 held133(src,sheet,labels);
 const ctx=context133(src,sheet,'q');
 assert.equal(d.held133.items[0].collapsed,1);
 assert.equal(ctx.candidates.length,2);
 assert.equal(ctx.neighbors[0].label_id,'neighbor');
 assert(ctx.crop[0]<=8&&ctx.crop[1]<=20);
 const image=PNG.sync.read(Buffer.from(ctx.png,'base64'));
 assert.equal(image.width,ctx.width);
 assert.deepEqual(ctx.source_from_image,[[1,0,ctx.crop[0]],[0,1,ctx.crop[1]]]);
 assert.deepEqual(before,src.data);
});