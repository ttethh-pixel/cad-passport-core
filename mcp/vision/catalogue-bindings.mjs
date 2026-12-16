import {offsetReadingConflicts} from './offset-reading-review.mjs';
import {contains,center} from './regions.mjs';
import {dimensionGraph} from './graph.mjs';
import {holeDatum144} from './hole-datum144.mjs';

const plausible=e=>e.kind==='linear'&&e.mm>0&&e.line?.extensions?.every(Boolean)&&
 !e.flags.some(f=>f==='SCALE_OUTLIER'||f==='CHECK_ALTERNATE_LINE');
const inBox=(view,box)=>contains(view.box,center(box));

export function plateBindingCandidate(graph,geometry,marks,views,src){
 const bores=marks.filter(m=>m.kind==='diameter'&&m.field==='value'&&m.through);
 if(bores.length!==1)return null;
 const bore=bores[0];
 const top=views.filter(v=>inBox(v,bore.box));
 if(top.length!==1)return null;
 const [view]=top;
 // Rank the written dimensions by the extent of their witness lines in this view.
 const envelope=axis=>{
  const spans=graph.edges.filter(e=>e.view_id===view.id&&e.line?.axis===axis&&plausible(e))
   .sort((a,b)=>b.line.length-a.line.length);
  return spans[0]&&(!spans[1]||spans[0].line.length-spans[1].line.length>5)?spans[0]:null;
 };
 const x=envelope('x'),y=envelope('y');
 if(!x||!y)return null;
 const front=graph.edges.filter(e=>e.view_id&&e.view_id!==view.id&&e.line?.axis==='y'&&plausible(e));
 if(front.length>8)return null;
 const matches=[];
 for(const z of front){
  const size_mm=[x.mm,y.mm,z.mm];
  const p=holeDatum144({size_mm,ops:[['block'],['hole']]},graph,geometry,marks,views,src);
  if(!p?.leader||p.stock_projection?.thickness_ref!==z.id||
     p.coordinates[0].overall_ref!==x.id||p.coordinates[1].overall_ref!==y.id)continue;
  matches.push({size_mm,p,z});
 }
 if(matches.length!==1)return null;
 const [{size_mm,p,z}]=matches;
 const [cx,cy]=p.coordinates;
 const zView=views.find(v=>v.id===z.view_id);
 return {
  kind:'rectangular_plate_with_one_through_bore',review_only:true,ready_for_construction:false,
  size_mm,datum:p.basis,
  views:[view,zView].map(v=>({id:v.id,box:v.box,role:v===view?'plan_candidate':'elevation_candidate'})),
  refs:{x:x.id,y:y.id,thickness:z.id,diameter:bore.ref,cx:cx.expression,cy:cy.expression},
  evidence:{
   dimensions:[x,y,z].map(e=>({ref:e.id,view_id:e.view_id,axis:e.line.axis,anchors_px:e.line.anchors,
    extensions:e.line.extensions,flags:e.flags})),
   offsets:p.coordinates.map(v=>({...v,view_id:view.id})),
   diameter:{ref:bore.ref,view_id:view.id,source_box:bore.box,leader:p.leader,circle_px:p.circle_px},
   projected_width:p.stock_projection.pair,hidden_walls:p.bore_projection
  }
 };
}
export function catalogueBindingReview(r,src,geometry,marks){
 const coverage=r.ocr.managed_reading?.coverage;
 if(!coverage?.complete)return {bindings:[],questions:[]};
 const zones=coverage.zones.filter(z=>z.status==='read'&&z.view_id&&z.raw_box&&z.inspection?.source_sha256===r.source.sha256);
 const views=zones.map(z=>({id:z.view_id,box:z.raw_box,kind:'view',reviewed:true}));
 if(views.length<2||views.length>8||new Set(views.map(v=>v.id)).size!==views.length)return {bindings:[],questions:[]};
 // Projection and dimension helpers expect this flag. The temporary view list
 // is never persisted as a reviewed drawing view.
 const graph=dimensionGraph({...r,body:{...r.body,passport:{...r.body.passport,views}}},src,geometry,{includeLocations:true});
 const candidate=plateBindingCandidate(graph,geometry,marks,views,src);
 return {bindings:candidate?[candidate]:[],questions:candidate?[]:offsetReadingConflicts(graph,geometry,marks,views,src)};
}
