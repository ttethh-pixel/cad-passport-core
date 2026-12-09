import {exactKeys,measuredParameter,mm,near,observed} from './passport-geometry.mjs';

export const boreEntryShape='coaxial_bore_entry_chamfer';
const fields=['shape','axis','side','bore_diameter','width','angle'];
const tolerance=.002;
const close=(a,b)=>Number.isFinite(a)&&Math.abs(a-b)<=tolerance;
const same=(a,b)=>a?.length===b.length&&b.every((value,i)=>close(a[i],value));

export function boreEntryChamfers(features,stations,flange,allowAssumptions) {
  const entries=features.filter(feature=>feature.parameters?.shape?.value===boreEntryShape);
  return entries.flatMap(feature=>{
    const side=feature.parameters.side?.value;
    if(!['min','max'].includes(side)||!observed(feature,'shape',boreEntryShape)||
       !observed(feature,'axis','Z')||!observed(feature,'side',side)||
       !exactKeys(feature,fields)||fields.some(key=>!feature.required?.includes(key))||
       entries.filter(other=>other.parameters.side?.value===side).length!==1)return [];
    const width=mm(feature,'width',allowAssumptions);
    const angle=measuredParameter(feature,'angle','deg',allowAssumptions);
    const diameter=mm(feature,'bore_diameter',allowAssumptions);
    if(!(width>0)||angle!==45||!(diameter>0)||
       (side==='max'&&!flange&&features.some(row=>row.parameters?.shape?.value==='lobed_flange')))return [];
    const [end,next]=side==='max'?[stations.at(-1),stations.at(-2)]:stations;
    let [z,outer,inner]=end;
    let land=Math.abs(z-next[0]);
    if(side==='max'&&flange){
      const spec=flange.dimensions;
      z=spec.axial_end_mm;
      outer=Math.min(outer,spec.outer_diameter_mm,2*spec.clip_x_mm);
      inner=spec.center_bore_mm;
      // The upper chamfer stays clear of the flange seam and the bolt-hole circle.
      land=Math.min(z-spec.axial_start_mm,land+z-end[0]);
      outer=Math.min(outer,...spec.ear_holes.map(hole=>spec.pitch_diameter_mm-hole.diameter_mm));
    }
    if(!near(end[1],next[1])||!near(end[2],next[2])||!near(end[2],inner)||
       !near(inner,diameter)||land<=width+.01||(outer-inner)/2<=width+.01)return [];
    return [{feature_id:feature.id,side,z_mm:z,width_mm:width,radius_mm:diameter/2}];
  });
}

export function boreEntryGeometry({side,z_mm,width_mm,radius_mm}) {
  const sign=side==='max'?1:-1, end=z_mm-sign*width_mm;
  const pairs=[[end,radius_mm],[z_mm,radius_mm+width_mm]];
  return {rings:sign===1?pairs:pairs.reverse(),min_mm:[-radius_mm,-radius_mm,z_mm],max_mm:[radius_mm,radius_mm,z_mm]};
}

function matchesRef(ref,target,kind) {
  return ref?.kind===kind&&Number.isInteger(ref[kind+'_index'])&&
    ['document_id','revision','id'].every(key=>ref[key]===target[key])&&(ref.body_index??0)===(target.body_index??0);
}

export function boreEntryEdge(spec,edges,target) {
  const {z_mm,radius_mm}=spec, {min_mm,max_mm}=boreEntryGeometry(spec);
  const matches=edges.filter(edge=>{
    const points=edge.curve_samples_mm;
    return matchesRef(edge.ref,target,'edge')&&edge.curve_type==='CircleCurve'&&
      same(edge.circle_center_mm,[0,0,z_mm])&&close(edge.circle_radius_mm,radius_mm)&&
      same(edge.min_mm,min_mm)&&same(edge.max_mm,max_mm)&&Array.isArray(points)&&points.length===65&&
      same(points[0],points.at(-1))&&points.every(point=>point?.length===3&&close(point[2],z_mm)&&close(Math.hypot(...point.slice(0,2)),radius_mm));
  });
  return matches.length===1?matches[0].ref:null;
}

export function boreEntryFace(spec,faces,target) {
  const {rings}=boreEntryGeometry(spec);
  const matches=faces.filter(face=>matchesRef(face.ref,target,'face')&&face.surface_type==='ConeSurface'&&
    same(face.cone_axial_center_mm,[0,0])&&face.cone_end_rings_mm?.length===2&&
    rings.every((ring,i)=>same(face.cone_end_rings_mm[i],ring))&&
    same(face.countersink_signed_diameters_mm,rings.map(([,radius])=>2*radius))&&
    close(face.countersink_angle_deg,90)&&
    face.countersink_axis_void_below===true&&face.countersink_axis_void_above===true);
  return matches.length===1?matches[0].ref:null;
}

export function boreEntryMaterial({side,z_mm,width_mm,radius_mm},cut) {
  const sign=side==='max'?1:-1;
  return [
    {point_mm:[radius_mm+.4*width_mm,0,z_mm-sign*.75*width_mm],enclosure:'inside'},
    {point_mm:[radius_mm+.4*width_mm,0,z_mm-sign*.25*width_mm],enclosure:cut?'outside':'inside'},
    {point_mm:[radius_mm+.85*width_mm,0,z_mm-sign*.25*width_mm],enclosure:'inside'},
    {point_mm:[radius_mm-.2*width_mm,0,z_mm-sign*.25*width_mm],enclosure:'outside'},
  ];
}
