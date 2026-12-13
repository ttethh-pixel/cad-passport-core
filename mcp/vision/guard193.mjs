import {namedDimensions,shapeDraft} from './shape.mjs';
import {isDeepStrictEqual as equal} from 'node:util';

const validSize=v=>Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&n>0&&n<=1e6);
const cuts=new Set(['hole','blind','pattern']);
const stocks=new Set(['ring','block','profile','cylinder','turn']);
const axisName='XYZ';
function canonical(op){
 const [t,...params]=op;
 if(cuts.has(t)&&params.length===(t==='hole'?3:5))return [...op,'Z'];
 return op;
}
function normalize(ops){
 const first=ops[0],ring=first[0]==='ring';
 const base=ring?['cylinder',first[1],first[3]]:first;
 const items=ops.slice(1).map((v,i)=>({op:i+1,command:canonical(v)}));
 if(ring)items.unshift({op:0,command:['hole',first[2],0,0,'Z']});
 return {base,items};
}

// Reuse the same numeric geometry compiler as the bridge. No labels or
// synthetic confirmations are supplied, so this can only veto a proposal.
function inspect(ops,size,stop,warn,material){
 const sheet={audit:{},ocr:{candidates:[]},body:{passport:{views:[]}},source:{width:1,height:1}};
 const {plan,operation_audit}=shapeDraft(sheet,{views:[]},{ops,size_mm:size,datum:'XYZ',description:'Geometry check'});
 for(const issue of plan.issues){
  switch(issue.code){
   // Blind-depth rules require source confirmations absent in this numeric
   // replay. The compiler enforces positive depth < current stock length.
   case 'INVALID_RULES':case 'ASSUMPTIONS':case 'UNCONFIRMED':case 'UNBOUND_LITERAL':break;
   case 'BOUNDS_MISMATCH':case 'PLAN_EXTENT_MISMATCH':{
    const actual=issue.actual??issue.detail;
    if(!validSize(actual)||actual.some((n,i)=>Math.abs(n-size[i])>Math.max(.02,size[i]*.0001)))
     stop('STOCK_SIZE_CONFLICT',{actual});
    break;
   }
   case 'CHECK_LOCAL_MATERIAL':case 'NO_MATERIAL_SAMPLED':
    warn(issue.code);break;
   default:stop(issue.code,{step:issue.key,detail:issue.detail});
  }
 }
 for(const item of operation_audit.no_effect)stop('INEFFECTIVE_CUT',item);
 if(material)checkChanges(plan,operation_audit,material,stop,warn);
 // The compiler already checks same-axis bores. Perpendicular drill paths
 // meeting inside the part can be intentional, but require a section check.
 const bores=[],solids=new Map();
 for(const {id,key,args} of plan.steps){
  if(id==='create_cylinder')solids.set(key,args);
  if(id!=='boolean'||args.type!=='Subtract')continue;
  const b=solids.get(args.tool_ref.$step);
  if(!b)continue;
  const j=axisName.indexOf(b.axis);
  for(const a of bores){
   const i=axisName.indexOf(a.axis);
   if(i===j)continue;
   const delta=k=>Math.abs(a.center_mm[k]-b.center_mm[k]);
   const u=Math.max(0,delta(i)-a.height_mm/2),v=Math.max(0,delta(j)-b.height_mm/2);
   const r=a.diameter_mm/2,s=b.diameter_mm/2;
   if(u<=s&&v<=r&&delta(3-i-j)<=Math.sqrt(r*r-v*v)+Math.sqrt(s*s-u*u))
    stop('CHECK_CROSS_DRILLING',{step:key});
  }
  bores.push(b);
 }
}

// The compiler samples the current CSG solid for each cut. An empty sample
// alone cannot disprove a small intersection. A rectangular pocket, however,
// removes every point of its box. A later tool fully contained in that void
// cannot remove anything. Forget all such proofs after a material addition.
function checkChanges(plan,audit,out,stop,warn){
 if(audit.incomplete){out.incomplete=true;return;}
 const profiles=new Map(),boxes=new Map(),voids=new Map();
 const misses=new Set(plan.issues.filter(x=>x.code==='NO_MATERIAL_SAMPLED').map(x=>x.key));
 const ineffective=new Map(audit.no_effect.map(x=>[x.key,x.reason]));
 for(const {key,id,args:a} of plan.steps){
  if(id==='create_polygon_profile'&&a.plane==='Top'){
   const points=a.points_mm;
   const xy=[0,1].map(i=>[Math.min(...points.map(p=>p[i])),Math.max(...points.map(p=>p[i]))]);
   const rectangle=points.length===4&&points.every(([x,y],i)=>{
    const [u,v]=points[(i+1)%4];
    return (x===u)!==(y===v);
   })&&new Set(points.map(p=>p.join(','))).size===4;
   profiles.set(key,{xy,rectangle});
  }
  if(id==='extrude'){
   const p=profiles.get(a.profile_ref.$step);
   if(p)boxes.set(key,{box:[...p.xy,[a.start_mm,a.start_mm+a.depth_mm]],rectangle:p.rectangle});
  }
  if(id==='create_cylinder'){
   const box=a.center_mm.map((c,i)=>{
    const r=(axisName[i]===a.axis?a.height_mm:a.diameter_mm)/2;
    return [c-r,c+r];
   });
   boxes.set(key,{box});
  }
  if(id!=='boolean')continue;
  const target=a.target_ref.$step,tool=boxes.get(a.tool_ref.$step);
  if(a.type!=='Subtract'){
   out.additions.push(key);
   continue;
  }
  const previous=voids.get(target)??[];
  const prior=tool&&previous.find(p=>p.box.every(([lo,hi],i)=>lo<=tool.box[i][0]&&hi>=tool.box[i][1]));
  if(prior&&!ineffective.has(key)){
   ineffective.set(key,'INSIDE_PREVIOUS_POCKET');
   stop('INEFFECTIVE_CUT',{key,reason:'INSIDE_PREVIOUS_POCKET',previous_cut:prior.key});
  }
  if(ineffective.has(key))out.no_effect.push({key,reason:ineffective.get(key)});
  else if(misses.has(key)){
   out.uncertain.push(key);
   warn('VERIFY_MATERIAL_CHANGE');
  }
  voids.set(key,tool?.rectangle?[...previous,{key,box:tool.box}]:previous);
 }
}

// locks are zero-based operation indices derived from confirmed links.
// This is a veto on replacing the draft, never permission to build it.
export function guardVariant(draft,proposal,locks=[],checkMaterial=false){
 const reasons=new Set(),warnings=new Set(),details=[];
 function stop(code,data={}){
  reasons.add(code);
  if(details.length<64)details.push({code,...data});
 }
 const material=checkMaterial?{no_effect:[],uncertain:[],additions:[]}:null;
 const done=()=>({blocked:reasons.size>0,reasons:[...reasons],details,warnings:[...warnings],...(material&&{material})});
 const warn=code=>warnings.add(code);
 try{
  for(const input of [draft,proposal]){
   const ops=input?.ops;
   if(!Array.isArray(ops)||!ops.length||ops.length>32||!ops.every(o=>Array.isArray(o)&&o.length>=2&&o.length<=7)
      ||!stocks.has(ops[0][0])||!validSize(namedDimensions(input.size_mm))){
    stop('INVALID_VARIANT');return done();
   }
  }
  const size=namedDimensions(proposal.size_mm);
  // The plan compiler uses local XYZ. Only comparison to the original
  // envelope needs the inverse permutation into drawing coordinates.
  const rotated=proposal.frame==='front'||proposal.frame==='side';
  const globalSize=proposal.frame==='front'?[size[0],size[2],size[1]]:
   proposal.frame==='side'?[size[2],size[0],size[1]]:size;
  if(rotated&&locks.length)stop('CONFIRMED_REFERENCE_MOVED');
  namedDimensions(draft.size_mm).forEach((from,i)=>{
   const to=globalSize[i],delta=Math.abs(from-to);
   if(delta>Math.max(.02,from*.05))stop('CRITICAL_SIZE_CHANGE',{axis:axisName[i],from,to});
   else if(delta>Math.max(.02,from*.0001))warn('VERIFY_CHANGED_DIMENSIONS');
  });
  const a=normalize(draft.ops),b=normalize(proposal.ops);
  const matches=new Map(),available=b.items.slice();
  for(const item of a.items){
   const i=rotated?-1:available.findIndex(other=>equal(other.command,item.command));
   if(i<0)stop('REQUIRED_OPERATION_CHANGED',{op:item.op,kind:item.command[0]});
   else matches.set(item.op,available.splice(i,1)[0].op);
  }
  if(available.length)warn('CHECK_ADDED_OPERATIONS');
  if(!equal(a.base,b.base)){
   warn('VERIFY_STOCK_CHANGE');
   if(a.base[0]==='turn'||a.base[0]==='profile'&&a.base[3]?.length)
    stop('STOCK_FEATURES_CHANGED',{op:0});
  }
  // Only pure removals commute. A move across a boss can refill a cut.
  const mapped=a.items.map(item=>matches.get(item.op)).filter(i=>i!==undefined);
  if(a.items.some(t=>['boss','pad'].includes(t.command[0]))&&mapped.some((v,i)=>i>0&&mapped[i-1]>v))
   stop('MATERIAL_ORDER_CHANGED');
  if(!Array.isArray(locks)||locks.length>500)stop('INVALID_LOCKS');
  else for(const lock of locks){
   const {op,ref}=lock??{};
   if(!Number.isSafeInteger(op)||op<0||op>=draft.ops.length||typeof ref!=='string'||!ref.trim()){
    stop('INVALID_LOCK');continue;
   }
   if(op===0?!equal(a.base,b.base)||(draft.ops[0][0]==='ring'&&!matches.has(0)):!matches.has(op))
    stop('CONFIRMED_OPERATION_CHANGED',{op,ref});
  }
  inspect(proposal.ops,size,stop,warn,material);
 }catch(e){stop('UNRESOLVED_GEOMETRY',{detail:e.message});}
 return done();
}
