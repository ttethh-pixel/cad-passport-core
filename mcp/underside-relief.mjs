import {exactKeys,mm,observed} from './passport-geometry.mjs';

export const undersideReliefShape='open_underside_relief';
const keys=['shape','axis','start','end','side_min','side_max','bottom_z','depth'];

export function undersideReliefPassport(features,allowAssumptions){
  const candidates=features.filter(row=>row.parameters?.shape?.value===undersideReliefShape);
  if(candidates.length!==1)return null;
  const [feature]=candidates;
  const axis=feature.parameters.axis?.value;
  if(!observed(feature,'shape',undersideReliefShape)||!['X','Y'].includes(axis)||
     !observed(feature,'axis',axis)||!exactKeys(feature,keys)||keys.some(key=>!feature.required?.includes(key)))return null;
  const [start,end,side_min,side_max,bottom_z,depth]=keys.slice(2).map(key=>mm(feature,key,allowAssumptions));
  if(![start,end,side_min,side_max,bottom_z,depth].every(Number.isFinite)||
     !(start<end&&side_min<side_max&&depth>0))return null;
  return {feature_id:feature.id,axis,start,end,side_min,side_max,bottom_z,depth};
}

export function undersideReliefFits(spec,measurement){
  const direction=spec.axis==='X'?0:1, transverse=1-direction;
  const min=measurement?.min_mm,max=measurement?.max_mm;
  const close=(a,b)=>Math.abs(a-b)<.002;
  return measurement?.valid===true&&measurement.body_count===1&&
    close(min?.[direction],spec.start)&&close(max?.[direction],spec.end)&&close(min?.[2],spec.bottom_z)&&
    min?.[transverse]<spec.side_min&&max?.[transverse]>spec.side_max&&spec.bottom_z+spec.depth<max?.[2];
}

export function undersideReliefSteps(spec,target_ref){
  const {axis,start,end,side_min,side_max,bottom_z,depth}=spec;
  const x=[start-1,end+1],y=[side_min,side_max];
  const [alongX,alongY]=axis==='X'?[x,y]:[y,x];
  return [
    {key:'relief_tool',id:'create_block',args:{
      x_mm:alongX[1]-alongX[0],y_mm:alongY[1]-alongY[0],z_mm:depth+1,
      center_mm:[(alongX[0]+alongX[1])/2,(alongY[0]+alongY[1])/2,bottom_z+(depth-1)/2],
    }},
    {key:'underside_relief',id:'boolean',args:{type:'Subtract',target_ref,tool_ref:{$step:'relief_tool'}}},
  ];
}

export function undersideReliefMaterial(spec,cut){
  const {axis,start,end,side_min,side_max,bottom_z,depth}=spec;
  const side=(side_min+side_max)/2, roof=bottom_z+depth;
  const width=side_max-side_min;
  const offset=Math.min((end-start)/5,width*.3,10);
  const dz=Math.min(depth/4,.2), dy=Math.min(width/6,.2);
  const point=(along,across,z)=>axis==='X'?[along,across,z]:[across,along,z];
  const envelope=(point_mm,enclosure)=>({point_mm,enclosure});
  return [[start+offset,start-0.2],[end-offset,end+0.2]].flatMap(([inner,outer])=>[
    envelope(point(outer,side,roof-dz),'outside'),
    envelope(point(inner,side,bottom_z-dz),'outside'),
    envelope(point(inner,side,bottom_z+dz),cut?'outside':'inside'),
    envelope(point(inner,side,roof-dz),cut?'outside':'inside'),
    envelope(point(inner,side,roof+dz),'inside'),
    envelope(point(inner,side_min+dy,roof-dz),cut?'outside':'inside'),
    envelope(point(inner,side_max-dy,roof-dz),cut?'outside':'inside'),
    envelope(point(inner,side_min-dy,roof-dz),'inside'),
    envelope(point(inner,side_max+dy,roof-dz),'inside'),
  ]);
}
