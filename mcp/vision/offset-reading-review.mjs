import {dimensionGraph} from './graph.mjs';
import {contains,center,clip} from './regions.mjs';
const anchored=e=>e.kind==='linear'&&e.mm>0&&e.line?.extensions?.every(Boolean)&&
 !e.flags.includes('CHECK_ALTERNATE_LINE');
const supported=e=>anchored(e)&&!e.flags.includes('SCALE_OUTLIER');
const distance=([x,y],[a,b,w,h])=>Math.hypot(Math.max(0,a-x,x-a-w),Math.max(0,b-y,y-b-h));

function overallOnAxis(edges,axis){
 const candidates=edges.filter(e=>supported(e)&&e.line.axis===axis).sort((a,b)=>b.line.length-a.line.length);
 return candidates[0]&&(!candidates[1]||candidates[0].line.length-candidates[1].line.length>5)?candidates[0]:null;
}
export function offsetReadingConflicts(graph,geometry,marks,views,src){
 const through=marks.filter(m=>m.kind==='diameter'&&m.field==='value'&&m.through);
 if(through.length!==1)return [];
 const owners=views.filter(v=>contains(v.box,center(through[0].box)));
 if(owners.length!==1)return [];
 const [view]=owners;
 const circles=geometry.circles.filter(c=>c.support>=.8&&contains(view.box,c.center));
 if(circles.length!==1)return [];
 const [circle]=circles;
 const edges=graph.edges.filter(e=>e.view_id===view.id);
 const outer=['x','y'].map(axis=>overallOnAxis(edges,axis));
 if(outer.some(e=>!e))return [];
 const [sx,sy]=outer.map(e=>e.line.length/e.mm);
 const scale=(sx+sy)/2;
 if(Math.abs(sx-sy)>.06*scale||Math.abs(2*circle.radius-through[0].value*scale)>Math.max(5,.06*through[0].value*scale))return [];
 const questions=[];
 for(const [dim,extent] of outer.entries()){
  const dist=(a,b)=>Math.abs(a-b);
  const matches=[];
  for(const offset of edges){
   if(offset===extent||offset.line?.axis!==extent.line.axis||!anchored(offset)||offset.line.length>=extent.line.length-5)continue;
   for(const side of [0,1]){
    const other=1-side;
    if(offset.line.extensions[side]===extent.line.extensions[side]&&
       dist(offset.line.span[side],extent.line.span[side])<=5&&
       dist(offset.line.span[other],circle.center[dim])<=5)matches.push({offset,side,other});
   }
  }
  if(matches.length!==1)continue;
  const {offset,side,other}=matches[0];
  if(dist(offset.line.length,offset.mm*scale)<=Math.max(5,.08*offset.line.length))continue;
  const companions=edges.filter(e=>e.id!==offset.id&&e.kind==='linear'&&!supported(e)&&e.box&&
   Math.max(e.box[2],e.box[3])<=Math.min(offset.box[2],offset.box[3])*.6&&
   distance(offset.line.anchors[other],e.box)<=Math.max(8,Math.min(15,Math.max(e.box[2],e.box[3]))));
  const [cx,cy]=circle.center,r=circle.radius;
  const boxes=[offset.box,...companions.map(e=>e.box),[cx-r,cy-r,2*r,2*r]];
  const points=offset.line.anchors;
  const crop=clip(Math.min(...boxes.map(b=>b[0]),...points.map(p=>p[0]))-50,
   Math.min(...boxes.map(b=>b[1]),...points.map(p=>p[1]))-50,
   Math.max(...boxes.map(b=>b[0]+b[2]),...points.map(p=>p[0]))+50,
   Math.max(...boxes.map(b=>b[1]+b[3]),...points.map(p=>p[1]))+50,src);
  questions.push({code:'OFFSET_READING_SUPPORT_CONFLICT',review_only:true,view_id:view.id,axis:offset.line.axis,
   ref:offset.id,near_tip_refs:companions.map(e=>e.id),source_box:offset.box,crop,
   endpoints_px:points,extensions:offset.line.extensions,datum_endpoint_px:points[side],centre_endpoint_px:points[other],
   scale_sources:outer.map(e=>e.id),px_per_mm:scale,
   question:'Перечитай надпись у размерной линии от внешней кромки до оси отверстия. Значок на конце линии может быть стрелкой. Если число не удаётся прочитать, запроси уточнение по вырезке.'});
 }
 return questions;
}

export function catalogueOffsetConflicts(record,src,geometry,marks){
 const coverage=record.ocr.managed_reading?.coverage;
 if(!coverage?.complete)return [];
 const views=coverage.zones.filter(z=>z.status==='read'&&z.view_id&&z.raw_box&&
  z.inspection?.source_sha256===record.source.sha256)
  .map(z=>({id:z.view_id,box:z.raw_box,kind:'view',reviewed:true}));
 if(views.length<2||views.length>8||new Set(views.map(v=>v.id)).size!==views.length)return [];
 // Reviewed only for this call to the graph. Never persisted as passport views.
 const graph=dimensionGraph({...record,body:{...record.body,passport:{...record.body.passport,views}}},
  src,geometry,{includeLocations:true});
 return offsetReadingConflicts(graph,geometry,marks,views,src);
}
