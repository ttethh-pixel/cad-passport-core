import {arcSweep,turn} from '../circular-arc.mjs';
import {planAxialSection} from '../axial-section-plan.mjs';
import {validateOperation} from '../catalog.mjs';
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const cross=([x,y],[u,v])=>x*v-y*u;
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const add=(a,b,k=1)=>a.map((v,i)=>v+k*b[i]);
const unit=v=>v.map(x=>x/Math.hypot(...v));
const eps=1e-8;
const pt=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
function intersect(a,b,c,d){
 const test=(p,q,r)=>cross(sub(q,p),sub(r,p));
 for(const i of [0,1])if(Math.max(a[i],b[i])<Math.min(c[i],d[i])-eps||Math.max(c[i],d[i])<Math.min(a[i],b[i])-eps)return false;
 return test(a,b,c)*test(a,b,d)<=0&&test(c,d,a)*test(c,d,b)<=0;
}
export function pathVertices(points,corners=[]){
 if(!Array.isArray(points)||points.length<3||points.length>200||!points.every(pt))throw Error('PROFILE_POINTS');
 const n=points.length,mods=new Map(),result=[];
 for(const c of corners){
  if(!Number.isInteger(c.index)||!points[c.index]||mods.has(c.index)||!['fillet','chamfer'].includes(c.type)||!(Number.isFinite(c.mm)&&c.mm>0))throw Error('CORNER_SPEC');
  mods.set(c.index,c);
 }
 const setbacks=[];
 for(const [i,p] of points.entries()){
  const prev=points[(i+n-1)%n],next=points[(i+1)%n],m=mods.get(i);
  if(dist(prev,p)<eps)throw Error('PROFILE_DUPLICATE_VERTEX');
  const a=unit(sub(prev,p)),b=unit(sub(next,p)),cos=a[0]*b[0]+a[1]*b[1];
  if(cos>1-eps)throw Error('PROFILE_BACKTRACK');
  if(!m){result.push({start_mm:p});setbacks.push(0);continue;}
  if(cos<-1+eps)throw Error('CORNER_FLAT');
  const half=Math.acos(cos)/2,k=m.type==='fillet'?m.mm/Math.tan(half):m.mm;
  setbacks.push(k);
  const via=add(p,unit(add(a,b)),m.mm*(1/Math.sin(half)-1));
  result.push({start_mm:add(p,a,k),...(m.type==='fillet'&&{via_mm:via})},{start_mm:add(p,b,k)});
 }
 for(let i=0;i<n;i++)if(setbacks[i]+setbacks[(i+1)%n]>=dist(points[i],points[(i+1)%n])-eps)throw Error('CORNER_OVERLAP');
 return result;
}
export function profile(spec,trace=false){
 if(spec.points&&spec.segments)throw Error('CHOOSE_ONE_PROFILE');
 if(spec.segments&&spec.corners?.length)throw Error('CORNERS_REQUIRE_POINTS');
 const s=spec.segments??pathVertices(spec.points,spec.corners);
 if(!Array.isArray(s)||!s.length||s.some(q=>!pt(q.start_mm)||q.via_mm!==undefined&&!pt(q.via_mm)))throw Error('PROFILE_SEGMENTS');
 const curved=s.some(v=>v.via_mm),id=curved?'create_arc_line_profile':'create_polygon_profile';
 const args=curved?{segments:s}:{plane:'Top',points_mm:s.map(z=>z.start_mm)};
 validateOperation(id,args);
 const sampled=[],extrema=[];let area=0;
 for(const [i,{start_mm:p,via_mm:m}] of s.entries()){
  const q=s[(i+1)%s.length].start_mm;
  sampled.push(p);extrema.push(p);area+=cross(p,q)/2;
  if(!m)continue;
  const u=sub(m,p),v=sub(q,p),d=2*cross(u,v),a=dist(m,p)**2,b=dist(q,p)**2;
  if(Math.abs(d)<eps*Math.sqrt(a*b))throw Error('DEGENERATE_ARC');
  const center=add(p,[(a*v[1]-b*u[1])/d,(b*u[0]-a*v[0])/d]),r=dist(center,p);
  const arc=arcSweep({start:p,end:q,middle:m,center}),angle=arc.span*(arc.forward?1:-1);
  const at=t=>add(center,[Math.cos(t),Math.sin(t)],r);
  area+=r*r*(angle-Math.sin(angle))/2;
  for(let j=0;j<4;j++){
   const t=j*Math.PI/2;
   if(turn(arc.forward?t-arc.start:arc.start-t)<=arc.span+eps)extrema.push(at(t));
  }
  const k=Math.ceil(arc.span*12);
  for(let j=1;j<k;j++)sampled.push(at(arc.start+j*angle/k));
 }
 if(!Number.isFinite(area)||Math.abs(area)<eps)throw Error('ZERO_AREA');
 const n=sampled.length;
 for(let i=0;i<n;i++)for(let j=i+2;j<n;j++){
  if(i===0&&j===n-1)continue;
  if(intersect(sampled[i],sampled[i+1],sampled[j],sampled[(j+1)%n]))throw Error('SELF_INTERSECTION');
 }
 const bounds=[0,1].map(i=>[Math.min(...extrema.map(v=>v[i])),Math.max(...extrema.map(v=>v[i]))]);
 return {id,args,...(trace&&{polyline:sampled}),orientation:area>0?"ccw":"cw",area_mm2:Math.abs(area),bounds,intersection_check:curved?'sampled_arcs':'linear'};
}
export function revolved(stations){
 const plan=planAxialSection(stations,{primitives:true});
 const intervals=stations.slice(1).flatMap(([end,d,h],i)=>{
  const [start,outer,inner]=stations[i];
  return end>start?[{start,end,outer:[outer,d],inner:[inner,h],center:inner===0&&h===0?'material':'void'}]:[];
 });
 return {...plan,intervals};
}
export function origins({distance,span,extent=0,reference}){
 if(![distance,span,extent].every(Number.isFinite)||distance<0||span<=0||extent<0)throw Error('INVALID_SPAN');
 const alternatives=[['min',distance],['max',span-distance],['axis+',span/2+distance],['axis-',span/2-distance]];
 if(reference!==undefined&&!alternatives.some(([k])=>k===reference))throw Error('INVALID_REFERENCE');
 const options=alternatives.map(([base,x])=>({base,x,inside:x>=extent/2-eps&&x<=span-extent/2+eps}));
 const possible=[...new Set(options.filter(o=>o.inside&&(!reference||o.base===reference)).map(o=>o.x))];
 return {options,status:possible.length===1?'unique':possible.length?'ambiguous':'outside',...(possible.length===1&&{value:possible[0]})};
}
