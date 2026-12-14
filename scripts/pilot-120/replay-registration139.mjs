// Registration diagnostics only. The independent geometrical annotations are compared after evaluation.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {decode} from '../../mcp/dsh-raster.mjs';
import {contourCaptionViews138} from '../../mcp/vision/contour-caption138.mjs';
import {registerChain139} from '../../mcp/vision/chain-registration139.mjs';

const [bracket,shaft,original,jpeg]=process.argv.slice(2);
assert(bracket&&shaft&&original&&jpeg,'Pass observed MCP output directories for 2010 75%, 2011 75%, 2011 original and 2011 JPEG');
const inputs=[
 {dir:bracket,id:2010,variant:'75%',recovered:true,expect:[308,672],inner:[363,399,581,617]},
 {dir:shaft,id:2011,variant:'75%',expect:[233,891],inner:[658,692]},
 {dir:original,id:2011,variant:'original',expect:[311,1188],inner:[922]},
 {dir:jpeg,id:2011,variant:'JPEG',expect:null}
];
const output=[];
for(const item of inputs){
 const read=f=>JSON.parse(fs.readFileSync(path.join(item.dir,f),'utf8'));
 const sheet=read('interpret_sheet.json'),prepared=read('prepare_drawing_passport.json');
 const source=path.join(item.dir,fs.readdirSync(item.dir).find(n=>/^source\./.test(n)));
 const sha256=createHash('sha256').update(fs.readFileSync(source)).digest('hex');
 assert.equal(sha256,prepared.source.sha256);
 const src=await decode(source);
 if(item.recovered){
  // Re-run the original candidate geometry stage, without setting roles or dimensions.
  sheet.caption138??={views:contourCaptionViews138(src,sheet.material.views)};
 }
 const view_id=item.recovered?
  sheet.caption138.views.find(v=>v.box[2]>src.width*.2&&v.box[1]>src.height*.5)?.id:
  sheet.material.views.filter(v=>v.box[2]>src.width*.35).sort((a,b)=>b.box[1]-a.box[1])[0]?.id;
 assert(view_id,item.variant);
 const start=performance.now();
 const registration=registerChain139(src,sheet,{view_id,direction:'horizontal'});
 const ms=performance.now()-start;
 if(item.expect){
  assert(registration&&registration.orientation==='unresolved'&&registration.certainty==='projection_review');
  for(const bounds of [registration.view_extent_px,registration.peer_extent_px]){
   assert(bounds.every((px,i)=>Math.abs(px-item.expect[i])<=2));
  }
  assert(item.inner.every(px=>registration.stations.some(s=>Math.abs(px-s.position_px)<=2)));
 }else assert.equal(registration,null);
 output.push({id:item.id,variant:item.variant,sha256,view_id,ms,registration});
}
console.log(JSON.stringify(output,null,2));
