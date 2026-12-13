// The circular face fixes a candidate diameter. Only a longitudinal view
// with paired walls can supply lengths. Distances remain in sheet pixels.
import {materialEvidence} from './material110.mjs';

const planes={front:['X','Z'],plan:['X','Y'],side:['Y','Z']};
const names=['X','Y','Z'];
const near=(a,b,t=4)=>Math.abs(a-b)<=t;
const equal=(a,b,t)=>a.length===b.length&&a.every((n,i)=>near(n,b[i],t));
const mid=(box,i)=>box[i]+box[i+2]/2;
const round=n=>Math.round(n*10)/10;
const unique=(a,same)=>a.filter((v,i)=>!a.slice(0,i).some(x=>same(x,v)));

// Normalize the projected axis to an image coordinate increasing right
// or down. The Y direction can be mirrored by the projection convention.
function elevation(view,axes,normal,faceAxes,face){
 const axial=axes.indexOf(normal),radial=1-axial,i=faceAxes.indexOf(axes[radial]);
 const box=view.box,span=box[radial+2],length=box[axial+2];
 if(i<0||!near(span,face.box[i+2],Math.max(5,.035*span))||length<16)return;
 const rails=[],cross=[];
 for(const b of view.boundaries.slice(0,256)){
  const line={id:b.id,layer:b.layer,side:b.material_side,u:b.coordinate_px,
   a:b.interval_px[0],b:b.interval_px[1]};
  if(b.axis===['x','y'][axial]){
   line.a-=box[axial];line.b-=box[axial];rails.push(line);
  }else{
   line.u-=box[axial];cross.push(line);
  }
 }
 return {id:view.id,axial,radial,i,span,length,rails,cross,center:mid(box,radial)};
}

function pairs(v,u,r,internal){
 const t=Math.min(4,.28*r),result=[];
 const sides=[-1,1].map(sign=>v.rails.filter(l=>{
  if(!near(l.u,u+sign*r,t))return false;
  const outside=sign<0?'min':'max';
  if(internal)return l.side?l.side===outside:l.layer==='hidden';
  return l.layer==='outer'&&l.side!==outside;
 }).slice(0,16));
 for(const left of sides[0])for(const right of sides[1]){
  if(!near(left.a,right.a)||!near(left.b,right.b))continue;
  const start=Math.max(0,left.a,right.a),end=Math.min(v.length,left.b,right.b);
  if(end-start<6)continue;
  if(result.some(p=>near(p.start,start)&&near(p.end,end)))continue;
  result.push({start,end,wall_ids:[left.id,right.id],layers:[left.layer,right.layer]});
 }
 return result;
}

// A shorter pair without a transverse closing edge may just be interrupted
// hidden lines. An edge continuing past the wall is not a bore floor.
function blind(v,u,r){
 const hits=[];
 for(const pair of pairs(v,u,r,true)){
  const first=near(pair.start,0),last=near(pair.end,v.length);
  if(first&&last)return {through:true};
  if(first===last)continue;
  const stop=first?pair.end:pair.start;
  const floor=v.cross.find(l=>near(l.u,stop,3)&&near(l.a,u-r,3)&&near(l.b,u+r,3)&&
   (l.layer==='hidden'||l.layer==='inner'||l.side)&&(!l.side||l.side===(first?'max':'min')));
  if(!floor)continue;
  hits.push({...pair,view:v.id,floor_id:floor.id,depth_px:round(first?floor.u:v.length-floor.u),
   entry_edge:v.axial?(first?'top':'bottom'):(first?'left':'right')});
 }
 return hits.length>1?{ambiguous:true}:hits[0];
}

function bore(face,f,normal,views,rims){
 const evidence=[];
 for(const v of views){
  const offset=f.center[v.i]-mid(face.box,v.i);
  // A shared dimension folded from vertical to horizontal has two possible
  // directions. An off-centre opening cannot be assigned from that view alone.
  if(v.i!==v.radial&&Math.abs(offset)>2)continue;
  // Two openings may collapse onto the same pair of projected walls.
  if(rims.some(o=>o!==f&&near(o.radius,f.radius,3)&&near(o.center[v.i],f.center[v.i],3)&&
    !near(o.center[1-v.i],f.center[1-v.i],4)))continue;
  const hit=blind(v,v.center+offset,f.radius);
  if(!hit)continue;
  if(hit.ambiguous||hit.through)return;
  evidence.push(hit);
 }
 if(!evidence.length)return;
 const {depth_px,entry_edge}=evidence[0];
 if(evidence.some(e=>!near(e.depth_px,depth_px)||normal!=='Y'&&e.entry_edge!==entry_edge))return;
 const entry=!normal||normal==='Y'?null:['top','right'].includes(entry_edge)?'max':'min';
 return {kind:'blind_bore',operation:'blind',normal,view:face.id,center_px:f.center,
  diameter_px:round(2*f.radius),depth_px,entry,evidence};
}

function stepped(v,radii){
 const u=v.center,span=v.span;
 const bands=radii.flatMap(r=>pairs(v,u,r,false).map(p=>({...p,r})));
 // Multiple disjoint diameters must tile the axial span. Overlap is an
 // ambiguous contour (e.g. a visible internal edge), not an exterior step.
 bands.sort((a,b)=>a.start-b.start);
 if(bands.length<2||bands.length>12||!near(bands[0].start,0)||!near(bands.at(-1).end,v.length)||
  !near(Math.max(...bands.map(b=>2*b.r)),span,Math.max(5,.035*span)))return;
 const shoulders=[],intervals=[];
 let start=0;
 for(const [i,b] of bands.entries()){
  const next=bands[i+1];
  let end=v.length;
  if(next){
   if(!near(next.start,b.end)||near(b.r,next.r,5))return;
   end=round((b.end+next.start)/2);
   const edges=[-1,1].map(s=>{
    const x=u+s*b.r,y=u+s*next.r;
    return v.cross.find(l=>l.layer!=='hidden'&&near(l.u,end)&&
      l.a<=Math.min(x,y)+3&&l.b>=Math.max(x,y)-3);
   });
   if(edges.some(e=>!e))return;
   shoulders.push([...new Set(edges.map(e=>e.id))]);
  }
  if(end-start<6)return;
  intervals.push({start_px:start,end_px:end,outer_diameter_px:round(2*b.r),wall_ids:b.wall_ids});
  start=end;
 }
 return {view:v.id,from:v.axial?'top':'left',intervals,shoulders};
}

function turning(face,rims,normal,views){
 const radii=unique(rims.filter(f=>f.center.every((n,i)=>near(n,mid(face.box,i)))&&
  2*f.radius<=Math.min(...face.box.slice(2))+5).map(f=>f.radius),(a,b)=>near(a,b));
 if(radii.length<2||radii.length>16)return;
 const evidence=views.map(v=>stepped(v,radii)).filter(Boolean);
 if(!evidence.length)return;
 const sequence=e=>e.intervals.flatMap(b=>[b.end_px-b.start_px,b.outer_diameter_px]);
 const ref=sequence(evidence[0]);
 for(const e of evidence.slice(1)){
  if(equal(sequence(e),ref,5))continue;
  if(normal!=='Y'||!equal(sequence({intervals:e.intervals.slice().reverse()}),ref,5))return;
 }
 // No inner diameter is inferred from absence of linework.
 return {kind:'stepped_rotation',operation:'turn',normal,view:face.id,inner_diameter_px:null,evidence};
}

function describe(h){
 const e=h.evidence[0],id=h.view+'/'+e.view+(h.normal?' ось '+h.normal:' локальная ось');
 if(h.kind==='blind_bore')return id+' blind? Ø'+h.diameter_px+' глубина '+h.depth_px+' от '+e.entry_edge;
 return id+' turn? от '+e.from+' [длина,наружный Ø] '+JSON.stringify(
  e.intervals.map(b=>[round(b.end_px-b.start_px),b.outer_diameter_px]))+'; внутренний Ø проверь';
}

function assignments(report,material){
 const layouts=(report.layout_candidates??[]).filter(l=>l.status==='candidate');
 const lookup=id=>material.views.find(v=>v.id===id);
 if(!layouts.length){
  // A two-view drawing proves a shared direction but not a global CAD
  // frame. Reuse the longitudinal matcher in local coordinates only.
  if(report.layout_candidates?.length)return [];
  const ids=report.views.filter(v=>v.kind_hint!=='possible_axonometric').map(v=>v.id);
  const links=(report.links??[]).filter(l=>l.status==='candidate'&&l.views.every(id=>ids.includes(id)));
  if(ids.length!==2||links.length!==1)return [];
  const [a,b]=links[0].views.map(lookup);
  const k=links[0].shared_axis;
  if(!a||!b||a===b||!['x','y'].includes(k))return [];
  const axes=k==='x'?['X','Z']:['Z','Y'];
  return [[a,b],[b,a]].map(([face,other])=>({face,normal:null,
   others:[elevation(other,axes,'Z',planes.plan,face)].filter(Boolean)}));
 }
 if(layouts.length!==1)return [];
 const roles=Object.keys(planes),views=roles.map(k=>lookup(layouts[0][k]));
 if(views.some(v=>!v)||new Set(views).size!==3)return [];
 return views.map((face,j)=>{
  const axes=planes[roles[j]],normal=names.find(n=>!axes.includes(n));
  const others=views.map((v,k)=>j!==k&&elevation(v,planes[roles[k]],normal,axes,face)).filter(Boolean);
  return {face,normal,others};
 });
}

export function axialEvidence({reading,report,g,src}={}){
 report=reading?.report??report;
 const hypotheses=[],empty={hypotheses,text:''};
 if(!report?.views?.length)return empty;
 const material=reading?.material??materialEvidence({report,g,src});
 for(const {face,normal,others} of assignments(report,material)){
  const rims=(report.features??[]).filter(f=>f.view===face.id&&f.radius>=5).slice(0,80);
  const step=turning(face,rims,normal,others);
  if(step)hypotheses.push(step);
  for(const f of rims){
   if(f.kind_hint==='possible_outer_cylinder'||f.center.some((n,i)=>
     Math.abs(n-mid(face.box,i))+f.radius>face.box[i+2]/2-3))continue;
   const same=c=>c.view===face.id&&equal(c.center_px,f.center,3)&&near(c.diameter_px,2*f.radius);
   if(material.conflicts?.some(same)||material.bores?.some(c=>same(c)&&c.kind==='through_bore'))continue;
   if(reading?.sheet?.voids?.some(c=>c.view===face.id&&equal(c.center,f.center,3)&&near(c.radius,f.radius,2)&&
    (['through_bore','boss','step'].includes(c.kind)||c.warnings?.includes('CONFLICTING_WALLS'))))continue;
   const hole=bore(face,f,normal,others,rims);
   if(hole&&!hypotheses.some(h=>h.view===face.id&&h.center_px&&equal(h.center_px,hole.center_px,3)&&
     near(h.diameter_px,hole.diameter_px)))hypotheses.push(hole);
  }
 }
 if(!hypotheses.length)return empty;
 hypotheses.sort((a,b)=>Number(b.operation==='turn')-Number(a.operation==='turn')||b.evidence.length-a.evidence.length);
 return {hypotheses:hypotheses.slice(0,16),text:'Гипотезы в пикселях, не мм. Сверь размеры и сторону входа по листу. '+
  hypotheses.slice(0,4).map(describe).join('. ')};
}
