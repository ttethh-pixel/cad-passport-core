import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {effectiveReadings} from '../reading-source.mjs';
import {clip} from './regions.mjs';

export function bindingContextKey(record,anchor){
 const {passport,features}=record.body;
 const {construction,coordinate_system,size_mm,frames}=passport.engineering??{};
 const inputs=new Set(features.flatMap(f=>Object.values(f.parameters).flatMap(p=>p.candidate_ids??[])));
 const readings=effectiveReadings(record).filter(c=>inputs.has(c.id));
 const views=passport.views.map(({id,kind,reviewed,box})=>[id,kind,reviewed,box]);
 const bindings=features.map(f=>[f.id,f.view_ids,Object.entries(f.parameters).map(([key,p])=>
  [key,p.status,p.value,p.unit,p.candidate_ids,p.source_ref,p.source_box])]);
 return createHash('sha256').update(JSON.stringify([
  record.drawing_id,record.source.sha256,...anchor,views,
  bindings,construction,coordinate_system,size_mm,frames,readings,record.body.ignored_ids?.filter(id=>inputs.has(id)),
 ])).digest('hex');
}

function linkEvidenceKey(record,map,observation){
 const zone=map.zones.find(z=>z.id===observation.zone);
 return bindingContextKey(record,[observation.id,observation.kind,observation.box,observation.center,observation.radius,
  zone?.view_id,zone?.status,zone?.raw_box,zone?.inspection?.source_sha256]);
}

export function inventoryRepairIsCurrent(record,map,observation){
 const repairs=map.feature_repairs;
 if(!repairs?.length)return true;
 const link=repairs.findLast(row=>row.observation_id===observation.id);
 return !link||link.feature_id===observation.feature_id&&link.evidence_key===linkEvidenceKey(record,map,observation);
}

export async function repairInventoryCircle(store,record,a,base,src,check){
 const fail=status=>({...base,status,fragments:[]});
 if(a.drawing_id!==record.drawing_id||a.source_sha256!==record.source.sha256||a.revision!==record.revision)
  return fail('INVENTORY_CONTEXT_STALE');
 const session=record.ocr.managed_reading,map=session.coverage;
 if(!map?.complete||map.sha256!==record.source.sha256)return fail('INVENTORY_COVERAGE_REQUIRED');
 const observation=map.evidence.find(e=>e.id===a.evidence_id);
 if(!observation||observation.kind!=='circle_candidate')return fail('INVENTORY_REPAIR_UNSUPPORTED');
 const known=record.body.features.find(f=>f.id===observation.feature_id);
 if(observation.status==='linked'&&known){
  const prior=map.feature_repairs?.findLast(row=>row.observation_id===observation.id);
  if(!prior)return fail('INVENTORY_LINK_EXISTS');
  return inventoryRepairIsCurrent(record,map,observation)?
   {...fail('INVENTORY_LINK_REPAIRED'),feature_id:known.id,cached:true}:fail('INVENTORY_PROOF_CHANGED');
 }
 if(!((observation.status==='linked'&&observation.feature_id)||observation.proposed_feature_id))
  return fail('INVENTORY_PRIOR_LINK_REQUIRED');
 const {proofs,bindings}=await check();
 const proof=proofs.plate,cut=record.body.passport.engineering?.construction?.[1];
 if(bindings.length||!proof?.leader||!proof.stock_projection||!proof.bore_projection||
    !cut||cut.type!=='hole'||cut.through!==true||cut.axis!=='Z')
  return fail('INVENTORY_PROOF_REQUIRED');
 const zone=map.zones.find(z=>z.id===observation.zone);
 const view=record.body.passport.views.find(v=>v.id===proof.view_id&&v.reviewed);
 const feature=record.body.features.find(f=>f.id===cut.feature_id&&f.view_ids?.includes(proof.view_id));
 if(!view||!feature||zone?.status!=='read'||zone.view_id!==view.id||
    zone.inspection?.source_sha256!==record.source.sha256||!isDeepStrictEqual(zone.raw_box,view.box))
  return fail('INVENTORY_VIEW_MISMATCH');
 const {center,radius}=proof.circle_px,[x,y]=center;
 if(!isDeepStrictEqual(center,observation.center)||radius!==observation.radius||
    !isDeepStrictEqual(observation.box,clip(x-radius,y-radius,x+radius+1,y+radius+1,src)))
  return fail('INVENTORY_GEOMETRY_MISMATCH');
 const repair={observation_id:observation.id,feature_id:feature.id,source_sha256:record.source.sha256,
  view_id:view.id,checked_revision:record.revision,before:structuredClone(observation),
  evidence_key:linkEvidenceKey(record,map,observation),circle:{center,radius},
  source_ref:proof.callout_ref,leader:proof.leader,coordinates:proof.coordinates.map(p=>p.supports)};
 const updated={...map,feature_repairs:[...(map.feature_repairs??[]),repair],evidence:map.evidence.map(e=>
  e===observation?{...e,status:'linked',feature_id:feature.id}:e)};
 try{
  const saved=await store.addModelReadings(record.drawing_id,record.revision,[],{readingSession:{...session,coverage:updated}});
  return {...fail('INVENTORY_LINK_REPAIRED'),revision:saved.revision,evidence_id:observation.id,feature_id:feature.id,cached:false,repair};
 }catch(error){
  if(error.code==='PASSPORT_REVISION_MISMATCH'||/^Passport revision changed/i.test(error.message))return fail('INVENTORY_CONTEXT_STALE');
  throw error;
 }
}
