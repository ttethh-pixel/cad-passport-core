import {describeOperation, findOperations} from './catalog.mjs';
import {findRecipeStages} from './recipe-guides.mjs';
import {planLobedFlange} from './lobed-flange-plan.mjs';
import {planAxialSection} from './axial-section-plan.mjs';
import {planRoundEndedPrism} from './round-ended-prism.mjs';
import {planCircularPocket} from './circular-pocket-plan.mjs';

const body = {scope:'result_body', metrics:['volume_mm3','size_mm']};
const modelCount = {scope:'model',metrics:['body_count']};
const bore = {scope:'face', surface_type:'CylinderSurface', metrics:['min_mm','max_mm']};
const cone = {scope:'face', surface_type:'ConeSurface', metrics:['min_mm','max_mm']};
const shoulder = {scope:'face', surface_type:'PlaneSurface', metrics:['min_mm','max_mm']};
const rectCutChecks=[body,shoulder];
const routes = [
  {id:'rectangular_stock',feature:'rectangular_stock',axes:['Z'],steps:['create_block'],
    params:['x_mm','y_mm','z_mm','center_mm'],refs:{},checks:[body],derive:stockTool,
    limit:'Габариты полные. center_mm — мировые [X,Y,Z] центра заготовки, а не угол или отметка нижнего торца.'},
  ...['pocket','window'].map(variant=>({
    id:'rectangular_'+variant,feature:'rectangular_'+variant,axes:['Z'],steps:['create_block','boolean'],
    params:['x_mm','y_mm','center_xy_mm',...(variant==='pocket'?['depth_mm']:[])],
    refs:{target_ref:'operation'},checks:rectCutChecks,derive:rectangularCut,
    limit:'Прямоугольный контур по мировым X/Y. Применимо на плоской верхней грани. Сверьте фактическую грань входа и отсутствие внутреннего пересечения с соседними вырезами.',
  })),
  {id:'lobed_flange',feature:'lobed_flange',axes:['Z'],steps:['create_cylinder','create_block','boolean'],
    params:['outer_diameter_mm','axial_start_mm','axial_end_mm','pitch_diameter_mm','ear_radius_mm',
      'clip_x_mm','center_bore_mm','ear_holes'],refs:{target_ref:'operation'},checks:[body,bore],derive:lobedFlangeTools,
    limit:'Вариант фланца по явно принятым круговым выступам, срезу по X и отверстиям. Передайте свежий target_ref в params. Угол отверстия от +X, против часовой стрелки при взгляде со стороны +Z. Галтелей стыков и резьбового обозначения цепочка не создаёт.'},
  {id:'axial_section',feature:'axial_section',axes:['Z'],steps:['create_polygon_profile','revolve_profile'],
    params:['stations_mm'],refs:{},research:true,checks:[body,bore,cone,shoulder],derive:axialSectionTools,
    limit:'Укажите по возрастанию [Z, наружный Ø, внутренний Ø]. Для резкой ступени повторите Z с новыми диаметрами. Нулевой внутренний Ø означает сплошной участок. Между станциями с разными диаметрами строится конус. Ребра, неосесимметричный фланец и каналы описывайте отдельными этапами.'},
  {id:'axial_section_primitives',feature:'axial_section',axes:['Z'],
    steps:['create_cylinder','create_cone','transform_operation','boolean'],
    params:['stations_mm'],refs:{},checks:[body,bore,cone,shoulder],
    derive:(stage,missing)=>axialSectionTools(stage,missing,true),
    limit:'Те же станции [Z, наружный Ø, внутренний Ø]. В обычном MCP сращивает наружные участки и вычитает расточки. Проверьте единственное тело, объём и грани. Для фигурных вырезов и фланца добавьте отдельные этапы.'},
  ...['expand','contract'].map(variant=>({
    id:'axial_taper_bands_'+variant,feature:'axial_taper_with_bands',variant,axes:['Z'],
    steps:['create_cone',...(variant==='expand'?['transform_operation']:[]),'create_cylinder','create_cylinder','boolean','boolean'],
    params:['axial_start_mm','axial_end_mm','transverse_center_mm','diameter_start_mm','start_band_mm','end_band_mm'],
    refs:{},checks:[body,cone,bore,bore],derive:taperTools,
    limit:'Пояски продолжают соответствующие диаметры конического перехода. Объединяйте по совпадающим плоским торцам. Проверьте обе цилиндрические и коническую поверхности.',
  })),
  {id:'native_metric_thread_group',feature:'native_metric_thread_group',axes:['Z'],steps:['test_add_native_metric_thread'],
    params:['count','diameter_mm','pitch_mm','bore_diameter_mm'],refs:{target_ref:'operation',face_ref:'face'},checks:[body,bore],derive:threadGroup,
    research:true,limit:'Исследовательский сценарий для активного собственного тестового документа и одного тела. Для каждого Ø8,5 перечитывайте TopLevel и ссылку стенки по знаковому центру. В КОМПАС M10-7H может включать допуск; в T-FLEX проверены ISO M10×1,5 и связи, поле 7H в модели не подтверждено.'},
  {id:'round_ended_prism',feature:'round_ended_prism',axes:['Z'],
    steps:['create_cylinder','create_cylinder','create_polygon_profile','extrude','boolean','boolean'],
    params:['centers_mm','radii_mm','axial_start_mm','axial_end_mm'],refs:{},checks:[body,bore,bore],derive:roundEndedTools,
    limit:'Две окружности в мировых XY и общие внешние касательные. Сначала объедините перемычку с одним цилиндром, затем присоедините второй. Проверяйте две точные цилиндрические грани.'},
  {id:'circular_union_pocket',feature:'circular_union_pocket',axes:['Z'],steps:['create_cylinder','boolean'],
    params:['circles','axial_start_mm','axial_end_mm'],refs:{target_ref:'operation'},checks:[body,bore],
    derive:circularPocketTools,limit:'Связная выемка по объединению 2–6 кругов с явно заданными центрами, радиусами и отметками Z. Сверьте, что вырез проходит по материалу, и подтвердите снятый объём и каждую цилиндрическую стенку. Касания, вложенные окружности и циклические перекрытия маршрутом не поддерживаются.'},
  {id:'chamfer_two_legs',feature:'chamfer_two_legs',axes:['Z'],steps:['create_polygon_profile','extrude','boolean'],
    params:['corner_mm','leg_x_mm','leg_y_mm','inside_x_sign','inside_y_sign','axial_start_mm','axial_end_mm'],
    refs:{target_ref:'operation'},checks:[body,shoulder],derive:chamferWedge,
    limit:'Прямое ребро вдоль Z. Катеты отсчитываются от угла вдоль мировых X и Y внутрь материала. Вычтите треугольную призму и проверьте обе длины на торце.'},
  {id:'expanding_axial_taper',feature:'axial_taper',variant:'expand',axes:['Z'],steps:['create_cone','transform_operation'],
    params:['axial_start_mm','axial_end_mm','transverse_center_mm','diameter_start_mm'],refs:{},checks:[body,cone],derive:taperTools,
    limit:'Расширение вдоль +Z. Поверните конус из начала мира вокруг X на 180° и поставьте больший торец на конечную отметку.'},
  {id:'contracting_axial_taper',feature:'axial_taper',variant:'contract',axes:['Z'],
    steps:['create_cone'],params:['axial_start_mm','axial_end_mm','transverse_center_mm','diameter_start_mm'],
    refs:{},checks:[body,cone],derive:taperTools,
    limit:'Сужение вдоль +Z. Нативный конус ставит больший торец на base_mm; угол задаётся от оси. Пояски добавляются соосными цилиндрами по отметкам.'},
  {id:'circular_hole_array',feature:'circular_hole_array',axes:['X','Y','Z'],steps:['create_cylinder','boolean'],
    params:['diameter_mm','pitch_circle_diameter_mm','count','start_angle_deg','transverse_center_mm'],
    refs:{target_ref:'operation'},checks:[body,bore],derive:arrayTools,
    limit:'Сквозные отверстия одной оси. Полная окружность не дублирует первую точку; на неполной дуге наружные точки входят в массив. Вычтите все цилиндры одним Subtract tool_refs.'},
  {id:'rectangular_hole_array',feature:'rectangular_hole_array',axes:['X','Y','Z'],steps:['create_cylinder','boolean'],
    params:['diameter_mm','rows','columns','transverse_center_mm'],
    refs:{target_ref:'operation'},checks:[body,bore],derive:arrayTools,
    limit:'Сетка сквозных отверстий симметрична относительно центра массива. Столбцы идут вдоль первой поперечной оси. Вычтите инструменты одним Subtract tool_refs.'},
  {id:'internal_axial_groove',feature:'internal_groove',axes:['X','Y','Z'],steps:['create_cylinder','boolean'],
    params:['groove_diameter_mm','axial_start_mm','axial_end_mm','transverse_center_mm'],
    refs:{target_ref:'operation'},checks:[body,bore,shoulder,shoulder],derive:grooveTools,
    limit:'Внутренняя расточка до заданного диаметра. Остаются две границы канавки, кроме случая открытого торца; у торца сохраняйте проектную отметку дна.'},
  {id:'external_axial_groove',feature:'external_groove',axes:['X','Y','Z'],
    steps:['create_cylinder','create_cylinder','boolean','boolean'],
    params:['stock_diameter_mm','groove_diameter_mm','axial_start_mm','axial_end_mm','transverse_center_mm'],
    refs:{target_ref:'operation'},checks:[body,bore,shoulder,shoulder],derive:grooveTools,
    limit:'Наружная кольцевая проточка на соосном цилиндрическом участке. Из внешнего цилиндра вычтите сердечник, затем вычтите получившееся кольцо из детали.'},
  {id:'center_through',feature:'hole',mode:'through',position:'center',axes:['X','Y','Z'],steps:['hole'],
    params:['diameter_mm'],refs:{target_ref:'operation'},card:'cube5-through-hole2',checks:[body,bore]},
  {id:'center_blind',feature:'hole',mode:'blind',position:'center',axes:['X','Y','Z'],steps:['hole'],
    params:['diameter_mm','depth_mm'],refs:{target_ref:'operation'},card:'cube5-blind-hole2',checks:[body,bore,shoulder]},
  {id:'directed_bore',feature:'directed_bore',steps:['create_cylinder','transform_operation','boolean'],
    params:['diameter_mm','start_mm','end_mm'],refs:{target_ref:'operation'},checks:[body,bore],derive:directedBoreTools,
    limit:'Начало и конец резца в мировых XYZ. Для сквозного прохода обе точки лежат за материалом. Для глухого сохраняйте отметку дна. Проверьте положение цилиндрической стенки и требуемые пересечения с полостями.'},
  {id:'offset_bore',feature:'hole',mode:'through',position:'offset',axes:['X','Y','Z'],steps:['create_cylinder','boolean'],
    params:['diameter_mm'],refs:{target_ref:'operation'},pattern:'offset_bore',checks:[body,bore],
    limit:'Цилиндр должен перекрыть всю толщину. Проверяйте объём результата отдельно от изменения общего объёма.'},
  {id:'stepped_bore',feature:'counterbore',position:'center',axes:['X','Y','Z'],steps:['hole','create_cylinder','boolean'],
    params:['diameter_mm','counterbore_diameter_mm','depth_mm'],refs:{target_ref:'operation'},pattern:'stepped_bore',checks:[body,bore,bore,shoulder],
    limit:'Соосная расточка после сквозного отверстия. Проверяйте границы обеих цилиндрических стенок и плоскость уступа.'},
  {id:'polygon_profile',feature:'profile',steps:['create_polygon_profile'],params:['points_mm'],refs:{},result:'profile',
    profile:'polygon',limit:'Простой замкнутый контур из отрезков. По умолчанию Top, с учётом её локального базиса.'},
  {id:'circle_profile',feature:'profile',steps:['create_circle_profile'],params:['diameter_mm'],refs:{},result:'profile',
    profile:'circle',limit:'Точный круг. По умолчанию Top, центр в начале координат плоскости.'},
  {id:'extrude_existing',feature:'extrusion',steps:['extrude'],params:['depth_mm'],refs:{profile_ref:'profile'},checks:[body],
    limit:'Одностороннее выдавливание вдоль нормали существующего замкнутого профиля.'},
  {id:'extrude_closed_polygon',feature:'extrusion',steps:['create_polygon_profile','extrude'],params:['points_mm','depth_mm'],refs:{},
    profile:'polygon',pattern:'extrude_closed_polygon',card:'concave-polygon-extrude',checks:[body],limit:'Простой контур без внутренних петель.'},
  {id:'extrude_circle',feature:'extrusion',steps:['create_circle_profile','extrude'],params:['diameter_mm','depth_mm'],refs:{},
    profile:'circle',card:'circle-extrude-start-0',checks:[body],limit:'Точный круг. По умолчанию Top, центр в начале координат плоскости.'},
  {id:'fillet_edges',feature:'fillet',steps:['fillet_edges'],params:['radius_mm'],refs:{edge_refs:'edge[]'},card:'block-single-edge-fillet',
    checks:[body,bore],limit:'Выберите кромки по фактическим координатам и перечитайте ссылки после изменений.'},
  {id:'chamfer_edges',feature:'chamfer',steps:['chamfer_edges'],params:['width_mm','angle_deg'],refs:{edge_refs:'edge[]'},
    card:'block-single-edge-chamfer',checks:[body,shoulder],limit:'Выберите кромки по координатам. Угол меньше 90°.'},
  {id:'vertical_triangular_rib',feature:'rib',steps:['create_polygon_profile','extrude','transform_operation','boolean'],
    params:['points_mm','thickness_mm'],refs:{target_ref:'operation'},pattern:'vertical_triangular_rib',derive:ribTools,checks:[body,shoulder],
    limit:'Треугольник через Top, поворот и перенос. Подтвердите пересечение ребра с основанием перед Unite.'},
];

const features = [
  ['circular_hole_array', /кругов[^\s]*\s+массив[^.!?]*сквозн[^\s]*\s+отверст|circular (?:array|pattern) of through holes/u],
  ['rectangular_hole_array', /прямоугольн[^\s]*\s+массив[^.!?]*сквозн[^\s]*\s+отверст|rectangular (?:array|pattern) of through holes/u],
  ['circular_array', /кругов[^\s]*\s+массив|(?:размнож|массив|повтор)[^.!?]*по окружности|circular (?:array|pattern)/u],
  ['native_metric_thread_group', /условн[^.!?]*резьб[^.!?]*(массив|групп)|групп[^.!?]*условн[^.!?]*резьб|native metric thread group/u],
  ['thread', /резьб|thread/u],
  ['internal_groove', /внутренн[^.!?]*(?:проточ|канав)|(?:internal|inside) (?:axial )?(?:groove|recess)/u],
  ['external_groove', /(?:наружн|внешн)[^.!?]*(?:проточ|канав)|(?:external|outside) (?:axial )?groove/u],
  ['groove', /проточ|канав|groove/u],
  ['lobed_flange', /флан(?:ец|ц)[^.!?]*(?:выступ|ушк|ушей)|lobed flange/u],
  ['axial_section', /осев[^.!?]*(?:сечени|профил)[^.!?]*(?:корпус|детал|вращени)|axial section/u],
  ['axial_taper_with_bands', /коническ[^.!?]*пояск|axial taper with bands/u],
  ['axial_taper', /коническ[^\s]*\s+переход|переход[^.!?]*образующ|axial taper|conical transition/u],
  ['rectangular_pocket', /прямоугольн[^\s]*\s+карман|rectangular pocket/u],
  ['rectangular_window', /прямоугольн[^\s]*\s+(?:сквозн[^\s]*\s+)?окн|rectangular (?:through )?window/u],
  ['rectangular_stock', /прямоугольн[^\s]*\s+(?:плит|заготовк)|rectangular (?:plate|stock)/u],
  ['counterbore', /расточ|counterbore|ступенчат/u],
  ['rib', /ребр[оа]\s+ж[её]сткости|(?:наклонн|треугольн)[^\s]*\s+(?:треугольн[^\s]*\s+)?ребр|(?:inclined|triangular) rib/u],
  ['chamfer_two_legs', /фаск[^.!?]*двумя\s+катет|фаск[^.!?]*двум\s+катет|chamfer with two legs/u],
  ['chamfer', /фаск|chamfer/u],
  ['fillet', /скругл|галтел|сопряжен|fillet/u],
  ['directed_bore', /наклонн[^.!?]*(?:отверст|канал)|(?:отверст|канал)[^.!?]*под углом|oblique (?:bore|hole|channel)|(?:hole|bore) at an angle/u],
  ['hole', /отверст|hole|(?:through|blind|offset) bore/u],
  ['circular_union_pocket', /(?:карман|выемк|про[её]м)[^.!?]*(?:перекрывающ|пересекающ)[^.!?]*(?:круг|окружност)|circular union pocket/u],
  ['round_ended_prism', /(?:профил|контур|призм)[^.!?]*кругл[^.!?]*конц|(?:профил|контур)[^.!?]*двумя\s+окружност|round[- ]ended prism/u],
  ['extrusion', /выдав|extrud|extrusion/u],
  ['profile', /профил|контур|profile|contour/u],
];

export const buildRouteFeatures=features.map(([name])=>name);
const patternOwners = {offset_bore:'boolean',stepped_bore:'boolean',extrude_closed_polygon:'extrude',vertical_triangular_rib:'transform_operation'};
const validObject = value=>value&&typeof value==='object'&&!Array.isArray(value);
const number = value=>Number.isFinite(value)&&value>0;
const vector = (value,length)=>Array.isArray(value)&&value.length===length&&value.every(Number.isFinite);
function hasValue(key,value){
  if(key==='circles')return Array.isArray(value)&&value.length>=2&&value.length<=6;
  if(key==='ear_holes')return Array.isArray(value)&&value.length>=2&&value.length<=5;
  if(key==='stations_mm')return Array.isArray(value)&&value.every(row=>vector(row,3));
  if(key==='centers_mm')return Array.isArray(value)&&value.length===2&&value.every(point=>vector(point,2));
  if(key==='radii_mm')return vector(value,2)&&value.every(number);
  if(key==='center_xy_mm')return vector(value,2);
  if(['center_mm','start_mm','end_mm'].includes(key))return vector(value,3);
  if(key==='inside_x_sign'||key==='inside_y_sign')return value===1||value===-1;
  if(key==='transverse_center_mm'||key==='corner_mm')return vector(value,2);
  if(['axial_start_mm','axial_end_mm','start_angle_deg'].includes(key))return Number.isFinite(value);
  if(key==='diameter_start_mm')return Number.isFinite(value)&&value>=0;
  if(['count','rows','columns'].includes(key))return Number.isInteger(value)&&value>=1;
  if(key==='points_mm')return Array.isArray(value)&&value.length>=3&&value.every(point=>Array.isArray(point)&&point.length===2&&point.every(Number.isFinite));
  return number(value);
}

function lobedFlangeTools(stage,missing){
  if(!validObject(stage.params.target_ref)||stage.params.target_ref.kind!=='operation')
    missing.push('target_ref');
  if(missing.length)return {};
  try{return planLobedFlange(stage.params);}
  catch(error){
    missing.push('valid_lobed_flange_parameters');
    return {input_issue:error.message};
  }
}

function directedBoreTools({params},missing){
  if(!validObject(params.target_ref)||params.target_ref.kind!=='operation')missing.push('target_ref');
  if(missing.length)return {};
  const {start_mm:start,end_mm:end,target_ref,diameter_mm}=params;
  const delta=end.map((point,index)=>point-start[index]);
  const length=Math.hypot(...delta);
  const center=start.map((point,index)=>point+delta[index]/2);
  if(!Number.isFinite(length)||length<.001||!center.every(Number.isFinite)){
    missing.push('distinct_start_and_end_mm');
    return {input_issue:'DIRECTED_BORE_REQUIRES_DISTINCT_ENDPOINTS'};
  }
  const degrees=180/Math.PI;
  const tilt=Math.atan2(Math.hypot(delta[0],delta[1]),delta[2])*degrees;
  const azimuth=Math.atan2(delta[1],delta[0])*degrees;
  return {suggested_steps:[
    {key:'cutter',id:'create_cylinder',args:{axis:'Z',center_mm:[0,0,0],diameter_mm,height_mm:length}},
    {key:'place',id:'transform_operation',args:{target_ref:{$step:'cutter'},
      translation_mm:center,rotation_deg:[0,tilt,azimuth]}},
    {key:'cut',id:'boolean',args:{type:'Subtract',target_ref,tool_ref:{$step:'place'}}},
  ],expected_cylinder:{point_mm:center,direction:delta.map(value=>value/length),diameter_mm}};
}

function circularPocketTools(stage,missing){
  if(!validObject(stage.params.target_ref)||stage.params.target_ref.kind!=='operation')missing.push('target_ref');
  if(missing.length)return {};
  try{return planCircularPocket(stage.params);}
  catch(error){
    missing.push('valid_circular_pocket_parameters');
    return {input_issue:error.message};
  }
}

function axialSectionTools(stage,missing,primitives=false){
  if(missing.length)return {};
  try{return planAxialSection(stage.params.stations_mm,{primitives});}
  catch(error){
    missing.push('valid_axial_section_stations');
    return {input_issue:error.message};
  }
}

function stockTool(stage,missing) {
  if (missing.length) return {};
  const {x_mm,y_mm,z_mm,center_mm}=stage.params;
  const dimensions=[x_mm,y_mm,z_mm];
  return {suggested_tool_args:{x_mm,y_mm,z_mm,center_mm},
    expected_feature_checks:[{kind:'bounds',expected:{
      min_mm:center_mm.map((v,i)=>v-dimensions[i]/2),max_mm:center_mm.map((v,i)=>v+dimensions[i]/2),
    }}]};
}

function rectangularCut(stage,missing) {
  const {x_mm,y_mm,depth_mm,center_xy_mm,target_bounds_mm}=stage.params;
  if (!stage.axis) missing.push('axis');
  const {min_mm:min,max_mm:max}=target_bounds_mm??{};
  if (!vector(min,3)||!vector(max,3)||min.some((value,i)=>value>=max[i]))
    return {required_measurements:['target_bounds_mm']};
  if (missing.length) return {};
  const [x,y]=center_xy_mm;
  const left=x-x_mm/2,right=x+x_mm/2,bottom=y-y_mm/2,top=y+y_mm/2;
  const blind=stage.feature==='rectangular_pocket';
  const floor=blind?max[2]-depth_mm:min[2]-.02;
  if (left<=min[0]||right>=max[0]||bottom<=min[1]||top>=max[1]||
      blind&&(floor<=min[2]||floor>=max[2])) {
    missing.push('rectangular_cut_inside_stock');
    return {};
  }
  const toolTop=max[2]+.02;
  return {suggested_tool_args:{x_mm,y_mm,z_mm:toolTop-floor,center_mm:[x,y,(floor+toolTop)/2]},
    ...(blind&&{expected_feature_checks:[{kind:'face',expected:{
      surface_type:'PlaneSurface',min_mm:[left,bottom,floor],max_mm:[right,top,floor],void_axis:2,void_side:1,
    }}]})};
}

function throughTool(stage,missing){
  const {center_mm,transverse_center_mm,target_bounds_mm,height_mm}=stage.params;
  const hasCenter=vector(center_mm,3),hasTransverse=vector(transverse_center_mm,2);
  if(!hasCenter&&!hasTransverse)missing.push('transverse_center_mm');
  if(!stage.axis)missing.push('axis');
  const axis=['X','Y','Z'].indexOf(stage.axis);
  const min=target_bounds_mm?.min_mm,max=target_bounds_mm?.max_mm;
  const hasBounds=vector(min,3)&&vector(max,3)&&min.every((x,i)=>x<=max[i])&&max[axis]>min[axis];
  const details={
    derived_inputs:{center_mm:'Поперечные координаты из задания; вдоль оси — середина измеренных габаритов тела.',
      height_mm:'Размер целевого тела вдоль оси плюс запас с каждого торца.'},
    required_measurements:hasBounds||(hasCenter&&number(height_mm))?[]:['target_bounds_mm'],
  };
  if(!missing.length&&hasBounds){
    const thickness=max[axis]-min[axis], axialCenter=min[axis]+thickness/2, length=thickness+.02;
    if(Number.isFinite(length)&&Number.isFinite(axialCenter)&&length>thickness){
      let transverseIndex=0;
      const center=[0,1,2].map(i=>i===axis?axialCenter:hasCenter?center_mm[i]:transverse_center_mm[transverseIndex++]);
      details.suggested_tool_args={axis:stage.axis,center_mm:center,height_mm:length,diameter_mm:stage.params.diameter_mm};
    }
  }
  return details;
}

function grooveTools(stage,missing){
  if(!stage.axis)missing.push('axis');
  if(missing.length)return {};
  const {axial_start_mm:start,axial_end_mm:end,transverse_center_mm:transverse,
    stock_diameter_mm:stock,groove_diameter_mm:diameter}=stage.params;
  const height=end-start;
  const axis=['X','Y','Z'].indexOf(stage.axis);
  let j=0;
  const center_mm=[0,1,2].map(i=>i===axis?start+height/2:transverse[j++]);
  const args={axis:stage.axis,center_mm,height_mm:height,diameter_mm:diameter};
  const tools=stage.feature==='external_groove'?
    {outer:{...args,diameter_mm:stock+.02},core:{...args,height_mm:height+.02}}:{cutter:args};
  if(!Object.values(tools).every(t=>vector(t.center_mm,3)&&number(t.height_mm)&&number(t.diameter_mm))||
     tools.outer&&(!(tools.outer.diameter_mm>stock)||!(tools.core.height_mm>height))){
    missing.push('representable_cutter_dimensions');
    return {};
  }
  return {suggested_tool_args:tools};
}

function taperInputs({axial_start_mm:start,axial_end_mm:end,diameter_start_mm:first,
                      diameter_end_mm:last,angle_deg:angle,radial_direction:direction}){
  const height=end-start, angleGiven=angle!==undefined, lastGiven=last!==undefined;
  const validAngle=number(angle)&&angle<90;
  if((angleGiven&&!validAngle)||(direction!==undefined&&!['expand','contract'].includes(direction))||
     (lastGiven&&(!Number.isFinite(last)||last<0)))return {conflict:true};
  if(!Number.isFinite(height)||!Number.isFinite(first))return {};
  if(height<=0)return {conflict:true};
  const sign=direction==='expand'?1:direction==='contract'?-1:0;
  if(!lastGiven&&(!validAngle||!sign))return {};
  const delta=2*height*Math.tan((angle??0)*Math.PI/180);
  const second=lastGiven?last:first+sign*delta;
  if(!Number.isFinite(second)||second<0||second===first||(sign&&Math.sign(second-first)!==sign)||
     (validAngle&&Math.abs(Math.abs(second-first)-delta)>1e-6*Math.max(1,Math.abs(second-first),delta)))
    return {conflict:true};
  return {first,second,height,start,end,variant:second>first?'expand':'contract'};
}

function taperTools(stage,missing){
  if(!stage.axis)missing.push('axis');
  if(!stage.taper.variant)missing.push('diameter_end_mm либо angle_deg и radial_direction');
  if(missing.length)return {};
  const {first,second,height,start,end,variant}=stage.taper;
  const [x,y]=stage.params.transverse_center_mm;
  const expands=variant==='expand';
  const tools={cone:{diameter1_mm:Math.min(first,second),
    diameter2_mm:Math.max(first,second),height_mm:height,base_mm:expands?[0,0,0]:[x,y,start]},
    ...(expands&&{placement:{translation_mm:[x,y,end],rotation_deg:[180,0,0]}})};
  if(stage.feature==='axial_taper_with_bands'){
    const {start_band_mm:a,end_band_mm:b}=stage.params;
    const z1=start-a/2,z2=end+b/2;
    if(!number(first)||!number(second)||!Number.isFinite(z1)||!Number.isFinite(z2)||z1>=start||z2<=end){
      missing.push('положительные диаметры и представимые осевые интервалы поясков');
      return {};
    }
    tools.bands=[{diameter_mm:first,height_mm:a,center_mm:[x,y,z1],axis:'Z'},
      {diameter_mm:second,height_mm:b,center_mm:[x,y,z2],axis:'Z'}];
  }
  return {suggested_tool_args:tools,derived_inputs:{diameter_start_mm:first,diameter_end_mm:second}};
}

function arrayTools(stage,missing){
  const {diameter_mm:diameter,pitch_circle_diameter_mm:pcd,count,rows,columns,row_pitch_mm:dy,column_pitch_mm:dx,
    start_angle_deg:angle,sweep_deg=360,transverse_center_mm:origin,target_bounds_mm:bounds}=stage.params;
  const axis=['X','Y','Z'].indexOf(stage.axis);
  if(axis<0)missing.push('axis');
  if(stage.feature==='rectangular_hole_array'){
    if(rows>1&&!number(dy))missing.push('row_pitch_mm');
    if(columns>1&&!number(dx))missing.push('column_pitch_mm');
  }
  const isBounds=vector(bounds?.min_mm,3)&&vector(bounds?.max_mm,3)&&
    bounds.min_mm.every((x,i)=>bounds.max_mm[i]>x);
  const details={required_measurements:isBounds?[]:['target_bounds_mm']};
  if(missing.length||!isBounds)return details;
  const circular=stage.feature==='circular_hole_array', total=circular?count:rows*columns;
  if(total<2||total>16||circular&&(!number(sweep_deg)||sweep_deg>360)){
    missing.push('допустимое число 2–16 и угол дуги в диапазоне (0, 360]');
    return details;
  }
  const span=bounds.max_mm[axis]-bounds.min_mm[axis], axial=bounds.min_mm[axis]+span/2;
  const height_mm=span+.02;
  const centers=Array.from({length:total},(_,i)=>{
    if(!circular)return [(i%columns-(columns-1)/2)*(columns>1?dx:0),(Math.floor(i/columns)-(rows-1)/2)*(rows>1?dy:0)];
    const a=((angle%360)+i*sweep_deg/(sweep_deg===360?total:total-1))*Math.PI/180;
    return [pcd/2*Math.cos(a),pcd/2*Math.sin(a)];
  }).map(offset=>offset.map((v,i)=>v+origin[i]));
  const transverseAxes=[0,1,2].filter(i=>i!==axis);
  const insideBounds=centers.every(p=>p.every((v,i)=>{
    const dim=transverseAxes[i],r=diameter/2;
    return v-r>bounds.min_mm[dim]&&v+r<bounds.max_mm[dim];
  }));
  if(!insideBounds||!number(height_mm)||!(height_mm>span)||
     centers.some((p,i)=>!vector(p,2)||centers.slice(0,i).some(q=>Math.hypot(p[0]-q[0],p[1]-q[1])<=diameter))){
    missing.push('непересекающиеся центры и размещение отверстий внутри габаритов');
    return details;
  }
  const cutters=centers.map(transverse=>{
    let j=0;
    return {axis:stage.axis,center_mm:[0,1,2].map(i=>i===axis?axial:transverse[j++]),height_mm,diameter_mm:diameter};
  });
  return {...details,steps:[...cutters.map(()=> 'create_cylinder'),'boolean'],suggested_tool_args:{cutters}};
}

function chamferWedge(stage,missing){
  if(!stage.axis)missing.push('axis');
  if(missing.length)return {};
  const {corner_mm:[x,y],leg_x_mm:dx,leg_y_mm:dy,inside_x_sign:sx,inside_y_sign:sy,
    axial_start_mm:start,axial_end_mm:end}=stage.params;
  const px=x+sx*dx,py=y+sy*dy,depth_mm=end-start;
  if(!Number.isFinite(px)||!Number.isFinite(py)||px===x||py===y||!number(depth_mm)){
    missing.push('конечные координаты двух катетов и положительная осевая длина');
    return {};
  }
  return {suggested_tool_args:{profile:{plane:'Top',points_mm:[[-x,-y],[-px,-y],[-x,-py]]},
    extrusion:{depth_mm,start_mm:start}}};
}

function roundEndedTools(stage,missing){
  if(missing.length)return {};
  try{
    const {cylinder_args,polygon_args,extrude_args,tangent_points_mm,expected}=planRoundEndedPrism(stage.params);
    return {suggested_tool_args:{cylinders:cylinder_args,profile:polygon_args,extrusion:extrude_args},
      tangent_points_mm,expected_geometry:expected};
  }catch(error){
    missing.push('две окружности с общими внешними касательными и положительная осевая длина');
    return {geometry_error:error.message};
  }
}

function threadGroup(stage,missing){
  const {count,diameter_mm,pitch_mm,bore_diameter_mm,standard}=stage.params;
  const qualifiedStandard='Резьба метрическая ISO 261:1998';
  if(!stage.axis)missing.push('axis');
  if(count!==6||diameter_mm!==10||pitch_mm!==1.5||bore_diameter_mm!==8.5||
     standard!==undefined&&standard!==qualifiedStandard)
    missing.push('проверенная конфигурация: шесть стенок Ø8,5 с ISO 261 M10×1,5');
  return {research_only:true,preflight_supported:false,
    ...(!missing.length&&{steps:Array(6).fill('test_add_native_metric_thread'),
      suggested_tool_args:{standard:qualifiedStandard,diameter_mm,pitch_mm}})};
}

function ribTools(stage,missing) {
  const {world_xz_points_mm:world,thickness_mm:thickness,y_center_mm:center=0}=stage.params;
  if(world===undefined)return {};
  const localKey=missing.indexOf('points_mm');
  if(localKey!==-1)missing.splice(localKey,1);
  if(!Array.isArray(world)||world.length!==3||!world.every(point=>vector(point,2))){
    missing.push('world_xz_points_mm');
    return {};
  }
  if(!Number.isFinite(center)){
    missing.push('y_center_mm');
    return {};
  }
  const [[x0,z0],[x1,z1],[x2,z2]]=world;
  const area=Math.abs((x1-x0)*(z2-z0)-(x2-x0)*(z1-z0))/2;
  if(!Number.isFinite(area)||area<=1e-6){
    missing.push('non_collinear_world_xz_points_mm');
    return {};
  }
  if(missing.length)return {};
  const xs=world.map(([x])=>x),zs=world.map(([,z])=>z);
  const bounds={min_mm:[Math.min(...xs),center-thickness/2,Math.min(...zs)],
    max_mm:[Math.max(...xs),center+thickness/2,Math.max(...zs)]};
  const volume=area*thickness;
  if(!Number.isFinite(volume)||!Object.values(bounds).flat().every(Number.isFinite)){
    missing.push('finite_rib_volume_and_bounds');
    return {};
  }
  return {
    suggested_tool_args:{create_polygon_profile:{plane:'Top',points_mm:world.map(([x,z])=>[0-x,0-z])},
      extrude:{depth_mm:thickness}},
    expected_extrusion_volume_mm3:volume,
    expected_placed_rib_bounds_mm:bounds,
    required_pre_unite_checks:['Измерьте положение и толщину выдавленного тела перед выбором поворота и переноса.',
      'Сверьте мировые границы отдельного ребра после преобразования и его пересечение с корпусом.'],
  };
}

function intent(stage){
  if(typeof stage==='string')stage={query:stage};
  if(!validObject(stage)||typeof stage.query!=='string'||!stage.query.trim()||stage.query.length>500||
     (stage.params!==undefined&&!validObject(stage.params)))throw Error('Each stage needs a query of 1–500 characters and optional params object');
  for(const [field,allowed] of Object.entries({
    feature:features.map(([name])=>name), mode:['through','blind'],position:['center','offset'],axis:['X','Y','Z'],result_kind:['solid','profile','surface','curve'],
  }))if(stage[field]!==undefined&&!allowed.includes(stage[field]))throw Error('Unsupported stage '+field);
  const query=stage.query.toLowerCase().replaceAll('ё','е');
  const negativeThrough=/несквозн|не\s+сквозн|not\s+through/u;
  const through=/сквозн|\bthrough\b/u.test(query.replace(/несквозн|не\s+сквозн|not\s+through/gu,'')),
    blind=/глух|\bblind\b/u.test(query)||negativeThrough.test(query);
  const offset=/смещ|\boffset\b|вне центр|не по центр|нецентральн|off[- ]center|в заданной точке/u.test(query);
  const center=!offset&&/центральн|по центр|\b(?:centered|central)\b/u.test(query);
  const detectedMode=through&&!blind?'through':blind&&!through?'blind':undefined;
  const detectedPosition=offset?'offset':center?'center':undefined;
  const detectedAxis=query.match(/(?:ось|оси|вдоль|along|axis)\s*([xyz])\b/u)?.[1]?.toUpperCase();
  const feature=features.find(([,pattern])=>pattern.test(query))?.[0];
  const effectiveFeature=stage.feature||feature;
  const taper=effectiveFeature?.startsWith('axial_taper')?taperInputs(stage.params||{}):{};
  const profile=/кругов|окружност|circular|circle/u.test(query)?'circle':
    /вогнут|многоуголь|polygon|concave|из отрезков/u.test(query)||stage.params?.points_mm?'polygon':undefined;
  const conflict=taper.conflict||(through&&blind)||(stage.mode&&detectedMode&&stage.mode!==detectedMode)||
    (stage.position&&detectedPosition&&stage.position!==detectedPosition)||(stage.axis&&detectedAxis&&stage.axis!==detectedAxis)||
    (stage.feature&&feature&&stage.feature!==feature&&['thread','circular_array','counterbore'].includes(feature))||
    (effectiveFeature==='counterbore'&&number(stage.params?.diameter_mm)&&number(stage.params?.counterbore_diameter_mm)&&
      stage.params.counterbore_diameter_mm<=stage.params.diameter_mm)||
    (effectiveFeature?.endsWith('_groove')&&(
      (Number.isFinite(stage.params?.axial_start_mm)&&Number.isFinite(stage.params?.axial_end_mm)&&
        stage.params.axial_end_mm<=stage.params.axial_start_mm)||
      (effectiveFeature==='external_groove'&&number(stage.params?.stock_diameter_mm)&&number(stage.params?.groove_diameter_mm)&&
        stage.params.groove_diameter_mm>=stage.params.stock_diameter_mm)));
  return {...stage,feature:effectiveFeature,mode:stage.mode||detectedMode,position:stage.position||detectedPosition,
    axis:stage.axis||detectedAxis,params:stage.params||{},profile,taper,conflict:Boolean(conflict),
    special:/внутренн[^\s]*\s+петл|inner loop/u.test(query)||
      (effectiveFeature!=='directed_bore'&&/наклонн[^\s]*\s+(?:оси|отверст)|\boblique\b/u.test(query))||
      (['hole','counterbore'].includes(effectiveFeature)&&/под углом|at an angle/u.test(query))};
}

function compatible(route,stage){
  return route.feature===stage.feature&&(!route.variant||!stage.taper.variant||route.variant===stage.taper.variant)&&(!stage.mode||!route.mode||route.mode===stage.mode)&&
    (!stage.position||!route.position||route.position===stage.position)&&(!stage.axis||!route.axes||route.axes.includes(stage.axis))&&
    (!stage.result_kind||(route.result||'solid')===stage.result_kind)&&
    (!route.profile||route.profile===(stage.profile||'polygon'));
}

export async function findBuildRoutes({stages,operation_ids}={},root,{researchMode=false}={}){
  if(!Array.isArray(stages)||stages.length<1||stages.length>8)throw Error('Expected 1–8 build stages');
  const inputs=stages.map(intent);
  const lexical=await findRecipeStages({stages:inputs.map(s=>s.query),operation_ids,limit:3},root);
  const available=operation_ids===undefined?null:new Set(operation_ids);
  const enabled=ids=>ids.every(id=>!available||available.has(id));
  const results=inputs.map((stage,i)=>{
    const found=lexical.stages[i];
    const eligible=routes.filter(route=>!stage.conflict&&!stage.special&&compatible(route,stage)&&enabled(route.steps)&&(!route.research||researchMode));
    const candidates=eligible.map(route=>{
      const op=patternOwners[route.pattern];
      const pattern=op&&describeOperation(op).construction_patterns.find(item=>item.id===route.pattern);
      const exampleAxis=!stage.axis||stage.axis==='Z';
      const recipe=exampleAxis&&found.recipes.find(card=>route.card&&card.id.startsWith('guide:'+route.card+':'));
      const example=(!stage.axis||stage.axis==='Z')&&pattern?.observed_example;
      const missing=route.params.filter(key=>!hasValue(key,stage.params[key]));
      if(stage.feature==='hole'){
        if(!stage.mode)missing.unshift('mode');
        if(!stage.position)missing.unshift('position');
      }
      const derivation=route.id==='offset_bore'?throughTool(stage,missing):route.derive?.(stage,missing)??{};
      return {id:route.id,steps:route.steps,schema_ids:[...new Set(route.steps)],result_kind:route.result||'solid',
        matched_features:Object.fromEntries(Object.entries({feature:stage.feature,mode:route.mode&&stage.mode,position:route.position&&stage.position,axis:route.axes&&stage.axis}).filter(([,v])=>v)),
        required_refs:route.refs,missing_inputs:missing,...derivation,checks:route.checks?.length?[...route.checks,modelCount]:[],
        limitations:route.limit?[route.limit]:[],verification:example?'observed_example':recipe?'checked_reference':'operation_only',
        ...(pattern?{details_call:{tool:'tflex_describe_operation',arguments:{id:op}}}:{}),
        ...(example?{observed_scope:example.scope}:recipe?{recipe_id:recipe.id}:{}),
        direct_run_allowed:false};
    });
    candidates.sort((a,b)=>a.missing_inputs.length-b.missing_inputs.length);
    const unclassified=!stage.feature&&!stage.conflict;
    if(unclassified&&found.match_kind==='all_terms'){
      for(const card of found.recipes)candidates.push({id:card.id,recipe_id:card.id,schema_ids:card.operation_ids,verification:'reference_only',direct_run_allowed:false});
    }
    return {query:stage.query,match_kind:found.match_kind,candidates:candidates.slice(0,3),
      decision:stage.conflict?'clarify':eligible.length?(candidates[0].missing_inputs.length||candidates[0].required_measurements?.length?'needs_inputs':'review_route'):
        stage.feature==='groove'?'needs_inputs':candidates.length?'review_reference':'unsupported',
      ...(stage.conflict?{reason:'conflicting_stage_features'}:stage.special?{reason:'unsupported_geometry_variant'}:
        stage.feature==='groove'?{reason:'groove_type_required',missing_inputs:['feature']}:
        stage.feature==='native_metric_thread_group'&&!researchMode?{reason:'research_mode_required'}:
        !candidates.length?{reason:'no_compatible_route_in_package'}:{}),
      ...(unclassified&&!candidates.length?{operation_hints:findOperations({query:stage.query,limit:20}).operations.filter(o=>enabled([o.id])).slice(0,3).map(o=>o.id)}:{})};
  });
  return {status:'succeeded',stages:structuredClone(results),
    note:'Перенесите известные числа в params. Для схем вызовите details_call или используйте schema_ids. В tflex_describe_recipe передавайте поле recipe_id.'};
}
