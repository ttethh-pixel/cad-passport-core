import {exactKeys,mm,observed} from './passport-geometry.mjs';

export const doubleCounterboreShape='double_counterbore';
const measures=['x','y','lower_z','upper_z','diameter','low_diameter','high_diameter','low_depth','high_depth'];
const fields=['shape','axis',...measures];
const entryMeasures=['low_entry_diameter','low_entry_depth'];

export function doubleCounterbores(features,allowAssumptions) {
  const stages=features.flatMap(feature=>{
    const hasEntry=entryMeasures.some(key=>feature.parameters?.[key]!==undefined);
    const required=hasEntry?[...fields,...entryMeasures]:fields;
    if(!observed(feature,'shape',doubleCounterboreShape)||!observed(feature,'axis','Z')||
       !exactKeys(feature,required)||required.some(key=>!feature.required?.includes(key)))return [];
    const lengths=hasEntry?[...measures,...entryMeasures]:measures;
    const d=Object.fromEntries(lengths.map(key=>[key,mm(feature,key,allowAssumptions)]));
    if(!Object.values(d).every(Number.isFinite)||
       !(d.diameter>0&&d.low_diameter>d.diameter&&d.high_diameter>d.diameter&&
         d.low_depth>0&&d.high_depth>0&&d.lower_z+d.low_depth<d.upper_z-d.high_depth))return [];
    if(hasEntry&&!(d.low_entry_diameter>d.diameter&&d.low_entry_diameter<d.low_diameter&&
       d.low_entry_depth>0&&d.low_entry_depth<d.low_depth))return [];
    return [{feature_id:feature.id,...d}];
  });
  return stages.filter(d=>stages.every(other=>other===d||
    Math.hypot(d.x-other.x,d.y-other.y)>(Math.max(d.low_diameter,d.high_diameter)+
      Math.max(other.low_diameter,other.high_diameter))/2||other.upper_z<d.lower_z||other.lower_z>d.upper_z));
}

export function doubleCounterboreSteps(d,target) {
  const ranges=[
    ['through',d.diameter,d.lower_z-1,d.upper_z+1],
    ...(d.low_entry_depth?[['lower_entry',d.low_entry_diameter,d.lower_z-1,d.lower_z+d.low_depth]]:[]),
    ['lower_seat',d.low_diameter,d.low_entry_depth?d.lower_z+d.low_entry_depth:d.lower_z-1,d.lower_z+d.low_depth],
    ['upper_seat',d.high_diameter,d.upper_z-d.high_depth,d.upper_z+1],
  ];
  return ranges.flatMap(([key,diameter,low,high],i)=>{
    const cutter=key+'_tool', previous=i?{$step:ranges[i-1][0]}:target;
    return [{key:cutter,id:'create_cylinder',args:{axis:'Z',center_mm:[d.x,d.y,(low+high)/2],
      diameter_mm:diameter,height_mm:high-low}},
    {key,id:'boolean',args:{type:'Subtract',target_ref:previous,tool_ref:{$step:cutter}}}];
  });
}

export function doubleCounterboreChecks(d) {
  const low=d.lower_z+d.low_depth,high=d.upper_z-d.high_depth;
  const bore=(diameter_mm,a,b)=>({kind:'bore_z',expected:{center_xy_mm:[d.x,d.y],diameter_mm,
    z_span_mm:[a,b],void_below:true,void_above:true}});
  const shoulder=(diameter,z)=>({kind:'face',expected:{surface_type:'PlaneSurface',
    min_mm:[d.x-diameter/2,d.y-diameter/2,z],max_mm:[d.x+diameter/2,d.y+diameter/2,z]}});
  const entry=d.lower_z+(d.low_entry_depth??0);
  return [...(d.low_entry_depth?[bore(d.low_entry_diameter,d.lower_z,entry),shoulder(d.low_diameter,entry)]:[]),
    bore(d.low_diameter,entry,low),bore(d.diameter,low,high),bore(d.high_diameter,high,d.upper_z),
    shoulder(d.low_diameter,low),shoulder(d.high_diameter,high)];
}

export function doubleCounterboreMaterial(d,cut) {
  const low=d.lower_z+d.low_depth,high=d.upper_z-d.high_depth;
  const center=d.diameter/2;
  const entryDepth=d.low_entry_depth??0;
  const span=[d.low_depth-entryDepth,high-low,d.high_depth,...(entryDepth?[entryDepth]:[])];
  const dz=Math.min(.25,...span.map(value=>value/4));
  const point=(r,z,enclosure)=>({point_mm:[d.x+r,d.y,z],enclosure});
  const rows=[
    point(0,d.lower_z-dz,'outside'),point(0,d.upper_z+dz,'outside'),
    point(0,(low+high)/2,cut?'outside':'inside'),
  ];
  const shoulders=[[d.low_diameter,low,-1,center],[d.high_diameter,high,1,center]];
  if(entryDepth)shoulders.push([d.low_diameter,d.lower_z+entryDepth,1,d.low_entry_diameter/2]);
  for(const [diameter,z,sign,innerRadius] of shoulders){
    const r=(innerRadius+diameter/2)/2;
    for(const [ux,uy] of [[1,0],[-1,0],[0,1],[0,-1]]){
      rows.push({point_mm:[d.x+r*ux,d.y+r*uy,z+sign*dz],enclosure:cut?'outside':'inside'},
        {point_mm:[d.x+r*ux,d.y+r*uy,z-sign*dz],enclosure:'inside'});
    }
  }
  return rows;
}


export function opposedEntryWithRelief(d,relief){
  if(!d.low_entry_depth||relief.bottom_z!==d.lower_z||relief.depth!==d.low_entry_depth)return null;
  const axis=relief.axis==='X'?0:1, across=1-axis;
  const center=[d.x,d.y],r=d.low_entry_diameter/2,seat=d.low_diameter/2;
  const cuts=[relief.side_min-center[across],relief.side_max-center[across]];
  if(!(cuts[0]>-r&&cuts[0]<0&&cuts[1]>0&&cuts[1]<r))return null;
  if(relief.start>center[axis]-seat||relief.end<center[axis]+seat)return null;
  const z=d.lower_z+d.low_entry_depth;
  const dz=Math.min(.25,d.low_entry_depth/4,(d.low_depth-d.low_entry_depth)/4);
  const faces=[],samples=[];
  for(const [i,cut] of cuts.entries()){
    const bound=Math.sqrt(r*r-cut*cut);
    const minima=[0,0,d.lower_z],maxima=[0,0,z];
    minima[axis]=center[axis]-bound;
    maxima[axis]=center[axis]+bound;
    minima[across]=center[across]+(i?cut:-r);
    maxima[across]=center[across]+(i?r:cut);
    faces.push({kind:'face',expected:{
      surface_type:'CylinderSurface',cylinder_axis:'Z',cylinder_center_uv_mm:center,
      cylinder_diameter_mm:d.low_entry_diameter,min_mm:minima,max_mm:maxima,
    }});
    const radial=center[across]+(i?1:-1)*(r+seat)/2;
    const point=height=>{
      const xy=[...center];
      xy[across]=radial;
      return [...xy,height];
    };
    samples.push({point_mm:point(z-dz),enclosure:'inside'},{point_mm:point(z+dz),enclosure:'outside'});
  }
  return {faces,samples};
}
