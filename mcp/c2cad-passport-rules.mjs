import {circularPatternCenters,maxNativeHoleArrayCount} from './circular-pattern-geometry.mjs';

export const CIRCULAR_HOLE_ARRAY_FIELDS=Object.freeze([
  'shape','mode','axis','distribution','count','pitch_circle_diameter_mm','center_u_mm',
  'center_v_mm','start_angle_deg','hole_diameter_mm','bolt_diameter_mm','angular_step_deg',
]);

const coordinateAxes={X:['Y','Z'],Y:['X','Z'],Z:['X','Y']};
const positive=value=>Number.isFinite(value)&&value>0;
const count=value=>Number.isSafeInteger(value)&&value>=2;
const oneOf=(...values)=>value=>values.includes(value);
const hasSourceBox=box=>Array.isArray(box)&&box.length===4&&box.every(Number.isFinite)&&
  box[0]>=0&&box[1]>=0&&box[2]>0&&box[3]>0;
const close=(first,second)=>Math.abs(first-second)<=1e-9*Math.max(1,Math.abs(first),Math.abs(second));

const labels={
  shape:'форму признака',mode:'исполнение отверстия (сквозное или глухое)',
  axis:'ось относительно базы детали',distribution:'равномерность и полный оборот массива',
  count:'число отверстий',pitch_circle_diameter_mm:'диаметр делительной окружности',
  center_u_mm:'первую координату центра массива от базы',center_v_mm:'вторую координату центра массива от базы',
  start_angle_deg:'угол первого отверстия от первой поперечной оси',
  hole_diameter_mm:'диаметр отверстия',alignment:'соосность участка и углубления',
  entry_end:'сторону входа по оси (минимум или максимум)',recess_diameter_mm:'диаметр углубления',
  recess_depth_mm:'глубину углубления от входной плоскости',
  blind_depth_mm:'общую глубину глухого отверстия от той же плоскости',
  location:'тип канавки (внутренняя или наружная)',axial_start_mm:'начальную отметку или ширину канавки',
  axial_end_mm:'конечную отметку или ширину канавки',stock_diameter_mm:'диаметр исходной поверхности',
  groove_diameter_mm:'диаметр по дну канавки',
};

function grounded(parameter) {
  return parameter?.status==='confirmed'&&
    (hasSourceBox(parameter.source_box)||parameter.candidate_ids?.length>0)||
    parameter?.status==='derived'&&typeof parameter.note==='string'&&!!parameter.note.trim();
}

function sharedOnlyCandidate(first,second) {
  const firstIds=new Set(first?.candidate_ids);
  const secondIds=new Set(second?.candidate_ids);
  return firstIds.size===1&&secondIds.size===1&&firstIds.has([...secondIds][0]);
}

function circularArray(context) {
  const {read,known,issue,parameters,derived,result}=context;
  const mode=known('mode');
  const distribution=known('distribution');
  if(mode!==undefined&&mode!=='through'||distribution!==undefined&&distribution!=='uniform_full_circle'){
    result.status='unsupported';
    result.reason='uniform_full_circle_through_only';
    return;
  }
  read('mode',oneOf('through'));
  const axis=read('axis',oneOf('X','Y','Z'));
  const full=read('distribution',oneOf('uniform_full_circle'));
  const n=read('count',count,[undefined,'pcs','шт','шт.']);
  const pcd=read('pitch_circle_diameter_mm',positive,['mm']);
  const u=read('center_u_mm',Number.isFinite,['mm']);
  const v=read('center_v_mm',Number.isFinite,['mm']);
  const start=read('start_angle_deg',Number.isFinite,['deg']);
  const diameter=read('hole_diameter_mm',positive,['mm']);
  const step=read('angular_step_deg',positive,['deg'],false);
  if(diameter!==undefined&&['bolt_diameter_mm','pitch_circle_diameter_mm'].some(key=>
    known(key)!==undefined&&sharedOnlyCandidate(parameters.hole_diameter_mm,parameters[key]))){
    issue('C2CAD_ARRAY_DIAMETER_SOURCE_CONFLICT','hole_diameter_mm');
  }
  if(full&&n!==undefined){
    derived.angular_step_deg=360/n;
    if(step!==undefined&&!close(step,derived.angular_step_deg)){
      issue('C2CAD_ARRAY_STEP_CONFLICT','angular_step_deg',
        {expected_value:derived.angular_step_deg,observed_value:step});
    }
  }
  if(axis)derived.coordinate_axes=[...coordinateAxes[axis]];
  if(full&&n!==undefined&&pcd!==undefined&&diameter!==undefined&&diameter>=pcd*Math.sin(Math.PI/n)){
    issue('C2CAD_ARRAY_HOLES_INTERSECT','hole_diameter_mm');
  }
  if(!full||![axis,n,pcd,u,v,start].every(value=>value!==undefined)||result.issues.length)return;
  if(n>maxNativeHoleArrayCount){
    result.reason='native_route_count_limit';
    return;
  }
  const points=circularPatternCenters({count:n,diameter:pcd,startAngle:start,center:[u,v]});
  if(points.some((point,i)=>!point.every(Number.isFinite)||point.every((value,j)=>value===points[(i+1)%n][j]))){
    issue('C2CAD_ARRAY_PLACEMENT_UNREPRESENTABLE','pitch_circle_diameter_mm');
    return;
  }
  derived.centers_uv_mm=points;
  if(!result.missing_inputs.length){
    result.route={query:'Круговой массив сквозных отверстий',feature:'circular_hole_array',axis,params:{
      diameter_mm:diameter,pitch_circle_diameter_mm:pcd,count:n,start_angle_deg:start,
      transverse_center_mm:[u,v],sweep_deg:360,
    }};
  }
}

function steppedBore({read,known,issue,derived,result}) {
  const alignment=known('alignment');
  if(alignment!==undefined&&alignment!=='coaxial'){
    result.status='unsupported';
    result.reason='coaxial_only';
    return;
  }
  read('axis',oneOf('X','Y','Z'));
  const mode=read('mode',oneOf('through','blind'));
  const coaxial=read('alignment',oneOf('coaxial'));
  read('entry_end',oneOf('min','max'));
  const main=read('hole_diameter_mm',positive,['mm']);
  const recess=read('recess_diameter_mm',positive,['mm']);
  const depth=read('recess_depth_mm',positive,['mm']);
  const blindDepth=mode==='blind'?read('blind_depth_mm',positive,['mm']):undefined;
  if(coaxial&&main!==undefined&&recess!==undefined){
    if(recess<=main)issue('C2CAD_RECESS_DIAMETER_CONFLICT','recess_diameter_mm');
    else derived.shoulder_radial_width_mm=(recess-main)/2;
  }
  if(depth!==undefined&&blindDepth!==undefined&&blindDepth<=depth){
    issue('C2CAD_RECESS_DEPTH_CONFLICT','blind_depth_mm');
  }
}

function axialGroove({read,issue,derived,result}) {
  const axis=read('axis',oneOf('X','Y','Z'));
  const location=read('location',oneOf('internal','external'));
  const start=read('axial_start_mm',Number.isFinite,['mm'],false);
  const end=read('axial_end_mm',Number.isFinite,['mm'],false);
  const width=read('groove_width_mm',positive,['mm'],false);
  const stock=read('stock_diameter_mm',positive,['mm']);
  const bottom=read('groove_diameter_mm',positive,['mm']);
  if(start!==undefined&&end!==undefined){
    const difference=end-start;
    if(!positive(difference))issue('C2CAD_GROOVE_AXIAL_INTERVAL_INVALID','axial_end_mm');
    else if(width!==undefined&&!close(difference,width)){
      issue('C2CAD_GROOVE_WIDTH_CONFLICT','groove_width_mm',{expected_value:difference,observed_value:width});
    }else if(axis){
      derived.groove_width_mm=difference;
    }
  }else{
    for(const [key,value,other,offset] of [
      ['axial_start_mm',start,end,-1],['axial_end_mm',end,start,1],
    ]){
      if(value!==undefined||result.issues.some(row=>row.parameter===key))continue;
      if(!axis||other===undefined||width===undefined){
        result.missing_inputs.push(key);
        continue;
      }
      const boundary=other+offset*width;
      if(!Number.isFinite(boundary)||boundary===other)issue('C2CAD_GROOVE_AXIAL_INTERVAL_INVALID',key);
      else derived[key]=boundary;
    }
  }
  if(location&&stock!==undefined&&bottom!==undefined){
    const radialDepth=(location==='external'?stock-bottom:bottom-stock)/2;
    if(!positive(radialDepth))issue('C2CAD_GROOVE_DIAMETER_CONFLICT','groove_diameter_mm');
    else derived.radial_depth_mm=radialDepth;
  }
}

const rules=new Map([
  ['circular_hole_array',circularArray],
  ['stepped_bore',steppedBore],
  ['axial_groove',axialGroove],
]);

export function inspectC2cadPassport(features,{blockedFacts=[]}={}) {
  const reports=[];
  for(const {id:feature_id,label,parameters={}} of features){
    const rule=parameters.shape?.value;
    const inspect=rules.get(rule);
    if(!inspect)continue;
    const result={feature_id,rule,status:'checked',missing_inputs:[],questions:[],issues:[],derived:{}};
    const blocked=new Set(blockedFacts.filter(row=>row.feature_id===feature_id).map(row=>row.parameter));
    const known=key=>!blocked.has(key)&&grounded(parameters[key])?parameters[key].value:undefined;
    const issue=(code,parameter,details={})=>result.issues.push({code,feature_id,parameter,
      ...details,...(hasSourceBox(parameters[parameter]?.source_box)&&{box:[...parameters[parameter].source_box]})});
    const read=(key,validate,units,required=true)=>{
      const value=known(key);
      if(value===undefined){
        if(required)result.missing_inputs.push(key);
        return;
      }
      if(!validate(value)||units&&!units.includes(parameters[key].unit)){
        issue('C2CAD_PARAMETER_INVALID',key);
        return;
      }
      return value;
    };
    if(read('shape',oneOf(rule))){
      inspect({read,known,issue,parameters,derived:result.derived,result});
    }
    const questionKeys=[...new Set([...result.missing_inputs,...result.issues.map(row=>row.parameter)])];
    if(questionKeys.length){
      const box=[...questionKeys,'shape','pitch_circle_diameter_mm','bolt_diameter_mm']
        .map(key=>parameters[key]?.source_box).find(hasSourceBox);
      const descriptions=questionKeys.map(key=>key==='hole_diameter_mm'&&known('bolt_diameter_mm')!==undefined?
        'диаметр отверстия отдельно от диаметра болта':labels[key]??'угловой шаг массива');
      result.questions.push({feature_id,parameters:questionKeys,
        question:`Уточните для «${label?.trim().slice(0,80)||feature_id}»: ${descriptions.join(', ')}.`,
        ...(box&&{box:[...box]})});
    }
    if(result.issues.length)result.status='contradictory';
    else if(result.missing_inputs.length)result.status='needs_inputs';
    reports.push(result);
  }
  return {features:reports};
}
