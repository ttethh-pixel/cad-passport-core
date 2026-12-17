import {isDeepStrictEqual} from 'node:util';
import {bindingContextKey} from './inventory-repair.mjs';
import {center,contains} from './regions.mjs';
import {numericGraphicsDispositions} from '../reading-source.mjs';

function claimKey(record,map,claim,label,viewId){
 const zone=map.zones.find(z=>z.view_id===viewId);
 return bindingContextKey(record,[claim,label,viewId,zone?.status,zone?.raw_box,zone?.inspection?.source_sha256]);
}

export function repairedClaim(record,map,claim,readings,marks){
 const repair=map.claim_repairs?.findLast(row=>row.claim_id===claim.id);
 if(!repair||repair.source_sha256!==record.source.sha256||map.sha256!==record.source.sha256||!map.complete)return;
 const label=readings.get(repair.label_id);
 const mark=marks.find(m=>m.ref===repair.source_ref);
 if(repair.graphics_question_id&&numericGraphicsDispositions(record,map).get(claim.refs[0])?.id!==repair.graphics_question_id)return;
 if(label?.status!=='accepted_reading'||label.readings.length!==1||label.readings[0].source!==mark?.candidate_id||
    !isDeepStrictEqual(mark,repair.mark)||repair.evidence_key!==claimKey(record,map,claim,label,repair.view_id))return;
 return {...claim,refs:[mark.ref],kind:mark.kind};
}

export function dimensionSource(ref,{proofs,bindings,analysis}){
 const p=proofs.plate;
 if(bindings.length||!p?.leader||!p.stock_projection||!p.bore_projection)return;
 if(ref===p.callout_ref)return {view_id:p.view_id,parameter:'diameter',supports:[p.leader.tip_px,p.leader.end_px]};
 if(ref===p.stock_projection.thickness_ref){
  const edge=analysis.edges.find(e=>e.id===ref);
  if(edge?.view_id===p.stock_projection.pair.second.view_id&&edge.line?.extensions.every(Boolean))
   return {view_id:edge.view_id,parameter:'thickness',supports:edge.line.anchors};
  return;
 }
 for(const axis of p.coordinates){
  if(ref===axis.overall_ref)return {view_id:p.view_id,parameter:'overall_'+axis.axis,supports:axis.supports.overall};
  if(ref===axis.offset_ref&&proofs.coordinate_locations?.some(row=>row.candidate_id===ref&&row.view_id===p.view_id))
   return {view_id:p.view_id,parameter:'location_'+axis.axis,supports:axis.supports.offset};
 }
}

export async function repairReadClaim(store,record,a,base,readings,marks,check){
 const fail=status=>({...base,status,fragments:[]});
 if(a.drawing_id!==record.drawing_id||a.source_sha256!==record.source.sha256||a.revision!==record.revision)
  return fail('CLAIM_CONTEXT_STALE');
 const session=record.ocr.managed_reading,map=session.coverage;
 if(!map?.complete||map.sha256!==record.source.sha256)return fail('CLAIM_COVERAGE_REQUIRED');
 const claim=map.claims.find(c=>c.id===a.claim_id);
 if(!claim||claim.origin!=='read'||claim.refs.length!==1)return fail('CLAIM_REPAIR_UNSUPPORTED');
 const labels=new Map(readings.map(l=>[l.id,l]));
 if(map.claim_repairs?.some(row=>row.claim_id===claim.id)){
  const resolved=repairedClaim(record,map,claim,labels,marks);
  return resolved?{...fail('CLAIM_LINK_REPAIRED'),source_ref:resolved.refs[0],cached:true}:fail('CLAIM_PROOF_CHANGED');
 }
 const graphics=numericGraphicsDispositions(record,map).get(claim.refs[0]);
 if(graphics&&(a.operator_confirmed!==true||a.label_id!==graphics.source_label_id||a.ref!==graphics.source_ref))
  return fail('CLAIM_SOURCE_CHANGE_REQUIRES_CONFIRMATION');
 const label=labels.get(graphics?.source_label_id??claim.refs[0]);
 if(!label||label.status!=='accepted_reading'||label.readings.length!==1)return fail('CLAIM_SOURCE_NOT_PRINTED');
 const [reading]=label.readings;
 const exact=marks.filter(m=>m.candidate_id===reading.source&&m.field==='value'&&m.unit==='mm'&&isDeepStrictEqual(m.box,label.box));
 if(exact.length!==1)return fail('CLAIM_SOURCE_NOT_PRINTED');
 const [mark]=exact;
 if(claim.value!==mark.value||claim.kind!=='scalar'&&claim.kind!==mark.kind)return fail('CLAIM_VALUE_OR_KIND_MISMATCH');
 const source=dimensionSource(mark.ref,await check());
 if(!source)return fail('CLAIM_SUPPORT_REQUIRED');
 const view=record.body.passport.views.find(v=>v.id===source.view_id&&v.reviewed);
 const zones=map.zones.filter(z=>z.view_id===source.view_id&&z.status==='read'&&z.inspection?.source_sha256===record.source.sha256);
 if(!view||zones.length!==1||!isDeepStrictEqual(zones[0].raw_box,view.box)||!contains(view.box,center(mark.box)))
  return fail('CLAIM_VIEW_MISMATCH');
 const repair=structuredClone({
  claim_id:claim.id,before:claim,label_id:label.id,source_ref:mark.ref,source_sha256:record.source.sha256,
  checked_revision:record.revision,mark,...source,evidence_key:claimKey(record,map,claim,label,source.view_id),
  ...(graphics&&{graphics_question_id:graphics.id,operator_confirmed:true}),
 });
 const coverage={...map,claim_repairs:[...(map.claim_repairs??[]),repair]};
 try{
  const saved=await store.addModelReadings(record.drawing_id,record.revision,[],{readingSession:{...session,coverage}});
  return {...fail('CLAIM_LINK_REPAIRED'),revision:saved.revision,source_ref:mark.ref,cached:false,repair};
 }catch(error){
  if(error.code==='PASSPORT_REVISION_MISMATCH'||/^Passport revision changed/i.test(error.message))return fail('CLAIM_CONTEXT_STALE');
  throw error;
 }
}
