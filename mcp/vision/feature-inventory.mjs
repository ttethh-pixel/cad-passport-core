import {provedGraphicsExclusions} from './evidence-identity.mjs';

export const inventoryStatuses=['linked','unsupported','unresolved','excluded'];
export const inventoryLimits={entries:64,claims:32,reason:300,refs:12};

function applyRows(collection,rows,validate,apply,result){
 if(rows===undefined)return;
 const code=collection==='entries'?'INVALID_FEATURE_REPORT':'INVALID_CLAIM';
 if(!Array.isArray(rows)||rows.length>inventoryLimits[collection]){
  result.errors.push({code,collection,field:collection,max:inventoryLimits[collection]});
  return;
 }
 const counts=new Map();
 for(const row of rows)counts.set(row?.id,(counts.get(row?.id)??0)+1);
 for(const [index,row] of rows.entries()){
  const id=typeof row?.id==='string'?row.id:undefined;
  const error=!id?.trim()?{field:'id',reason:'ID_REQUIRED'}:
   counts.get(id)>1?{field:'id',reason:'DUPLICATE_ID'}:validate(row);
  if(error){result.errors.push({code,collection,index,id,...error});continue;}
  apply(row);
  result[collection].push(id);
 }
}

export function applyInventory(r,map,{entries,claims}){
 const result={entries:[],claims:[],pending_links:[],errors:[]};
 const evidence=new Map(map.evidence.map(row=>[row.id,row]));
 const features=new Set(r.body.features.map(feature=>feature.id));
 const exclusions=Array.isArray(entries)&&entries.some(row=>row?.status==='excluded')?provedGraphicsExclusions(r,map):new Set();
 applyRows('entries',entries,row=>{
  if(!evidence.has(row.id))return {field:'id',reason:'UNKNOWN_EVIDENCE'};
  if(!inventoryStatuses.includes(row.status))return {field:'status',reason:'UNSUPPORTED_STATUS',allowed:inventoryStatuses};
  if(row.status==='excluded'&&!exclusions.has(row.id))return {field:'status',reason:'EXCLUSION_PROOF_REQUIRED',
   allowed:inventoryStatuses.filter(status=>status!=='excluded')};
  if(typeof row.reason!=='string'||!row.reason.trim()||row.reason.length>inventoryLimits.reason)
   return {field:'reason',reason:'EXPLANATION_REQUIRED',max:inventoryLimits.reason};
  if((row.status==='linked'||row.feature_id!==undefined)&&
     (typeof row.feature_id!=='string'||!row.feature_id.trim()))return {field:'feature_id',reason:'FEATURE_ID_REQUIRED'};
 },row=>{
  const e=evidence.get(row.id);
  if(row.status==='linked'&&!features.has(row.feature_id)){
   Object.assign(e,{status:'unresolved',reason:row.reason,proposed_feature_id:row.feature_id});
   delete e.feature_id;
   result.pending_links.push({id:row.id,feature_id:row.feature_id});
   return;
  }
  Object.assign(e,{status:row.status,reason:row.reason,feature_id:row.feature_id});
  delete e.proposed_feature_id;
 },result);
 applyRows('claims',claims,row=>{
  if(!Array.isArray(row.refs)||row.refs.length>inventoryLimits.refs||row.refs.some(ref=>typeof ref!=='string'||!ref.trim()))
   return {field:'refs',reason:'INVALID_SOURCE_REFS',max:inventoryLimits.refs};
  if(!Number.isFinite(row.value))return {field:'value',reason:'FINITE_VALUE_REQUIRED'};
  if(typeof row.kind!=='string'||!row.kind.trim())return {field:'kind',reason:'KIND_REQUIRED'};
  for(const field of ['origin','formula']){
   if(row[field]!==undefined&&typeof row[field]!=='string')return {field,reason:'TEXT_REQUIRED'};
  }
 },({id,refs,value,kind,formula,origin})=>{
  const claim={id,refs,value,kind,formula,origin};
  const index=map.claims.findIndex(row=>row.id===id);
  if(index<0)map.claims.push(claim);else map.claims[index]=claim;
 },result);
 return result;
}
