import {describeOperation, findOperations} from './catalog.mjs';
import {findRecipeStages} from './recipe-guides.mjs';

const body = {scope:'result_body', metrics:['volume_mm3','size_mm']};
const modelCount = {scope:'model',metrics:['body_count']};
const bore = {scope:'face', surface_type:'CylinderSurface', metrics:['min_mm','max_mm']};
const shoulder = {scope:'face', surface_type:'PlaneSurface', metrics:['min_mm','max_mm']};
const routes = [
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
    params:['points_mm','thickness_mm'],refs:{target_ref:'operation'},pattern:'vertical_triangular_rib',checks:[body,shoulder],
    limit:'Треугольник через Top, поворот и перенос. Подтвердите пересечение ребра с основанием перед Unite.'},
];

const features = [
  ['circular_array', /кругов[^\s]*\s+массив|(?:размнож|массив|повтор)[^.!?]*по окружности|circular (?:array|pattern)/u],
  ['thread', /резьб|thread/u],
  ['internal_groove', /внутренн[^.!?]*(?:проточ|канав)|(?:internal|inside) (?:axial )?(?:groove|recess)/u],
  ['external_groove', /(?:наружн|внешн)[^.!?]*(?:проточ|канав)|(?:external|outside) (?:axial )?groove/u],
  ['groove', /проточ|канав|groove/u],
  ['counterbore', /расточ|counterbore|ступенчат/u],
  ['rib', /ребр[оа]\s+ж[её]сткости|(?:наклонн|треугольн)[^\s]*\s+(?:треугольн[^\s]*\s+)?ребр|(?:inclined|triangular) rib/u],
  ['chamfer', /фаск|chamfer/u],
  ['fillet', /скругл|галтел|fillet/u],
  ['hole', /отверст|hole|(?:through|blind|offset) bore/u],
  ['extrusion', /выдав|extrud|extrusion/u],
  ['profile', /профил|контур|profile|contour/u],
];
const patternOwners = {offset_bore:'boolean',stepped_bore:'boolean',extrude_closed_polygon:'extrude',vertical_triangular_rib:'transform_operation'};
const validObject = value=>value&&typeof value==='object'&&!Array.isArray(value);
const number = value=>Number.isFinite(value)&&value>0;
const vector = (value,length)=>Array.isArray(value)&&value.length===length&&value.every(Number.isFinite);
function hasValue(key,value){
  if(key==='transverse_center_mm')return vector(value,2);
  if(['axial_start_mm','axial_end_mm'].includes(key))return Number.isFinite(value);
  if(key==='points_mm')return Array.isArray(value)&&value.length>=3&&value.every(point=>Array.isArray(point)&&point.length===2&&point.every(Number.isFinite));
  return number(value);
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
  const profile=/кругов|окружност|circular|circle/u.test(query)?'circle':
    /вогнут|многоуголь|polygon|concave|из отрезков/u.test(query)||stage.params?.points_mm?'polygon':undefined;
  const conflict=(through&&blind)||(stage.mode&&detectedMode&&stage.mode!==detectedMode)||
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
    axis:stage.axis||detectedAxis,params:stage.params||{},profile,conflict:Boolean(conflict),
    special:/наклонн[^\s]*\s+(?:оси|отверст)|\boblique\b|внутренн[^\s]*\s+петл|inner loop/u.test(query)||
      (['hole','counterbore'].includes(effectiveFeature)&&/под углом|at an angle/u.test(query))};
}

function compatible(route,stage){
  return route.feature===stage.feature&&(!stage.mode||!route.mode||route.mode===stage.mode)&&
    (!stage.position||!route.position||route.position===stage.position)&&(!stage.axis||!route.axes||route.axes.includes(stage.axis))&&
    (!stage.result_kind||(route.result||'solid')===stage.result_kind)&&
    (!route.profile||route.profile===(stage.profile||'polygon'));
}

export async function findBuildRoutes({stages,operation_ids}={},root){
  if(!Array.isArray(stages)||stages.length<1||stages.length>8)throw Error('Expected 1–8 build stages');
  const inputs=stages.map(intent);
  const lexical=await findRecipeStages({stages:inputs.map(s=>s.query),operation_ids,limit:3},root);
  const available=operation_ids===undefined?null:new Set(operation_ids);
  const enabled=ids=>ids.every(id=>!available||available.has(id));
  const results=inputs.map((stage,i)=>{
    const found=lexical.stages[i];
    const eligible=routes.filter(route=>!stage.conflict&&!stage.special&&compatible(route,stage)&&enabled(route.steps));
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
        ...(example?{observed_scope:example.scope}:recipe?{recipe_id:recipe.id}:{}),
        direct_run_allowed:false};
    });
    candidates.sort((a,b)=>a.missing_inputs.length-b.missing_inputs.length);
    const unclassified=!stage.feature&&!stage.conflict;
    if(unclassified&&found.match_kind==='all_terms'){
      for(const card of found.recipes)candidates.push({id:card.id,recipe_id:card.id,schema_ids:card.operation_ids,verification:'reference_only',direct_run_allowed:false});
    }
    return {query:stage.query,match_kind:found.match_kind,candidates:candidates.slice(0,3),
      decision:stage.conflict?'clarify':eligible.length?(candidates[0].missing_inputs.length?'needs_inputs':'review_route'):
        stage.feature==='groove'?'needs_inputs':candidates.length?'review_reference':'unsupported',
      ...(stage.conflict?{reason:'conflicting_stage_features'}:stage.special?{reason:'unsupported_geometry_variant'}:
        stage.feature==='groove'?{reason:'groove_type_required',missing_inputs:['feature']}:
        !candidates.length?{reason:'no_compatible_route_in_package'}:{}),
      ...(unclassified&&!candidates.length?{operation_hints:findOperations({query:stage.query,limit:20}).operations.filter(o=>enabled([o.id])).slice(0,3).map(o=>o.id)}:{})};
  });
  return {status:'succeeded',stages:structuredClone(results),
    note:'missing_inputs проверяет переданные params. Перенесите явно заданные числовые значения из запроса в params перед уточнением у пользователя.'};
}
