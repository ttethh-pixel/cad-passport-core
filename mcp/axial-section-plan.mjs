import {exactKeys,mm,observed} from './passport-geometry.mjs';

/** A longitudinal section with explicit, coaxial diameters in world Z. */
const same=(a,b)=>Math.abs(a-b)<1e-8;
const parts=['outer','inner'];

export function axialPassportSection(features,allowAssumptions){
  const sections=features.filter(feature=>feature.parameters?.shape?.value==='axial_section');
  if(sections.length!==1)return null;
  const [feature]=sections;
  if(!observed(feature,'shape','axial_section')||!observed(feature,'axis','Z'))return null;
  const count=(Object.keys(feature.parameters).length-2)/3;
  if(!Number.isInteger(count)||count<2||count>40)return null;
  const stationKeys=Array.from({length:count},(_,i)=>['z','outer','inner'].map(key=>key+'_'+(i+1)));
  const keys=stationKeys.flat();
  if(!exactKeys(feature,['shape','axis',...keys])||keys.some(key=>!feature.required?.includes(key)))return null;
  const stations=stationKeys.map(row=>row.map(key=>mm(feature,key,allowAssumptions)));
  try{
    const plan=planAxialSection(stations,{primitives:true});
    if(plan.suggested_steps.length>32)return null;
    return {feature_id:feature.id,stations_mm:stations,plan};
  }catch{
    return null;
  }
}

export function scopedAxialPassportSection(record){
  const featureId=record.axial_checkpoint_review?.featureId;
  const audit=record.audit;
  const features=record.body?.features;
  if(!featureId||!audit?.complete_for_listed_features||!audit.issues?.every(issue=>issue.code==='GAP')||
     features?.length!==1||features[0].id!==featureId)return null;
  return axialPassportSection(features,record.body.allow_assumptions===true);
}

function primitiveSteps(stations){
  const chains=parts.map(()=>[]);
  for(let i=1;i<stations.length;i++){
    const [start,...first]=stations[i-1], [end,...last]=stations[i];
    if(end===start)continue;
    for(const [side,chain] of chains.entries()){
      const a=first[side],b=last[side];
      if(a===0&&b===0)continue;
      const prior=chain.at(-1);
      if(prior?.end===start&&prior.a===a&&prior.b===a&&a===b)prior.end=end;
      else chain.push({start,end,a,b});
    }
  }

  const steps=[];
  const add=(key,id,args)=>{
    steps.push({key,id,args});
    return {$step:key};
  };
  const [outside,inside]=chains.map((chain,side)=>chain.map(({start,end,a,b},i)=>{
    const key=parts[side]+'_'+i;
    const height_mm=end-start;
    if(a===b)return add(key,'create_cylinder',{axis:'Z',diameter_mm:a,height_mm,
      center_mm:[0,0,start+height_mm/2]});
    const grows=a<b;
    const cone=add(key,'create_cone',{diameter1_mm:Math.min(a,b),diameter2_mm:Math.max(a,b),
      height_mm,base_mm:[0,0,grows?0:start]});
    return grows?add(key+'_placed','transform_operation',{target_ref:cone,
      translation_mm:[0,0,end],rotation_deg:[180,0,0]}):cone;
  }));
  let body=outside[0];
  for(const [i,tool_ref] of outside.slice(1).entries()){
    body=add('unite_'+i,'boolean',{target_ref:body,tool_ref,type:'Unite'});
  }
  for(let i=0;i<inside.length;i+=16){
    body=add('bore_'+i,'boolean',{target_ref:body,tool_refs:inside.slice(i,i+16),type:'Subtract'});
  }
  return steps;
}

export function planAxialSection(stations,{primitives=false}={}){
  if(!Array.isArray(stations)||stations.length<2||stations.length>40||
     stations.some(row=>!Array.isArray(row)||row.length!==3||!row.every(Number.isFinite)
       ||row[2]<0||row[1]<=row[2]))
    throw Error('AXIAL_SECTION_REQUIRES_Z_OUTER_INNER_STATIONS');

  let volume=0;
  const cones=[];
  const axialIntervals=[];
  const walls=Object.fromEntries(parts.map(part=>[part,[]]));
  for(let i=1;i<stations.length;i++){
    const [start,outer1,inner1]=stations[i-1], [end,outer2,inner2]=stations[i];
    if(end<start)throw Error('AXIAL_SECTION_STATIONS_OUT_OF_ORDER');
    if(end===start){
      if(i===1||i===stations.length-1||(i>1&&stations[i-2][0]===start)||
         (outer1===outer2&&inner1===inner2)||Math.min(outer1,outer2)<=Math.max(inner1,inner2))
        throw Error('AXIAL_SECTION_INVALID_OR_DISCONNECTED_SHOULDER');
      continue;
    }
    const enclosure=inner1===0&&inner2===0?'inside':'outside';
    const prior=axialIntervals.at(-1);
    if(prior?.enclosure===enclosure)prior.end=end;
    else axialIntervals.push({start,end,enclosure});
    const frustumSum=(a,b)=>a*a+a*b+b*b;
    volume+=Math.PI*(end-start)*(frustumSum(outer1,outer2)-frustumSum(inner1,inner2))/12;
    for(const [part,diameter,next] of [['outer',outer1,outer2],['inner',inner1,inner2]]){
      if(!same(diameter,next)){
        const r=Math.max(diameter,next)/2;
        cones.push({kind:'face',expected:{surface_type:'ConeSurface',min_mm:[-r,-r,start],max_mm:[r,r,end]}});
        continue;
      }
      if(diameter===0)continue;
      const last=walls[part].at(-1);
      if(last&&same(last.diameter,diameter)&&last.end===start)last.end=end;
      else walls[part].push({diameter,start,end});
    }
  }
  const start=stations[0][0],end=stations.at(-1)[0];
  if(!(end>start)||!Number.isFinite(volume))throw Error('AXIAL_SECTION_INVALID_INTERVAL');
  const outer=stations.map(([z,d])=>[d/2,z]), inner=stations.map(([z,,d])=>[d/2,z]).reverse();
  // An abrupt shoulder can move only one chain, so discard coincident polygon vertices.
  const points=[...outer,...inner].filter((point,i,all)=>i===0||point.some((v,j)=>v!==all[i-1][j]));
  const maxDiameter=Math.max(...stations.map(row=>row[1])),radius=maxDiameter/2;
  const bounds={min_mm:[-radius,-radius,start],max_mm:[radius,radius,end]};
  const steps=primitives?primitiveSteps(stations):[
    {key:'section',id:'create_polygon_profile',args:{name:'Осевой профиль',plane:'Front',points_mm:points}},
    {key:'housing',id:'revolve_profile',args:{name:'Осевое тело',profile_ref:{$step:'section'},
      axis_start_mm:[0,0,start],axis_end_mm:[0,0,end],angle_deg:360}},
  ];
  const checks=[{kind:'bounds',expected:bounds}];
  for(const {diameter,start,end} of parts.flatMap(part=>walls[part])){
    const r=diameter/2;
    checks.push({kind:'face',expected:{surface_type:'CylinderSurface',cylinder_axis:'Z',
      cylinder_diameter_mm:diameter,cylinder_center_uv_mm:[0,0],min_mm:[-r,-r,start],max_mm:[r,r,end]}});
  }
  const axialSamples=axialIntervals.length>1?axialIntervals.map(({start,end,enclosure})=>({
    point_mm:[0,0,start+(end-start)/2],enclosure,
  })):[];
  return {suggested_steps:steps,expected_feature_checks:[...checks,...cones],expected_volume_mm3:volume,
    axial_material_samples:axialSamples};
}
