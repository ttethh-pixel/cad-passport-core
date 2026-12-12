const tolerance=.002;
const axes=[0,1,2];
const sides=[-1,1];
const close=(actual,expected)=>Number.isFinite(actual)&&Math.abs(actual-expected)<=tolerance;
const vector=value=>Array.isArray(value)&&value.length===3&&value.every(Number.isFinite);
const aligned=(direction,axis)=>vector(direction)&&axes.every(i=>Math.abs(Math.abs(direction[i])-(i===axis?1:0))<=1e-6);

function validBoss(boss) {
  return boss&&[boss.x,boss.y,boss.z_min,boss.z_max,boss.diameter].every(Number.isFinite)&&
    boss.diameter>0&&boss.z_max>boss.z_min;
}

function slotGeometry(boss,slot) {
  if(!validBoss(boss)||!slot||!['X','Y'].includes(slot.axis))return null;
  const center=[boss.x,boss.y];
  const along=slot.axis==='X'?0:1, across=1-along;
  const radius=boss.diameter/2, halfWidth=slot.width/2, floor=boss.z_max-slot.depth;
  if(!(halfWidth>0&&halfWidth<radius&&floor>boss.z_min&&floor<boss.z_max))return null;
  return {center,along,across,radius,halfWidth,floor};
}

function belongsToTarget(face,target) {
  const ref=face?.ref;
  return target?.kind==='operation'&&ref?.kind==='face'&&Number.isInteger(ref.face_index)&&ref.face_index>=0&&
    Number.isInteger(ref.body_index)&&ref.body_index===(target.body_index??0)&&
    ['document_id','revision','id'].every(key=>target[key]!==undefined&&ref[key]===target[key])&&
    face.bounds_valid===true&&vector(face.min_mm)&&vector(face.max_mm)&&
    axes.every(i=>face.min_mm[i]<=face.max_mm[i]);
}

function faceCheck(kind,matches,details={},allowSplit=false) {
  const status=!matches.length?'missing':matches.length===1||allowSplit?'matched':'ambiguous';
  return {kind,...details,status,match_count:matches.length,...(status==='matched'&&{ref:matches[0].ref})};
}

function planeAt(face,axis,level,voidSide) {
  return face.surface_type==='PlaneSurface'&&aligned(face.plane_normal,axis)&&
    face.planar_void_axis===axis&&face.planar_void_side===voidSide&&
    close(face.min_mm[axis],level)&&close(face.max_mm[axis],level);
}

function reachesEnd(face,axis,center,offset,side) {
  const end=side===-1?face.min_mm[axis]:face.max_mm[axis];
  const inner=side===-1?face.max_mm[axis]:face.min_mm[axis];
  return close(end,center+side*offset)&&side*(end-inner)>tolerance&&
    side*(inner-center)>=-offset-tolerance;
}

export function lobedTopFaceChecks({boss,slot},faces,target) {
  if(!validBoss(boss))return [];
  const native=faces.filter(face=>belongsToTarget(face,target));
  const walls=native.filter(face=>face.surface_type==='CylinderSurface'&&
    !face.bore_axial_span_mm&&aligned(face.cylinder_axis,2)&&vector(face.cylinder_axis_origin_mm)&&
    close(face.cylinder_axis_origin_mm[0],boss.x)&&close(face.cylinder_axis_origin_mm[1],boss.y)&&
    close(face.cylinder_diameter_mm,boss.diameter)&&close(face.min_mm[2],boss.z_min)&&
    close(face.max_mm[2],boss.z_max));
  const rows=[{feature_id:boss.feature_id,checks:[faceCheck('passport_top_boss_wall',walls,{},true)]}];
  if(!slot)return rows;
  const geometry=slotGeometry(boss,slot);
  if(!geometry)return [...rows,{feature_id:slot.feature_id,checks:[faceCheck('passport_top_slot_geometry',[])]}];
  const {center,along,across,radius,halfWidth,floor}=geometry;
  const chord=Math.sqrt((radius-halfWidth)*(radius+halfWidth));
  const checks=sides.flatMap(end=>{
    const endWalls=sides.map(side=>{
      const level=center[across]+side*halfWidth;
      const matches=native.filter(face=>planeAt(face,across,level,-side)&&
        close(face.min_mm[2],floor)&&close(face.max_mm[2],boss.z_max)&&
        reachesEnd(face,along,center[along],chord,end));
      return faceCheck('passport_top_slot_wall',matches,{end,side});
    });
    const floors=native.filter(face=>planeAt(face,2,floor,1)&&
      close(face.min_mm[across],center[across]-halfWidth)&&
      close(face.max_mm[across],center[across]+halfWidth)&&
      reachesEnd(face,along,center[along],radius,end));
    return [...endWalls,faceCheck('passport_top_slot_floor',floors,{end})];
  });
  return [...rows,{feature_id:slot.feature_id,checks}];
}

function boreReach(boss,upperBore) {
  if(upperBore===null)return 0;
  if(!upperBore||![upperBore.x,upperBore.y,upperBore.diameter].every(Number.isFinite)||upperBore.diameter<=0)return NaN;
  return Math.hypot(upperBore.x-boss.x,upperBore.y-boss.y)+upperBore.diameter/2;
}

function sample(center,along,u,v,z,enclosure) {
  return {point_mm:along===0?[center[0]+u,center[1]+v,z]:[center[0]+v,center[1]+u,z],enclosure};
}

export function lobedTopSlotMaterial(boss,slot,upperBore,{cut=true}={}) {
  const geometry=slotGeometry(boss,slot);
  if(!geometry)return null;
  const {center,along,radius,halfWidth,floor}=geometry;
  const boreLand=upperBore===null?Infinity:upperBore?.depth-slot.depth;
  const gap=Math.min(.2,slot.depth/4,halfWidth/4,(floor-boss.z_min)/4,boreLand/4);
  const clearBore=boreReach(boss,upperBore)+gap;
  const outerWidth=halfWidth+gap;
  const clearEdge=Math.sqrt((radius-outerWidth)*(radius+outerWidth))-gap;
  if(!(gap>.02&&outerWidth<radius&&clearBore<clearEdge))return null;
  // Sample both ends inside the annulus, including at the center of the slot.
  const witness=(clearBore+clearEdge)/2;
  const below=floor-gap, above=floor+gap;
  const cutSpace=cut?'outside':'inside';
  return sides.flatMap(end=>[
    sample(center,along,end*witness,0,below,'inside'),
    sample(center,along,end*witness,0,above,cutSpace),
    ...sides.flatMap(side=>[
      sample(center,along,end*witness,side*(halfWidth-gap),above,cutSpace),
      sample(center,along,end*witness,side*outerWidth,above,'inside'),
    ]),
    sample(center,along,end*(radius-gap),0,above,cutSpace),
    sample(center,along,end*(radius+gap),0,above,'outside'),
  ]);
}

export function lobedTopBossMaterial(boss,slot,upperBore) {
  if(!validBoss(boss))return null;
  const geometry=slot?slotGeometry(boss,slot):null;
  if(slot&&!geometry)return null;
  const radius=boss.diameter/2;
  const occupiedRadius=Math.max(boreReach(boss,upperBore),geometry?.halfWidth??0);
  const gap=Math.min(.2,(boss.z_max-boss.z_min)/4,(radius-occupiedRadius)/4);
  if(!(gap>.02))return null;
  const center=[boss.x,boss.y],along=geometry?.along??1;
  const low=boss.z_min+gap,high=boss.z_max-gap;
  return sides.flatMap(side=>[
    ...[low,high].flatMap(z=>[
      sample(center,along,0,side*(radius-gap),z,'inside'),
      sample(center,along,0,side*(radius+gap),z,'outside'),
    ]),
    sample(center,along,0,side*(radius-gap),boss.z_max+gap,'outside'),
  ]);
}
