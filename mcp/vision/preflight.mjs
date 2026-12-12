import {arcSweep,turn} from '../circular-arc.mjs';
import {validatePackageSteps} from '../cad-packages.mjs';

// Conservative envelopes in model XYZ. A subtraction can shrink its target,
// so never report a measured dimension or positive intersection from the box.
const bounds=(center,lengths)=>lengths.map((v,i)=>[center[i]-v/2,center[i]+v/2]);
const union=(a,b)=>a.map(([l,h],i)=>[Math.min(l,b[i][0]),Math.max(h,b[i][1])]);
function arcPoints(segments){
  const points=segments.map(s=>s.start_mm);
  for(const [i,{start_mm:start,via_mm:middle}] of segments.entries()){
    if(!middle)continue;
    const end=segments[(i+1)%segments.length].start_mm;
    const [x,y]=start,u=middle[0]-x,v=middle[1]-y,w=end[0]-x,h=end[1]-y;
    const d=2*(u*h-v*w),a=u*u+v*v,b=w*w+h*h;
    if(Math.abs(d)<1e-9*Math.sqrt(a*b))return null;
    const center=[x+(h*a-v*b)/d,y+(u*b-w*a)/d];
    const r=Math.hypot(center[0]-x,center[1]-y);
    const arc=arcSweep({center,start,end,middle});
    points.push(middle);
    for(const angle of [0,Math.PI/2,Math.PI,3*Math.PI/2]){
      if(turn(arc.forward?angle-arc.start:arc.start-angle)<=arc.span+1e-10)
        points.push([center[0]+r*Math.cos(angle),center[1]+r*Math.sin(angle)]);
    }
  }
  return points;
}
export function preflight(steps){
  const profiles=new Map(),solids=new Map(),issues=[],unsupported=[];
  let plan;
  try{plan=validatePackageSteps({version:2,steps});}
  catch(e){return {accepted:false,issues:[{code:'PLAN_SCHEMA',message:e.message}],unsupported};}
  for(const {id,key,args:a} of plan){
    let box;
    if(id==='create_arc_line_profile'||(id==='create_polygon_profile'&&(a.plane??'Top')==='Top')){
      const points=a.points_mm??arcPoints(a.segments);
      if(!points){unsupported.push(key);continue;}
      profiles.set(key,[0,1].map(i=>{
        const values=points.map(v=>v[i]);
        return [Math.min(...values),Math.max(...values)];
      }));
      continue;
    }
    if(id==='create_cone'&&a.base_mm){
      const d=Math.max(a.diameter1_mm,a.diameter2_mm);
      box=bounds(a.base_mm.map((v,i)=>i===2?v+a.height_mm/2:v),[d,d,a.height_mm]);
    }
    if(id==='transform_operation'&&JSON.stringify(a.rotation_deg)==='[180,0,0]'&&a.translation_mm){
      const original=solids.get(a.target_ref?.$step);
      if(original)box=original.map(([l,h],i)=>i===0?[l+a.translation_mm[i],h+a.translation_mm[i]]:[a.translation_mm[i]-h,a.translation_mm[i]-l]);
    }
    if(id==='create_block'&&a.center_mm)box=bounds(a.center_mm,[a.x_mm,a.y_mm,a.z_mm]);
    if(id==='create_cylinder'&&a.center_mm&&['X','Y','Z'].includes(a.axis))
      box=bounds(a.center_mm,['X','Y','Z'].map(axis=>axis===a.axis?a.height_mm:a.diameter_mm));
    if(id==='extrude'&&!a.bind_capsule_thickness){
      const p=profiles.get(a.profile_ref?.$step);
      const start=a.start_mm??0;
      if(p)box=[...p,[start,start+a.depth_mm].sort((x,y)=>x-y)];
    }
    if(id==='boolean'){
      const left=solids.get(a.target_ref?.$step),right=solids.get(a.tool_ref?.$step);
      if(left&&right&&a.type==='Subtract'){
        const overlap=left.map(([lo,hi],i)=>Math.min(hi,right[i][1])-Math.max(lo,right[i][0]));
        if(overlap.some(v=>v<=0))issues.push({code:'NO_CUT_OVERLAP',key,target:left,tool:right,overlap_mm:overlap});
        box=left;
      }else if(left&&right&&a.type==='Unite')box=union(left,right);
    }
    if(box&&box.flat().every(Number.isFinite))solids.set(key,box);
    else unsupported.push(key);
  }
  return {accepted:!issues.length,issues,unsupported,scope:'Схема команд и заведомо пустые вычитания. Для unsupported выполняется только проверка схемы. Пересечение габаритов не гарантирует пересечения тел.'};
}
