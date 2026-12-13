import {profile} from './profiles.mjs';

// Every edge in the graph is an explicit signed distance between two
// existing coordinate levels. A matching OCR value alone is not an anchor.
const eps=1e-7;
const finite=x=>Number.isFinite(x)&&Math.abs(x)<=1e6;
const levels=(points,k)=>[...new Set(points.map(p=>p[k]))].sort((a,b)=>a-b);
const requireThat=(ok,code)=>{if(!ok)throw Error(code);};

function solve(axis,coords,anchors,applied){
 const graph=new Map(),result=new Map();
 const first=coords[0],last=coords.at(-1);
 function resolve(x){
  const matches=coords.filter(v=>Math.abs(v-x)<=eps);
  requireThat(matches.length===1,'CHECK_NOMINAL_SUPPORT');
  return matches[0];
 }
 function edge(a,b,delta){
  if(!graph.has(a))graph.set(a,[]);
  graph.get(a).push({b,delta});
 }
 const constraints=[];
 for(const a of anchors.filter(t=>t.axis===axis)){
  const u=resolve(a.from_mm),v=resolve(a.to_mm),length=Math.abs(v-u);
  const limit=Math.min(.5,.035*length,Math.max(.02,.015*length));
  requireThat(length>eps&&Math.abs(length-a.value_mm)<=limit+eps,'CHECK_NOMINAL_DISTANCE');
  const d=Math.sign(v-u)*a.value_mm;
  edge(u,v,d);edge(v,u,-d);
  constraints.push({a,u,v,length});
 }
 for(const seed of coords){
  if(!graph.has(seed)||result.has(seed))continue;
  const offsets=new Map([[seed,0]]);
  for(const [u,offset] of offsets){
   for(const {b,delta} of graph.get(u)){
    const target=offset+delta;
    if(offsets.has(b))requireThat(Math.abs(offsets.get(b)-target)<=eps,'CONFLICTING_NOMINALS');
    else offsets.set(b,target);
   }
  }
  // Retain the stock centre when spanning both extremes. A single outer
  // edge stays fixed. An internal chain needs an independent origin.
  const fixed=[first,last].filter(n=>offsets.has(n));
  if(!fixed.length&&offsets.has(0))fixed.push(0);
  requireThat(fixed.length,'UNLOCATED_NOMINAL_CHAIN');
  const base=fixed.reduce((sum,x)=>sum+x-offsets.get(x),0)/fixed.length;
  for(const [x,d] of offsets){
   const y=base+d;
   requireThat(finite(y)&&Math.abs(y-x)<=.5+eps,'CHECK_NOMINAL_SHIFT');
   result.set(x,Math.abs(y-x)<=eps?x:y);
  }
 }
 const mapped=x=>result.get(x)??x;
 for(let i=1;i<coords.length;i++){
  requireThat(mapped(coords[i])>mapped(coords[i-1]),'CHECK_NOMINAL_ORDER');
 }
 for(const {a,u,v,length} of constraints){
  if(mapped(u)!==u||mapped(v)!==v)applied.push({
   axis,ref:a.ref,from_mm:mapped(u),to_mm:mapped(v),value_mm:a.value_mm,before_mm:length
  });
 }
 return mapped;
}

function verifyShape(src,dst,before){
 const after=profile({points:dst});
 requireThat(before.orientation===after.orientation&&
  Math.abs(after.area_mm2/before.area_mm2-1)<=.05,'CHECK_NOMINAL_AREA');
 const edge=(points,i)=>{
  const p=points[i],q=points[(i+1)%points.length];
  return [q[0]-p[0],q[1]-p[1]];
 };
 const turn=(u,v)=>{
  const sine=(u[0]*v[1]-u[1]*v[0])/(Math.hypot(...u)*Math.hypot(...v));
  return Math.abs(sine)<eps?0:Math.sign(sine);
 };
 for(let i=0;i<src.length;i++){
  const j=(i+1)%src.length,u=edge(src,i),v=edge(dst,i);
  requireThat(Math.hypot(u[0]-v[0],u[1]-v[1])<=.12*Math.hypot(...u)&&
   turn(u,edge(src,j))===turn(v,edge(dst,j)),'CHECK_NOMINAL_CORNER');
 }
}

// Atomic, read-only proposal. The caller must establish provenance of refs
// and check that the witness lines actually terminate on the selected levels.
export function snapProfile(stock,anchors=[]){
 const keep=code=>({stock,applied:[],warnings:code?[code]:[]});
 if(!Array.isArray(anchors)||anchors.length>128)return keep('INVALID_NOMINAL_ANCHORS');
 if(!anchors.length)return keep();
 if(!Array.isArray(stock)||stock[0]!=='profile'||stock.length!==3||
    !finite(stock[1])||stock[1]<=0)return keep('UNSUPPORTED_NOMINAL_PROFILE');
 try{
  const points=stock[2],before=profile({points}),applied=[],references=new Map();
  for(const a of anchors){
   requireThat(a&&['X','Y'].includes(a.axis)&&
    [a.value_mm,a.from_mm,a.to_mm].every(finite)&&a.value_mm>0&&
    typeof a.ref==='string'&&a.ref.trim()&&a.ref.length<=128,'INVALID_NOMINAL_ANCHOR');
   const ref=a.ref.trim();
   if(references.has(ref))requireThat(Math.abs(references.get(ref)-a.value_mm)<=eps,'CONFLICTING_NOMINALS');
   references.set(ref,a.value_mm);
  }
  const axes=['X','Y'].map((axis,k)=>solve(axis,levels(points,k),anchors,applied));
  const snapped=points.map(([x,y])=>[axes[0](x),axes[1](y)]);
  if(!applied.length)return keep();
  verifyShape(points,snapped,before);
  return {stock:['profile',stock[1],snapped],applied,warnings:[]};
 }catch(error){
  return keep(/^[A-Z_]+$/.test(error.message)?error.message:'CHECK_NOMINAL_PROFILE');
 }
}
