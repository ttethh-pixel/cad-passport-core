import {validateValue} from './catalog.mjs';

const number={type:'number'};
const text={type:'string',minLength:1};
const tuple=(items,size)=>({type:'array',items,minItems:size,maxItems:size});
const list=(items,maxItems)=>({type:'array',items,minItems:1,maxItems});
const object=(properties,required)=>({type:'object',additionalProperties:false,properties,required});
const xyz=tuple(number,3);
const tolerance={type:'number',exclusiveMinimum:0,maximum:.1};
const boundsFields={min_mm:xyz,max_mm:xyz,tolerance_mm:tolerance};
const boundsRequired=['min_mm','max_mm'];
const checkTypes={
  bounds:object(boundsFields,boundsRequired),
  face:object({...boundsFields,surface_type:text,void_side:{type:'integer',enum:[-1,1]},void_axis:{type:'integer',enum:[0,1,2]}},
    [...boundsRequired,'surface_type']),
  bore_z:object({
    center_xy_mm:tuple(number,2),diameter_mm:{type:'number',exclusiveMinimum:0},z_span_mm:tuple(number,2),tolerance_mm:tolerance,
    void_below:{type:'boolean'},void_above:{type:'boolean'},
  },['center_xy_mm','diameter_mm','z_span_mm','void_below','void_above']),
};
const check=object({kind:{type:'string',enum:Object.keys(checkTypes)},expected:{type:'object',additionalProperties:false,properties:{}}},
  ['kind','expected']);

export const modelVerificationTool={
  document_id:text,expected_revision:{type:'integer',minimum:0},
  drawing_id:text,passport_revision:{type:'integer',minimum:2},
  required_features:list(object({feature_id:text,source:text},['feature_id','source']),100),
  features:{...list(object({feature_id:text,checks:list({...check,
    properties:{...check.properties,expected:{anyOf:Object.values(checkTypes)}}},8)},['feature_id','checks']),100),minItems:0},
};
const own=(value,key)=>Object.hasOwn(value,key);
const validNumbers=(value,length)=>Array.isArray(value)&&value.length===length&&value.every(Number.isFinite);
const near=(actual,expected,tolerance)=>Number.isFinite(actual)&&Math.abs(actual-expected)<=tolerance;
const same=(actual,expected,tolerance)=>validNumbers(actual,expected.length)&&expected.every((n,i)=>near(actual[i],n,tolerance));

function parseChecks(features) {
  if (!Array.isArray(features)||features.length>100) throw Error('Expected up to 100 feature entries');
  const result=new Map();
  for (const feature of features) {
    if (!feature||typeof feature.feature_id!=='string'||!feature.feature_id.trim()||result.has(feature.feature_id)||
      Object.keys(feature).some(key=>!['feature_id','checks'].includes(key))||
      !Array.isArray(feature.checks)||!feature.checks.length||feature.checks.length>8)
      throw Error('Each feature needs a unique feature_id and 1–8 checks.');
    result.set(feature.feature_id,feature.checks.map(raw=>{
      if (!raw||Object.keys(raw).length!==2||!own(checkTypes,raw.kind)||!own(raw,'expected'))
        throw Error('Unknown feature check');
      const expected=validateValue(checkTypes[raw.kind],raw.expected);
      if (expected.min_mm?.some((n,i)=>n>expected.max_mm[i])||
          expected.z_span_mm&&expected.z_span_mm[0]>=expected.z_span_mm[1])
        throw Error('Check bounds must be ordered');
      if (own(expected,'void_side')!==own(expected,'void_axis'))
        throw Error('Planar void evidence requires both void_axis and void_side');
      return {kind:raw.kind,expected};
    }));
  }
  return result;
}

function compare({kind,expected},measurement,faces) {
  const tolerance=expected.tolerance_mm??.01;
  const bounds=row=>row.bounds_valid!==false&&same(row.min_mm,expected.min_mm,tolerance)&&same(row.max_mm,expected.max_mm,tolerance);
  if (kind==='bounds') return {kind,status:measurement.valid&&bounds(measurement)?'matched':'missing'};
  const matches=faces.filter(row=>{
    if (kind==='face') return row.surface_type===expected.surface_type&&bounds(row)&&
      (expected.void_axis===undefined||(row.planar_void_axis===expected.void_axis&&row.planar_void_side===expected.void_side));
    return validNumbers(row.cylinder_axis,3)&&Math.abs(row.cylinder_axis[2])>.999999&&
      validNumbers(row.cylinder_axis_origin_mm,3)&&same(row.cylinder_axis_origin_mm.slice(0,2),expected.center_xy_mm,tolerance)&&
      near(row.cylinder_diameter_mm,expected.diameter_mm,tolerance)&&same(row.bore_axial_span_mm,expected.z_span_mm,tolerance)&&
      row.bore_axis_void_below===expected.void_below&&row.bore_axis_void_above===expected.void_above;
  });
  return {kind,status:matches.length===1?'matched':matches.length?'ambiguous':'missing',
    match_count:matches.length,...(matches.length===1&&{ref:matches[0].ref})};
}

function requireBoreExpectationsFromPassport(feature,checks) {
  const params=feature.parameters??{};
  const isBore=params.mode?.value==='through'||params.mode?.value==='blind';
  if (!isBore||params.axis?.value!=='Z') return;
  const verified=checks?.filter(row=>row.kind==='bore_z')??[];
  if (checks?.length&&!verified.length) throw Error('MODEL_CHECK_BORE_REQUIRES_AXIS_EVIDENCE: '+feature.id);
  const dim=key=>params[key]?.unit==='mm'&&Number.isFinite(params[key].value)?params[key].value:undefined;
  const diameter=dim('diameter'),depth=dim('depth');
  const worldCoordinates=params.coordinate_basis?.value==='world_xy';
  const x=worldCoordinates?dim('x'):undefined,y=worldCoordinates?dim('y'):undefined;
  for (const {expected:e} of verified) {
    const exact=(value,specified)=>specified===undefined||near(value,specified,1e-6);
    const through=e.void_below&&e.void_above;
    const blind=e.void_below!==e.void_above;
    if (!exact(e.diameter_mm,diameter)||!exact(e.center_xy_mm[0],x)||!exact(e.center_xy_mm[1],y)||
        !exact(e.z_span_mm[1]-e.z_span_mm[0],depth)||
        (params.mode.value==='through'?!through:!blind))
      throw Error('MODEL_CHECK_EXPECTATION_CONFLICTS_WITH_PASSPORT: '+feature.id);
  }
}

export async function verifyModelFeatures(args,{readContext,measure,listFaces,readPassport}) {
  const {document_id,expected_revision,drawing_id,passport_revision,required_features,features}=args;
  validateValue(object({document_id:text,expected_revision:{type:'integer',minimum:0}},['document_id','expected_revision']),
    {document_id,expected_revision});
  const checksById=parseChecks(features);
  let requirements;
  if (drawing_id!==undefined||passport_revision!==undefined) {
    if (required_features!==undefined||typeof drawing_id!=='string'||!Number.isInteger(passport_revision)||passport_revision<2)
      throw Error('Provide a saved drawing passport ID and revision, or text requirements.');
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
    for (const feature of record.body.features) requireBoreExpectationsFromPassport(feature,checksById.get(feature.id));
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
  const target=allChecks.some(row=>row.kind!=='bounds')&&(snapshot.operations??[]).filter(row=>row.top_level);
  if (target&&(target.length!==1||target[0].ref?.document_id!==document_id||target[0].ref.revision!==expected_revision))
    throw Error('MODEL_CHECK_REQUIRES_ONE_CURRENT_RESULT_OPERATION');
  const measured=await measure();
  if (measured.status!=='succeeded'||!measured.measurement) throw Error('MODEL_CHECK_MEASUREMENT_UNAVAILABLE');
  let faces=[];
  if (target) {
    const result=await listFaces(target[0].ref,allChecks.some(row=>row.kind==='bore_z'),
      allChecks.some(row=>row.kind==='face'&&row.expected.void_axis!==undefined));
    if (result.status!=='succeeded'||!Array.isArray(result.faces)) throw Error('MODEL_CHECK_FACES_UNAVAILABLE');
    faces=result.faces;
  }
  await context();
  if (drawing_id!==undefined&&(await readPassport(drawing_id)).revision!==passport_revision)
    throw Error('MODEL_CHECK_PASSPORT_REVISION_CHANGED');
  const features_result=requirements.map(row=>{
    const checks=(checksById.get(row.feature_id)??[]).map(spec=>compare(spec,measured.measurement,faces));
    return {...row,checks,status:!checks.length?'unverified':checks.every(item=>item.status==='matched')?'checks_passed':'mismatch'};
  });
  return {status:'succeeded',document_id,revision:expected_revision,
    ...(drawing_id!==undefined&&{drawing_id,passport_revision}),
    geometry_valid:measured.measurement.valid===true,body_count:measured.measurement.body_count,
    features:features_result,all_checks_passed:measured.measurement.valid===true&&features_result.every(row=>row.status==='checks_passed'),
    scope:'Проверены только перечисленные признаки. Габариты модели не подтверждают внутренние элементы.'};
}
