// Inspect compiler output only. A box can disprove contact, never prove it.
const axes='XYZ';
const box=(p,size)=>size.map((d,i)=>[p[i]-d/2,p[i]+d/2]);
const intersection=(a,b)=>a.map(([lo,hi],i)=>[Math.max(lo,b[i][0]),Math.min(hi,b[i][1])]);
const union=(a,b)=>a.map(([lo,hi],i)=>[Math.min(lo,b[i][0]),Math.max(hi,b[i][1])]);
const separation=(p,lo,hi)=>Math.max(0,lo-p,p-hi);

// The entire possible cut, clipped to stock limits, must lie in the same void.
// For coaxial directions a disc-in-disc test is tighter than the box corners.
function coveredBy(cylinder,tool,common){
 const {axis:k,box:b,center,r}=cylinder;
 if(common[k][0]<b[k][0]||common[k][1]>b[k][1])return false;
 const plane=[0,1,2].filter(i=>i!==k);
 if(tool.axis===k&&Math.hypot(...plane.map(i=>tool.center[i]-center[i]))+tool.r<=r)return true;
 return Math.hypot(...plane.map(i=>Math.max(...common[i].map(x=>Math.abs(x-center[i])))))<=r;
}

export function auditOperations(plan,size){
 const no_effect=[],review=[],dimensions=[];
 const result={no_effect,review,dimensions,scope:'Проверка огибающих и ранее вырезанных объёмов. Точные размеры и изменение объёма проверь в CAD.'};
 const issues=plan.issues??[];
 if(issues.some(x=>['COMPILATION','PLAN_SCHEMA'].includes(x.code)))return {...result,incomplete:true};
 const profiles=new Map(),solids=new Map();
 let last;
 for(const {key,id,args:a} of plan.steps){
  if(id==='create_polygon_profile'&&a.plane==='Top'){
   profiles.set(key,[0,1].map(i=>{
    const coords=a.points_mm.map(p=>p[i]);
    return [Math.min(...coords),Math.max(...coords)];
   }));
   continue;
  }
  last=undefined;
  if(id==='create_block'){
   last={box:box(a.center_mm,[a.x_mm,a.y_mm,a.z_mm])};
  }else if(id==='create_cylinder'){
   const axis=axes.indexOf(a.axis);
   if(axis<0)continue;
   last={axis,center:a.center_mm,r:a.diameter_mm/2,
    box:box(a.center_mm,[0,1,2].map(i=>i===axis?a.height_mm:a.diameter_mm))};
  }else if(id==='extrude'){
   const xy=profiles.get(a.profile_ref.$step);
   if(xy)last={box:[...xy,[a.start_mm,a.start_mm+a.depth_mm]]};
  }else if(id==='boolean'){
   const target=solids.get(a.target_ref.$step),tool=solids.get(a.tool_ref.$step);
   if(!target||!tool)continue;
   // A union may refill every previously removed volume.
   if(a.type==='Unite')last={box:union(target.box,tool.box),trimmed:target.trimmed||tool.trimmed};
   if(a.type==='Subtract'){
    const common=intersection(target.box,tool.box);
    const cuts=target.cuts??[];
    const outside=s=>s.axis!==undefined&&Math.hypot(...common.map(([l,h],i)=>
     i===s.axis?0:separation(s.center[i],l,h)))>=s.r;
    if(common.some(([l,h])=>h<=l)||outside(target)||outside(tool)){
     no_effect.push({key,reason:'OUTSIDE_MATERIAL_ENVELOPE'});
    }else{
     const prior=cuts.find(c=>coveredBy(c.tool,tool,common));
     if(prior)no_effect.push({key,reason:'INSIDE_PREVIOUS_CUT',previous_cut:prior.key});
     else if(issues.some(x=>x.key===key&&x.code==='NO_MATERIAL_SAMPLED')){
      review.push({key,reason:'NO_MATERIAL_SAMPLED'});
     }
    }
    last={...target,trimmed:true,cuts:tool.axis===undefined||tool.trimmed?cuts:[...cuts,{key,tool}]};
   }
  }
  if(last)solids.set(key,last);
 }
 // A cut can reduce the real extent. A smaller declaration alone is not proof.
 if(!last)return {...result,incomplete:true};
 last.box.forEach(([l,h],i)=>{
  const envelope_mm=h-l,declared_mm=size[i];
  if(Math.abs(declared_mm-envelope_mm)<=Math.max(.02,declared_mm*.0001))return;
  const reason=declared_mm>envelope_mm?'EXCEEDS_ENVELOPE':last.trimmed?'CHECK_TRIM':'SMALLER_THAN_STOCK';
  dimensions.push({axis:axes[i],declared_mm,envelope_mm,reason});
 });
 return result;
}
