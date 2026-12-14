import {planAxialSection} from './axial-section-plan.mjs';

export function steppedSleeveBands(compiled,construction){
 const [lower,upper]=compiled.material_regions??[];
 const ok=part=>part&&part.end>part.start&&part.outer?.[0]===part.outer?.[1]&&
  part.inner?.[0]===part.inner?.[1]&&part.outer[0]>part.inner[0]&&part.inner[0]>0;
 if(!compiled.accepted||construction?.length!==1||construction[0].type!=='revolved'||
    compiled.material_regions?.length!==2||!ok(lower)||!ok(upper)||lower.end!==upper.start||
    lower.outer[0]===upper.outer[0]||lower.inner[0]!==upper.inner[0]){
  return null;
 }
 const d=lower.inner[0],D1=lower.outer[0],D2=upper.outer[0];
 const stations=[[lower.start,D1,d],[lower.end,D1,d],[upper.start,D2,d],[upper.end,D2,d]];
 return {stations,lower,upper,d,D1,D2};
}

function sleeve(compiled,construction){
 const bands=steppedSleeveBands(compiled,construction);
 if(!bands)throw Error('NAMED_SLEEVE_REQUIRES_TWO_CYLINDRICAL_BANDS_AND_A_THROUGH_BORE');
 return bands;
}

export function namedSteppedSleeve(compiled,construction){
 const {stations}=sleeve(compiled,construction);
 const [section,turn]=planAxialSection(stations).suggested_steps;
 return [{...section,args:{...section.args,bind_section_coordinates:true}},{...turn,key:compiled.steps.at(-1).key}];
}

export function namedSteppedSleeveChecks(compiled,construction){
 const {lower,upper,d,D1,D2}=sleeve(compiled,construction);
 const lo=lower.start,hi=upper.end,r=Math.max(D1,D2)/2,tolerance_mm=.02;
 const min_mm=[-r,-r,lo],max_mm=[r,r,hi];
 const wall=(diameter,a,b)=>{
  const radius=diameter/2;
  return {kind:'face',expected:{min_mm:[-radius,-radius,a],max_mm:[radius,radius,b],tolerance_mm,
   surface_type:'CylinderSurface',cylinder_axis:'Z',cylinder_diameter_mm:diameter,cylinder_center_uv_mm:[0,0]}};
 };
 return [{feature_id:construction[0].feature_id,checks:[{kind:'bounds',expected:{min_mm,max_mm,tolerance_mm}},
  wall(D1,lo,lower.end),wall(D2,upper.start,hi),
  {kind:'bore_z',expected:{center_xy_mm:[0,0],diameter_mm:d,z_span_mm:[lo,hi],void_below:true,void_above:true,tolerance_mm}}]}];
}
