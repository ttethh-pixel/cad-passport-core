const fields=['body_count','size_mm','min_mm','max_mm','volume_mm3','area_mm2','mass_kg'];
const shape=value=>Array.isArray(value)&&value.length===3&&value.every(Number.isFinite);
const scalar=value=>Number.isFinite(value);
const available=(field,value)=>field.endsWith('_mm')?shape(value):scalar(value);

function snapshot(source){
  if(!source)return null;
  const quantities=Object.fromEntries(fields.filter(key=>available(key,source[key])).map(key=>[key,source[key]]));
  if(!Object.keys(quantities).length)return null;
  return {valid:source.valid===true,...quantities};
}

export function operationMeasurement(receipt){
  const model=receipt.measurements?.model;
  if(!model||!['succeeded','verification_failed'].includes(receipt.status))return;
  if(receipt.measurements?.result?.after?.result_kind==='document'&&
     ['create_document','open_document','save_document','save_document_copy','close_document'].includes(receipt.id))return;
  const before=snapshot(model.before),after=snapshot(model.after);
  if(!before&&!after)return;
  const delta={};
  if(before?.valid&&after?.valid){
    for(const key of ['body_count','size_mm','volume_mm3','area_mm2','mass_kg']){
      if(!available(key,before[key])||!available(key,after[key]))continue;
      delta[key]=key==='size_mm'?after[key].map((value,i)=>value-before[key][i]):after[key]-before[key];
    }
  }
  const checks=Array.isArray(receipt.checks)?receipt.checks.filter(check=>typeof check?.passed==='boolean'):[];
  return {source:'native_operation_receipt',scope:'model',before,after,delta,
    unavailable_after:fields.filter(key=>after?.[key]===undefined),
    status:checks.some(check=>!check.passed)?'mismatch':
      after?.valid&&after.body_count>0?'measured':'no_valid_solid_measurement',checks};
}
