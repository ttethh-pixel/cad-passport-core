import {isDeepStrictEqual} from 'node:util';
import {holeDatum144} from './hole-datum144.mjs';
import {dimensionGraph} from './graph.mjs';
import {ringArrayProof144} from './ring-array-proof144.mjs';
import {sleeveStations144,steppedSleeve144} from './stepped-sleeve144.mjs';
import {threadedPlateGeometry} from './thread-geometry.mjs';

const explanations={
 AMBIGUOUS_SOURCE:'Для параметра передано несколько исходных надписей.',
 AMBIGUOUS_FIELD:'В надписи несколько подходящих полей и выбрать одно нельзя.',
 MISSING_SOURCE:'В ревизии нет ID исходной надписи.',
 SOURCE_VALUE_UNIT_OR_FIELD:'Номинал, единица или поле расходятся с каталогом.',
 SUPPORT_NOT_ESTABLISHED:'Однозначная геометрическая опора по сохранённому листу не подтверждена.',
 OUTER_SUPPORT_MISMATCH:'Ссылка не ведёт к двум крайним опорам нужного габарита.',
 BORE_RIM_MISMATCH:'Выноска не подтверждает диаметр нужного отверстия.',
 CENTRE_AXIS_OR_DATUM_MISMATCH:'Ссылка или формула не соответствует оси отверстия и базе отсчёта.',
 PATTERN_AXIS_MISMATCH:'Центр массива не совпадает с подтверждённой осью.',
 RING_OR_PATTERN_SUPPORT_MISMATCH:'Выноска относится к другой окружности, массиву или торцу.',
 AXIAL_STATION_SUPPORT_MISMATCH:'Размер относится к другому поясу, каналу или продольной опоре.'
};
const close=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<1e-6;
const unitOf=unit=>({'мм':'mm','count':'pcs','шт':'pcs','1':'pcs'})[unit]??unit;

function sourceField(key){
 if(/(?:^|\.)count(?:_|$)/.test(key))return 'count';
 if(/(?:^|\.)pcd(?:_|$)/.test(key))return 'pcd';
 // Older compact passports did not store the field. A depth may also be read
 // from a standalone linear dimension, which has the ordinary value field.
 if(/(?:^|\.)depth(?:_|$)/.test(key))return null;
 return 'value';
}

function centredDatum(ir,stock,view,coordinates){
 const {origin,axes}=ir.coordinate_system??{};
 const namedCentre=/^(?:центр (?:прямоугольной )?заготовки|cent(?:er|re) of (?:the )?(?:rectangular )?stock)$/iu;
 if(typeof origin!=='string'||!namedCentre.test(origin.trim())||
    stock.center!==undefined&&!isDeepStrictEqual(stock.center,[0,0,0])||typeof axes!=='string')return false;
 const directions=axes.split(',').map(s=>s.trim());
 if(directions.length!==3||!/^X=(?:вправо|right)(?: на основном виде| in (?:the )?main view)?$/iu.test(directions[0])||
    !/^Y=(?:вверх|up)(?: на основном виде| in (?:the )?main view)?$/iu.test(directions[1])||
    !/^Z=(?:вдоль оси|по оси|along (?:the )?axis of) (?:цилиндрического отверстия|отверстия|(?:the )?(?:through )?hole)$/iu.test(directions[2]))return false;
 if(ir.frames!==undefined&&!Array.isArray(ir.frames))return false;
 const frames=(ir.frames??[]).filter(f=>f?.view_id===view);
 if(frames.length>1)return false;
 const [frame]=frames;
 if(!frame)return true;
 const centre=coordinates.map(({axis,supports})=>{
  const i=axis==='x'?0:1;
  return (supports.overall[0][i]+supports.overall[1][i])/2;
 });
 return isDeepStrictEqual(frame.axes,['X','Y'])&&(frame.origin_px===undefined||
  Array.isArray(frame.origin_px)&&frame.origin_px.length===2&&frame.origin_px.every((v,i)=>Math.abs(v-centre[i])<=5));
}

export function dimensionBindingEvidence(record,analysis,geometry,marks,src){
 const ir=record.body.passport.engineering,proofs={};
 const locationIds=new Set(record.audit.issues.filter(i=>i.code==='DIM_ROLE_NOT_SIZE'&&i.role==='location').map(i=>i.candidate_id));
 const [stock,cut]=Array.isArray(ir?.construction)?ir.construction:[];
 const locationGraph=stock?.type==='block'&&['hole','thread_hole'].includes(cut?.type)&&cut.axis==='Z'&&cut.through===true&&
  ir.construction.length===2&&locationIds.size&&analysis.edges.length+locationIds.size<=500
  ?dimensionGraph(record,src,geometry,{includeLocations:true,locationIds}):undefined;
 return {proofs,bindings:ir?verifyDimensionBindings(record,analysis,geometry,marks,src,proofs,undefined,locationGraph):[]};
}

export function verifyDimensionBindings(record,graph,geometry,marks,src,proofs={},only,locationGraph){
 const {passport,features}=record.body,ir=passport.engineering;
 if(!record.ocr?.geometry_review||!ir)return [];
 const parameters=new Map(features.flatMap(f=>Object.entries(f.parameters).map(([key,p])=>[f.id+'.'+key,{p,f}])));
 const threadCut=Array.isArray(ir.construction)?ir.construction[1]:undefined;
 const savedThread=record.ocr.managed_reading?.thread_geometry_review;
 const threadProof=threadCut?.type==='thread_hole'&&savedThread?.source_sha256===record.source.sha256&&locationGraph&&
  threadedPlateGeometry(record,{...savedThread.original_draft,views:passport.views},geometry,locationGraph,src);
 const typedThread=threadProof?.kind==='thread_geometry_proved'?threadProof.thread:undefined;
 const errors=[];
 const issue=(parameter,reason,ids=[],expected=[])=>{
  const candidates=[...new Set([...ids,...expected.map(ref=>ref.split('.')[0])])].map(id=>{
   const mark=marks.find(m=>m.candidate_id===id),edge=graph.edges.find(e=>e.id===id);
   return {id,text:mark?.text,view_id:edge?.view_id,axis:edge?.line?.axis,anchors_px:edge?.line?.anchors};
  });
  const linked=parameters.get(parameter)?.f?.view_ids??[];
  const views=[...new Set([...linked,...candidates.map(c=>c.view_id).filter(Boolean)])];
  errors.push({code:'DIMENSION_BINDING',parameter,reason,views,candidates,expected_refs:expected,
   question:'Какой размер подтверждает '+parameter+' и где находятся его опоры? '+explanations[reason]});
 };
 const refs=new Map();
 for(const [key,{p,f}] of parameters){
  if(only&&key!==only)continue;
  const ids=p.candidate_ids??[];
  if(ids.length!==1){
   if(ids.length>1)issue(key,'AMBIGUOUS_SOURCE',ids);
   else if(p.source_ref!==undefined)issue(key,'MISSING_SOURCE');
   continue;
  }
  if(p.status!=='confirmed')continue;
  if(key===threadCut?.feature_id+'.designation'&&threadCut?.type==='thread_hole'){
   if(!typedThread||p.unit!=='designation'||p.value!==typedThread.raw||p.source_ref!==typedThread.source_ref||
      !isDeepStrictEqual(p.source_box,typedThread.box)||!isDeepStrictEqual(f.thread,threadCut.thread))
    issue(key,'SOURCE_VALUE_UNIT_OR_FIELD',ids);
   continue;
  }
  const field=sourceField(key);
  const options=marks.filter(m=>m.candidate_id===ids[0]&&unitOf(p.unit)===m.unit&&close(p.value,m.value)&&
   (field===null?['value','depth'].includes(m.field):field===m.field)&&
   (p.source_ref===undefined||p.source_ref===m.ref));
  if(options.length===1)refs.set(key,options[0].ref);
  else if(p.source_ref!==undefined||options.length>1)issue(key,options.length?'AMBIGUOUS_FIELD':'SOURCE_VALUE_UNIT_OR_FIELD',ids);
 }
 const convert=value=>Array.isArray(value)?[value[0],...value.slice(1).map(convert)]:
  typeof value==='string'?refs.get(value)??null:value;
 const leaves=value=>Array.isArray(value)?value.slice(1).flatMap(leaves):typeof value==='string'?[value]:[];
 const uses=(value,ref)=>value===ref?1:value&&typeof value==='object'?
  Object.values(value).reduce((n,part)=>n+uses(part,ref),0):0;
 const names=(value,fallback)=>[...new Set(leaves(value))].join(', ')||fallback;
 function check(value,expected,fallback,reason){
  if(only&&!leaves(value).includes(only)&&fallback!==only)return;
  if(only)proofs.evaluated=true;
  const actual=convert(value);
  if(expected!==undefined&&isDeepStrictEqual(actual,expected))return;
  if(Array.isArray(value)&&Array.isArray(expected)&&value[0]===expected[0]&&value.length===expected.length){
   for(const [i,term] of value.slice(1).entries())check(term,expected[i+1],fallback,reason);
   return;
  }
  const keys=leaves(value);
  const ids=keys.flatMap(k=>parameters.get(k)?.p.candidate_ids??[]);
  issue(names(value,fallback),expected===undefined?'SUPPORT_NOT_ESTABLISHED':reason,ids,leaves(expected));
 }

 const ops=Array.isArray(ir.construction)?ir.construction:[];
 if(!ops.every(op=>op&&typeof op==='object'))return errors;
 const size=ir.size_mm;
 const [stock,cut]=ops;
 const views=passport.views;
 const envelope=Array.isArray(size)&&size.length===3&&size.every(n=>Number.isFinite(n)&&n>0);
 if(ops.length===2&&stock.type==='block'&&cut.type==='thread_hole'){
  const designation=parameters.get(cut.feature_id+'.designation')?.p;
  const fields=['type','side','nominal_diameter_mm','pitch_mm','fit','through','standard','source_ref'];
  const valid=typedThread&&cut.axis==='Z'&&cut.through===true&&designation?.status==='confirmed'&&
   designation.source_ref===typedThread.source_ref&&designation.value===typedThread.raw&&
   fields.every(k=>cut.thread?.[k]===typedThread[k])&&centredDatum(ir,stock,threadProof.view_id,threadProof.coordinates);
  for(const [i,axis] of ['X','Y','Z'].entries())check(stock.size?.[i],valid?threadProof.stock_refs[i]:undefined,stock.feature_id+'.size.'+axis,'OUTER_SUPPORT_MISMATCH');
  for(const [i,axis] of ['X','Y'].entries())check(cut.center?.[i],valid?threadProof.coordinates[i].expression:undefined,cut.feature_id+'.center.'+axis,'CENTRE_AXIS_OR_DATUM_MISMATCH');
  if(!valid)issue(cut.feature_id+'.designation','BORE_RIM_MISMATCH',designation?.candidate_ids??[]);
  if(valid&&!errors.length){
   proofs.thread=threadProof;
   proofs.plate_basis_verified=true;
   proofs.coordinate_locations=threadProof.coordinates.flatMap((c,i)=>{
    const k=leaves(cut.center[i]).find(key=>refs.get(key)===c.offset_ref);
    return k?[{parameter:k,candidate_id:c.offset_ref,view_id:threadProof.view_id,axis:c.axis.toUpperCase(),from:c.from,expression:c.expression}]:[];
   });
  }
 }
 if(ops.length===2&&stock.type==='block'&&cut.type==='hole'&&cut.axis==='Z'&&cut.through===true){
  const draft={size_mm:size,ops:[['block'],['hole']]};
  let proof=envelope&&holeDatum144(draft,graph,geometry,marks,views,src);
  const located=envelope&&locationGraph&&holeDatum144(draft,locationGraph,geometry,marks,views,src);
  // Position readings can establish the physical bore and outer supports
  // independently of whether the model has declared a usable coordinate frame.
  if(!proof&&located?.leader)proof=located;
  if(located?.leader&&centredDatum(ir,stock,located.view_id,located.coordinates)){
   const checked=located.coordinates.flatMap((axis,i)=>{
    const expression=cut.center?.[i];
    if(!isDeepStrictEqual(convert(expression),axis.expression))return [];
    const edge=locationGraph.edges.find(e=>e.id===axis.offset_ref);
    const key=leaves(expression).find(k=>refs.get(k)===axis.offset_ref);
    const owner=parameters.get(key)?.f;
    if(edge?.role!=='location'||edge.view_id!==located.view_id||!edge.line.arrow_evidence?.some(Boolean)||
       !owner?.view_ids.includes(located.view_id)||owner.id!==cut.feature_id||uses(ops,key)!==1)return [];
    return [{parameter:key,candidate_id:edge.id,view_id:located.view_id,axis:axis.axis.toUpperCase(),
     from:axis.from,supports:axis.supports,expression:axis.expression}];
   });
   if(checked.length){proof=located;proofs.coordinate_locations=checked;}
  }
  proofs.plate=proof;
  if(proof&&centredDatum(ir,stock,proof.view_id,proof.coordinates))proofs.plate_basis_verified=true;
  const [x,y]=proof?.coordinates??[];
  if(proof?.leader&&proof.stock_projection&&proof.bore_projection&&!proofs.plate_basis_verified&&
     (stock.center===undefined||isDeepStrictEqual(stock.center,[0,0,0]))&&(!ir.frames||Array.isArray(ir.frames)&&!ir.frames.length)&&
     stock.size?.length===3&&stock.size.every((value,i)=>convert(value)===[x.overall_ref,y.overall_ref,proof.stock_projection.thickness_ref][i])&&
     convert(cut.diameter)===proof.callout_ref&&cut.center?.length===2&&cut.center.every((value,i)=>isDeepStrictEqual(convert(value),[x,y][i].expression))){
   proofs.plate_datum_candidate={coordinate_system:{origin:'Центр прямоугольной заготовки',axes:'X=вправо, Y=вверх, Z=вдоль оси отверстия'},
    previous:ir.coordinate_system??null,view_id:proof.view_id,second_view_id:proof.stock_projection.pair.second.view_id,
    sources:[x.overall_ref,y.overall_ref,proof.stock_projection.thickness_ref,proof.callout_ref,x.offset_ref,y.offset_ref],
    coordinates:proof.coordinates,projection:proof.stock_projection.pair,bore_projection:proof.bore_projection};
  }
  for(const [i,axis] of ['X','Y','Z'].entries()){
   const expected=[x?.overall_ref,y?.overall_ref,proof?.stock_projection?.thickness_ref][i];
   check(stock.size?.[i],expected,stock.feature_id+'.size.'+axis,'OUTER_SUPPORT_MISMATCH');
  }
  check(cut.diameter,proof?.leader?proof.callout_ref:undefined,cut.feature_id+'.diameter','BORE_RIM_MISMATCH');
  for(const [i,axis] of ['X','Y'].entries()){
   const value=cut.center?.[i],fallback=cut.feature_id+'.center.'+axis;
   if(proof&&!proofs.plate_basis_verified&&(!only||leaves(value).includes(only)||fallback===only)){
    if(only)proofs.evaluated=true;
    issue(names(value,fallback),'CENTRE_AXIS_OR_DATUM_MISMATCH',leaves(value).flatMap(k=>parameters.get(k)?.p.candidate_ids??[]),leaves([x,y][i]?.expression));
   }else check(value,[x,y][i]?.expression,fallback,'CENTRE_AXIS_OR_DATUM_MISMATCH');
  }
 }
 if(ops.length===2&&stock.type==='ring'&&cut.type==='pattern'&&cut.axis==='Z'&&cut.through===true){
  const groups=new Set(marks.filter(mark=>mark.field==='count'&&mark.kind==='diameter').map(mark=>mark.candidate_id));
  const values=marks.filter(mark=>mark.field==='value'&&mark.kind==='diameter');
  const outer=values.filter(mark=>!mark.through&&!groups.has(mark.candidate_id));
  const bore=values.filter(mark=>mark.through&&!groups.has(mark.candidate_id));
  const pattern=values.filter(mark=>mark.through&&groups.has(mark.candidate_id));
  let proof;
  if(envelope&&outer.length===1&&bore.length===1&&pattern.length===1){
   const array=pattern[0].ref;
   const draft={ops:[['ring',outer[0].ref,bore[0].ref,size[2]],['pattern',array,0,0,array+'.count',array+'.pcd','Z']]};
   proof=ringArrayProof144(draft,geometry,marks,views,graph);
  }
  for(const [i,axis] of ['X','Y'].entries()){
   check(cut.center?.[i],proof?0:undefined,cut.feature_id+'.center.'+axis,'PATTERN_AXIS_MISMATCH');
  }
  for(const [op,key,ref] of [[stock,'diameter',proof?.outer_ref],[stock,'inner',proof?.bore_ref],
   [stock,'height',proof?.stock_projection?.thickness_ref],[cut,'diameter',proof?.holes_ref],
   [cut,'count',proof?.count_ref],[cut,'pcd',proof?.pcd_ref]]){
   check(op[key],ref,op.feature_id+'.'+key,'RING_OR_PATTERN_SUPPORT_MISMATCH');
  }
 }
 if(ops.length===1&&stock.type==='revolved'&&Array.isArray(stock.stations)&&stock.stations.length===4&&
    stock.stations.every(row=>Array.isArray(row)&&row.length===3)){
  const proof=envelope&&steppedSleeve144({ops:[['turn']],size_mm:size},geometry,graph,marks,views,src);
  const expected=proof?.axial_line.axis==='y'?sleeveStations144(proof):undefined;
  for(const [i,row] of stock.stations.entries()){
   for(const [j,value] of row.entries()){
    check(value,expected?.[i]?.[j],stock.feature_id+'.station.'+i+'.'+j,'AXIAL_STATION_SUPPORT_MISMATCH');
   }
  }
 }
 return errors;
}
