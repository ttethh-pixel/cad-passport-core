import {projection} from './checks.mjs';
import {createHash} from 'node:crypto';

// Only the X extent is common to the plan and elevation in this profile.
// The vertical thickness of the elevation cannot be proved by the plan.
const cache=new WeakMap();
export function plateCrossCheck(r,graph,g,marks,src,proof){
 const stock=r.body.passport.engineering?.construction?.[0];
 if(stock?.type!=='block'||typeof stock.size?.[0]!=='string')return;
 const f=r.body.features.find(o=>o.id===stock.feature_id);
 const p=f?.parameters?.[stock.size[0].split('.')[1]];
 const key=createHash('sha256').update(JSON.stringify([r.source.sha256,stock.size[0],f?.view_ids,
   r.body.passport.views,r.body.passport.engineering.size_mm,p?.value,p?.unit,p?.candidate_ids,
   p?.source_ref??p?.candidate_ids?.[0],proof,graph.edges,marks])).digest('hex');
 const previous=cache.get(src);
 if(previous?.key===key)return previous.result;
 const result=checkExtent(r,graph,g,marks,proof);
 cache.set(src,{key,result});
 return result;
}
function checkExtent(r,graph,g,marks,proof){
 const ir=r.body.passport.engineering;
 const [block,hole]=ir?.construction??[];
 if(ir?.construction?.length!==2||block.type!=='block'||hole.type!=='hole'||hole.axis!=='Z'||!hole.through||
    typeof block.size?.[0]!=='string'||!Array.isArray(ir.size_mm)||ir.size_mm.length!==3||!ir.size_mm.every(v=>Number.isFinite(v)&&v>0))return;
 const parameter=block.size[0],f=r.body.features.find(o=>o.id===block.feature_id);
 const param=f?.parameters[parameter.split('.')[1]];
 const views=r.body.passport.views.filter(v=>v.reviewed&&v.kind==='view'&&f?.view_ids.includes(v.id));
 const info={parameter,source_revision:r.revision,view_ids:views.map(v=>v.id),axis:'X'};
 const stop=reason=>({...info,reason,verified:false});
 if(views.length<2)return stop('NO_SECOND_REVIEWED_VIEW');
 if(views.length!==2||new Set(info.view_ids).size!==2)return stop('AMBIGUOUS_VIEWS');

 const pair=proof?.stock_projection?.pair;
 if(!pair||!proof.leader||!proof.bore_projection)return stop('SUPPORT_PAIR_NOT_UNIQUE');
 const ref=proof.coordinates[0].overall_ref;
 const mark=marks.find(m=>m.ref===ref);
 const edge=graph.edges.find(e=>e.id===ref);
 // When arrow pixels are indistinct, require BOTH extension lines to
 // physically reach both outside corners on the source view.
 const y=proof.coordinates[1].supports.overall.map(v=>v[1]);
 const landmarks=[pair.first.origin,pair.first.target];
 const sides=edge?.line?.extensions?.map(id=>g.segments.find(t=>t.id===id));
 const vertical=(t,i)=>t?.axis==='y'&&Math.abs(t.a[0]-landmarks[i][0])<=4&&Math.abs(t.b[0]-landmarks[i][0])<=4;
 const fullHeight=t=>Math.min(t.a[1],t.b[1])<=Math.min(...y)+4&&Math.max(t.a[1],t.b[1])>=Math.max(...y)-4;
 const contacts=(edge?.line?.outer_support??edge?.line?.local_outer_support)?.contacts;
 const detached=contacts?.length===2&&edge.line.arrow_evidence?.length===2&&edge.line.arrow_evidence.every(Boolean)&&
  sides?.length===2&&sides.every((t,i)=>{
   const p=contacts[i],lo=Math.min(...y),hi=Math.max(...y),gap=Math.max(7,Math.min(22,(hi-lo)*.08));
   if(!vertical(t,i)||Math.abs(p[0]-landmarks[i][0])>4||!g.segments.some(w=>w.id!==t.id&&vertical(w,i)&&fullHeight(w)))return false;
   if(landmarks[i][1]<Math.min(t.a[1],t.b[1])-4||landmarks[i][1]>Math.max(t.a[1],t.b[1])+4)return false;
   return Math.abs(p[1]-lo)<=4&&Math.min(t.a[1],t.b[1])<lo-5&&Math.max(t.a[1],t.b[1])<=lo+4&&lo-Math.max(t.a[1],t.b[1])<=gap||
    Math.abs(p[1]-hi)<=4&&Math.max(t.a[1],t.b[1])>hi+5&&Math.min(t.a[1],t.b[1])>=hi-4&&Math.min(t.a[1],t.b[1])-hi<=gap;
  });
 const direct=sides?.length===2&&sides.every((t,i)=>vertical(t,i)&&fullHeight(t));
 const walls=y.every(v=>g.segments.some(t=>t.axis==='x'&&Math.abs(t.a[1]-v)<=4&&Math.abs(t.b[1]-v)<=4&&
  Math.abs(t.a[0]-landmarks[0][0])<=4&&Math.abs(t.b[0]-landmarks[1][0])<=4));
 if((!direct&&!detached)||!walls)return stop('UNPROVED_OUTSIDE_CORNERS');
 info.source_extensions=edge.line.extensions;
 Object.assign(info,{ref,box:mark?.box,value:mark?.value,pair:{...pair,feature_id:f.id},walls:proof.bore_projection.wall_x_px});
 if(!mark||mark.kind!=='linear'||mark.unit!=='mm'||mark.field!=='value'||!edge||edge.view_id!==pair.first.view_id||
   edge.line?.axis!=='x'||edge.line.extensions?.length!==2||new Set(edge.line.extensions).size!==2||edge.flags.some(flag=>!['CHECK_ENDPOINTS','NO_INDEPENDENT_SCALE'].includes(flag))||
   !param||!['mm','мм'].includes(param.unit)||parameter!==f.id+'.'+parameter.split('.')[1]||
   param.value!==mark.value||mark.value!==ir.size_mm[0]||param.candidate_ids?.length!==1||
   param.candidate_ids[0]!==ref||param.source_ref!==undefined&&param.source_ref!==ref)
  return stop('SOURCE_OR_AXIS_CONFLICT');
 const side=pair.second;
 const spans=graph.edges.filter(e=>e.view_id===side.view_id&&e.line?.axis==='x'&&e.kind==='linear'&&
   e.line.span?.length===2&&e.line.span.every((v,i)=>Math.abs(v-[side.origin[0],side.target[0]][i])<=5));
 if(spans.length>1)return stop('AMBIGUOUS_SECOND_SPAN');
 if(spans.some(e=>e.mm!==mark.value||e.flags.length))return stop('SECOND_SPAN_CONFLICT');
 let match;
 try{match=projection(r,info.pair)}catch{return stop('INVALID_LANDMARKS')}
 info.match=match;
 if(match.status!=='consistent_candidate'||[match.first,match.second].some(s=>Math.abs(s.mm-mark.value)>match.tolerance_mm))
  return stop('PROJECTED_SIZE_CONFLICT');
 if(edge.flags.includes('NO_INDEPENDENT_SCALE')){
  const {thickness_ref,front_y_px}=proof.stock_projection;
  const thickness=marks.find(m=>m.ref===thickness_ref),vertical=graph.edges.find(e=>e.id===thickness_ref);
  const independent=thickness_ref&&thickness_ref!==ref&&thickness?.kind==='linear'&&thickness.unit==='mm'&&thickness.field==='value'&&
   thickness.value===ir.size_mm[2]&&vertical?.view_id===side.view_id&&vertical.mm===thickness.value&&vertical.kind==='linear'&&
   vertical.line?.axis==='y'&&vertical.line.extensions?.length===2&&new Set(vertical.line.extensions).size===2&&vertical.line.extensions.every(Boolean)&&
   vertical.line.arrow_evidence?.length===2&&vertical.line.arrow_evidence.every(Boolean)&&vertical.flags.every(f=>f==='NO_INDEPENDENT_SCALE')&&
   front_y_px?.length===2&&vertical.line.span?.length===2&&front_y_px.every((p,i)=>Math.abs(p-vertical.line.span[i])<=5)&&
   Math.abs((front_y_px[1]-front_y_px[0])/thickness.value-side.px_per_mm)<1e-6;
  if(!independent)return stop('NO_INDEPENDENT_SCALE');
  info.independent_scale_ref=thickness_ref;
 }
 return {...info,verified:true,reason:'TWO_VIEW_SUPPORTS'};
}
