import {near,exactKeys,mm,observed} from './passport-geometry.mjs';

const fields=['shape','axes','count','diameter','axial_position'];
const supportedAxes={X:['X'],Y:['Y'],XY:['X','Y']};

export function radialBorePassport(features,stations,allowAssumptions) {
  const candidates=features.filter(item=>item.parameters?.shape?.value==='opposed_radial_bores');
  if(candidates.length!==1)return null;
  const [feature]=candidates;
  if(!observed(feature,'shape','opposed_radial_bores')||
     !exactKeys(feature,fields)||fields.some(key=>!feature.required?.includes(key)))return null;
  const axes=feature.parameters.axes?.value;
  const assumedAxes=allowAssumptions&&feature.parameters.axes?.status==='assumed'&&
    feature.parameters.axes.note?.trim();
  if(!Object.hasOwn(supportedAxes,axes)||(!observed(feature,'axes',axes)&&!assumedAxes)||
     !observed(feature,'count',2*supportedAxes[axes].length))return null;
  const diameter_mm=mm(feature,'diameter',allowAssumptions);
  const axial_position_mm=mm(feature,'axial_position',allowAssumptions);
  if(!Number.isFinite(axial_position_mm)||!(diameter_mm>0))return null;

  const axialLow=axial_position_mm-diameter_mm/2, axialHigh=axial_position_mm+diameter_mm/2;
  const land=stations.slice(1).map((next,i)=>[stations[i],next]).find(([a,b])=>
    a[0]<axialLow&&b[0]>axialHigh&&near(a[1],b[1])&&near(a[2],b[2]));
  if(!land)return null;
  const [,outer,inner]=land[0];
  if(!(inner>2*diameter_mm&&outer>inner))return null;
  return {feature_id:feature.id,axes:supportedAxes[axes],diameter_mm,axial_position_mm,
    outer_radius_mm:outer/2,inner_radius_mm:inner/2,
    witness_offset_mm:diameter_mm/2+Math.min(.25,(land[1][0]-axialHigh)/2)};
}

export function radialBoreSteps(route,target_ref) {
  const {axes,diameter_mm,axial_position_mm,outer_radius_mm}=route;
  const cutters=axes.map(axis=>({key:'radial_cutter_'+axis.toLowerCase(),id:'create_cylinder',args:{
    axis,diameter_mm,height_mm:2*outer_radius_mm+2,center_mm:[0,0,axial_position_mm],
  }}));
  return [...cutters,{key:'radial_bores',id:'boolean',args:{
    type:'Subtract',target_ref,tool_refs:cutters.map(cutter=>({$step:cutter.key})),
  }}];
}

const tolerance=.025;
const close=(a,b)=>Number.isFinite(a)&&Math.abs(a-b)<=tolerance;

export function checkRadialBoreFaces(route,faces) {
  const {axes,diameter_mm,axial_position_mm,outer_radius_mm,inner_radius_mm}=route;
  const boreRadius=diameter_mm/2;
  // Kernel face boxes conservatively enclose the curved opening. Require the outer end,
  // and constrain the inner end between the bore floor envelope and the cavity centreline.
  const innerMin=Math.sqrt(inner_radius_mm**2-boreRadius**2)-boreRadius/8;
  return axes.flatMap(axis=>[-1,1].map(side=>{
    const axial=axis==='X'?0:1, transverse=1-axial;
    const matches=faces.filter(face=>{
      const span=face.bore_axial_span_mm;
      if(face.surface_type!=='CylinderSurface'||!Number.isInteger(face.ref?.face_index)||
         face.bore_axial_axis!==axis||!(Math.abs(face.cylinder_axis?.[axial])>.999999)||
         !close(face.cylinder_axis_origin_mm?.[transverse],0)||
         !close(face.cylinder_axis_origin_mm?.[2],axial_position_mm)||
         !close(face.cylinder_diameter_mm,diameter_mm)||!Array.isArray(span)||span.length!==2||
         face.bore_axis_void_below!==true||face.bore_axis_void_above!==true)return false;
      const nearCenter=side===1?span[0]:-span[1], outer=side===1?span[1]:-span[0];
      return close(outer,outer_radius_mm)&&nearCenter>=innerMin-tolerance&&nearCenter<=inner_radius_mm+tolerance;
    });
    return {axis,side,matched:matches.length===1,...(matches.length===1&&{ref:matches[0].ref})};
  }));
}

export function radialBoreMaterial(route,cut) {
  const middle=(route.inner_radius_mm+route.outer_radius_mm)/2;
  const z=route.axial_position_mm;
  return route.axes.flatMap(axis=>[-1,1].flatMap(side=>{
    const point=(distance,height)=>axis==='X'?[distance*side,0,height]:[0,distance*side,height];
    return [
      {point_mm:point(middle,z),enclosure:cut?'outside':'inside'},
      {point_mm:point(middle,z+route.witness_offset_mm),enclosure:'inside'},
      {point_mm:point(route.inner_radius_mm-.2,z),enclosure:'outside'},
      {point_mm:point(route.outer_radius_mm+.2,z),enclosure:'outside'},
    ];
  }));
}
