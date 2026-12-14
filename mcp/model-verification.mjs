import {isDeepStrictEqual} from 'node:util';
import {bracketCandidate,bracketChecks} from './bracket-passport.mjs';
import {hexSupportCandidate,hexSupportChecks} from './hex-support-passport.mjs';
import {oneSidedHexReliefMaterial} from './one-sided-hex-relief.mjs';
import {validateValue} from './catalog.mjs';
import {axialPassportSection} from './axial-section-plan.mjs';
import {radialBorePassport,checkRadialBoreFaces} from './radial-bore-passport.mjs';
import {directedBoreBlock,directedBoreShape,directedBorePassport,directedBoreMaterial,directedBoreWall} from './directed-bore-plan.mjs';
import {lobedFlangePassport} from './lobed-flange-plan.mjs';
import {boreEntryShape,boreEntryChamfers,boreEntryFace} from './bore-entry-chamfer.mjs';
import {doubleCounterboreShape,doubleCounterbores,doubleCounterboreChecks,opposedEntryWithRelief} from './double-counterbore.mjs';
import {tangentLobedBaseShape,tangentLobedBasePassport,lobedBaseFaces} from './tangent-lobed-base.mjs';
import {cylindricalTopBossShape,openBossSlotShape,qualifiedLobedTop} from './lobed-stock-top.mjs';
import {lobedTopBossMaterial,lobedTopFaceChecks,lobedTopSlotMaterial} from './lobed-top-checks.mjs';
import {undersideReliefShape,undersideReliefPassport,undersideReliefFits,undersideReliefMaterial} from './underside-relief.mjs';
import {mountingBoreShape,mountingBorePassport,mountingBoreChecks} from './mounting-bore-passport.mjs';
import {exactKeys,measuredParameter,mm,observed,rectangularStockGeometry} from './passport-geometry.mjs';
import {compile} from './vision/compiler.mjs';
import {namedSteppedSleeveChecks,steppedSleeveBands} from './named-stepped-sleeve.mjs';
import {namedRingPatternChecks} from './named-ring-pattern.mjs';
import {namedPassportStockChecks} from './named-passport-stock.mjs';
import {CIRCULAR_HOLE_ARRAY_FIELDS,inspectC2cadPassport} from './c2cad-passport-rules.mjs';

const number={type:'number'};
const text={type:'string',minLength:1};
const tuple=(items,size)=>({type:'array',items,minItems:size,maxItems:size});
const maxChecksPerFeature=16;
const list=(items,maxItems)=>({type:'array',items,minItems:1,maxItems});
const object=(properties,required)=>({type:'object',additionalProperties:false,properties,required});
const xyz=tuple(number,3);
const tolerance={type:'number',exclusiveMinimum:0,maximum:.1};
const boundsFields={min_mm:xyz,max_mm:xyz,tolerance_mm:tolerance};
const boundsRequired=['min_mm','max_mm'];
const checkTypes={
  bounds:object(boundsFields,boundsRequired),
  face:object({...boundsFields,surface_type:text,cylinder_axis:{type:'string',enum:['X','Y','Z']},
    cylinder_diameter_mm:{type:'number',exclusiveMinimum:0},cylinder_center_uv_mm:tuple(number,2),
    void_side:{type:'integer',enum:[-1,1]},void_axis:{type:'integer',enum:[0,1,2]}},
    [...boundsRequired,'surface_type']),
  cylindrical_wall_line:object({...boundsFields,point_mm:xyz,direction:xyz,
    diameter_mm:{type:'number',exclusiveMinimum:0}},[...boundsRequired,'point_mm','direction','diameter_mm']),
  face_absent:object({...boundsFields,surface_type:text},[...boundsRequired,'surface_type']),
  rectangular_channel:object({...boundsFields,axis:{type:'string',enum:['X','Y','Z']}},
    [...boundsRequired,'axis']),
  bore_axis:object({
    axis:{type:'string',enum:['X','Y','Z']},center_uv_mm:tuple(number,2),
    diameter_mm:{type:'number',exclusiveMinimum:0},axial_span_mm:tuple(number,2),tolerance_mm:tolerance,
    void_below:{type:'boolean'},void_above:{type:'boolean'},
  },['axis','center_uv_mm','diameter_mm','axial_span_mm','void_below','void_above']),
  bore_count:object({
    axis:{type:'string',enum:['X','Y','Z']},diameter_mm:{type:'number',exclusiveMinimum:0},
    axial_span_mm:tuple(number,2),count:{type:'integer',minimum:1},tolerance_mm:tolerance,
    void_below:{type:'boolean'},void_above:{type:'boolean'},
  },['axis','diameter_mm','axial_span_mm','count','void_below','void_above']),
  thread_z:object({
    center_xy_mm:tuple(number,2),z_span_mm:tuple(number,2),
    diameter_mm:{type:'number',exclusiveMinimum:0},pitch_mm:{type:'number',exclusiveMinimum:0},
    wall_diameter_mm:{type:'number',exclusiveMinimum:0},side:{type:'string',enum:['Inner','Outer']},
    direction:{type:'string',enum:['RightHand','LeftHand']},tolerance_mm:tolerance,
  },['center_xy_mm','z_span_mm','diameter_mm','pitch_mm','wall_diameter_mm','side']),
  countersink_z:object({
    center_xy_mm:tuple(number,2),z_span_mm:tuple(number,2),
    diameters_mm:tuple({type:'number',exclusiveMinimum:0},2),
    angle_deg:{type:'number',exclusiveMinimum:0,exclusiveMaximum:180},tolerance_mm:tolerance,
  },['center_xy_mm','z_span_mm','diameters_mm','angle_deg']),
  bore_z:object({
    center_xy_mm:tuple(number,2),diameter_mm:{type:'number',exclusiveMinimum:0},z_span_mm:tuple(number,2),tolerance_mm:tolerance,
    lower_transition_mm:tuple(number,2),void_below:{type:'boolean'},void_above:{type:'boolean'},
  },['center_xy_mm','diameter_mm','z_span_mm','void_below','void_above']),
};
checkTypes.bore_z.description='Положение и диаметр одного отверстия по Z. Для сквозного отверстия оба выхода открыты. Пример expected: '+
  JSON.stringify({center_xy_mm:[0,0],diameter_mm:10,z_span_mm:[0,20],void_below:true,void_above:true});
checkTypes.bore_axis.description='Положение одного отверстия по мировой оси. Координаты для X — Y,Z, для Y — X,Z, для Z — X,Y. Вход примера со стороны +X, дно со стороны меньшего X. Пример expected: '+
  JSON.stringify({axis:'X',center_uv_mm:[0,8],diameter_mm:6,axial_span_mm:[12,20],void_below:false,void_above:true});
checkTypes.bore_count.description='Сколько отверстий с одинаковыми осью, диаметром и интервалом в текстовой задаче. Для положения каждого отверстия используйте bore_z или bore_axis. Пример expected: '+
  JSON.stringify({axis:'Z',diameter_mm:6,axial_span_mm:[0,8],count:4,void_below:true,void_above:true});
const mountingEntryShape='mounting_entry_chamfer';
const fields=['shape','hole_id','side','diameter','width','angle'];

function mountingEntryChamfers(features,mounting,allowAssumptions){
  const found=features.flatMap(feature=>{
    const p=feature.parameters??{};
    const side=p.side?.value;
    const hole=mounting?.holes.find(row=>row.feature_id===p.hole_id?.value);
    if(!hole||hole.seat||!['low','high'].includes(side)||!observed(feature,'side',side)||
       !observed(feature,'shape',mountingEntryShape)||!observed(feature,'hole_id',hole.feature_id)||
       !exactKeys(feature,fields)||!fields.every(key=>feature.required?.includes(key)))return [];
    const width=mm(feature,'width',allowAssumptions);
    const diameter=mm(feature,'diameter',allowAssumptions);
    if(!(width>=.05&&hole.hi-hole.lo>width+.01)||!near(diameter,hole.diameter,1e-6)||
       measuredParameter(feature,'angle','deg',allowAssumptions)!==45)return [];
    const wide=diameter+2*width;
    const low=side==='low';
    const span=low?[hole.lo,hole.lo+width]:[hole.hi-width,hole.hi];
    return [{feature_id:feature.id,hole,side,width,check:{kind:'countersink_z',expected:{
      center_xy_mm:[hole.x,hole.y],z_span_mm:span,diameters_mm:low?[wide,diameter]:[diameter,wide],angle_deg:90,
    }}}];
  });
  return found.filter(entry=>{
    const siblings=found.filter(other=>other.hole===entry.hole);
    return siblings.filter(other=>other.side===entry.side).length===1&&
      siblings.reduce((total,other)=>total+other.width,0)<entry.hole.hi-entry.hole.lo-.01;
  });
}

const check=object({kind:{type:'string',enum:Object.keys(checkTypes)},expected:{type:'object',additionalProperties:false,properties:{}}},
  ['kind','expected']);

export const modelVerificationTool={
  document_id:text,expected_revision:{type:'integer',minimum:0},
  drawing_id:text,passport_revision:{type:'integer',minimum:2},
  required_features:{...list(object({feature_id:text,source:text},['feature_id','source']),100),
    description:'Для текстового задания. Повторите feature_id в features. Пример списка: '+
      JSON.stringify([{feature_id:'hole_1',source:'Просверли сквозное отверстие Ø10 мм'}])},
  features:{...list(object({feature_id:text,checks:list({...check,
    properties:{...check.properties,expected:{anyOf:Object.values(checkTypes)}}},maxChecksPerFeature)},['feature_id','checks']),100),minItems:0},
};
const own=(value,key)=>Object.hasOwn(value,key);
const validNumbers=(value,length)=>Array.isArray(value)&&value.length===length&&value.every(Number.isFinite);
const near=(actual,expected,tolerance)=>Number.isFinite(actual)&&Math.abs(actual-expected)<=tolerance;
const same=(actual,expected,tolerance)=>validNumbers(actual,expected.length)&&expected.every((n,i)=>near(actual[i],n,tolerance));
const isBoreCheck=kind=>kind==='bore_axis'||kind==='bore_z';
const transverseAxes=axis=>[0,1,2].filter(i=>i!==axis);
const coordinates=['x','y','z'];
const boreExpectation=({kind,expected:e})=>kind==='bore_z'
  ? {axis:2,center:e.center_xy_mm,span:e.z_span_mm,...e}
  : {axis:'XYZ'.indexOf(e.axis),center:e.center_uv_mm,span:e.axial_span_mm,
     diameter_mm:e.diameter_mm,void_below:e.void_below,void_above:e.void_above};


function parseChecks(features,{allowCurvedEntry=false}={}) {
  if (!Array.isArray(features)||features.length>100) throw Error('Expected up to 100 feature entries');
  const result=new Map();
  for (const feature of features) {
    if (!feature||typeof feature.feature_id!=='string'||!feature.feature_id.trim()||result.has(feature.feature_id)||
      Object.keys(feature).some(key=>!['feature_id','checks'].includes(key))||
        !Array.isArray(feature.checks)||!feature.checks.length||feature.checks.length>maxChecksPerFeature)
      throw Error(`Each feature needs a unique feature_id and 1–${maxChecksPerFeature} checks.`);
    result.set(feature.feature_id,feature.checks.map(raw=>{
      if (!raw||Object.keys(raw).length!==2||!own(checkTypes,raw.kind)||!own(raw,'expected'))
        throw Error('Unknown feature check');
      const expected=validateValue(checkTypes[raw.kind],raw.expected);
      const span=isBoreCheck(raw.kind)?boreExpectation({kind:raw.kind,expected}).span:
        expected.axial_span_mm??expected.z_span_mm;
      if (expected.min_mm?.some((n,i)=>n>expected.max_mm[i])||span&&span[0]>=span[1])
        throw Error('Check bounds must be ordered');
      const transition=expected.lower_transition_mm;
      if(transition&&(!allowCurvedEntry||raw.kind!=='bore_z'||!expected.void_below||!expected.void_above||
          transition[0]>=transition[1]||span[0]<transition[0]||span[0]>transition[1]||transition[1]>=span[1]))
        throw Error('Curved entry range requires a supported native passport plan.');
      if (raw.kind==='cylindrical_wall_line'){
        const length=Math.hypot(...expected.direction);
        if(!(length>0&&Number.isFinite(length)))throw Error('Cylinder axis direction must be finite and nonzero');
        expected.direction=expected.direction.map(value=>value/length);
      }
      if (raw.kind==='rectangular_channel'&&expected.min_mm.some((n,i)=>n>=expected.max_mm[i]))
        throw Error('The channel inspection bounds must have positive axial and transverse spans.');
      if (own(expected,'void_side')!==own(expected,'void_axis'))
        throw Error('Planar void evidence requires both void_axis and void_side');
      if ((own(expected,'cylinder_center_uv_mm')||own(expected,'cylinder_diameter_mm'))&&
          (expected.surface_type!=='CylinderSurface'||!own(expected,'cylinder_axis')))
        throw Error('Cylindrical wall evidence requires a cylinder surface and axis');
      return {kind:raw.kind,expected};
    }));
  }
  return result;
}

function threadSpan(thread,wall,center,tolerance){
  const supported=thread.start_limit_measure==='Units'&&thread.end_limit_measure==='Units'&&
    near(thread.start_limit_value,0,1e-9)&&near(thread.end_limit_value,0,1e-9);
  if(!supported)return null;
  const lo=wall.min_mm?.[2],hi=wall.max_mm?.[2];
  if(!(Number.isFinite(lo)&&Number.isFinite(hi)&&lo<hi))return null;
  if(thread.start_limit_type==='FromStart'&&thread.end_limit_type==='FromEnd')return [lo,hi];
  const start=thread.start_limit_point_mm,end=thread.end_limit_point_mm;
  if(thread.start_limit_type!=='FromObject'||thread.end_limit_type!=='FromObject'||
     !validNumbers(start,3)||!validNumbers(end,3)||!same(start.slice(0,2),center,tolerance)||
     !same(end.slice(0,2),center,tolerance))return null;
  const span=[Math.min(start[2],end[2]),Math.max(start[2],end[2])];
  return span[0]<span[1]&&span[0]>=lo-tolerance&&span[1]<=hi+tolerance?span:null;
}

function compareThread(expected,threads,target,tolerance){
  const matched=threads.filter(thread=>{
    if(typeof thread.object_id!=='string'||!thread.support_operation_ids?.includes(target.id)||
       !/\bISO\s*261\b/i.test(thread.standard??'')||thread.side!==expected.side||
       (expected.direction!==undefined&&thread.direction!==expected.direction)||
       !near(thread.diameter_mm,expected.diameter_mm,.001)||!near(thread.pitch_mm,expected.pitch_mm,.001)||
       thread.walls?.length!==1)return false;
    const [wall]=thread.walls;
    return wall&&validNumbers(wall.axis,3)&&Math.abs(wall.axis[2])>.999999&&
      validNumbers(wall.center_mm,3)&&same(wall.center_mm.slice(0,2),expected.center_xy_mm,tolerance)&&
      near(wall.diameter_mm,expected.wall_diameter_mm,tolerance)&&
      same(threadSpan(thread,wall,expected.center_xy_mm,tolerance),expected.z_span_mm,tolerance);
  });
  return {kind:'thread_z',status:matched.length===1?'matched':matched.length?'ambiguous':'missing',
    match_count:matched.length,...(matched.length===1&&{thread_object_id:matched[0].object_id})};
}

function compareChannel(kind,expected,faces,tolerance) {
  const {min_mm:min,max_mm:max}=expected;
  const axis='XYZ'.indexOf(expected.axis);
  const transverse=transverseAxes(axis);
  const walls=transverse.flatMap((normal,i)=>[1,-1].map(side=>{
    const other=transverse[1-i],position=(side===1?min:max)[normal];
    return faces.filter(row=>row.bounds_valid!==false&&row.surface_type==='PlaneSurface'&&
      row.planar_void_axis===normal&&row.planar_void_side===side&&Number.isInteger(row.ref?.face_index)&&
      validNumbers(row.min_mm,3)&&validNumbers(row.max_mm,3)&&
      near(row.min_mm[normal],position,tolerance)&&near(row.max_mm[normal],position,tolerance)&&
      near(row.min_mm[other],min[other],tolerance)&&near(row.max_mm[other],max[other],tolerance)&&
      row.min_mm[axis]<=min[axis]+tolerance&&row.max_mm[axis]>=max[axis]-tolerance);
  }));
  const match_counts=walls.map(wall=>wall.length);
  if(match_counts.some(count=>count===0))return {kind,status:'missing',match_counts};
  if(match_counts.some(count=>count!==1))return {kind,status:'ambiguous',match_counts};
  const wall_refs=walls.map(wall=>wall[0].ref);
  if(new Set(wall_refs.map(ref=>ref.body_index??0)).size!==1||
     new Set(wall_refs.map(ref=>ref.face_index)).size!==4)
    return {kind,status:'ambiguous',match_counts};
  return {kind,status:'matched',match_counts,wall_refs};
}

function compareBoreCount(expected,faces,tolerance){
  const axis='XYZ'.indexOf(expected.axis);
  const transverse=transverseAxes(axis);
  const centers=[];
  let unverified=0;
  for(const face of faces){
    if(!near(face.cylinder_diameter_mm,expected.diameter_mm,tolerance))continue;
    if(validNumbers(face.cylinder_axis,3)&&Math.abs(face.cylinder_axis[axis])<=.999999)continue;
    if(validNumbers(face.min_mm,3)&&validNumbers(face.max_mm,3)&&
       !same([face.min_mm[axis],face.max_mm[axis]],expected.axial_span_mm,tolerance))continue;
    if(!validNumbers(face.cylinder_axis,3)||!validNumbers(face.cylinder_axis_origin_mm,3)||
       (face.bore_axial_axis??'Z')!==expected.axis||
       !validNumbers(face.bore_axial_span_mm,2)||
       typeof face.bore_axis_void_below!=='boolean'||typeof face.bore_axis_void_above!=='boolean'){
      unverified++;
      continue;
    }
    if(!same(face.bore_axial_span_mm,expected.axial_span_mm,tolerance)||
       face.bore_axis_void_below!==expected.void_below||face.bore_axis_void_above!==expected.void_above)continue;
    const center=transverse.map(i=>face.cylinder_axis_origin_mm[i]);
    if(!centers.some(other=>same(center,other,tolerance)))centers.push(center);
  }
  return {kind:'bore_count',status:unverified||!faces.length?'unverified':
    centers.length===expected.count?'matched':centers.length<expected.count?'missing':'unexpected',
    match_count:centers.length,unverified_cylinders:unverified,centers_uv_mm:centers};
}

function compare({kind,expected},measurement,faces,threads,target) {
  const tolerance=expected.tolerance_mm??.01;
  if(kind==='thread_z')return compareThread(expected,threads,target,tolerance);
  if(kind==='bore_count')return compareBoreCount(expected,faces,tolerance);
  if(kind==='rectangular_channel')return compareChannel(kind,expected,faces,tolerance);
  const bounds=row=>row.bounds_valid!==false&&same(row.min_mm,expected.min_mm,tolerance)&&same(row.max_mm,expected.max_mm,tolerance);
  if (kind==='bounds') return {kind,status:measurement.valid&&bounds(measurement)?'matched':'missing'};
  if (kind==='face_absent'&&!faces.length) return {kind,status:'unverified',match_count:0};
  const bore=isBoreCheck(kind)?boreExpectation({kind,expected}):null;
  const transverse=bore?transverseAxes(bore.axis):null;
  const matches=faces.filter(row=>{
    if (kind==='face'||kind==='face_absent'){
      const axis='XYZ'.indexOf(expected.cylinder_axis);
      return row.surface_type===expected.surface_type&&bounds(row)&&
        (axis<0||(row.surface_type==='CylinderSurface'&&validNumbers(row.cylinder_axis,3)&&Math.abs(row.cylinder_axis[axis])>.999999))&&
        (expected.cylinder_diameter_mm===undefined||near(row.cylinder_diameter_mm,expected.cylinder_diameter_mm,tolerance))&&
        (expected.cylinder_center_uv_mm===undefined||(axis>=0&&validNumbers(row.cylinder_axis_origin_mm,3)&&
          same(transverseAxes(axis).map(i=>row.cylinder_axis_origin_mm[i]),expected.cylinder_center_uv_mm,tolerance)))&&
        (expected.void_axis===undefined||(row.planar_void_axis===expected.void_axis&&row.planar_void_side===expected.void_side));
    }
    if(kind==='cylindrical_wall_line'){
      if(row.surface_type!=='CylinderSurface'||!bounds(row)||!Number.isInteger(row.ref?.face_index)||
         !near(row.cylinder_diameter_mm,expected.diameter_mm,tolerance)||
         !validNumbers(row.cylinder_axis,3)||!validNumbers(row.cylinder_axis_origin_mm,3))return false;
      const dot=row.cylinder_axis.reduce((sum,value,i)=>sum+value*expected.direction[i],0);
      if(Math.abs(dot)<.999999)return false;
      const delta=row.cylinder_axis_origin_mm.map((value,i)=>value-expected.point_mm[i]);
      const along=delta.reduce((sum,value,i)=>sum+value*expected.direction[i],0);
      return Math.hypot(...delta.map((value,i)=>value-along*expected.direction[i]))<=tolerance;
    }
    if(kind==='countersink_z')return Number.isInteger(row.ref?.face_index)&&
      validNumbers(row.countersink_axis_origin_mm,3)&&
      same(row.countersink_axis_origin_mm.slice(0,2),expected.center_xy_mm,tolerance)&&
      same(row.countersink_axial_span_mm,expected.z_span_mm,tolerance)&&
      same(row.countersink_signed_diameters_mm,expected.diameters_mm,tolerance)&&
      near(row.countersink_angle_deg,expected.angle_deg,tolerance)&&
      row.countersink_axis_void_below===true&&row.countersink_axis_void_above===true;
    const e=bore;
    if(!validNumbers(row.cylinder_axis,3)||Math.abs(row.cylinder_axis[e.axis])<=.999999||
       !validNumbers(row.cylinder_axis_origin_mm,3)||!Number.isInteger(row.ref?.face_index))return false;
    // Older bridges only supplied axial evidence for Z.
    if((row.bore_axial_axis??'Z')!=='XYZ'[e.axis])return false;
    const center=transverse.map(i=>row.cylinder_axis_origin_mm[i]);
    const actualSpan=row.bore_axial_span_mm;
    const range=expected.lower_transition_mm;
    const spanMatches=range?validNumbers(actualSpan,2)&&actualSpan[0]>=range[0]-tolerance&&
      actualSpan[0]<=range[1]+tolerance&&near(actualSpan[1],e.span[1],tolerance):same(actualSpan,e.span,tolerance);
    return same(center,e.center,tolerance)&&near(row.cylinder_diameter_mm,e.diameter_mm,tolerance)&&spanMatches&&
      row.bore_axis_void_below===e.void_below&&row.bore_axis_void_above===e.void_above;
  });
  if(kind==='face_absent')return {kind,status:matches.length?'unexpected':'matched',match_count:matches.length};
  return {kind,status:matches.length===1?'matched':matches.length?'ambiguous':'missing',
    match_count:matches.length,...(matches.length===1&&{ref:matches[0].ref})};
}

function passportEntrance(feature,checks,verified,dim){
  const params=feature.parameters;
  const counterbore=Object.keys(params).some(key=>key.startsWith('counterbore_'));
  const countersink=Object.keys(params).some(key=>key.startsWith('countersink_'));
  if(!counterbore&&!countersink)return null;
  const fail=()=>{throw Error('MODEL_CHECK_ENTRANCE_NOT_SUPPORTED_OR_INCOMPLETE: '+feature.id);};
  const axis='XYZ'.indexOf(params.axis.value);
  const matches=verified.filter(check=>{
    const bore=boreExpectation(check);
    return bore.axis===axis&&near(bore.diameter_mm,dim('diameter'),1e-6);
  });
  if((counterbore&&countersink)||matches.length!==1)fail();
  const [main]=matches;
  const bore=boreExpectation(main);
  const side=params[counterbore?'counterbore_side':'countersink_side']?.value;
  if(side!==undefined&&!['low','high'].includes(side))fail();
  const related=(span,center)=>same(center,bore.center,1e-6)&&
    ((side!=='low'&&near(span[0],bore.span[1],1e-6))||(side!=='high'&&near(span[1],bore.span[0],1e-6)));
  let other;
  if(counterbore){
    const width=dim('counterbore_diameter'),length=dim('counterbore_depth');
    if(!(width>bore.diameter_mm&&length>0))fail();
    const steps=verified.map(boreExpectation).filter(step=>step.axis===axis&&
      near(step.diameter_mm,width,1e-6)&&near(step.span[1]-step.span[0],length,1e-6)&&
      step.void_below&&step.void_above&&related(step.span,step.center));
    if(steps.length!==1)fail();
    other=steps[0].span;
    const shoulder=near(other[0],bore.span[1],1e-6)?other[0]:other[1];
    const min=[],max=[];
    min[axis]=max[axis]=shoulder;
    for(const [i,coordinate] of transverseAxes(axis).entries()){
      min[coordinate]=bore.center[i]-width/2;
      max[coordinate]=bore.center[i]+width/2;
    }
    if(!checks.some(({kind,expected:e})=>kind==='face'&&e.surface_type==='PlaneSurface'&&
         same(e.min_mm,min,1e-6)&&same(e.max_mm,max,1e-6)))fail();
  }else{
    const width=dim('countersink_diameter');
    const angle=params.countersink_angle?.unit==='deg'?params.countersink_angle.value:undefined;
    const length=dim('countersink_depth');
    if(axis!==2||!(width>bore.diameter_mm&&Number.isFinite(angle)&&angle>0&&angle<180))fail();
    const cones=checks.filter(({kind,expected:e})=>kind==='countersink_z'&&
      related(e.z_span_mm,e.center_xy_mm)&&near(e.angle_deg,angle,1e-6)&&
      (length===undefined||near(e.z_span_mm[1]-e.z_span_mm[0],length,1e-6))&&
      same(e.diameters_mm,near(e.z_span_mm[0],bore.span[1],1e-6)?
        [bore.diameter_mm,width]:[width,bore.diameter_mm],1e-6));
    if(cones.length!==1)fail();
    other=cones[0].expected.z_span_mm;
  }
  return {main,depth:Math.max(bore.span[1],other[1])-Math.min(bore.span[0],other[0])};
}

function checkThreadAgainstPassport(feature,params,checks,dim){
  if(!Object.keys(params).some(key=>key.startsWith('thread_')))return;
  const representation=params.thread_representation?.value;
  const axis=params.thread_axis?.value??params.axis?.value;
  const diameter=dim('thread_diameter'),pitch=dim('thread_pitch'),length=dim('thread_length');
  if(axis!=='Z'||(representation!==undefined&&!['native','cosmetic'].includes(representation))||
     !(diameter>0&&pitch>0&&length>0))
    throw Error('MODEL_CHECK_NATIVE_THREAD_PARAMETERS_INCOMPLETE: '+feature.id);
  const matches=checks.filter(check=>check.kind==='thread_z');
  if(matches.length!==1)throw Error('MODEL_CHECK_REQUIRES_NATIVE_THREAD: '+feature.id);
  const {expected:e}=matches[0];
  const side=params.thread_side?.value??(['blind','through'].includes(params.mode?.value)?'Inner':undefined);
  const direction=params.thread_direction?.value;
  const pilot=dim('diameter');
  const world=['world_xy','world_xyz'].includes(params.coordinate_basis?.value);
  const exact=(value,specified)=>specified===undefined||near(value,specified,1e-6);
  if(!exact(e.diameter_mm,diameter)||!exact(e.pitch_mm,pitch)||!exact(e.z_span_mm[1]-e.z_span_mm[0],length)||
     (side!==undefined&&e.side!==side)||(direction!==undefined&&direction!==e.direction)||
     (e.side==='Inner'&&!exact(e.wall_diameter_mm,pilot))||
     (world&&(!exact(e.center_xy_mm[0],dim('x'))||!exact(e.center_xy_mm[1],dim('y')))))
    throw Error('MODEL_CHECK_EXPECTATION_CONFLICTS_WITH_PASSPORT: '+feature.id);
}

export function rectangularPocketChecks(a,b,floor,top){
  const face=(min_mm,max_mm,void_axis,void_side)=>({kind:'face',expected:{
    surface_type:'PlaneSurface',min_mm,max_mm,void_axis,void_side,
  }});
  return [
    face([...a,floor],[...b,floor],2,1),
    face([...a,floor],[a[0],b[1],top],0,1),
    face([b[0],a[1],floor],[...b,top],0,-1),
    face([...a,floor],[b[0],a[1],top],1,1),
    face([a[0],b[1],floor],[...b,top],1,-1),
  ];
}

function checkPocketAgainstPassport(feature,params,checks,dim){
  if(params.shape?.value!=='rectangle'||params.mode?.value!=='blind'||
     params.coordinate_basis?.value!=='world_xyz')return;
  const low=[dim('x_min'),dim('y_min')],high=[dim('x_max'),dim('y_max')];
  const top=dim('top_z'),depth=dim('depth');
  if(params.axis?.value!=='Z'||!Number.isFinite(top)||!(depth>0)||
     !low.every((value,i)=>Number.isFinite(value)&&Number.isFinite(high[i])&&high[i]>value))
    throw Error('MODEL_CHECK_POCKET_PARAMETERS_INCOMPLETE: '+feature.id);
  const required=rectangularPocketChecks(low,high,top-depth,top);
  if(required.some(({expected:want})=>!checks.some(({kind,expected:actual})=>kind==='face'&&
     actual.surface_type===want.surface_type&&actual.void_axis===want.void_axis&&actual.void_side===want.void_side&&
     same(actual.min_mm,want.min_mm,1e-6)&&same(actual.max_mm,want.max_mm,1e-6))))
    throw Error('MODEL_CHECK_POCKET_FLOOR_OR_WALLS_MISSING: '+feature.id);
}

function checkChannelAgainstPassport(feature,params,checks,dim) {
  const channel=checks.filter(check=>check.kind==='rectangular_channel');
  const shape=params.shape?.value;
  if(shape!=='rectangular_channel'&&!channel.length)return;
  const axis=params.axis?.value;
  const min=coordinates.map(key=>dim(key+'_min')),max=coordinates.map(key=>dim(key+'_max'));
  if(shape!=='rectangular_channel'||params.coordinate_basis?.value!=='world_xyz'||!['X','Y','Z'].includes(axis)||
     !min.every((value,i)=>Number.isFinite(value)&&Number.isFinite(max[i])&&value<max[i]))
    throw Error('MODEL_CHECK_CHANNEL_PARAMETERS_INCOMPLETE: '+feature.id);
  if(channel.length!==1)
    throw Error('MODEL_CHECK_REQUIRES_FOUR_CHANNEL_WALLS: '+feature.id);
  const {expected}=channel[0];
  if(expected.axis!==axis||!same(expected.min_mm,min,1e-6)||!same(expected.max_mm,max,1e-6))
    throw Error('MODEL_CHECK_CHANNEL_CONFLICTS_WITH_PASSPORT: '+feature.id);
}

function checkExpectationsAgainstPassport(feature,checks) {
  if(!checks?.length)return;
  const params=feature.parameters??{};
  const dim=key=>params[key]?.unit==='mm'&&Number.isFinite(params[key].value)?params[key].value:undefined;
  checkThreadAgainstPassport(feature,params,checks,dim);
  checkPocketAgainstPassport(feature,params,checks,dim);
  checkChannelAgainstPassport(feature,params,checks,dim);
  const mode=params.mode?.value;
  if((mode==='through'||mode==='blind')&&params.diameter){
    const axis=params.axis?.value;
    if(!['X','Y','Z'].includes(axis))throw Error('MODEL_CHECK_BORE_AXIS_UNSPECIFIED: '+feature.id);
    const verified=checks.filter(row=>isBoreCheck(row.kind));
    const entrance=passportEntrance(feature,checks,verified,dim);
    const main=entrance?[entrance.main]:verified;
    if(!main.length)throw Error('MODEL_CHECK_BORE_REQUIRES_AXIS_EVIDENCE: '+feature.id);
    const basis=params.coordinate_basis?.value;
    for(const check of main){
      const e=boreExpectation(check);
      const axes=transverseAxes(e.axis);
      const world=basis==='world_xyz'||basis==='world_'+axes.map(i=>coordinates[i]).join('');
      const exact=(value,specified)=>specified===undefined||near(value,specified,1e-6);
      const through=e.void_below&&e.void_above;
      const blind=e.void_below!==e.void_above;
      if ('XYZ'[e.axis]!==axis||!exact(e.diameter_mm,dim('diameter'))||
          !exact(entrance?.depth??e.span[1]-e.span[0],dim('depth'))||
          (world&&axes.some((coordinate,index)=>!exact(e.center[index],dim(coordinates[coordinate]))))||
          (mode==='through'?!through:!blind))
        throw Error('MODEL_CHECK_EXPECTATION_CONFLICTS_WITH_PASSPORT: '+feature.id);
    }
  }
  if(Object.keys(params).some(key=>/^(counterbore|countersink)_/.test(key))&&
     (!['through','blind'].includes(mode)||!params.diameter))
    throw Error('MODEL_CHECK_ENTRANCE_PARAMETERS_INCOMPLETE: '+feature.id);
  const modelBounds=checks.find(row=>row.kind==='bounds');
  if(!modelBounds)return;
  const stock=['base','stock','blank'].includes(feature.id);
  const cylindricalStock=stock&&params.shape?.value==='circle';
  const rectangularStock=stock&&params.shape?.value==='rectangle';
  const size=[...(cylindricalStock?[dim('diameter'),dim('diameter')]:[dim('length'),dim('width')]),
    dim('thickness')??dim('height')];
  if(!(feature.id==='overall_bounds'||rectangularStock||cylindricalStock)||
     !size.every(value=>Number.isFinite(value)&&value>0))
    throw Error('MODEL_CHECK_BOUNDS_NEED_OVERALL_FEATURE: '+feature.id);
  const {min_mm,max_mm}=modelBounds.expected;
  if(cylindricalStock&&!checks.some(({kind,expected})=>kind==='face'&&expected.surface_type==='CylinderSurface'&&
      expected.cylinder_axis==='Z'&&same(expected.min_mm,min_mm,1e-6)&&same(expected.max_mm,max_mm,1e-6)))
    throw Error('MODEL_CHECK_CYLINDRICAL_STOCK_NEEDS_WALL: '+feature.id);
  const allowed=new Set(['shape','length','width','thickness','height','coordinate_basis','x_min','y_min','z_min']);
  if(cylindricalStock)allowed.add('diameter');
  if((checks.length===1||cylindricalStock)&&Object.keys(params).some(key=>!allowed.has(key)))
    throw Error('MODEL_CHECK_BOUNDS_CANNOT_PROVE_DETAIL: '+feature.id);
  const origin=['x_min','y_min','z_min'].map(dim);
  if(!same(max_mm.map((value,i)=>value-min_mm[i]),size,1e-6)||
     (params.coordinate_basis?.value==='world_xyz'&&origin.some((value,i)=>value!==undefined&&!near(min_mm[i],value,1e-6))))
    throw Error('MODEL_CHECK_EXPECTATION_CONFLICTS_WITH_PASSPORT: '+feature.id);
}

function markReusedEvidence(features){
  const claims=new Map();
  for(const row of features){
    for(const check of row.checks){
      if(!(isBoreCheck(check.kind)||['face','countersink_z','thread_z','cylindrical_wall_line',
        'passport_radial_bore','passport_directed_bore','passport_entry_chamfer'].includes(check.kind))||check.status!=='matched'||(!check.ref&&check.kind!=='thread_z'))continue;
      const key=check.kind==='thread_z'?'thread:'+check.thread_object_id:
        JSON.stringify([check.ref.id,check.ref.body_index??0,check.ref.face_index]);
      if(!claims.has(key))claims.set(key,[]);
      claims.get(key).push({row,check});
    }
  }
  for(const matches of claims.values()){
    const relevant=matches.some(({check})=>check.kind==='passport_entry_chamfer')?
      matches:matches.filter(({check})=>check.kind!=='face');
    if(new Set(relevant.map(({row})=>row.feature_id)).size<=1)continue;
    for(const {row,check} of relevant){
      check.status='reused_evidence';
      row.status='mismatch';
    }
  }
}

function oneSidedReliefSurface(relief,faces) {
  const {openEnd,halfWidth,halfLip,centerZ,radius}=relief;
  const tolerance=.01;
  // T-FLEX may expand the trimmed cylinder bounds along Y at the pilot intersection.
  // Check the profile and open end here, and locate the closed end with material probes.
  const openCoordinate=openEnd==='min'?-halfWidth:halfWidth;
  const matches=faces.filter(face=>face.bounds_valid!==false&&face.surface_type==='CylinderSurface'&&
    validNumbers(face.min_mm,3)&&validNumbers(face.max_mm,3)&&
    validNumbers(face.cylinder_axis,3)&&Math.abs(face.cylinder_axis[1])>.999999&&
    validNumbers(face.cylinder_axis_origin_mm,3)&&
    near(face.cylinder_axis_origin_mm[0],0,tolerance)&&near(face.cylinder_axis_origin_mm[2],centerZ,tolerance)&&
    near(face.cylinder_diameter_mm,2*radius,tolerance)&&
    near(face.min_mm[0],-halfLip,tolerance)&&near(face.max_mm[0],halfLip,tolerance)&&
    near(face.min_mm[2],0,tolerance)&&near(face.max_mm[2],centerZ+radius,tolerance)&&
    near((openEnd==='min'?face.min_mm:face.max_mm)[1],openCoordinate,tolerance));
  return {kind:'passport_relief_surface',status:matches.length===1?'matched':'missing',match_count:matches.length};
}

export async function verifyModelFeatures(args,{readContext,measure,listFaces,listThreads,readPassport,sampleMaterial}) {
  const {document_id,expected_revision,drawing_id,passport_revision,required_features,features}=args;
  validateValue(object({document_id:text,expected_revision:{type:'integer',minimum:0}},['document_id','expected_revision']),
    {document_id,expected_revision});
  const checksById=parseChecks(features);
  let requirements;
  let requireSingleBody=false;
  let wholeAxial=null;
  let radial=null;
  let directed=[];
  let relief=null;
  let opposed=[];
  let entryChamfers=[];
  let mountingEntries=[];
  let expectedSupportVolume,lobedTop,oneSidedRelief;
  if (drawing_id!==undefined||passport_revision!==undefined) {
    if (required_features!==undefined||typeof drawing_id!=='string'||!Number.isInteger(passport_revision)||passport_revision<2)
      throw Error('Provide a saved drawing passport ID and revision, or text requirements.');
    if([...checksById.values()].some(checks=>checks.some(row=>row.kind==='bore_count')))
      throw Error('MODEL_CHECK_PASSPORT_REQUIRES_INDIVIDUAL_BORE_CHECKS');
    const record=await readPassport(drawing_id);
    if (record.revision!==passport_revision) throw Error('MODEL_CHECK_PASSPORT_REVISION_CHANGED');
    const items=record.body.passport.source_requirements??[];
    const byFeature=new Map();
    for (const item of items) {
      if (!byFeature.has(item.feature_id)) byFeature.set(item.feature_id,[]);
      byFeature.get(item.feature_id).push(item.id);
    }
    const audit=record.audit;
    if (!items.length||!audit.complete_for_listed_features||audit.issues.length||
        record.body.features.some(feature=>!byFeature.has(feature.id)))
      throw Error('MODEL_CHECK_PASSPORT_REQUIREMENTS_INCOMPLETE');
    const models=record.body.features;
    const ir=record.body.passport.engineering;
    const shape=ir?.construction;
    const primitivePlate=process.env.TFLEX_CHECKPOINT_144==='1'&&record.ocr?.geometry_review&&
      shape?.[0]?.type==='block'&&shape.length>1&&
      shape.slice(1).every(op=>op.type==='hole'&&op.axis==='Z'&&op.through===true);
    const ringPattern=process.env.TFLEX_CHECKPOINT_144==='1'&&record.ocr?.geometry_review&&shape?.length===2&&
      shape[0]?.type==='ring'&&shape[1]?.type==='pattern'&&shape[1].axis==='Z'&&shape[1].through===true;
    const compiledChecks=new Set();
    const possibleSleeve=process.env.TFLEX_CHECKPOINT_144==='1'&&record.ocr?.geometry_review&&
      shape?.length===1&&shape[0].type==='revolved'&&shape[0].stations?.length===4;
    const plan=primitivePlate||ringPattern||possibleSleeve?compile(record,ir):null;
    const sleeve=possibleSleeve&&steppedSleeveBands(plan,shape);
    if(primitivePlate||ringPattern||sleeve){
      if(!plan.accepted)throw Error('MODEL_CHECK_COMPACT_PLAN_NOT_COMPILED');
      const expected=sleeve?namedSteppedSleeveChecks(plan,shape):
        (ringPattern?namedRingPatternChecks:namedPassportStockChecks)(plan.steps,shape);
      for(const {feature_id,checks} of expected){
        if(checksById.has(feature_id)&&!isDeepStrictEqual(checksById.get(feature_id),checks)){
          throw Error('MODEL_CHECK_EXPECTATION_CONFLICTS_WITH_PASSPORT: '+feature_id);
        }
        checksById.set(feature_id,checks);
        compiledChecks.add(feature_id);
      }
      requireSingleBody=true;
    }
    const allowAssumptions=record.body.allow_assumptions===true;
    const axial=axialPassportSection(models,allowAssumptions);
    wholeAxial=models.length===1?axial:null;
    radial=axial&&radialBorePassport(models,axial.stations_mm,allowAssumptions);
    if(axial){
      const flange=lobedFlangePassport(models,axial.stations_mm,allowAssumptions);
      entryChamfers=boreEntryChamfers(models,axial.stations_mm,flange,allowAssumptions);
    }
    directed=directedBorePassport(models,allowAssumptions);
    const directedStock=directedBoreBlock(models,allowAssumptions);
    for(const feature of models){
      if(feature.parameters?.shape?.value===directedBoreShape&&checksById.has(feature.id))
        throw Error('MODEL_CHECK_DIRECTED_BORE_REQUIRES_DERIVED_PASSPORT_CHECKS');
    }
    if(radial||directed.length||entryChamfers.length)requireSingleBody=true;
    const bracket=bracketCandidate(models,allowAssumptions);
    const support=hexSupportCandidate(models,allowAssumptions);
    const typed=bracket||support;
    expectedSupportVolume=support?.candidate?.expected_volume_mm3;
    oneSidedRelief=support?.candidate?.relief;
    if(wholeAxial){
      requireSingleBody=true;
      const id=wholeAxial.feature_id;
      const derived=wholeAxial.plan.expected_feature_checks;
      const additional=(checksById.get(id)??[]).filter(claim=>!derived.some(check=>isDeepStrictEqual(check,claim)));
      checksById.set(id,[...derived,...additional]);
    }else if(typed?.candidate){
      // Use one consistent set of expected faces derived from this audited passport revision.
      requireSingleBody=true;
      const typedChecks=parseChecks(bracket?bracketChecks(bracket.candidate,models):hexSupportChecks(support.candidate),
        {allowCurvedEntry:!!support?.candidate});
      for(const [id,checks] of typedChecks){
        const additional=(checksById.get(id)??[]).filter(claim=>!checks.some(check=>isDeepStrictEqual(check,claim)));
        checksById.set(id,[...checks,...additional]);
      }
    }else{
      if(bracket)throw Error('MODEL_CHECK_BRACKET_PASSPORT_CONFLICT: '+bracket.detail);
      if(support)throw Error('MODEL_CHECK_HEX_SUPPORT_PASSPORT_CONFLICT: '+support.detail);
      const stock=rectangularStockGeometry(models.find(feature=>feature.id==='base'),allowAssumptions);
      const patterns=inspectC2cadPassport(models).features.filter(rule=>rule.rule==='circular_hole_array');
      for(const pattern of patterns){
        const {feature_id:id,route,derived}=pattern;
        const model=models.find(feature=>feature.id===id);
        if(!stock||route?.axis!=='Z'||Object.keys(model.parameters).some(key=>!CIRCULAR_HOLE_ARRAY_FIELDS.includes(key))){
          if(checksById.has(id))throw Error('MODEL_CHECK_ARRAY_REQUIRES_SUPPORTED_PLATE: '+id);
          continue;
        }
        const bottom=stock.min_mm[2],top=bottom+stock.size_mm[2];
        const checks=derived.centers_uv_mm.map(center_xy_mm=>({kind:'bore_z',expected:{
          center_xy_mm,diameter_mm:route.params.diameter_mm,z_span_mm:[bottom,top],
          void_below:true,void_above:true,
        }}));
        const supplied=checksById.get(id);
        if(supplied&&(supplied.length!==checks.length||supplied.some(({kind,expected},index)=>{
          const proof=checks[index].expected;
          return kind!=='bore_z'||!same(expected.center_xy_mm,proof.center_xy_mm,1e-8)||
            !same(expected.z_span_mm,proof.z_span_mm,1e-8)||!near(expected.diameter_mm,proof.diameter_mm,1e-8)||
            !expected.void_below||!expected.void_above;
        })))
          throw Error('MODEL_CHECK_EXPECTATION_CONFLICTS_WITH_PASSPORT: '+id);
        requireSingleBody=true;
        checksById.set(id,checks);
      }
      for (const feature of models){
        if(feature.parameters?.shape?.value==='circular_hole_array')continue;
        if(feature.parameters?.shape?.value==='opposed_radial_bores'&&checksById.has(feature.id))
          throw Error('MODEL_CHECK_RADIAL_BORES_REQUIRE_DERIVED_PASSPORT_CHECKS');
        if(feature.parameters?.shape?.value===boreEntryShape&&checksById.has(feature.id))
          throw Error('MODEL_CHECK_ENTRY_CHAMFER_REQUIRES_DERIVED_PASSPORT_CHECKS');
        if(feature.id===directedStock?.stock_id){
          const {min_mm,max_mm}=directedStock;
          const checks=checksById.get(feature.id)??[];
          const supplied=checks.find(check=>check.kind==='bounds');
          if(supplied&&(!same(supplied.expected.min_mm,min_mm,1e-8)||!same(supplied.expected.max_mm,max_mm,1e-8)))
            throw Error('MODEL_CHECK_EXPECTATION_CONFLICTS_WITH_PASSPORT: '+feature.id);
          checksById.set(feature.id,[{kind:'bounds',expected:{min_mm,max_mm}},
            ...checks.filter(check=>check.kind!=='bounds')]);
        }else if(!compiledChecks.has(feature.id))checkExpectationsAgainstPassport(feature,checksById.get(feature.id));
      }
    }
    opposed=doubleCounterbores(models,allowAssumptions);
    for(const feature of models){
      if(feature.parameters?.shape?.value===doubleCounterboreShape&&checksById.has(feature.id))
        throw Error('MODEL_CHECK_DOUBLE_COUNTERBORE_REQUIRES_DERIVED_PASSPORT_CHECKS');
    }
    for(const spec of opposed){
      requireSingleBody=true;
      checksById.set(spec.feature_id,doubleCounterboreChecks(spec));
    }
    const lobedBase=tangentLobedBasePassport(models,allowAssumptions);
    for(const feature of models){
      if(feature.parameters?.shape?.value===tangentLobedBaseShape&&checksById.has(feature.id))
        throw Error('MODEL_CHECK_LOBED_BASE_REQUIRES_DERIVED_PASSPORT_CHECKS');
    }
    if(lobedBase){
      requireSingleBody=true;
      checksById.set(lobedBase.feature_id,lobedBaseFaces(lobedBase));
    }
    lobedTop=qualifiedLobedTop(models,allowAssumptions);
    for(const feature of models){
      if([cylindricalTopBossShape,openBossSlotShape].includes(feature.parameters?.shape?.value)&&checksById.has(feature.id))
        throw Error('MODEL_CHECK_LOBED_TOP_REQUIRES_DERIVED_PASSPORT_CHECKS');
    }
    if(lobedTop)requireSingleBody=true;
    relief=undersideReliefPassport(models,allowAssumptions);
    for(const feature of models){
      if(feature.parameters?.shape?.value===undersideReliefShape&&checksById.has(feature.id))
        throw Error('MODEL_CHECK_UNDERSIDE_RELIEF_REQUIRES_DERIVED_PASSPORT_CHECKS');
    }
    if(relief)requireSingleBody=true;
    const mounting=mountingBorePassport(models,allowAssumptions);
    mountingEntries=mountingEntryChamfers(models,mounting,allowAssumptions);
    for(const feature of models){
      if(feature.parameters?.shape?.value===mountingEntryShape&&checksById.has(feature.id))
        throw Error('MODEL_CHECK_MOUNTING_CHAMFER_REQUIRES_DERIVED_PASSPORT_CHECKS');
      if(feature.parameters?.shape?.value===mountingBoreShape&&checksById.has(feature.id))
        throw Error('MODEL_CHECK_MOUNTING_BORE_REQUIRES_DERIVED_PASSPORT_CHECKS');
    }
    if(mounting){
      requireSingleBody=true;
      for(const {feature_id,checks} of mountingBoreChecks(mounting))checksById.set(feature_id,checks);
    }
    requirements=Array.from(byFeature,([feature_id,requirement_ids])=>({feature_id,requirement_ids}));
  } else {
    requirements=validateValue(modelVerificationTool.required_features,required_features);
  }
  const ids=new Set(requirements.map(row=>row.feature_id));
  if (ids.size!==requirements.length||[...checksById.keys()].some(id=>!ids.has(id))) throw Error('MODEL_CHECK_FEATURE_ID_MISMATCH');

  const context=async()=>{
    const result=await readContext();
    if (result.status!=='succeeded'||result.document?.document_id!==document_id||result.document.revision!==expected_revision)
      throw Error('MODEL_CHECK_DOCUMENT_OR_REVISION_MISMATCH');
    return result;
  };
  const snapshot=await context();
  const allChecks=[...checksById.values()].flat();
  if (allChecks.filter(row=>row.kind==='bounds').length>1) throw Error('MODEL_BOUNDS_CAN_ONLY_VERIFY_ONE_FEATURE');
  const derivedFaceChecks=Boolean(radial||directed.length||entryChamfers.length||lobedTop);
  const target=(relief||derivedFaceChecks||allChecks.some(row=>row.kind!=='bounds'))&&(snapshot.operations??[]).filter(row=>row.top_level);
  if (target&&(target.length!==1||target[0].ref?.document_id!==document_id||target[0].ref.revision!==expected_revision))
    throw Error('MODEL_CHECK_REQUIRES_ONE_CURRENT_RESULT_OPERATION');
  const measured=await measure();
  if (measured.status!=='succeeded'||!measured.measurement) throw Error('MODEL_CHECK_MEASUREMENT_UNAVAILABLE');
  if(measured.context?.document&&(measured.context.document.document_id!==document_id||
     measured.context.document.revision!==expected_revision))
    throw Error('MODEL_CHECK_DOCUMENT_OR_REVISION_MISMATCH');
  if(measured.measurement.valid===false&&measured.measurement.geometry_diagnostics?.some(item=>item?.state===13803))
    throw Error('CAD_GEOMETRY_UNAVAILABLE: T-FLEX diagnostic 13803');
  let faces=[];
  if (target&&(derivedFaceChecks||allChecks.some(row=>!['bounds','thread_z'].includes(row.kind)))) {
    const result=await listFaces(target[0].ref,derivedFaceChecks||allChecks.some(({kind,expected})=>
      isBoreCheck(kind)||['bore_count','countersink_z','cylindrical_wall_line'].includes(kind)||(kind==='face'&&expected.cylinder_axis!==undefined)),
      Boolean(lobedTop?.slot)||allChecks.some(row=>row.kind==='rectangular_channel'||
        (row.kind==='face'&&row.expected.void_axis!==undefined)));
    if (result.status!=='succeeded'||!Array.isArray(result.faces)) throw Error('MODEL_CHECK_FACES_UNAVAILABLE');
    faces=result.faces;
  }
  const checkSamples=async(samples,error)=>{
    const ref=target[0].ref;
    const result=await sampleMaterial(ref,samples.map(row=>row.point_mm));
    if(result?.status!=='succeeded'||!['document_id','revision','kind','id','body_index'].every(key=>
       result.target_ref?.[key]===ref[key])||!Array.isArray(result.samples)||result.samples.length!==samples.length||
       samples.some((row,i)=>!same(result.samples[i]?.point_mm,row.point_mm,1e-8)))throw Error(error);
    return {status:samples.every((row,i)=>row.enclosure===result.samples[i].enclosure)?'matched':'missing',samples:result.samples};
  };
  const boundedReliefEvidence=oneSidedRelief
    ?await checkSamples(oneSidedHexReliefMaterial(oneSidedRelief),'MODEL_CHECK_ONE_SIDED_RELIEF_EVIDENCE_UNAVAILABLE')
    :null;
  const lobedTopChecks=new Map(lobedTop?
    lobedTopFaceChecks(lobedTop,faces,target[0].ref).map(row=>[row.feature_id,row.checks]):[]);
  if(lobedTop){
    const {boss,slot,upperBore}=lobedTop;
    const samples=lobedTopBossMaterial(boss,slot,upperBore);
    const material=samples?.length?
      await checkSamples(samples,'MODEL_CHECK_LOBED_BOSS_EVIDENCE_UNAVAILABLE'):{status:'missing'};
    lobedTopChecks.get(boss.feature_id).push({kind:'passport_lobed_boss_material',...material});
  }
  if(lobedTop?.slot){
    const samples=lobedTopSlotMaterial(lobedTop.boss,lobedTop.slot,lobedTop.upperBore);
    const material=samples?.length?
      await checkSamples(samples,'MODEL_CHECK_LOBED_SLOT_EVIDENCE_UNAVAILABLE'):{status:'missing'};
    const checks=lobedTopChecks.get(lobedTop.slot.feature_id)??[];
    checks.push({kind:'passport_lobed_slot_material',...material});
    lobedTopChecks.set(lobedTop.slot.feature_id,checks);
  }
  let reliefCheck;
  if(relief){
    reliefCheck={kind:'passport_underside_relief_bounds',status:undersideReliefFits(relief,measured.measurement)?'matched':'missing'};
    if(reliefCheck.status==='matched'){
      reliefCheck={kind:'passport_underside_relief_material',...await checkSamples(undersideReliefMaterial(relief,true),
        'MODEL_CHECK_UNDERSIDE_RELIEF_EVIDENCE_UNAVAILABLE')};
    }
  }
  const directedChecks=new Map();
  for(const spec of directed){
    const ref=directedBoreWall(spec,faces);
    const checks=[{kind:'passport_directed_bore',status:ref?'matched':'missing',...(ref&&{ref})}];
    if(ref)checks.push({kind:'passport_directed_bore_material',...await checkSamples(directedBoreMaterial(spec,true),
      'MODEL_CHECK_DIRECTED_BORE_EVIDENCE_UNAVAILABLE')});
    directedChecks.set(spec.feature_id,checks);
  }
  const relievedEntries=new Map();
  if(reliefCheck?.status==='matched')for(const spec of opposed){
    const alternate=opposedEntryWithRelief(spec,relief);
    if(!alternate)continue;
    const native=alternate.faces.map(row=>compare(row,measured.measurement,faces,[],target[0].ref));
    const material={kind:'passport_opposed_entry_shoulder',...await checkSamples(alternate.samples,
      'MODEL_CHECK_OPPOSED_ENTRY_EVIDENCE_UNAVAILABLE')};
    relievedEntries.set(spec.feature_id,[...native,material]);
  }
  let threads=[];
  if(allChecks.some(row=>row.kind==='thread_z')){
    const result=await listThreads();
    if(result.status!=='succeeded'||result.document_id!==document_id||result.revision!==expected_revision||
       !Array.isArray(result.threads))throw Error('MODEL_CHECK_THREAD_INSPECTION_UNAVAILABLE');
    threads=result.threads;
  }
  await context();
  if (drawing_id!==undefined&&(await readPassport(drawing_id)).revision!==passport_revision)
    throw Error('MODEL_CHECK_PASSPORT_REVISION_CHANGED');
  const mountingEntryChecks=new Map();
  const entryBoundsByHole=new Map();
  if(mountingEntries.length){
    const ref=target[0].ref;
    const cones=faces.filter(face=>face.surface_type==='ConeSurface'&&face.ref?.kind==='face'&&
      face.ref.document_id===ref.document_id&&face.ref.revision===ref.revision&&face.ref.id===ref.id&&
      (face.ref.body_index??0)===(ref.body_index??0));
    for(const entry of mountingEntries){
      const proof=compare(entry.check,measured.measurement,cones,threads,ref);
      mountingEntryChecks.set(entry.feature_id,proof);
      if(proof.status!=='matched')continue;
      const bounds=entryBoundsByHole.get(entry.hole.feature_id)??[entry.hole.lo,entry.hole.hi];
      bounds[entry.side==='low'?0:1]=entry.check.expected.z_span_mm[entry.side==='low'?1:0];
      entryBoundsByHole.set(entry.hole.feature_id,bounds);
    }
    for(const entry of mountingEntries){
      const result=mountingEntryChecks.get(entry.feature_id);
      if(result.status!=='matched')continue;
      const wall=checksById.get(entry.hole.feature_id)?.[0];
      if(wall?.kind!=='bore_z'||compare({...wall,expected:{...wall.expected,
        z_span_mm:entryBoundsByHole.get(entry.hole.feature_id)}},measured.measurement,faces,threads,ref).status!=='matched'){
        mountingEntryChecks.set(entry.feature_id,{kind:'countersink_z',status:'missing',reason:'mounting_wall_unconfirmed'});
      }
    }
  }
  const features_result=requirements.map(row=>{
    const bounds=entryBoundsByHole.get(row.feature_id);
    const checks=(checksById.get(row.feature_id)??[]).map(spec=>compare(bounds&&spec.kind==='bore_z'?
      {...spec,expected:{...spec.expected,z_span_mm:bounds}}:spec,measured.measurement,faces,threads,target?.[0]?.ref));
    if(mountingEntryChecks.has(row.feature_id))checks.push(mountingEntryChecks.get(row.feature_id));
    if(lobedTopChecks.has(row.feature_id))checks.push(...lobedTopChecks.get(row.feature_id));
    if(relief?.feature_id===row.feature_id)checks.push(reliefCheck);
    if(boundedReliefEvidence&&row.feature_id==='underside_relief')
      checks.push(oneSidedReliefSurface(oneSidedRelief,faces),
        {kind:'passport_relief_open_and_closed_ends',...boundedReliefEvidence});
    if(directedChecks.has(row.feature_id))checks.push(...directedChecks.get(row.feature_id));
    if(relievedEntries.has(row.feature_id))checks.splice(0,2,...relievedEntries.get(row.feature_id));
    if(radial?.feature_id===row.feature_id){
      checks.push(...checkRadialBoreFaces(radial,faces).map(({axis,side,matched,ref})=>({
        kind:'passport_radial_bore',axis,side,status:matched?'matched':'missing',...(matched&&{ref}),
      })));
    }
    const chamfer=entryChamfers.find(spec=>spec.feature_id===row.feature_id);
    if(chamfer){
      const ref=boreEntryFace(chamfer,faces,target[0].ref);
      checks.push({kind:'passport_entry_chamfer',side:chamfer.side,status:ref?'matched':'missing',...(ref&&{ref})});
    }
    if(wholeAxial?.feature_id===row.feature_id&&measured.measurement.volume_applicable!==false){
      const expected=wholeAxial.plan.expected_volume_mm3;
      checks.push({kind:'volume',status:near(measured.measurement.volume_mm3,expected,.003)?'matched':'missing',
        expected_mm3:expected,actual_mm3:measured.measurement.volume_mm3});
    }
    if(drawing_id!==undefined&&row.feature_id==='base'&&expectedSupportVolume!==undefined&&
        measured.measurement.volume_applicable!==false){
      const actual=measured.measurement.volume_mm3;
      checks.push({kind:'volume',status:near(actual,expectedSupportVolume,.1)?'matched':'missing',
        expected_mm3:expectedSupportVolume,actual_mm3:actual});
    }
    return {...row,checks,status:!checks.length?'unverified':checks.every(item=>item.status==='matched')?'checks_passed':'mismatch'};
  });
  markReusedEvidence(features_result);
  return {status:'succeeded',document_id,revision:expected_revision,
    ...(drawing_id!==undefined&&{drawing_id,passport_revision}),
    geometry_valid:measured.measurement.valid===true,body_count:measured.measurement.body_count,
    features:features_result,all_checks_passed:measured.measurement.valid===true&&
      (!requireSingleBody||measured.measurement.body_count===1)&&features_result.every(row=>row.status==='checks_passed'),
    scope:'Проверены только перечисленные признаки. Габариты модели не подтверждают внутренние элементы.'};
}
