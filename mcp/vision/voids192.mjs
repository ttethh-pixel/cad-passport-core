import {ink} from './graphics.mjs';

// All distances are in original sheet pixels. Evidence is a hypothesis,
// never an authorization to cut or add material.
const range=(s,i)=>[Math.min(s.a[i],s.b[i]),Math.max(s.a[i],s.b[i])];
const median=a=>a.slice().sort((a,b)=>a-b)[Math.floor(a.length/2)];
const visible=new Set(['outer','inner','hidden']);

// Recover repeated short dashes discarded by the minimum segment length.
// Reject centre lines with alternating dot/dash lengths and hatching that
// produces similar densities at the neighbouring sample positions.
function dashes(src,i,u,lo,hi){
 const n=Math.floor(hi-lo);
 if(n<18||n>10000)return;
 const black=(x,y)=>i?ink(src,y,x):ink(src,x,y);
 const runs=[];
 let start=null,near=0;
 for(let j=0;j<=n;j++){
  const y=j+lo,on=j<n&&(black(u,y)||black(u-1,y)||black(u+1,y));
  if(on){
   if(start===null)start=j;
   near+=Number(black(u-4,y)||black(u+4,y));
  }else if(start!==null){
   runs.push([start,j]);start=null;
  }
 }
 const pieces=runs.filter(([a,b])=>b-a>=4);
 if(pieces.length<3||pieces.length<runs.length*.65)return;
 const lengths=pieces.map(([a,b])=>b-a);
 const total=lengths.reduce((s,v)=>s+v,0),typ=median(lengths);
 const gaps=pieces.slice(1).map(([a],j)=>a-pieces[j][1]);
 const span=pieces.at(-1)[1]-pieces[0][0];
 if(near>total*.45||total/span<.38||total/span>.9||median(gaps)<2||
   gaps.some(v=>v>Math.max(typ,median(gaps)*2))||
   lengths.some(v=>v<typ*.45||v>typ*1.85))return;
 return {interval:[lo+pieces[0][0],lo+pieces.at(-1)[1]],dashes:pieces.length};
}

function interpret(pair,box,i,center,radius,segments,concentric){
 const t=1-i,[start,end]=pair.interval_px,lo=box[t],depth=box[t+2],hi=lo+depth;
 const eps=Math.max(2,Math.min(5,depth*.055)),left=center-radius,right=center+radius;
 const atMin=start<=lo+eps,atMax=end>=hi-eps;
 const hidden=pair.layers.every(x=>x==='hidden');
 const external=pair.layers.every(x=>x==='outer');
 const interior=left>box[i]+eps&&right<box[i]+box[i+2]-eps;
 const crosses=(v,a,b,layers,exact=false)=>segments.find(s=>{
  if(s.axis!==(i?'y':'x')||!layers.includes(s.layer))return false;
  if(Math.max(Math.abs(s.a[t]-v),Math.abs(s.b[t]-v))>eps)return false;
  const [x,y]=range(s,i);
  return x>=box[i]-eps&&y<=box[i]+box[i+2]+eps&&x<=a+eps&&y>=b-eps&&
   (!exact||(Math.abs(x-a)<=eps&&Math.abs(y-b)<=eps));
 });
 if(hidden&&interior&&atMin&&atMax){
  // A closed transverse line inside the bore contradicts a clear passage.
  const barrier=segments.find(s=>{
   if(s.axis!==(i?'y':'x')||!['inner','hidden'].includes(s.layer))return false;
   const [x,y]=range(s,i);
   return Math.abs(x-left)<=eps&&Math.abs(y-right)<=eps&&
    [s.a,s.b].every(p=>p[t]>lo+eps&&p[t]<hi-eps);
  });
  if(barrier){pair.barrier_segment=barrier.id;return 'unknown';}
  return 'through_bore';
 }
 if(atMin===atMax)return 'unknown';
 const stop=atMin?end:start;
 const floor=crosses(stop,left,right,['hidden','inner'],true);
 if(hidden&&interior&&floor){
  pair.floor_segment=floor.id;return 'blind_bore';
 }
 // Require a projecting outline with two shoulders and an end face.
 // Interior visible lines alone cannot tell a recess from a protrusion.
 if(external&&interior){
  const reach=Math.max(eps*2,radius*.2);
  const cap=crosses(atMin?lo:hi,left,right,['outer'],true);
  const a=crosses(stop,left-reach,left,['outer']),b=crosses(stop,right,right+reach,['outer']);
  if(cap&&a&&b){
   pair.shoulder_segments=[...new Set([a.id,b.id])];pair.cap_segment=cap.id;
   return concentric?'step':'boss';
  }
 }
 return 'unknown';
}

export function classifyVoids(report,g,src){
 const segments=g?.segments??[],features=report.features??[];
 const views=new Map((report.views??[]).map(v=>[v.id,v]));
 const byId=new Map(segments.map(s=>[s.id,s]));
 return features.map(f=>{
  const {view,center,radius}=f;
  const evidence=[],warnings=['VERIFY_IN_SECTION'];
  const concentric=features.some(q=>q.view===view&&q.radius>radius+Math.max(4,radius*.05)
   &&Math.hypot(q.center[0]-center[0],q.center[1]-center[1])<=Math.max(3,radius*.025));
  const source=views.get(view);
  for(const link of report.links??[]){
   if(!source||link.status!=='candidate'||!link.views.includes(view))continue;
   const other=views.get(link.views.find(id=>id!==view));
   if(!other||[source,other].some(v=>v.kind_hint==='possible_axonometric'))continue;
   const i=link.shared_axis==='x'?0:1,t=1-i,box=other.box;
   const lo=box[t],hi=lo+box[t+2],u=center[i];
   const eps=Math.min(radius*.23,Math.max(3,radius*.015));
   if(radius<4||u-radius<box[i]-eps||u+radius>box[i]+box[i+2]+eps)continue;
   function record(pair){
    const [start,end]=pair.interval_px;
    if(end-start<Math.max(5,(hi-lo)*.10)||start<lo-eps||end>hi+eps)return;
    const hint=interpret(pair,box,i,u,radius,segments,concentric);
    evidence.push({...pair,view:other.id,hint});
   }
   const match=f.evidence?.find(p=>p.view===other.id);
   if(match?.segments?.length===2){
    const walls=match.segments.map(id=>byId.get(id)).sort((a,b)=>a.a[i]-b.a[i]);
    if(walls.every((s,k)=>s&&visible.has(s.layer)&&s.axis===(i?'x':'y')&&
     [s.a,s.b].every(p=>Math.abs(p[i]-u-(k?radius:-radius))<=eps))){
     const [a,b]=walls.map(s=>range(s,t));
     const common=[Math.max(a[0],b[0]),Math.min(a[1],b[1])];
     if(common[1]-common[0]>=.5*Math.min(a[1]-a[0],b[1]-b[0]))
      record({source:'segments',segments:match.segments,layers:walls.map(s=>s.layer),interval_px:common});
    }
   }
   if(src&&radius>=6&&f.kind_hint!=='possible_outer_cylinder'){
    const a=dashes(src,i,u-radius,lo,hi),b=dashes(src,i,u+radius,lo,hi);
    if(a&&b&&a.interval.every((v,j)=>Math.abs(v-b.interval[j])<=Math.max(3,(hi-lo)*.05))){
     record({source:'dashes',counts:[a.dashes,b.dashes],layers:['hidden','hidden'],
      interval_px:[Math.max(a.interval[0],b.interval[0]),Math.min(a.interval[1],b.interval[1])]});
    }
   }
  }
  const hints=new Set(evidence.map(e=>e.hint).filter(k=>k!=='unknown'));
  let kind=hints.size===1?[...hints][0]:'unknown';
  if(!evidence.length)warnings.push('NO_PAIRED_WALLS');
  if(hints.size>1||evidence.some(e=>e.barrier_segment)){
   kind='unknown';warnings.push('CONFLICTING_WALLS');
  }
  if(concentric)warnings.push('CHECK_CONCENTRIC_STEPS');
  if(f.kind_hint==='possible_outer_cylinder'&&kind.includes('bore')){
   kind='unknown';warnings.push('CHECK_EXTERNAL_CONTOUR');
  }
  if(kind==='unknown'&&evidence.length)warnings.push('UNRESOLVED_MATERIAL_OR_DEPTH');
  const alternatives=f.kind_hint==='possible_outer_cylinder'?['outer_profile','step','boss']:['through_bore','blind_bore','boss','step','marking'];
  return {view,center,radius,kind,alternatives:alternatives.filter(k=>k!==kind),evidence,warnings};
 });
}
