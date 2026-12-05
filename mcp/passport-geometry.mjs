export const mm = (feature, key, allowAssumptions) => {
  const p=feature.parameters?.[key];
  if(p?.unit!=='mm' || !Number.isFinite(p.value))return undefined;
  if(p.status==='confirmed'&&(p.source_box||p.candidate_ids?.length))return p.value;
  if((p.status==='derived'||p.status==='assumed'&&allowAssumptions)&&p.note?.trim())return p.value;
};
export const near=(a,b)=>Math.abs(a-b)<1e-6;

export function observed(f,key,value){
  const p=f.parameters?.[key];
  return p?.value===value&&p.status==='confirmed'&&(p.source_box||p.candidate_ids?.length);
}

export function exactKeys(feature,keys){
  const supplied=Object.keys(feature.parameters||{});
  return supplied.length===keys.length&&supplied.every(key=>keys.includes(key))&&
    (feature.required||[]).every(key=>keys.includes(key));
}
