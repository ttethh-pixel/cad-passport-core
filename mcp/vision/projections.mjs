import {sparse119} from './sparse119.mjs';
import {oblique119} from './oblique119.mjs';
import {combine,register118,parallelPair118,trim118} from './registration118.mjs';
// Only compare coordinates on the same source sheet. A consistent layout
// is a hypothesis, not a choice of projection convention or proof of a bore.
const point = p => Array.isArray(p) && p.length===2 && p.every(Number.isFinite);
const low = (p,i) => p[i], high = (p,i) => p[i]+p[i+2];
const mid = (p,i) => low(p,i)+p[i+2]/2;
const inside = (p,box) => [0,1].every(i=>low(box,i)<=p[i] && p[i]<=high(box,i));
const range = (s,i) => [Math.min(s.a[i],s.b[i]),Math.max(s.a[i],s.b[i])];
const tolerance = span => Math.max(4,span*.035);
const round = x => Math.round(x*10)/10;

// Dilation often groups multiple projections together through a dimension
// or a table. Cut only in whitespace between *outside* strokes or circles.
function split(items,depth=0){
 if(!items.length)return [];
 let best=0,cut;
 const box=[];
 for(const i of [0,1]){
  const sorted=items.slice().sort((a,b)=>low(a,i)-low(b,i));
  let end=high(sorted[0],i);
  for(let j=1;j<sorted.length;j++){
   const d=low(sorted[j],i)-end;
   if(d>best){best=d;cut={sorted,j};}
   end=Math.max(end,high(sorted[j],i));
  }
  box[i]=low(sorted[0],i);
  box[i+2]=end-box[i];
 }
 // Chamfers can leave a short break between two detected outline runs.
 // A wide, thin view should not require an equally wide gap to its neighbour.
 if(!cut||depth>=8||best<=12+.07*Math.min(box[2],box[3]))return [box];
 return [...split(cut.sorted.slice(0,cut.j),depth+1),...split(cut.sorted.slice(cut.j),depth+1)];
}

// A scan often contains several parallel fits across one thick edge.
// Keep the full pixel box for crops but measure between approximate centres
// of those strokes. A circle fit already refers to its centreline.
function centreSpan(box,i,outline,rings){
 const ends=[low(box,i),high(box,i)];
 const band=Math.min(5,box[2+i]*.1);
 const [a,b]=ends.map((edge,k)=>{
  if(rings.some(c=>Math.abs(c.center[i]+(2*k-1)*c.radius-edge)<=band))return edge;
  const coords=outline.filter(s=>s.axis===(i?'x':'y')&&Math.abs(s.a[i]-edge)<=band
   &&Math.abs(s.b[i]-edge)<=band&&Math.abs(s.a[1-i]-s.b[1-i])>=box[3-i]*.12)
   .map(s=>(s.a[i]+s.b[i])/2);
  if(coords.length<2)return edge;
  return (Math.min(...coords)+Math.max(...coords))/2;
 });
 return round(b-a);
}

function parts(g,segments,circles){
 const found=[];
 // Initial view regions may overlap. The smaller containing region has
 // first claim, so the same outline cannot corroborate itself twice.
 const regions=(g.views??[]).filter(({box:b})=>Array.isArray(b)&&b.length===4&&b.every(Number.isFinite)&&b[2]>0&&b[3]>0)
  .sort((a,b)=>a.box[2]*a.box[3]-b.box[2]*b.box[3]);
 const remaining=new Set(segments),unused=new Set(circles);
 for(const v of regions){
  const local=segments.filter(s=>remaining.has(s)&&inside(s.a,v.box)&&inside(s.b,v.box));
  const rims=circles.filter(c=>unused.has(c)&&inside(c.center,v.box));
  for(const s of local)remaining.delete(s);
  for(const c of rims)unused.delete(c);
  const edges=local.filter(s=>s.layer==='outer').map(s=>[range(s,0)[0],range(s,1)[0],Math.abs(s.a[0]-s.b[0]),Math.abs(s.a[1]-s.b[1])]);
  for(const {center:[x,y],radius:r} of rims)edges.push([x-r,y-r,2*r,2*r]);
  for(const box of split(edges)){
   if(Math.min(...box.slice(2))<8)continue;
   const strokes=local.filter(s=>inside([(s.a[0]+s.b[0])/2,(s.a[1]+s.b[1])/2],box));
   const rings=rims.filter(c=>inside(c.center,box));
   const outline=strokes.filter(s=>s.layer==='outer');
   if(!rings.length&&outline.length<2)continue;
   // A confined circle may sit inside an isometric drawing, so also look
   // for principal straight edges. Axonometry is excluded from matching.
   const long=outline.filter(s=>Math.hypot(s.a[0]-s.b[0],s.a[1]-s.b[1])>.2*Math.max(box[2],box[3]));
   const hatch=strokes.filter(s=>s.layer==='hatch').length;
   const iso=!rings.length&&long.some(s=>s.axis==='oblique')&&!long.some(s=>s.axis==='x');
   const kind=hatch>=3?'possible_section':iso?'possible_axonometric':'unassigned';
   const span_px=[0,1].map(i=>centreSpan(box,i,outline,rings));
   found.push({source_view:v.id,box,span_px,kind_hint:kind,axes:null,strokes,rings});
  }
 }
 return found.sort((a,b)=>b.box[2]*b.box[3]-a.box[2]*a.box[3]).slice(0,24)
  .map((v,i)=>({...v,id:'P'+(i+1)}));
}

// A vertical stack shares horizontal distances; a row shares vertical
// distances. Respect the source scale, never stretch one view to fit.
function relate(views){
 const links=[];
 for(const [j,a] of views.entries())for(const b of views.slice(j+1)){
  if([a,b].some(v=>v.kind_hint==='possible_axonometric'))continue;
  for(const i of [0,1]){
   const t=1-i,A=a.box,B=b.box;
   if(high(A,t)>=low(B,t)&&high(B,t)>=low(A,t))continue;
   const span_px=[a.span_px[i],b.span_px[i]],eps=tolerance(Math.min(...span_px));
   const delta_px=Math.abs(span_px[0]-span_px[1]);
   const shift=mid(A,i)-mid(B,i);
   if(Math.abs(shift)>eps)continue;
   links.push({views:[a.id,b.id],shared_axis:i?'y':'x',span_px,delta_px:round(delta_px),
    center_offset_px:round(Math.abs(shift)),status:delta_px<=eps?'candidate':'check_scale_or_span'});
  }
 }
 return links;
}

function layouts(views,links){
 const possible=[];
 for(const front of views){
  const adjacent=axis=>links.filter(l=>l.status==='candidate'&&l.shared_axis===axis&&l.views.includes(front.id))
   .map(l=>views.find(v=>v!==front&&l.views.includes(v.id)));
  for(const plan of adjacent('x'))for(const side of adjacent('y')){
   const d=[plan.span_px[1],side.span_px[0]],diff=Math.abs(d[0]-d[1]);
   const extent_px=[(front.span_px[0]+plan.span_px[0])/2,(d[0]+d[1])/2,
    (front.span_px[1]+side.span_px[1])/2].map(round);
   const consistent=diff<=tolerance(Math.min(...d));
   possible.push({front:front.id,plan:plan.id,side:side.id,depth_px:d,delta_px:round(diff),
    ...(consistent?{status:'candidate',extent_px}:{status:'check_depth'})});
  }
 }
 const consistent=possible.filter(l=>l.status==='candidate');
 if(consistent.length===1){
  const layout=consistent[0];
  for(const [role,axes] of [['front',['X','Z']],['plan',['X','Y']],['side',['Y','Z']]]){
   const v=views.find(v=>v.id===layout[role]);
   v.axes=axes;
   if(v.kind_hint==='unassigned')v.kind_hint='possible_'+role;
  }
 }
 return possible.sort((a,b)=>Number(b.status==='candidate')-Number(a.status==='candidate')).slice(0,8);
}

// Both tangents must have a common projected depth interval. Do not use
// axes, leaders, extension lines, or a single coincident hidden stroke.
function walls(circle,view,i){
 const t=1-i,eps=Math.min(circle.radius*.23,Math.max(3,circle.radius*.015));
 const length=view.box[t+2];
 const sides=[-1,1].map(sign=>{
  const target=circle.center[i]+sign*circle.radius;
  return view.strokes.filter(s=>s.axis===(i?'x':'y')&&['outer','inner','hidden'].includes(s.layer)
    &&Math.max(Math.abs(s.a[i]-target),Math.abs(s.b[i]-target))<=eps);
 });
 let best;
 for(const a of sides[0])for(const b of sides[1]){
  const A=range(a,t),B=range(b,t),start=Math.max(A[0],B[0]),end=Math.min(A[1],B[1]);
  const overlap=end-start;
  if(overlap<Math.max(5,length*.1)||overlap<.5*Math.min(A[1]-A[0],B[1]-B[0]))continue;
  if(!best||overlap>best.overlap_px)best={view:view.id,segments:[a.id,b.id],layers:[a.layer,b.layer],
   interval_px:[start,end],overlap_px:overlap};
 }
 return best;
}

export function projectionHypotheses(g={}){
 const segments=(g.segments??[]).filter(s=>point(s.a)&&point(s.b));
 const circles=(g.circles??[]).filter(c=>point(c.center)&&Number.isFinite(c.radius)&&c.radius>0);
 let views=parts(g,segments,circles),links=relate(views),layout_candidates=layouts(views,links);
 let parallel;
 if(g.component_boxes&&!layout_candidates.some(l=>l.status==='candidate')){
  const aligned=register118(views,g.component_boxes);
  if(aligned){
   parallel=parallelPair118(aligned);
   const newLinks=relate(aligned),next=layouts(aligned,newLinks);
   const valid=next.filter(l=>l.status==='candidate');
   if(valid.length===1&&['front','plan','side'].every(k=>aligned.some(v=>v.id===valid[0][k]&&v.registration118&&v.strokes.length>=3))){
    views=aligned;links=newLinks;layout_candidates=next;
   }else if(valid.length===0&&parallel&&!next.some(l=>l.status==='candidate')){
    views=aligned.map((v,i)=>parallel.views.includes(v.id)?v:views[i]);
    links=relate(views);layout_candidates=layouts(views,links);
   }
  }
 }
 if(g.trim118&&!layout_candidates.some(l=>l.status==='candidate')){
  const trimmed=trim118(views);
  if(trimmed){
   const proposedLinks=relate(trimmed),proposed=layouts(trimmed,proposedLinks);
   const valid=proposed.filter(x=>x.status==='candidate');
   if(valid.length===1&&trimmed.every(v=>!v.trim118||['front','plan','side'].some(k=>valid[0][k]===v.id))){
    views=trimmed;links=proposedLinks;layout_candidates=proposed;
   }
  }
 }
 let recovery119;
 // If the edge grouping fragmented a projection, try colour components
 // only when three independently supported rectangles agree on all spans.
 if(['restore','combined'].includes(process.env.TFLEX_STUDY_123)&&g.component_boxes?.length>=3&&
    g.component_boxes.length<32&&!layout_candidates.some(l=>l.status==='candidate')&&!parallel){
   const boxes=combine(g.component_boxes);
   if(boxes.length>=3&&boxes.length<=6){
     const recovered=boxes.map((box,k)=>{
       const strokes=segments.filter(s=>inside(s.a,box)&&inside(s.b,box));
       const rings=circles.filter(c=>inside(c.center,box)&&c.radius<=Math.min(...box.slice(2))*.52);
       return {box,span_px:box.slice(2),id:'P'+(k+1),axes:null,strokes,rings,
         kind_hint:'unassigned',registration118:true};
     });
     const pairs=relate(recovered),options=layouts(recovered,pairs);
     const valid=options.filter(l=>l.status==='candidate');
     if(valid.length===1&&['front','plan','side'].every(role=>{
       const v=recovered.find(a=>a.id===valid[0][role]);
       const structural=v.strokes.filter(s=>['outer','inner','hidden'].includes(s.layer));
       return structural.length>=3&&[0,1].every(i=>
         structural.some(s=>Math.abs(s.a[i]-s.b[i])>=.16*v.box[2+i])||
         v.rings.some(c=>c.radius>=.12*v.box[2+i]));
     })&&recovered.every(v=>v.strokes.length>=3)){
       views=recovered;links=pairs;layout_candidates=options;
       recovery119={method:'colour_spans',review_only:true};
     }
   }
 }
 const mode=process.env.TFLEX_STUDY_119;
 if(g.source119&&mode){
  const original=views.map(v=>v.box);
  const sparse=views.length<4&&!layout_candidates.length&&['sparse','combined'].includes(mode);
  const oblique=views.length===5&&layout_candidates.filter(l=>l.status==='candidate').length===1&&['oblique','combined'].includes(mode);
  const boxes=sparse?sparse119(g.source119,original):oblique?oblique119(g.source119,original):null;
  if(boxes?.length===4){
   const rebuilt=boxes.map((box,i)=>{
    const old=views.find(v=>v.box===box);
    if(old)return old;
    const iso=oblique||i===3;
    const strokes=segments.filter(s=>inside(s.a,box)&&inside(s.b,box));
    const rings=circles.filter(c=>inside(c.center,box)&&c.radius<=Math.min(...box.slice(2))*.52);
    return {box,span_px:box.slice(2),id:oblique?'P_iso':'P'+(i+1),axes:null,strokes,rings,
     kind_hint:iso?'possible_axonometric':'unassigned',iso119:iso};
   });
   const pairs=relate(rebuilt),layouts119=layouts(rebuilt,pairs);
   const valid=layouts119.filter(l=>l.status==='candidate');
   if(valid.length===1&&(!oblique||['front','side','plan'].every(k=>valid[0][k]===layout_candidates.find(l=>l.status==='candidate')[k]))){
    views=rebuilt;links=pairs;layout_candidates=layouts119;
    recovery119={method:sparse?'sparse':'oblique',review_only:true};
   }
  }
 }
 const features=[],warnings=[];
 for(const v of views)for(const c of v.rings){
  const evidence=[];
  for(const l of links.filter(l=>l.status==='candidate'&&l.views.includes(v.id))){
   const other=views.find(o=>o!==v&&l.views.includes(o.id));
   const pair=walls(c,other,l.shared_axis==='x'?0:1);
   if(pair)evidence.push(pair);
  }
  const external=c.layer==='outer';
  const hidden=evidence.some(e=>e.layers.every(k=>k==='hidden'));
  const kind_hint=external?'possible_outer_cylinder':hidden?'possible_bore':evidence.length?'possible_cylindrical_step':'unresolved_circle';
  features.push({view:v.id,center:c.center,radius:c.radius,kind_hint,evidence,
   normal_axis:v.axes?['X','Y','Z'].find(x=>!v.axes.includes(x)):null,
   alternatives:external?['outer_profile','flange']:['through_bore','blind_recess','boss','marking'],status:'review'});
 }
 if(layout_candidates.filter(l=>l.status==='candidate').length!==1)warnings.push('CHECK_VIEW_ASSIGNMENT');
 if(links.some(l=>l.status==='check_scale_or_span'))warnings.push('CHECK_VIEW_SCALE_OR_SPAN');
 if(layout_candidates.some(l=>l.status==='check_depth'))warnings.push('CHECK_DEPTH');
 if(features.length)warnings.push('VERIFY_MATERIAL_AND_DEPTH_IN_SECTION');
 return {...(recovery119&&{recovery119}),...(parallel&&{parallel118:parallel}),status:links.some(l=>l.status==='candidate')?'review':'insufficient',units:'source_px',
  views:views.map(({strokes,rings,...item})=>item),links,layout_candidates,features,warnings};
}
