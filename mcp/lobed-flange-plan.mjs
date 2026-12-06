import {exactKeys,measuredParameter,mm,observed} from './passport-geometry.mjs';

export function lobedFlangePassport(features,stations,allowAssumptions){
  const candidates=features.filter(feature=>feature.parameters?.shape?.value==='lobed_flange');
  if(candidates.length!==1)return null;
  const [feature]=candidates;
  if(!observed(feature,'shape','lobed_flange')||!observed(feature,'axis','Z'))return null;
  const fields=['outer_diameter','axial_start','axial_end','pitch_diameter','ear_radius','clip_x','center_bore'];
  const count=(Object.keys(feature.parameters).length-fields.length-2)/2;
  if(!Number.isInteger(count)||count<2||count>5)return null;
  const earKeys=Array.from({length:count},(_,index)=>['ear_angle_'+(index+1),'hole_diameter_'+(index+1)]);
  const required=[...fields,...earKeys.flat()];
  if(!exactKeys(feature,['shape','axis',...required])||required.some(key=>!feature.required?.includes(key)))return null;
  const dims=Object.fromEntries(fields.map(key=>[key+'_mm',mm(feature,key,allowAssumptions)]));
  const ear_holes=earKeys.map(([angle,diameter])=>({
    angle_deg:measuredParameter(feature,angle,'deg',allowAssumptions),
    diameter_mm:mm(feature,diameter,allowAssumptions),
  }));
  const bodyEnds=stations.slice(-2);
  const [[bodyStart,outer1,inner1],[bodyEnd,outer2,inner2]]=bodyEnds;
  // The flange overlaps or meets the last cylindrical land without a gap. Its cutters stay outside the land.
  if(outer1!==outer2||inner1!==inner2||inner2!==dims.center_bore_mm||
     !(dims.axial_start_mm>=bodyStart&&dims.axial_start_mm<=bodyEnd&&dims.axial_end_mm>=bodyEnd)||
     ear_holes.some(hole=>dims.pitch_diameter_mm-hole.diameter_mm<=outer2)||
     !(dims.outer_diameter_mm>outer2))return null;
  try{planLobedFlange({...dims,ear_holes,target_ref:{kind:'operation'}});}
  catch{return null;}
  return {feature_id:feature.id,dimensions:{...dims,ear_holes}};
}

const ref=key=>({$step:key});

export function planLobedFlange({target_ref,outer_diameter_mm,axial_start_mm,axial_end_mm,
  pitch_diameter_mm,ear_radius_mm,clip_x_mm,center_bore_mm,ear_holes}){
  const numbers=[outer_diameter_mm,axial_start_mm,axial_end_mm,pitch_diameter_mm,ear_radius_mm,
    clip_x_mm,center_bore_mm];
  const radius=outer_diameter_mm/2,pitch=pitch_diameter_mm/2,thickness=axial_end_mm-axial_start_mm;
  if(!numbers.every(Number.isFinite)||!(radius>0&&pitch>0&&ear_radius_mm>0&&thickness>0)||
     Math.abs(pitch-radius)>=ear_radius_mm||!(center_bore_mm>0&&center_bore_mm<2*(pitch-ear_radius_mm))||
     !(clip_x_mm>center_bore_mm/2&&clip_x_mm<radius)||!target_ref||
     !Array.isArray(ear_holes)||ear_holes.length<2||ear_holes.length>5)
    throw Error('LOBED_FLANGE_REQUIRES_DIMENSIONS_AND_TARGET');
  const xy=(angle)=>[pitch*Math.cos(angle*Math.PI/180),pitch*Math.sin(angle*Math.PI/180)]
    .map(value=>Math.abs(value)<1e-8?0:value);
  const holes=[];
  for(const {angle_deg,diameter_mm} of ear_holes){
    if(!Number.isFinite(angle_deg)||!Number.isFinite(diameter_mm)||!(diameter_mm>0&&diameter_mm<2*ear_radius_mm))
      throw Error('LOBED_FLANGE_INVALID_HOLE');
    const center=xy(angle_deg);
    if(center[0]+diameter_mm/2>=clip_x_mm||holes.some(other=>
      Math.hypot(center[0]-other.center[0],center[1]-other.center[1])<=2*ear_radius_mm))
      throw Error('LOBED_FLANGE_HOLE_CLIPPED_OR_EARS_OVERLAP');
    holes.push({center,diameter:diameter_mm});
  }

  const steps=[],z=(axial_start_mm+axial_end_mm)/2;
  const add=(key,id,args)=>{steps.push({key,id,args});return ref(key);};
  const cylinder=(key,diameter,center,cut=false)=>add(key,'create_cylinder',{
    diameter_mm:diameter,center_mm:[...center,z],height_mm:cut?thickness+2:thickness,axis:'Z',
  });
  const combine=(key,target,tool,type='Unite')=>add(key,'boolean',{target_ref:target,tool_ref:tool,type});
  let flange=cylinder('flange_disk',outer_diameter_mm,[0,0]);
  for(const [i,{center}] of holes.entries()){
    const ear=cylinder('ear_'+i,2*ear_radius_mm,center);
    flange=combine('ear_union_'+i,flange,ear);
  }
  const extent=Math.max(radius,pitch+ear_radius_mm)+1;
  const planeTool=add('flat_cutter','create_block',{x_mm:extent-clip_x_mm,y_mm:extent*2,z_mm:thickness+2,
    center_mm:[(extent+clip_x_mm)/2,0,z]});
  flange=combine('flange_flat',flange,planeTool,'Subtract');
  const throat=cylinder('flange_throat',center_bore_mm,[0,0],true);
  const cutTools=[throat,...holes.map(({center,diameter},i)=>cylinder('flange_hole_'+i,diameter,center,true))];
  flange=add('flange_open','boolean',{target_ref:flange,tool_refs:cutTools,type:'Subtract'});
  combine('flanged_body',target_ref,flange);
  const checks=holes.map(({center,diameter})=>({kind:'bore_z',expected:{center_xy_mm:center,diameter_mm:diameter,
    z_span_mm:[axial_start_mm,axial_end_mm],void_below:true,void_above:true}}));
  return {suggested_steps:steps,expected_feature_checks:checks};
}
