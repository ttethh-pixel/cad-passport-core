export const measuredParameter = (feature,key,unit,allowAssumptions) => {
  const p=feature.parameters?.[key];
  if(p?.unit!==unit || !Number.isFinite(p.value))return undefined;
  if(p.status==='confirmed'&&(p.source_box||p.candidate_ids?.length))return p.value;
  if((p.status==='derived'||p.status==='assumed'&&allowAssumptions)&&p.note?.trim())return p.value;
};
export const mm=(feature,key,allowAssumptions)=>measuredParameter(feature,key,'mm',allowAssumptions);
export const near=(a,b)=>Math.abs(a-b)<1e-6;

export function observed(f,key,value){
  const p=f.parameters?.[key];
  return p?.value===value&&p.status==='confirmed'&&(p.source_box||p.candidate_ids?.length);
}

export function declaredCadBasis(feature,basis){
  const parameter=feature.parameters?.coordinate_basis;
  return observed(feature,'coordinate_basis',basis)||
    parameter?.value===basis&&parameter.status==='derived'&&Boolean(parameter.note?.trim());
}

export function rectangularStockGeometry(base,allowAssumptions){
  const extents=['length','width','thickness'];
  const origin=['x_min','y_min','z_min'];
  if (!base || !exactKeys(base,['shape','coordinate_basis',...extents,...origin]) ||
      !observed(base,'shape','rectangle') || !declaredCadBasis(base,'world_xyz')) return null;
  const min_mm=origin.map(key=>mm(base,key,allowAssumptions));
  const size_mm=extents.map(key=>mm(base,key,allowAssumptions));
  if (!min_mm.every(Number.isFinite) || !size_mm.every(value=>value>=2&&value<=1000)) return null;
  return {min_mm,size_mm};
}

export function exactKeys(feature,keys){
  const supplied=Object.keys(feature.parameters||{});
  return supplied.length===keys.length&&supplied.every(key=>keys.includes(key))&&
    (feature.required||[]).every(key=>keys.includes(key));
}
