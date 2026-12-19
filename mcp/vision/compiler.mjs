import {provenanceIssues} from './passport-core/geometry.mjs';
import {effectiveReadings} from '../reading-source.mjs';
import {traceScenario} from './scenario-trace.mjs';
import {auditMaterial} from './material-audit.mjs';
import {profile,revolved,origins} from './profiles.mjs';
import {preflight} from './preflight.mjs';
import {padSupport117} from './pad117.mjs';
import {enabled117} from './study117.mjs';
const axes=['X','Y','Z'];
const ref=$step=>({$step});
const eq=(a,b)=>Math.abs(a-b)<1e-6;
const positive=x=>Number.isFinite(x)&&x>0;
function demand(ok,msg){if(!ok)throw Error(msg);}
export function compile(record,ir){
 const provenance=provenanceIssues(record.body,{confirmedRefs:new Set(record.ocr?effectiveReadings(record).filter(r=>r.source_readback?.actor==='human').map(r=>r.id):[])});
 if(provenance.length)return {steps:[],issues:provenance,accepted:false};
 const trace=[];
 const steps=[],issues=[],used=new Set(),covered=new Set(),paths=new Set(),regions=[],holes=[];
 const values=new Map(record.body.features.flatMap(f=>Object.entries(f.parameters).map(([k,v])=>[f.id+'.'+k,v])));
 const issue=(code,detail)=>issues.push({code,detail});
 let active,body,box,outer,polygon,pads;
 const padChecks=[];
 function num(v,depth=0,unit='mm'){
  demand(depth<10,'EXPRESSION_DEPTH');
  if(typeof v==='string'&&/^-?\d+(?:[.,]\d+)?$/.test(v))v=Number(v.replace(',','.'));
  if(typeof v==='string'){
   const p=values.get(v);
   demand(p&&Number.isFinite(p.value),'UNKNOWN_PARAMETER '+v);
   const units={mm:['mm','мм'],count:['pcs','count','шт','1'],angle:['deg','°']};
   if(!units[unit].includes(p.unit))issue('UNIT_MISMATCH',v);
   if(!['confirmed','derived'].includes(p.status))issue('UNCONFIRMED',v);
   used.add(v);active?.add(v);
   return p.value;
  }
  if(Number.isFinite(v)){
   if(v!==0)issue('UNBOUND_LITERAL',v);
   return v;
  }
  demand(Array.isArray(v)&&v.length>=2&&v.length<=20,'EXPECTED_PARAMETER');
  const [op,...args]=v,nums=args.map(n=>num(n,depth+1,unit)),[a,b,c]=nums;
  if(op==='sum')return nums.reduce((x,y)=>x+y);
  if(op==='half'&&nums.length===1)return a/2;
  if(op==='neg'&&nums.length===1)return -a;
  if(op==='sub'&&nums.length===2)return a-b;
  if(['min','max','axis+','axis-'].includes(op)&&[2,3].includes(nums.length)){
   const result=origins({distance:a,span:b,extent:c,reference:op});
   demand(result.status==='unique','OUTSIDE_ORIGIN');return result.value;
  }
  throw Error('INVALID_EXPRESSION');
 }
 const vector=(v,n)=>{demand(Array.isArray(v)&&v.length===n,'VECTOR_LENGTH');return v.map(x=>num(x));};
 function emit(id,args){
  demand(steps.length<250,'PLAN_LIMIT');
  const key='op'+(steps.length+1);steps.push({key,id,args});return ref(key);
 }
 const combine=(tool,type)=>body=emit('boolean',{target_ref:body,tool_ref:tool,type});
 const cylinder=(d,h,center_mm,axis='Z')=>emit('create_cylinder',{axis,center_mm,diameter_mm:d,height_mm:h});
 const dims=()=>box.map(([l,h])=>h-l);
 const bounds=(center,size)=>size.map((v,i)=>[center[i]-v/2,center[i]+v/2]);
 function sketch(f){
  const p=ir.profiles?.find(p=>p.id===f.profile);
  demand(p,'PROFILE_REQUIRED');paths.add(p.id);
  const q=profile({points:p.points?.map(pt=>vector(pt,2)),corners:p.corners?.map(c=>({...c,mm:num(c.mm)})),
    segments:p.segments?.map(s=>({start_mm:vector(s.start_mm,2),...(s.via_mm&&{via_mm:vector(s.via_mm,2)})}))});
  if(q.id==='create_polygon_profile')q.points=q.args.points_mm;
  return q;
 }
 function prism(q,start_mm,depth_mm){
  demand(positive(depth_mm),'INVALID_DEPTH');
  return emit('extrude',{profile_ref:emit(q.id,q.args),start_mm,depth_mm});
 }
 function inMaterial(x,y,r){
  if(outer&&Math.hypot(x-outer.x,y-outer.y)+r>=outer.r)return false;
  if(!polygon)return true;
  let inside=false;
  for(const [i,[a,b]] of polygon.entries()){
   const [c,d]=polygon[(i+1)%polygon.length],u=c-a,v=d-b;
   const t=Math.max(0,Math.min(1,((x-a)*u+(y-b)*v)/(u*u+v*v)));
   if(Math.hypot(x-a-u*t,y-b-v*t)<=r)return false;
   if((b>y)!==(d>y)&&x<a+u*(y-b)/v)inside=!inside;
  }
  return inside;
 }
 try{
  demand(ir?.construction?.length,'NO_CONSTRUCTION');
  for(const frame of ir.frames??[]){
   if(frame.axes?.length!==2||!Array.isArray(frame.axes)||!frame.axes.every(a=>/^-?[XYZ]$/.test(a))||frame.axes[0].at(-1)===frame.axes[1].at(-1)||
    (frame.px_per_mm!==undefined&&!positive(frame.px_per_mm)))issue('FRAME_AXES_OR_SCALE',frame.view_id);
  }
  if(ir.frames?.some(f=>!record.body.passport.views.some(v=>v.id===f.view_id&&v.reviewed)))issue('FRAME_NOT_REVIEWED');
  if(ir.rejected_rules?.length)issue('INVALID_RULES',ir.rejected_rules);
  if(ir.assumptions?.length||ir.unresolved?.length)issue('ASSUMPTIONS',[ir.assumptions,ir.unresolved]);
  if(ir.body_count!==1)issue('EXPECTED_ONE_BODY');
  if(ir.construction.some(f=>!f?.feature_id))issue('FEATURE_ID_REQUIRED');
  if(!ir.coordinate_system?.origin||!ir.coordinate_system?.axes)issue('DATUM_REQUIRED');
  for(const f of ir.construction){
   const start=steps.length;
   active=new Set();
   const type=f.type;
   demand(record.body.features.some(z=>z.id===f.feature_id),'UNKNOWN_FEATURE '+f.feature_id);
   covered.add(f.feature_id);
   if(!body){
    if(type==='block'){
     const size=vector(f.size,3),center_mm=vector(f.center??[0,0,0],3);
     demand(size.every(positive),'INVALID_SIZE');
     box=bounds(center_mm,size);
     body=emit('create_block',{center_mm,x_mm:size[0],y_mm:size[1],z_mm:size[2]});
    }else if(['ring','cylinder'].includes(type)){
     const d=num(f.diameter),h=num(f.height),p=vector(f.center??[0,0,0],3);
     demand(positive(d)&&positive(h),'INVALID_CYLINDER');
     outer={x:p[0],y:p[1],r:d/2};box=bounds(p,[d,d,h]);body=cylinder(d,h,p);
     if(type==='ring'){
      const bore=num(f.inner);
      demand(positive(bore)&&bore<d,'WALL_THICKNESS');
      if(f.wall!==undefined&&!eq(num(f.wall)*2,d-bore))issue('WALL_CONFLICT');
      holes.push({axis:'Z',center:p,r:bore/2});
      combine(cylinder(bore,h+2,p),'Subtract');
     }
    }else if(type==='revolved'){
     const stations=f.stations.map(p=>vector(p,3)),plan=revolved(stations),keys=new Map();
     const d=Math.max(...stations.map(p=>p[1]));
     box=[[-d/2,d/2],[-d/2,d/2],[stations[0][0],stations.at(-1)[0]]];
     for(const {key,id,args} of plan.suggested_steps){
      if(id==='boolean'){
       body=keys.get(args.target_ref.$step);
       for(const t of args.tool_refs??[args.tool_ref])combine(keys.get(t.$step),args.type);
      }else body=emit(id,id==='transform_operation'?{...args,target_ref:keys.get(args.target_ref.$step)}:args);
      keys.set(key,body);
     }
     regions.push(...plan.intervals);
    }else if(type==='profile'){
     const q=sketch(f),z=num(f.start??0),h=num(f.height);
     box=[...q.bounds,[z,z+h]];body=prism(q,z,h);polygon=q.points;
    }else throw Error('BASE_REQUIRED');
   }else if(type==='pad'&&enabled117('pad')){
    demand(!holes.length&&(pads||ir.construction[1]===f),'PAD_ORDER');
    const base=ir.construction[0].type;
    demand(base==='block'||base==='cylinder'||base==='profile'&&polygon,'PAD_BASE');
    pads??=padSupport117(box,inMaterial);
    const diameter=num(f.diameter);
    const pad=pads.add(f,diameter,vector(f.center,2),num(f.height));
    combine(cylinder(diameter,pad.length,pad.center),'Unite');
    box[2]=pad.extent;
    padChecks.push(pad.check);
   }else if(type==='thread_hole'){
    const designation=f.feature_id+'.designation',p=values.get(designation),thread=f.thread;
    demand(p?.status==='confirmed'&&p.unit==='designation'&&typeof p.value==='string'&&thread?.side==='internal'&&
     positive(thread.nominal_diameter_mm)&&positive(thread.pitch_mm)&&thread.through===true&&f.through===true&&f.axis==='Z','THREAD_INTENT_INVALID');
    used.add(designation);active.add(designation);
    const pt=vector(f.center,2),radius=thread.nominal_diameter_mm/2;
    if(pt.some((v,i)=>v-radius<=box[i][0]||v+radius>=box[i][1])||!inMaterial(...pt,radius))issue('HOLE_OUTSIDE',pt);
    // A typed thread intent has no executable substitute. Even the preceding
    // stock operation must not leave the compiler as an accepted partial plan.
    issue('THREAD_NATIVE_FIT_UNSUPPORTED',f.feature_id);
   }else if(['hole','pattern'].includes(type)){
    if(type==='hole'&&(f.count!==undefined||f.pcd!==undefined))issue('USE_PATTERN',f.feature_id);
    const axis=f.axis??'Z',k=axes.indexOf(axis),plane=[0,1,2].filter(i=>i!==k);
    demand(k>=0,'INVALID_AXIS');
    const d=num(f.diameter),h=dims()[k],through=f.through===true;
    demand(positive(d)&&typeof f.through==='boolean'&&(through?f.depth===undefined:['min','max'].includes(f.entry)),'BORE_SPEC');
    const depth=through?h:num(f.depth);
    demand(positive(depth)&&(through||depth<h),'BLIND_DEPTH');
    let points=[vector(f.center,2)];
    if(type==='pattern'){
     const count=num(f.count,0,"count");
     demand(Number.isInteger(count)&&count>1&&count<=100,'HOLE_COUNT');
     const [x,y]=points[0];
     if(f.pcd!==undefined){
      const r=num(f.pcd)/2,a=num(f.angle??0,0,"angle")*Math.PI/180;
      demand(positive(r),'INVALID_PCD');
      points=Array.from({length:count},(_,i)=>[x+r*Math.cos(a+i*2*Math.PI/count),y+r*Math.sin(a+i*2*Math.PI/count)]);
     }else{
      const [dx,dy]=vector(f.pitch,2);
      points=Array.from({length:count},(_,i)=>[x+i*dx,y+i*dy]);
     }
    }
    for(const pt of points){
     pads?.checkHole(axis,pt,d/2,through,f.entry,depth);
     const p=[...pt];p.splice(k,0,through?(box[k][0]+box[k][1])/2:f.entry==='min'?box[k][0]+(depth-1)/2:box[k][1]-(depth-1)/2);
     if(plane.some(i=>p[i]-d/2<=box[i][0]||p[i]+d/2>=box[i][1])||k===2&&!inMaterial(...pt,d/2))issue('HOLE_OUTSIDE',p);
     if(holes.some(q=>q.axis===axis&&Math.hypot(...plane.map(i=>p[i]-q.center[i]))<=d/2+q.r))issue('HOLE_COLLISION',p);
     if(k!==2&&(outer||polygon)||regions.length||ir.construction[0].type==='profile'&&!polygon)issue('CHECK_LOCAL_MATERIAL',p);
     holes.push({axis,center:p,r:d/2});combine(cylinder(d,depth+(through?2:1),p,axis),'Subtract');
    }
   }else if(['pocket','protrusion'].includes(type)){
    demand(!pads,'PAD_ORDER');
    if(f.diameter!==undefined||f.center!==undefined)issue('UNSUPPORTED_PROFILE_FIELDS',f.feature_id);
    const q=sketch(f),h=num(f.depth),cut=type==='pocket',top=f.entry==='max';
    demand(['min','max'].includes(f.entry)&&positive(h)&&(!cut||h<dims()[2]),'DEPTH_OR_FACE');
    if(q.bounds.some(([l,u],i)=>l<box[i][0]||u>box[i][1]))issue('PROFILE_OUTSIDE',f.profile);
    if(outer||polygon||holes.length||ir.construction[0].type!=='block')issue('CHECK_LOCAL_MATERIAL',f.profile);
    const z=box[2][+top];
    combine(prism(q,cut?(top?z-h:z-1):(top?z:z-h),h+(cut?1:0)),cut?'Subtract':'Unite');
    if(!cut)box[2][+top]+=top?h:-h;
   }else throw Error('UNSUPPORTED_FEATURE '+type);
   trace.push({feature_id:f.feature_id,parameters:[...active],steps:steps.slice(start)});
   if(![...active].some(k=>k.startsWith(f.feature_id+'.')))issue('FEATURE_WITHOUT_SOURCE',f.feature_id);
  }
  for(const f of record.body.features)if(!covered.has(f.id))issue('FEATURE_NOT_BUILT',f.id);
  for(const k of values.keys())if(!used.has(k))issue('UNUSED_PARAMETER',k);
  for(const p of ir.profiles??[])if(!paths.has(p.id))issue('UNUSED_PROFILE',p.id);
  if(new Set(ir.profiles?.map(p=>p.id)).size!==(ir.profiles?.length??0))issue('DUPLICATE_PROFILE');
  if(!Array.isArray(ir.size_mm)||ir.size_mm.length!==3||dims().some((v,i)=>!eq(v,ir.size_mm[i])))issue('BOUNDS_MISMATCH',dims());
  const check=preflight(steps);issues.push(...check.issues);
  if(check.accepted&&Array.isArray(ir.size_mm)&&ir.size_mm.length===3&&ir.size_mm.every(positive)&&!steps.some(s=>['create_cone','transform_operation'].includes(s.id))){
   const audit=auditMaterial(steps,ir.size_mm);
   issues.push(...audit.issues);
  }
  if(check.unsupported.length)issue('UNCHECKED_OPERATIONS',check.unsupported);
 }catch(e){issue('COMPILATION',e.message);}
 let scenario;
 try{
  scenario=traceScenario(record,ir,trace);
  scenario.parameters_verified&&=!issues.length;
  issues.push(...scenario.issues);
 }catch(e){issue('SCENARIO_TRACE_INVALID',e.message)}
 if(!scenario||scenario.issues.length)return {steps:[],issues,accepted:false,scenario,used:[...used],material_regions:[],hole_count:0};
 return {steps,issues,accepted:!issues.length,material_regions:regions,used:[...used],hole_count:holes.length,
  ...(padChecks.length&&{pad_checks:padChecks}),
  ...(box&&body&&{bounds:box,checks:[{after:body.$step,scope:'model',expected:{body_count:1,size_mm:dims()}}]})};
}
