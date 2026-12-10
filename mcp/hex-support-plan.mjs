export const hexSupportDimensionKeys = Object.freeze([
  'base_length', 'base_width', 'base_thickness', 'base_corner_radius',
  'boss_diameter', 'boss_height', 'rib_thickness', 'rib_foot_x', 'rib_top_z',
  'mount_x', 'mount_y', 'mount_diameter', 'hex_across_vertices', 'hex_depth',
  'hex_angle_deg', 'pilot_diameter', 'relief_radius', 'relief_rise', 'relief_axis',
]);

function integral(fn,end){
  const count=256;
  const delta=end/count;
  let total=fn(0)+fn(end);
  for(let i=1;i<count;i++)total+=(i%2?4:2)*fn(i*delta);
  return total*delta/3;
}

function supportVolume(d){
  const {PI}=Math;
  const corner=d.base_corner_radius,boss=d.boss_diameter/2,hex=d.hex_across_vertices/2;
  const pilot=d.pilot_diameter/2,relief=d.relief_radius;
  const reliefDepth=relief-d.relief_rise;
  const ribRise=d.rib_top_z-d.base_thickness;
  const rib=4*integral(y=>ribRise*(boss-Math.sqrt(boss**2-y**2)+(d.rib_foot_x-boss)/2),d.rib_thickness/2);
  const base=(d.base_length*d.base_width-(4-PI)*corner**2)*d.base_thickness;
  const mount=4*PI*(d.mount_diameter/2)**2*d.base_thickness;
  const cutHex=3*Math.sqrt(3)/2*hex**2*d.hex_depth;
  const cutPilot=PI*pilot**2*(d.base_thickness+d.boss_height-d.hex_depth);
  const cutRelief=d.base_width*(relief**2*Math.acos(reliefDepth/relief)-reliefDepth*Math.sqrt(relief**2-reliefDepth**2));
  // Polar substitution keeps the shared cut integrand smooth at the pilot wall.
  const common=4*integral(angle=>{
    const x=pilot*Math.sin(angle);
    return pilot**2*Math.cos(angle)**2*(Math.sqrt(relief**2-x**2)-reliefDepth);
  },PI/2);
  return base+PI*boss**2*d.boss_height+rib-mount-cutHex-cutPilot-cutRelief+common;
}

function operations(prefix=[]) {
  const steps = [...prefix];
  const ref = key => ({$step:key});
  const add = (key,id,args) => {
    steps.push({key,id,args:{name:key,...args}});
    return key;
  };
  const block = (key,[x_mm,y_mm,z_mm],center_mm) => add(key,'create_block',{x_mm,y_mm,z_mm,center_mm});
  const cylinder = (key,diameter_mm,height_mm,center_mm,axis='Z') =>
    add(key,'create_cylinder',{diameter_mm,height_mm,center_mm,axis});
  const profile = (key,points_mm) => add(key,'create_polygon_profile',{points_mm});
  const extrude = (key,source,depth_mm,start_mm=0) =>
    add(key,'extrude',{profile_ref:ref(source),depth_mm,start_mm});
  const combine = (key,target,tool,type='Unite',expected) =>
    add(key,'boolean',{target_ref:ref(target),tool_ref:ref(tool),type,...(expected && {expected})});

  return {steps,ref,add,block,cylinder,profile,extrude,combine};
}

export function planHexSupportBase(d,{includeMounts=false}={}) {
  const {base_length:length,base_width:width,base_thickness:baseTop,base_corner_radius:corner}=d;
  if (![length,width,baseTop,corner].every(value=>Number.isFinite(value)&&value>0)||
      corner>=Math.min(length,width)/2) throw new RangeError('The rounded base must retain both straight runs');
  const cornerX=length/2-corner,cornerY=width/2-corner;
  const {steps,block,cylinder,combine}=operations();
  let body = combine('base_cross',
    block('base_long',[d.base_length,2*cornerY,baseTop],[0,0,baseTop/2]),
    block('base_wide',[2*cornerX,d.base_width,baseTop],[0,0,baseTop/2]));
  const centers = [[cornerX,cornerY],[-cornerX,cornerY],[-cornerX,-cornerY],[cornerX,-cornerY]];
  for (const [i,[x,y]] of centers.entries()) {
    body = combine('base_with_corner_'+i,body,cylinder('corner_'+i,2*corner,baseTop,[x,y,baseTop/2]));
  }
  if(includeMounts)body=addHexSupportMounts(d,body,centers,{cylinder,combine});
  return {steps,body,centers};
}

function addHexSupportMounts(d,body,centers,{cylinder,combine}) {
  const mountRadius=d.mount_diameter/2;
  const [[cornerX,cornerY]]=centers;
  if(!Number.isFinite(mountRadius)||mountRadius<=0||mountRadius>=Math.min(d.base_corner_radius,cornerX,cornerY)||
     Math.abs(d.mount_x-cornerX)>1e-6||Math.abs(d.mount_y-cornerY)>1e-6||
     ![d.mount_x,d.mount_y].every(Number.isFinite)) throw new RangeError('Mounting holes must retain corner walls');
  const baseTop=d.base_thickness;
  for(const [i,[x,y]] of centers.entries()){
    body=combine('with_hole_'+i,body,cylinder('mount_'+i,d.mount_diameter,baseTop+2,[x,y,baseTop/2]),'Subtract');
  }
  return body;
}

/** Plan the centered support in world XYZ, with base bottom at Z=0. */
export function planHexSupport(d,{mountsFirst=false}={}) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) {
    throw new TypeError('Hex support dimensions must be an object');
  }
  for (const key of hexSupportDimensionKeys) {
    if (key === 'hex_angle_deg' || key === 'relief_axis') continue;
    if (!Object.hasOwn(d,key) || !Number.isFinite(d[key]) || d[key] <= 0) {
      throw new RangeError(key+' must be positive and finite');
    }
  }
  if (!Number.isFinite(d.hex_angle_deg) || d.hex_angle_deg<0 || d.hex_angle_deg>=360) {
    throw new RangeError('hex_angle_deg must explicitly locate a vertex in [0, 360) degrees from world +X');
  }
  if (d.relief_axis!=='Y') throw new RangeError('relief_axis must explicitly be Y');

  const halfLength = d.base_length/2;
  const halfWidth = d.base_width/2;
  const baseTop = d.base_thickness;
  const corner = d.base_corner_radius;
  const cornerX = halfLength-corner;
  const cornerY = halfWidth-corner;
  const bossRadius = d.boss_diameter/2;
  const top = baseTop+d.boss_height;
  const halfRib = d.rib_thickness/2;
  const ribRise = d.rib_top_z-baseTop;
  const mountRadius = d.mount_diameter/2;
  const hexRadius = d.hex_across_vertices/2;
  const hexBottom = top-d.hex_depth;
  const pilotRadius = d.pilot_diameter/2;
  const reliefCenter = d.relief_rise-d.relief_radius;
  const reliefHalfWidth = Math.sqrt(d.relief_rise)*Math.sqrt(d.relief_radius-reliefCenter);

  // The native unions overlap the base. Cutter extensions keep entry and exit faces clear.
  const overlap = Math.min(1,baseTop/2);
  const cutterExtension = 1;
  const ribBlankFoot = d.rib_foot_x+(d.rib_foot_x-bossRadius)*overlap/ribRise;
  const min_mm = [-halfLength,-halfWidth,0];
  const max_mm = [halfLength,halfWidth,top];
  const size_mm = [d.base_length,d.base_width,top];

  if (!(cornerX>0 && cornerY>0 && bossRadius<Math.min(halfLength,halfWidth) && top>baseTop)) {
    throw new RangeError('The rounded base must retain both straight runs and contain the centered boss');
  }
  if (!(ribRise>0 && d.rib_top_z<top && bossRadius<d.rib_foot_x && ribBlankFoot<halfLength &&
        halfRib<Math.min(cornerY,bossRadius) && baseTop-overlap<baseTop)) {
    throw new RangeError('The mirrored web must overlap the base and boss and leave an exposed boss above the ribs');
  }
  if (Math.abs(d.mount_x-cornerX)>1e-6 || Math.abs(d.mount_y-cornerY)>1e-6) {
    throw new RangeError('The four mounting holes must be concentric with the rounded base corners');
  }
  if (!(mountRadius<Math.min(corner,cornerX,cornerY) && cornerY-mountRadius>halfRib &&
        Math.hypot(cornerX,cornerY)-mountRadius>bossRadius)) {
    throw new RangeError('The mounting holes must retain corner wall material and exit through the base without crossing the boss or web');
  }
  if (!(pilotRadius<hexRadius*Math.cos(Math.PI/6) && hexRadius<bossRadius && hexBottom>baseTop && hexBottom<top)) {
    throw new RangeError('The regular hex must leave a boss wall and a shoulder around the coaxial pilot');
  }
  if (!(reliefCenter<0 && d.relief_rise<baseTop && pilotRadius<reliefHalfWidth &&
        reliefHalfWidth<cornerX-mountRadius && Number.isFinite(reliefHalfWidth))) {
    throw new RangeError('The underside relief profile must reach the pilot while clearing the mounting holes and base top');
  }
  if (![...size_mm,2*d.relief_radius,top+2*cutterExtension,d.base_width+2*cutterExtension]
      .every(Number.isFinite) || !(top+cutterExtension>top && halfWidth+cutterExtension>halfWidth)) {
    throw new RangeError('Derived hex support geometry is outside numeric range');
  }

  const expected_volume_mm3=supportVolume(d);
  if(!Number.isFinite(expected_volume_mm3)||expected_volume_mm3<=0)
    throw new RangeError('Expected material volume is not positive and finite');
  const base=planHexSupportBase(d,{includeMounts:mountsFirst});
  const {steps,ref,add,cylinder,profile,extrude,combine}=operations(base.steps);
  let body=base.body;
  body = combine('with_boss',body,cylinder('boss',d.boss_diameter,d.boss_height+overlap,
    [0,0,(baseTop-overlap+top)/2]));
  const ribBlankBottom = baseTop-overlap;
  const rib = extrude('web_solid',profile('web_profile',[
    [ribBlankFoot,-ribBlankBottom],[bossRadius,-d.rib_top_z],
    [-bossRadius,-d.rib_top_z],[-ribBlankFoot,-ribBlankBottom],
  ]),d.rib_thickness);
  const positioned = add('web_position','transform_operation',{
    target_ref:ref(rib),translation_mm:[0,halfRib,0],rotation_deg:[90,0,0],
  });
  body = combine('with_ribs',body,positioned);
  if(!mountsFirst)body=addHexSupportMounts(d,body,base.centers,{cylinder,combine});
  const vertexAngle = d.hex_angle_deg*Math.PI/180;
  // Top reverses X and Y. A 180-degree change preserves the same regular hex.
  const vertices = Array.from({length:6},(_,i)=>{
    const angle = vertexAngle+i*Math.PI/3;
    return [Math.cos(angle),Math.sin(angle)].map(unit=>Math.abs(unit)<1e-14?0:hexRadius*unit);
  });
  body = combine('with_hex',body,extrude('hex_tool',profile('hex_profile',vertices),
    d.hex_depth+cutterExtension,hexBottom),'Subtract');
  body = combine('with_center_bore',body,cylinder('center_bore',d.pilot_diameter,
    top+2*cutterExtension,[0,0,top/2]),'Subtract');
  combine('finished',body,cylinder('slot',2*d.relief_radius,d.base_width+2*cutterExtension,
    [0,0,reliefCenter],d.relief_axis),'Subtract',{body_count:1,size_mm,tolerance_mm:0.01});

  return {steps,min_mm,max_mm,size_mm,expected_volume_mm3};
}
