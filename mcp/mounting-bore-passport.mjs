import {exactKeys,mm,observed} from './passport-geometry.mjs';
import {doubleCounterbores} from './double-counterbore.mjs';

export const mountingBoreShape='mounting_bore';
const fields=['shape','axis','x','y','lower_z','upper_z','diameter'];
const seats=['seat_side','seat_diameter','seat_depth'];

function readMountingBore(feature,allowAssumptions) {
  const hasSeat=seats.some(key=>feature.parameters?.[key]!==undefined);
  const required=hasSeat?[...fields,...seats]:fields;
  if(!observed(feature,'shape',mountingBoreShape)||!observed(feature,'axis','Z')||
     !exactKeys(feature,required)||required.some(key=>!feature.required?.includes(key)))return null;
  const read=name=>mm(feature,name,allowAssumptions);
  const [x,y,lo,hi,diameter]=fields.slice(2).map(read);
  if(![x,y,lo,hi,diameter].every(Number.isFinite)||!(lo<hi&&diameter>0))return null;
  const spec={feature_id:feature.id,x,y,lo,hi,diameter};
  if(!hasSeat)return spec;
  const side=feature.parameters.seat_side.value;
  const seatDiameter=read('seat_diameter'),depth=read('seat_depth');
  if(!['low','high'].includes(side)||!observed(feature,'seat_side',side)||
     !(seatDiameter>diameter&&depth>0&&depth<hi-lo))return null;
  return {...spec,seat:{side,diameter:seatDiameter,depth,z:side==='high'?hi-depth:lo+depth}};
}

export function mountingBorePassport(features,allowAssumptions) {
  const candidates=features.filter(feature=>feature.parameters?.shape?.value===mountingBoreShape);
  if(!candidates.length||candidates.length>8)return null;
  const holes=candidates.map(feature=>readMountingBore(feature,allowAssumptions));
  if(holes.some(hole=>!hole))return null;
  const radius=hole=>(hole.seat?.diameter??hole.diameter)/2;
  const collisions=(a,b)=>a.lo<=b.hi&&b.lo<=a.hi&&Math.hypot(a.x-b.x,a.y-b.y)<=radius(a)+b.radius+.01;
  const opposed=doubleCounterbores(features,allowAssumptions).map(bore=>({
    x:bore.x,y:bore.y,lo:bore.lower_z,hi:bore.upper_z,radius:Math.max(bore.low_diameter,bore.high_diameter)/2,
  }));
  for(const [i,hole] of holes.entries()){
    const neighbors=holes.slice(i+1).map(other=>({...other,radius:radius(other)}));
    if([...neighbors,...opposed].some(other=>collisions(hole,other)))return null;
  }
  return {feature_id:'mounting_bores',holes};
}

export function mountingBoreSteps({holes},target_ref) {
  const tool=(key,hole,diameter,low,high)=>({key,id:'create_cylinder',args:{
    axis:'Z',center_mm:[hole.x,hole.y,(low+high)/2],diameter_mm:diameter,height_mm:high-low,
  }});
  const subtract=(key,target,tools)=>({key,id:'boolean',args:{
    type:'Subtract',target_ref:target,tool_refs:tools.map(item=>({$step:item.key})),
  }});
  const main=holes.map((hole,i)=>tool('mount_'+i,hole,hole.diameter,hole.lo-1,hole.hi+1));
  const seats=holes.flatMap((hole,i)=>!hole.seat?[]:[
    tool('seat_'+i,hole,hole.seat.diameter,hole.seat.side==='high'?hole.seat.z:hole.lo-1,
      hole.seat.side==='high'?hole.hi+1:hole.seat.z),
  ]);
  return [...main,subtract('mounts',target_ref,main),...(seats.length?
    [...seats,subtract('mounting_seats',{$step:'mounts'},seats)]:[])];
}

export function mountingBoreChecks({holes}) {
  return holes.map(({feature_id,x,y,lo,hi,diameter,seat})=>{
    const bore=(d,low,high)=>({kind:'bore_z',expected:{center_xy_mm:[x,y],diameter_mm:d,
      z_span_mm:[low,high],void_below:true,void_above:true}});
    if(!seat)return {feature_id,checks:[bore(diameter,lo,hi)]};
    const high=seat.side==='high',r=seat.diameter/2,z=seat.z;
    return {feature_id,checks:[bore(diameter,high?lo:z,high?z:hi),bore(seat.diameter,high?z:lo,high?hi:z),
      {kind:'face',expected:{surface_type:'PlaneSurface',min_mm:[x-r,y-r,z],max_mm:[x+r,y+r,z]}}]};
  });
}

export function mountingBoreMaterial({holes},cut) {
  return holes.flatMap(({x,y,lo,hi,diameter,seat})=>{
    const edge=Math.min(.25,(hi-lo)/4);
    const open=cut?'outside':'inside';
    const samples=[
      {point_mm:[x,y,lo-edge],enclosure:'outside'},
      {point_mm:[x,y,lo+edge],enclosure:open},
      {point_mm:[x,y,(lo+hi)/2],enclosure:open},
      {point_mm:[x,y,hi-edge],enclosure:open},
      {point_mm:[x,y,hi+edge],enclosure:'outside'},
    ];
    if(seat){
      const dz=Math.min(edge,seat.depth/4,(hi-lo-seat.depth)/4);
      const sign=seat.side==='high'?1:-1,r=(seat.diameter+diameter)/4;
      samples.push({point_mm:[x+r,y,seat.z+sign*dz],enclosure:open},
        {point_mm:[x-r,y,seat.z+sign*dz],enclosure:open},
        {point_mm:[x+r,y,seat.z-sign*dz],enclosure:'inside'});
    }
    return samples;
  });
}
