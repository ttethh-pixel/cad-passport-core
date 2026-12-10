import {planHexSupport} from './hex-support-plan.mjs';
import {declaredCadBasis,exactKeys,measuredParameter,mm,observed} from './passport-geometry.mjs';
import {oneSidedHexRelief,planOneSidedHexRelief} from './one-sided-hex-relief.mjs';

const features = {
  base:{length:'base_length',width:'base_width',thickness:'base_thickness',radius:'base_corner_radius'},
  boss:{diameter:'boss_diameter',height:'boss_height'},
  ribs:{thickness:'rib_thickness',foot_x:'rib_foot_x',top_z:'rib_top_z'},
  mounts:{center_x:'mount_x',center_y:'mount_y',diameter:'mount_diameter'},
  hex_socket:{across_vertices:'hex_across_vertices',depth:'hex_depth',orientation:'hex_angle_deg'},
  pilot:{diameter:'pilot_diameter'},
  underside_relief:{radius:'relief_radius',rise:'relief_rise'},
};

const topology = {
  base:{shape:'rounded_rectangle',coordinate_basis:'centered_xy_bottom_z'},
  boss:{shape:'centered_cylinder_z'},
  ribs:{shape:'symmetric_ribs_along_x'},
  mounts:{pattern:'four_rounded_corner_centers_through_z'},
  hex_socket:{shape:'regular_hex_from_top'},
  pilot:{mode:'through_from_socket_to_relief'},
  underside_relief:{shape:'cylindrical_open_bottom',axis:'Y',span:'full_width'},
};

const keys = id => [...Object.keys(features[id]),...Object.keys(topology[id])];

export function describeHexSupportPassport(){
  return {status:'succeeded',kind:'rounded_hex_support',units:'mm',
    features:Object.keys(features).map(id=>({id,required:keys(id),enum_values:{...topology[id]},
      ...(id==='underside_relief'&&{alternatives:[{
        when:{span:'one_side'},add_required:['open_end','closed_end_mm'],enum_values:{open_end:['min','max']},
      }]})})),
    hints:[
      'Начало XY в центре плиты, Z=0 на нижней плоскости. Высота стойки отсчитывается от верха основания.',
      'foot_x и координаты креплений — положительные модули. top_z — отметка вершины ребра от низа детали.',
      'Размер шестигранника across_vertices — между противоположными вершинами. Если дан размер под ключ, пересчитай и укажи формулу в note. orientation в градусах от +X до вершины.',
      'rise — высота верхней точки нижней выемки над подошвой, радиус запиши отдельно. Проверь направление и оба выхода по видам.',
      'span=full_width допустим только при выходе на оба торца. При одном выходе запиши span=one_side, open_end=min или max по Y, closed_end_mm — мировую отметку закрытого конца. Для закрытого конца без размера сохрани отдельный пробел.',
      'Тип элемента нужно подтвердить независимо. Отсутствующий на листе размер или направление отмечай как допущение только с разрешения пользователя.',
    ]};
}

export function hexSupportCandidate(rows,allowAssumptions,options){
  const byId=new Map(rows.map(row=>[row.id,row]));
  const socket=byId.get('hex_socket');
  if(socket?.parameters?.shape?.value!==topology.hex_socket.shape)return null;
  const conflict=detail=>({reason:'hex_support_passport_geometry_conflict',detail});
  const reliefFeature=byId.get('underside_relief');
  const oneSide=reliefFeature?.parameters?.span?.value==='one_side';
  if(rows.length!==Object.keys(features).length||
      !Object.keys(features).every(id=>byId.has(id)&&exactKeys(byId.get(id),[
        ...keys(id),...(oneSide&&id==='underside_relief'?['open_end','closed_end_mm']:[]),
      ])))
    return conflict('Нужны семь признаков опоры с полным набором параметров.');
  for(const [id,values] of Object.entries(topology)){
    const row=byId.get(id);
    for(const [key,value] of Object.entries(oneSide&&id==='underside_relief'?{...values,span:'one_side'}:values)){
      if(observed(row,key,value)||key==='coordinate_basis'&&declaredCadBasis(row,value))continue;
      const parameter=row.parameters[key];
      const canAssume=!oneSide&&id==='underside_relief'&&['axis','span'].includes(key);
      if(!(allowAssumptions&&canAssume&&parameter.status==='assumed'&&parameter.value===value&&parameter.note?.trim()))
        return conflict('Не подтверждена форма, направление или расположение элемента '+id+'.');
    }
  }
  const dimensions={relief_axis:'Y'};
  for(const [id,parameters] of Object.entries(features)){
    for(const [key,target] of Object.entries(parameters)){
      const value=key==='orientation'?measuredParameter(byId.get(id),key,'deg',allowAssumptions):
        mm(byId.get(id),key,allowAssumptions);
      if(!Number.isFinite(value))return conflict('Уточните размер '+id+'.'+key+'.');
      dimensions[target]=value;
    }
  }
  try {
    let plan=planHexSupport(dimensions,options);
    if(oneSide){
      const openEnd=reliefFeature.parameters.open_end.value;
      const closedY=mm(reliefFeature,'closed_end_mm',allowAssumptions);
      if(!observed(reliefFeature,'open_end',openEnd)||!Number.isFinite(closedY))
        return conflict('Для одностороннего паза подтвердите открытый торец и отметку закрытого конца.');
      plan=planOneSidedHexRelief(plan,oneSidedHexRelief(dimensions,openEnd,closedY));
    }
    return {reason:'typed_rounded_hex_support_operations',candidate:{kind:'rounded_hex_support',dimensions,...plan}};
  } catch(error) {
    if(!(error instanceof RangeError))throw error;
    return conflict(error.message);
  }
}

export function hexSupportChecks({dimensions:d,relief}){
  const x=d.base_length/2,y=d.base_width/2,t=d.base_thickness;
  const top=t+d.boss_height, boss=d.boss_diameter/2;
  const zHex=top-d.hex_depth, angle=d.hex_angle_deg*Math.PI/180;
  const hexRadius=d.hex_across_vertices/2,pilot=d.pilot_diameter/2;
  const reliefZ=d.relief_rise-d.relief_radius;
  const reliefLip=Math.sqrt(d.relief_radius**2-reliefZ**2);
  const pilotBottom=Math.sqrt(d.relief_radius**2-pilot**2)+reliefZ;
  const face=(min_mm,max_mm,surface_type='PlaneSurface',extra={})=>({kind:'face',expected:{
    min_mm,max_mm,surface_type,...extra,
  }});
  const cylinder=(low,high,axis,diameter,center)=>face(low,high,'CylinderSurface',{
    cylinder_axis:axis,cylinder_diameter_mm:diameter,cylinder_center_uv_mm:center,
  });
  const bore=(center_xy_mm,diameter_mm,z_span_mm,lower_transition_mm)=>({kind:'bore_z',expected:{
    center_xy_mm,diameter_mm,z_span_mm,void_below:true,void_above:true,
    ...(lower_transition_mm&&{lower_transition_mm}),
  }});
  const checks={base:[],boss:[cylinder([-boss,-boss,t],[boss,boss,top],'Z',2*boss,[0,0])],
    ribs:[],mounts:[],hex_socket:[],pilot:[bore([0,0],d.pilot_diameter,[pilotBottom,zHex],[0,d.relief_rise])],
    underside_relief:relief?[]:[cylinder([-reliefLip,-y,0],[reliefLip,y,d.relief_rise],
      'Y',2*d.relief_radius,[0,reliefZ])]};
  for(const sign of [-1,1]){
    const [left,right]=[sign*boss,sign*d.rib_foot_x].sort((a,b)=>a-b);
    checks.ribs.push(face([left,-d.rib_thickness/2,t],[right,d.rib_thickness/2,d.rib_top_z]));
    for(const side of [-1,1]){
      const center=[sign*d.mount_x,side*d.mount_y];
      const [a,b]=[center[0],sign*x].sort((one,two)=>one-two);
      const [c,e]=[center[1],side*y].sort((one,two)=>one-two);
      checks.base.push(cylinder([a,c,0],[b,e,t],'Z',2*d.base_corner_radius,center));
      checks.mounts.push(bore(center,d.mount_diameter,[0,t]));
    }
  }
  const points=Array.from({length:6},(_,i)=>[hexRadius*Math.cos(angle+i*Math.PI/3),hexRadius*Math.sin(angle+i*Math.PI/3)]);
  for(const [index,a] of points.entries()){
    const b=points[(index+1)%points.length];
    checks.hex_socket.push(face([Math.min(a[0],b[0]),Math.min(a[1],b[1]),zHex],
      [Math.max(a[0],b[0]),Math.max(a[1],b[1]),top]));
  }
  checks.hex_socket.push(face([Math.min(...points.map(p=>p[0])),Math.min(...points.map(p=>p[1])),zHex],
    [Math.max(...points.map(p=>p[0])),Math.max(...points.map(p=>p[1])),zHex]));
  return Object.entries(checks).filter(([,checks])=>checks.length).map(([feature_id,checks])=>({feature_id,checks}));
}
