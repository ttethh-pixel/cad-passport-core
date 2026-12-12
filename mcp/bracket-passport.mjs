import {planBracket} from './bracket-plan.mjs';
import {mm,near,observed,exactKeys} from './passport-geometry.mjs';

const bracketFeatures={
  arm:['shape','coordinate_basis','axis_distance','left_outer_radius','arm_width','lower_arm_height'],
  stem:['shape','diameter','height'],
  flange:['shape','center_diameter','thickness','overall_height','ear_radius','mounting_hole_distance'],
  left_bore:['axis','mode','x','y','diameter','depth'],
  stem_bore:['axis','mode','x','y','diameter','counterbore_diameter','counterbore_depth','counterbore_side'],
  mount_1:['axis','mode','x','y','diameter'],
  mount_2:['axis','mode','x','y','diameter'],
  channel:['shape','coordinate_basis','axis','x_min','y_min','z_min','x_max','y_max','z_max'],
};

const bracketEnums={
  arm:{shape:'rounded_arm',coordinate_basis:'world_xyz'},
  stem:{shape:'circle'},
  flange:{shape:'two_ear_flange'},
  left_bore:{axis:'Z',mode:'blind'},
  stem_bore:{axis:'Z',mode:'through',counterbore_side:'high'},
  mount_1:{axis:'Z',mode:'through'},
  mount_2:{axis:'Z',mode:'through'},
  channel:{shape:'rectangular_channel',coordinate_basis:'world_xyz',axis:'X'},
};

export function describeBracketPassport(){
  return {
    status:'succeeded',
    kind:'two_ear_bracket',
    units:'mm',
    features:Object.entries(bracketFeatures).map(([id,required])=>({
      id,required:[...required],enum_values:{...bracketEnums[id]},
    })),
    hints:[
      'Мировые XYZ: низ детали задаёт начало Z, ось левого отверстия — начало XY. Стойка лежит на положительной оси X.',
      'Высота стойки до нижней грани фланца равна общей высоте за вычетом толщины фланца. center_diameter — диаметр центрального контура фланца.',
      'Крепёжные отверстия расположены симметрично по Y от оси стойки. mounting_hole_distance — расстояние между их центрами.',
      'Для канала x_min и x_max ограничивают участок проверки плоских стенок между отверстиями. Пары y_min/y_max и z_min/z_max задают мировые положения стенок и дна/потолка.',
      'Значения размеров и привязки к видам берите из подтверждённых источников паспорта.',
    ],
  };
}

export function bracketCandidate(features,allowAssumptions){
  const byId=new Map(features.map(feature=>[feature.id,feature]));
  const flange=byId.get('flange');
  if(flange?.parameters?.shape?.value!==bracketEnums.flange.shape)return null;
  const conflict=(detail)=>({reason:'bracket_passport_geometry_conflict',detail});
  if(features.length!==Object.keys(bracketFeatures).length||
     !Object.entries(bracketFeatures).every(([id,keys])=>byId.has(id)&&exactKeys(byId.get(id),keys)))
    return conflict('Ожидаются восемь элементов кронштейна с полным набором параметров.');
  const {arm,stem,left_bore:left,stem_bore:main,mount_1:a,mount_2:b,channel}=Object.fromEntries(byId);
  if(!Object.entries(bracketEnums).every(([id,parameters])=>
    Object.entries(parameters).every(([key,value])=>observed(byId.get(id),key,value))))
    return conflict('Проверьте типы элементов, оси отверстий и сторону расточки.');

  const read=(f,key)=>mm(f,key,allowAssumptions);
  const x=read(arm,'axis_distance'),height=read(flange,'overall_height');
  const thickness=read(flange,'thickness'),pitch=read(flange,'mounting_hole_distance');
  const mount=read(a,'diameter');
  if(!near(read(stem,'height'),height-thickness)||
     !near(read(left,'x'),0)||!near(read(left,'y'),0)||
     ![main,a,b].every(f=>near(read(f,'x'),x))||!near(read(main,'y'),0)||
     !near(read(b,'diameter'),mount)||
     ![read(a,'y'),read(b,'y')].sort((u,v)=>u-v).every((y,i)=>near(y,(i===0?-1:1)*pitch/2)))
    return conflict('Оси, высота стойки или крепёжные отверстия противоречат размерам основания и фланца.');

  const low=['x_min','y_min','z_min'].map(key=>read(channel,key));
  const high=['x_max','y_max','z_max'].map(key=>read(channel,key));
  const leftDiameter=read(left,'diameter'),mainDiameter=read(main,'diameter');
  // The side walls start and end where their planes intersect the bore cylinders.
  const leftWallStart=Math.sqrt((leftDiameter/2)**2-high[1]**2);
  const rightWallEnd=x-Math.sqrt((mainDiameter/2)**2-high[1]**2);
  if(!low.every((value,i)=>Number.isFinite(value)&&value<high[i]&&Number.isFinite(high[i]))||
     !near(low[1],-high[1])||!(high[1]<Math.min(leftDiameter,mainDiameter)/2)||
     !(low[0]>=leftWallStart&&high[0]<=rightWallEnd))
    return conflict('Проверьте симметрию канала и интервал измерения стенок между отверстиями.');

  const dimensions={
    axis_distance:x,overall_height:height,lower_arm_height:read(arm,'lower_arm_height'),
    left_outer_radius:read(arm,'left_outer_radius'),arm_width:read(arm,'arm_width'),
    left_bore_diameter:leftDiameter,left_bore_depth:read(left,'depth'),
    stem_diameter:read(stem,'diameter'),stem_through_bore:mainDiameter,
    counterbore_diameter:read(main,'counterbore_diameter'),counterbore_depth:read(main,'counterbore_depth'),
    flange_center_diameter:read(flange,'center_diameter'),flange_thickness:thickness,
    mounting_hole_distance:pitch,mounting_hole_diameter:mount,flange_ear_radius:read(flange,'ear_radius'),
    channel_width:high[1]-low[1],channel_height:high[2]-low[2],channel_floor_height:low[2],
  };
  try {
    const plan=planBracket(dimensions);
    return {reason:'bracket_candidate_needs_native_review',candidate:{
      kind:'two_ear_bracket',dimensions,channel_check:{axis:'X',min_mm:low,max_mm:high},...plan,
    }};
  } catch(error){
    if(!(error instanceof RangeError))throw error;
    return conflict(error.message);
  }
}


export function bracketChecks(candidate,features){
  const d=candidate.dimensions;
  const x=d.axis_distance,top=d.overall_height,flangeBottom=top-d.flange_thickness;
  const armTop=d.lower_arm_height,armHalf=d.arm_width/2;
  const armRadius=d.left_outer_radius,stemRadius=d.stem_diameter/2;
  const armStart=Math.sqrt(armRadius**2-armHalf**2);
  const armEnd=x-Math.sqrt(stemRadius**2-armHalf**2);
  const plane=(min_mm,max_mm)=>({kind:'face',expected:{min_mm,max_mm,surface_type:'PlaneSurface'}});
  const cylinder=(min_mm,max_mm,radius,cylinder_center_uv_mm)=>({kind:'face',expected:{
    min_mm,max_mm,surface_type:'CylinderSurface',cylinder_axis:'Z',
    cylinder_diameter_mm:2*radius,cylinder_center_uv_mm,
  }});
  const bore=(center_xy_mm,diameter_mm,z_span_mm,void_below=true)=>({kind:'bore_z',expected:{
    center_xy_mm,diameter_mm,z_span_mm,void_below,void_above:true,
  }});
  const shoulder=top-d.counterbore_depth;
  const counterboreRadius=d.counterbore_diameter/2;
  const flangeRadius=d.flange_center_diameter/2,ear=d.flange_ear_radius,pitch=d.mounting_hole_distance/2;
  const ny=(flangeRadius-ear)/pitch,nx=Math.sqrt(1-ny**2);
  const capHeight=flangeRadius*ny;
  const earHalfWidth=ear*nx;
  const flange=[
    cylinder([x-flangeRadius,-capHeight,flangeBottom],[x-flangeRadius*nx,capHeight,top],flangeRadius,[x,0]),
    cylinder([x+flangeRadius*nx,-capHeight,flangeBottom],[x+flangeRadius,capHeight,top],flangeRadius,[x,0]),
  ];
  for(const sign of [-1,1]){
    const arcYs=[sign*(pitch+ear*ny),sign*(pitch+ear)].sort((a,b)=>a-b);
    flange.push(cylinder([x-earHalfWidth,arcYs[0],flangeBottom],[x+earHalfWidth,arcYs[1],top],ear,[x,sign*pitch]));
    for(const side of [-1,1]){
      const xs=[x+side*flangeRadius*nx,x+side*ear*nx].sort((a,b)=>a-b);
      const ys=[sign*flangeRadius*ny,sign*(pitch+ear*ny)].sort((a,b)=>a-b);
      flange.push(plane([xs[0],ys[0],flangeBottom],[xs[1],ys[1],top]));
    }
  }
  const mountY=Object.fromEntries(features.filter(f=>f.id==='mount_1'||f.id==='mount_2')
    .map(f=>[f.id,f.parameters.y.value]));
  return [
    {feature_id:'arm',checks:[
      {kind:'bounds',expected:{min_mm:candidate.min_mm,max_mm:candidate.max_mm}},
      cylinder([-armRadius,-armRadius,0],[armStart,armRadius,armTop],armRadius,[0,0]),
      ...[-armHalf,armHalf].map(y=>plane([armStart,y,0],[armEnd,y,armTop])),
    ]},
    {feature_id:'stem',checks:[
      cylinder([x-stemRadius,-stemRadius,0],[x+stemRadius,stemRadius,flangeBottom],stemRadius,[x,0]),
    ]},
    {feature_id:'flange',checks:flange},
    {feature_id:'left_bore',checks:[
      bore([0,0],d.left_bore_diameter,[armTop-d.left_bore_depth,armTop],false),
    ]},
    {feature_id:'stem_bore',checks:[
      bore([x,0],d.stem_through_bore,[0,shoulder]),
      bore([x,0],d.counterbore_diameter,[shoulder,top]),
      plane([x-counterboreRadius,-counterboreRadius,shoulder],[x+counterboreRadius,counterboreRadius,shoulder]),
    ]},
    ...['mount_1','mount_2'].map(feature_id=>({feature_id,checks:[
      bore([x,mountY[feature_id]],d.mounting_hole_diameter,[flangeBottom,top]),
    ]})),
    {feature_id:'channel',checks:[{kind:'rectangular_channel',expected:candidate.channel_check}]},
  ];
}
