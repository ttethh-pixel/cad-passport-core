import {exactKeys,mm,observed} from './passport-geometry.mjs';

export const tangentLobedBaseShape='tangent_lobed_base';
const dims=['left_reach','left_width','corner_radius','ear_offset','ear_radius','right_radius',
  'left_transition_radius','right_transition_radius','thickness'];
const featureKeys=['shape','basis',...dims];
const subtract=([x,y],[u,v])=>[x-u,y-v];
const reflect=([x,y])=>[x,-y];
const scale=(vector,k)=>vector.map(value=>k*value);
const add=([x,y],[u,v])=>[x+u,y+v];
const cross=([x,y],[u,v])=>x*v-y*u;
const dot=([x,y],[u,v])=>x*u+y*v;

function tangent(first,radius,second) {
  const axis=subtract(second,first);
  return add(first,scale(axis,radius/Math.hypot(...axis)));
}

export function tangentLobedOutline(d) {
  const {left_reach:left,left_width:width,corner_radius:corner,ear_offset:pitch,ear_radius:ear,right_radius:right,
    left_transition_radius:blendL,right_transition_radius:blendR,thickness}=d;
  const top=width/2;
  if(!dims.every(key=>Number.isFinite(d[key])&&d[key]>.01&&d[key]<=100000)||
     !(corner<top&&pitch>top&&left>right&&right>ear))throw Error('TANGENT_LOBED_BASE_DIMENSIONS_INVALID');
  const upperEar=[0,pitch], leftCorner=[corner-left,top-corner];
  const yLeft=top+blendL, leftDx=Math.sqrt((ear+blendL)**2-(yLeft-pitch)**2);
  const yRight=((right+blendR)**2-(ear+blendR)**2+pitch**2)/(2*pitch);
  const rightDx=Math.sqrt((right+blendR)**2-yRight**2);
  if(!(leftDx>0&&rightDx>0&&yRight>0&&-leftDx>leftCorner[0]))
    throw Error('TANGENT_LOBED_BASE_BLEND_CENTERS_UNAVAILABLE');
  const leftBlend=[-leftDx,yLeft],rightBlend=[rightDx,yRight];
  const side=[-left,top-corner], cornerEnd=[corner-left,top], ledgeEnd=[-leftDx,top];
  const earLeft=tangent(upperEar,ear,leftBlend), earRight=tangent(upperEar,ear,rightBlend);
  const rightStart=tangent([0,0],right,rightBlend);
  if(!(earLeft[0]<0&&earRight[0]>0&&rightStart[0]>earRight[0]&&
       rightStart[1]<earRight[1]&&earLeft[1]>top&&earRight[1]>top))
    throw Error('TANGENT_LOBED_BASE_OVERLAPPING_TRANSITIONS');
  const upper=[
    {from:side,to:cornerEnd,center:leftCorner,radius:corner},
    {from:cornerEnd,to:ledgeEnd},
    {from:ledgeEnd,to:earLeft,center:leftBlend,radius:blendL},
    {from:earLeft,to:earRight,center:upperEar,radius:ear},
    {from:earRight,to:rightStart,center:rightBlend,radius:blendR},
  ];
  const segments=[...upper,{from:rightStart,to:reflect(rightStart),center:[0,0],radius:right},
    ...upper.slice().reverse().map(({from,to,center,radius})=>({from:reflect(to),to:reflect(from),
      ...(center&&{center:reflect(center),radius})})),{from:reflect(side),to:side}];
  let doubledArea=0;
  const native=segments.map(segment=>{
    const {from,to,center,radius}=segment;
    doubledArea+=cross(from,to);
    if(!center)return {start_mm:from};
    const first=subtract(from,center),last=subtract(to,center);
    const sweep=Math.atan2(cross(first,last),dot(first,last));
    const angle=Math.atan2(first[1],first[0])+sweep/2;
    doubledArea+=radius**2*(sweep-Math.sin(sweep));
    return {start_mm:from,via_mm:add(center,[radius*Math.cos(angle),radius*Math.sin(angle)])};
  });
  const length=left+right,height=2*(pitch+ear);
  return {segments:native,arcs:segments.filter(segment=>segment.center),volume_mm3:Math.abs(doubledArea)*thickness/2,
    min_mm:[-left,-height/2,0],max_mm:[right,height/2,thickness],size_mm:[length,height,thickness]};
}

export function tangentLobedBasePassport(features,allowAssumptions) {
  const items=features.filter(feature=>feature.parameters?.shape?.value===tangentLobedBaseShape);
  if(items.length!==1)return null;
  const [feature]=items;
  if(!exactKeys(feature,featureKeys)||featureKeys.some(key=>!feature.required?.includes(key))||
     !observed(feature,'shape',tangentLobedBaseShape)||!observed(feature,'basis','centered_boss_bottom_z'))return null;
  const values=Object.fromEntries(dims.map(key=>[key,mm(feature,key,allowAssumptions)]));
  try{return {feature_id:feature.id,...tangentLobedOutline(values)};}catch{return null;}
}

export function lobedBaseSteps({segments,volume_mm3,size_mm,min_mm,max_mm},withVolume=true) {
  return [
    {key:'outline',id:'create_arc_line_profile',args:{segments}},
    {key:'base_stock',id:'extrude',args:{profile_ref:{$step:'outline'},depth_mm:max_mm[2],
      start_mm:min_mm[2],expected:{body_count:1,size_mm,...(withVolume&&{volume_mm3,tolerance_mm3:.02})}}},
  ];
}

export function lobedBaseFaces({arcs,min_mm,max_mm}) {
  return arcs.map(({from,to,center,radius})=>{
    const samples=[from,to];
    const first=subtract(from,center),last=subtract(to,center);
    const start=Math.atan2(first[1],first[0]),sweep=Math.atan2(cross(first,last),dot(first,last));
    for(const angle of [0,Math.PI/2,Math.PI,3*Math.PI/2]){
      const progress=((angle-start)*Math.sign(sweep)+2*Math.PI)%(2*Math.PI);
      if(progress<=Math.abs(sweep)+1e-9)samples.push(add(center,[radius*Math.cos(angle),radius*Math.sin(angle)]));
    }
    return {kind:'face',expected:{surface_type:'CylinderSurface',cylinder_axis:'Z',cylinder_diameter_mm:2*radius,
      cylinder_center_uv_mm:center,min_mm:[Math.min(...samples.map(p=>p[0])),Math.min(...samples.map(p=>p[1])),min_mm[2]],
      max_mm:[Math.max(...samples.map(p=>p[0])),Math.max(...samples.map(p=>p[1])),max_mm[2]]}};
  });
}
