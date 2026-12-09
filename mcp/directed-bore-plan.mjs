import {exactKeys,mm,observed} from './passport-geometry.mjs';

export const directedBoreShape='directed_bore';
const axes=['x','y','z'];
const fields=['shape','diameter',...axes.map(axis=>'start_'+axis),...axes.map(axis=>'end_'+axis)];

export function directedBorePassport(features,allowAssumptions){
  return features.flatMap(feature=>{
    if(!observed(feature,'shape',directedBoreShape)||!exactKeys(feature,fields)||
       fields.some(key=>!feature.required?.includes(key)))return [];
    const readPoint=prefix=>axes.map(axis=>mm(feature,prefix+'_'+axis,allowAssumptions));
    const spec={feature_id:feature.id,start_mm:readPoint('start'),end_mm:readPoint('end'),
      diameter_mm:mm(feature,'diameter',allowAssumptions)};
    if(![...spec.start_mm,...spec.end_mm,spec.diameter_mm].every(value=>Number.isFinite(value)&&Math.abs(value)<=1e9)||
       !(spec.diameter_mm>0))return [];
    const length=Math.hypot(...spec.end_mm.map((value,i)=>value-spec.start_mm[i]));
    return length>=.001?[spec]:[];
  });
}

export function directedBoreBlock(features,allowAssumptions){
  const stocks=features.filter(feature=>observed(feature,'shape','rectangle')&&
    observed(feature,'coordinate_basis','world_xyz'));
  if(stocks.length!==1)return null;
  const [base]=stocks;
  const originKeys=['x_min','y_min','z_min'], sizeKeys=['length','width','thickness'];
  const baseFields=['shape','coordinate_basis',...originKeys,...sizeKeys];
  if(!exactKeys(base,baseFields)||baseFields.some(key=>!base.required?.includes(key)))return null;
  const min_mm=originKeys.map(key=>mm(base,key,allowAssumptions));
  const size=sizeKeys.map(key=>mm(base,key,allowAssumptions));
  const max_mm=min_mm.map((value,i)=>value+size[i]);
  if(![...min_mm,...size,...max_mm].every(Number.isFinite)||!max_mm.every((value,i)=>value>min_mm[i]))return null;
  const bores=directedBorePassport(features,allowAssumptions);
  if(!bores.length||bores.length+1!==features.length)return null;
  if(bores.some(spec=>directedBoreMaterial(spec,false).some(({point_mm})=>
    point_mm.some((value,i)=>value<=min_mm[i]||value>=max_mm[i]))))return null;
  return {min_mm,max_mm,stock_id:base.id,bore_ids:bores.map(spec=>spec.feature_id)};
}

export function planDirectedBore({start_mm:start,end_mm:end,target_ref,diameter_mm}){
  const delta=end.map((point,index)=>point-start[index]);
  const length=Math.hypot(...delta);
  const center=start.map((point,index)=>point+delta[index]/2);
  if(!Number.isFinite(length)||length<.001||!center.every(Number.isFinite))
    throw Error('DIRECTED_BORE_REQUIRES_DISTINCT_ENDPOINTS');
  const direction=delta.map(value=>value/length);
  const degrees=180/Math.PI;
  const tilt=Math.atan2(Math.hypot(delta[0],delta[1]),delta[2])*degrees;
  const azimuth=Math.atan2(delta[1],delta[0])*degrees;
  return {suggested_steps:[
    {key:'cutter',id:'create_cylinder',args:{axis:'Z',center_mm:[0,0,0],diameter_mm,height_mm:length}},
    {key:'place',id:'transform_operation',args:{target_ref:{$step:'cutter'},
      translation_mm:center,rotation_deg:[0,tilt,azimuth]}},
    {key:'cut',id:'boolean',args:{type:'Subtract',target_ref,tool_ref:{$step:'place'}}},
  ],expected_cylinder:{point_mm:center,direction,diameter_mm}};
}

export function directedBoreMaterial({start_mm:start,end_mm:end,diameter_mm},cut){
  const delta=end.map((point,index)=>point-start[index]);
  const length=Math.hypot(...delta);
  const direction=delta.map(value=>value/length);
  // Project the least aligned world axis onto the cross-section of the cutter.
  const axis=direction.reduce((best,value,i)=>Math.abs(value)<Math.abs(direction[best])?i:best,0);
  const normal=direction.map((value,i)=>Number(i===axis)-direction[axis]*value);
  const scale=(diameter_mm/2+Math.min(.2,diameter_mm/4))/Math.hypot(...normal);
  return [.3,.5,.7].flatMap(fraction=>{
    const point_mm=start.map((value,i)=>value+fraction*delta[i]);
    return [{point_mm,enclosure:cut?'outside':'inside'},
      {point_mm:point_mm.map((value,i)=>value+normal[i]*scale),enclosure:'inside'}];
  });
}


export function directedBoreWall(spec,faces){
  const delta=spec.end_mm.map((point,i)=>point-spec.start_mm[i]);
  const length=Math.hypot(...delta);
  const direction=delta.map(value=>value/length);
  const points=directedBoreMaterial(spec,true).filter(row=>row.enclosure==='outside');
  const xyz=value=>Array.isArray(value)&&value.length===3&&value.every(Number.isFinite);
  const tolerance=Math.min(.02,spec.diameter_mm/20);
  const candidates=faces.filter(face=>{
    if(face.surface_type!=='CylinderSurface'||!Number.isInteger(face.ref?.face_index)||
       !Number.isFinite(face.cylinder_diameter_mm)||Math.abs(face.cylinder_diameter_mm-spec.diameter_mm)>tolerance||
       ![face.cylinder_axis,face.cylinder_axis_origin_mm,face.min_mm,face.max_mm].every(xyz))return false;
    const dot=face.cylinder_axis.reduce((sum,value,i)=>sum+value*direction[i],0);
    if(Math.abs(dot)<.999999)return false;
    const offset=face.cylinder_axis_origin_mm.map((value,i)=>value-spec.start_mm[i]);
    const along=offset.reduce((sum,value,i)=>sum+value*direction[i],0);
    if(Math.hypot(...offset.map((value,i)=>value-along*direction[i]))>tolerance)return false;
    return points.some(({point_mm})=>point_mm.every((value,i)=>
      value>=face.min_mm[i]-tolerance&&value<=face.max_mm[i]+tolerance));
  });
  return candidates.length===1?candidates[0].ref:null;
}
