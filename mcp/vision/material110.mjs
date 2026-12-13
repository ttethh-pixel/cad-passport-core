import {ink} from './graphics.mjs';

// Original sheet pixels. Sample vertical walls only inside the proposed
// elevation. A centre line is not a wall, even when it spans both faces.
function dashed(src,x,y,h){
 if(!src?.data||h<20||h>3000)return false;
 const runs=[],gaps=[];
 let run=0,gap=0,near=0,total=0;
 for(let j=3;j<h-3;j++){
  const on=ink(src,x,y+j)||ink(src,x-1,y+j)||ink(src,x+1,y+j);
  if(on){
   if(!run&&runs.length)gaps.push(gap);
   gap=0;run++;total++;
   if(ink(src,x+4,y+j)||ink(src,x-4,y+j))near++;
  }else{
   if(run)runs.push(run);
   run=0;gap++;
  }
 }
 if(run)runs.push(run);
 if(runs.length<3||near>total*.4||total<.34*(h-6)||total>.9*(h-6))return false;
 // Cropped first/last dashes may be short. Reject interior dots and
 // irregular dash gaps, and reject broad hatching next to the stroke.
 const m=Math.max(...runs),big=Math.max(...gaps);
 return m>=4&&big<=Math.max(m,5)&&Math.min(...gaps)>=Math.max(2,big*.4)&&
  runs.slice(1,-1).every(n=>n>=Math.max(3,.5*m))&&runs.filter(n=>n>=m*.5).length>=2;
}
const mid=(s,k)=>(s.a[k]+s.b[k])/2;
const span=(s,k)=>[Math.min(s.a[k],s.b[k]),Math.max(s.a[k],s.b[k])];
const near=(a,b,t=3)=>Math.abs(a-b)<=t;

// Material beside a contour is supported by a family of distinct hatch
// strokes terminating against that boundary, not by an isolated diagonal.
function boundaries(strokes){
 const hatch=strokes.filter(s=>s.layer==='hatch').slice(0,256);
 const edges=[];
 for(const s of strokes){
  if(!['outer','inner','hidden'].includes(s.layer)||!['x','y'].includes(s.axis)||edges.length>=256)continue;
  const k=s.axis==='x'?0:1,u=mid(s,1-k),[lo,hi]=span(s,k);
  if(hi-lo<6||Math.abs(s.a[1-k]-s.b[1-k])>3)continue;
  const stops=[[],[]];
  for(const t of hatch){
   for(const p of [t.a,t.b]){
    if(!near(p[1-k],u)||p[k]<lo||p[k]>hi||Math.abs(mid(t,1-k)-u)<3)continue;
    const a=stops[Number(mid(t,1-k)>u)];
    if(!a.some(v=>near(v,p[k],4)))a.push(p[k]);
   }
  }
  const sides=stops.map(a=>a.length);
  edges.push({id:s.id,axis:s.axis,layer:s.layer,coordinate_px:u,interval_px:[lo,hi],
   hatch_stops:sides,material_side:sides[0]>=3&&!sides[1]?'min':sides[1]>=3&&!sides[0]?'max':null});
 }
 return edges;
}

function walls(v,center,r,src){
 const [x,y,w,h]=v.box,left=center-r,right=center+r;
 if(left<x+4||right>x+w-4||h<10)return;
 const tol=Math.min(4,r*.28);
 const lines=v.boundaries.filter(e=>e.axis==='y');
 function side(u,direction){
  if(v.axes_px.some(p=>near(u,p,tol)))return [];
  const a=lines.filter(e=>near(e.coordinate_px,u,tol)&&
   (e.layer==='hidden'||e.material_side===direction));
  if(dashed(src,u,y,h))a.push({coordinate_px:u,interval_px:[y,y+h],layer:'raster_dashes'});
  return a.slice(0,12);
 }
 const a=side(left,'min'),b=side(right,'max');
 const floors=v.boundaries.filter(e=>e.axis==='x'&&near(e.interval_px[0],left,tol)&&near(e.interval_px[1],right,tol)&&
  e.coordinate_px>y+3&&e.coordinate_px<y+h-3);
 const pairs=[];
 for(const l of a)for(const t of b){
  const start=Math.max(l.interval_px[0],t.interval_px[0]),end=Math.min(l.interval_px[1],t.interval_px[1]);
  if(end-start<Math.max(6,h*.1)||!l.interval_px.every((u,i)=>near(u,t.interval_px[i],4)))continue;
  const top=near(start,y,4),bottom=near(end,y+h,4);
  if(!top&&!bottom)continue;
  const floor=floors.find(f=>near(f.coordinate_px,top?end:start,3));
  if(top&&bottom?floors.length:!floor)continue;
  pairs.push({view:v.id,walls_px:[l.coordinate_px,t.coordinate_px],interval_px:[start,end],
   layers:[l.layer,t.layer],wall_ids:[l.id,t.id],kind:top&&bottom?'through_bore':'blind_bore',
   ...(floor&&{floor:floor.id,depth_px:end-start,entry:top?'max':'min'})});
 }
 return pairs[0];
}

export function materialEvidence({src,g,report}){
 const views=(report?.views??[]).slice(0,32).map(v=>{
  const [x,y,w,h]=v.box;
  const local=(g?.segments??[]).filter(s=>[s.a,s.b].every(([u,t])=>u>=x-3&&u<=x+w+3&&t>=y-3&&t<=y+h+3));
  const axes_px=(g?.segments??[]).filter(s=>s.layer==='axis'&&s.axis==='y'&&
   span(s,1)[0]<y+h&&span(s,1)[1]>y).map(s=>mid(s,0)).filter(u=>u>=x&&u<=x+w);
  return {id:v.id,box:v.box,axes_px,boundaries:boundaries(local)};
 });
 const layouts=(report?.layout_candidates??[]).filter(l=>l.status==='candidate');
 const bores=[],conflicts=[];
 const result=()=>({views,bores,conflicts,units:'source_px',status:bores.length?'review':'insufficient'});
 if(layouts.length!==1)return result();
 const [plan,front,side]=['plan','front','side'].map(role=>views.find(v=>v.id===layouts[0][role]));
 if(!plan||!front)return result();
 const [x,y,w,h]=plan.box;
 const aligned=near(front.box[0],x,Math.max(4,w*.02))&&near(front.box[2],w,Math.max(5,w*.03));
 if(!aligned)return result();
 for(const f of (report.features??[]).filter(f=>f.view===plan.id).slice(0,80)){
  const [u,v]=f.center,r=f.radius;
  if(f.kind_hint==='possible_outer_cylinder'||!(r>=5)||Math.min(u-x,x+w-u,v-y,y+h-v)<r+3)continue;
  const direct=walls(front,u,r,src);
  const evidence=direct?[direct]:[];
  // Either projection convention is possible. Do not assign two different
  // depths to the same rim, or infer a bore from a mirrored match alone.
  if(side&&near(side.box[2],h,Math.max(5,h*.03))&&near(side.box[3],front.box[3],5)){
   const options=[side.box[0]+v-y,side.box[0]+h-v+y];
   const hits=options.map(p=>walls(side,p,r,src)).filter(Boolean);
   if(hits.length&&(direct||near(...options,3)))evidence.push(...hits.slice(0,near(...options,3)?1:2));
  }
  if(!evidence.length)continue;
  const item={view:plan.id,center_px:f.center,diameter_px:2*r,kind:evidence[0].kind,evidence};
  if(evidence.some(a=>a.kind!==item.kind||a.entry!==evidence[0].entry||
    a.depth_px&&!near(a.depth_px,evidence[0].depth_px,4)))conflicts.push(item);
  else bores.push(item);
 }
 return result();
}

export function materialMatch(ops,ev,{report,ppm}){
 const codes=new Set(),checks=[];
 const result=()=>({risk:codes.size>0,codes:[...codes],checks,status:codes.size?'review':checks.length?'candidate':'insufficient'});
 const layouts=report?.layout_candidates?.filter(l=>l.status==='candidate');
 if(!ev?.bores?.length||layouts?.length!==1||!(ppm>0&&Number.isFinite(ppm))||!Array.isArray(ops))return result();
 const plan=report.views.find(v=>v.id===layouts[0].plan);
 if(!plan||!['block','cylinder','ring','profile'].includes(ops[0]?.[0]))return result();
 const [x,y,w,h]=plan.box;
 const origin=[0,0];
 if(ops[0][0]==='profile'){
  const points=ops[0][2];
  if(!Array.isArray(points)||!points.length||points.length>200)return result();
  for(let i=0;i<2;i++){
   const p=points.map(a=>a[i]);
   origin[i]=(Math.max(...p)+Math.min(...p))/2;
  }
 }
 const holes=[];
 for(const [i,row] of ops.entries()){
  const [k,a,b,c,d,e,f]=row;
  if(k==='ring')holes.push({op:i+1,x:0,y:0,d:b});
  if(!['hole','blind','pattern'].includes(k)||((k==='hole'?d:f)??'Z')!=='Z')continue;
  const n=k==='pattern'?d:1;
  if(!Number.isInteger(n)||n<1||n>100)return result();
  for(let j=0;j<n;j++){
   const angle=j*2*Math.PI/n,pitch=k==='pattern'?e/2:0;
   holes.push({op:i+1,x:b+pitch*Math.cos(angle),y:c+pitch*Math.sin(angle),d:a,
    ...(k==='blind'&&{entry:e,depth:d})});
  }
 }
 for(const bore of ev.bores){
  const [u,v]=bore.center_px;
  const tol=Math.max(3,bore.diameter_px*.04);
  const matches=holes.filter(p=>near((p.x-origin[0])*ppm,u-x-w/2,tol)&&
   near(Math.abs((p.y-origin[1])*ppm),Math.abs(v-y-h/2),tol));
  const exact=matches.filter(p=>near(p.d*ppm,bore.diameter_px,tol));
  const first=bore.evidence[0];
  if(!exact.length){
   if(matches.length===1)codes.add('MATERIAL_DIAMETER');
   else if(!matches.length&&!ops.some(r=>r[0]==='pocket'))codes.add('MATERIAL_MISSING_BORE');
   continue;
  }
  if(exact.length!==1)continue;
  const p=exact[0];
  checks.push({op:p.op,view:first.view,center_px:bore.center_px});
  if(Boolean(p.depth)!==(bore.kind==='blind_bore'))codes.add('MATERIAL_DEPTH_KIND');
  else if(p.depth&&(!near(p.depth*ppm,first.depth_px,4)||p.entry!==first.entry))codes.add('MATERIAL_FLOOR');
 }
 return result();
}
