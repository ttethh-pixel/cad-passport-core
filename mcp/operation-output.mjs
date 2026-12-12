const text={type:'string'};
const number={type:'number'};
const revision={type:'integer',minimum:0};
const vector={type:'array',items:number,minItems:3,maxItems:3};
const object=properties=>({type:'object',properties});
const resultBounds=object({min_mm:vector,max_mm:vector,size_mm:vector});
const boundedKinds=new Set(['solid','preserve_selected','profile']);
const measuredPaths=Object.keys(resultBounds.properties)
  .map(name=>'/measurements/result/after/'+name);
const variableFacts=object({name:text,id:text,value_mm:number});
const blockFacts=object({
  operation_id:text,dimensions_mm:vector,center_mm:vector,
  parameters:object({X:variableFacts,Y:variableFacts,Z:variableFacts}),
  bounds_mm:{type:'array',items:number,minItems:6,maxItems:6},
  volume_mm3:number,projection_ids:{type:'array',items:text},annotation_bindings:revision,verified_bore_count:revision,
});
export const parametricBlockEvidenceSchema=object({
  verified:{type:'boolean'},axis:{type:'string',enum:['X','Y','Z']},before:blockFacts,after:blockFacts,
});
const referenceKind=kind=>({profile:'profile',node:'node',plane:'plane',lcs:'lcs',curve:'path'}[kind]||'operation');

export function operationOutputSchema(kind){
  const properties={
    status:text,operation_id:text,
    context:object({document:object({document_id:text,revision})}),
  };
  if(kind && kind!=='document'){
    properties.created_ref=object({document_id:text,revision,
      kind:{type:'string',enum:[referenceKind(kind)]},id:revision});
  }
  if(boundedKinds.has(kind))
    properties.measurements=object({result:object({after:resultBounds})});
  return object(properties);
}

export function stepOutputBinding(kind,path='/created_ref'){
  if(path==='/created_ref' && operationOutputSchema(kind).properties.created_ref)
    return {kind:'reference',refKind:referenceKind(kind)};
  const match=measuredPaths.find(base=>path===base||['/0','/1','/2'].some(index=>path===base+index));
  if(boundedKinds.has(kind) && match)
    return {kind:'measured',field:match.split('/').at(-1),index:path===match?null:Number(path.at(-1))};
  throw Error('BUILD_PLAN_OUTPUT_PATH_UNAVAILABLE: '+path);
}

export function readStepMeasurement(binding,measurement,key,path){
  const value=measurement?.[binding.field];
  if(!value)throw Error('BUILD_PLAN_STEP_MEASUREMENT_UNCONFIRMED: '+key+path);
  return binding.index===null?[...value]:value[binding.index];
}

export function measuredStepOutput(receipt,document){
  const after=receipt.measurements?.result?.after;
  const ref=receipt.created_ref;
  const measuredRef=after?.ref;
  if(receipt.result_evidence?.verified!==true||after?.bounds_valid!==true||
     !ref||!measuredRef||!['id','kind','document_id','revision'].every(key=>ref[key]===measuredRef[key])||
     ref.document_id!==document.document_id||ref.revision!==document.revision) return null;
  const outputs={};
  for(const field of Object.keys(resultBounds.properties)){
    const value=after[field];
    if(Array.isArray(value)&&value.length===3&&value.every(Number.isFinite))outputs[field]=[...value];
  }
  return outputs;
}
