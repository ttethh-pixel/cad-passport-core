import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {effectiveReadings} from '../reading-source.mjs';
import {clip} from './regions.mjs';
import {measureProjection} from './projection.mjs';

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

function withSupportingViews(record,featureId,viewIds){
 const features=record.body.features.map(f=>f.id===featureId?
  {...f,view_ids:[...new Set([...f.view_ids,...viewIds])]}:f);
 return {...record,body:{...record.body,features}};
}

export function inventoryProjectionRecord(record,pair){
 const map=record.ocr?.managed_reading?.coverage;
 if(!map?.feature_repairs?.length||!pair?.first||!pair.second)return record;
 for(const link of map.feature_repairs){
  if(link.link_kind!=='primary'||map.feature_repairs.findLast(row=>row.observation_id===link.observation_id)!==link)continue;
  const certified=link.projections?.filter(item=>item.pair.feature_id===pair.feature_id)??[];
  if(!certified.length)continue;
  const observation=map.evidence.find(e=>e.id===link.observation_id);
  if(observation?.status!=='linked'||!inventoryRepairIsCurrent(record,map,observation))continue;
  if(!certified.some(item=>isDeepStrictEqual(item.pair,pair)))throw Error('UNPROVED_PROJECTION_PAIR');
  return withSupportingViews(record,pair.feature_id,[pair.first.view_id,pair.second.view_id]);
 }
 return record;
}

export function certifiedInventoryPairs(record){
 const map=record.ocr?.managed_reading?.coverage;
 if(!map||map.sha256!==record.source?.sha256)return [];
 return (map.feature_repairs??[]).flatMap(link=>{
  const observation=map.evidence.find(e=>e.id===link.observation_id);
  if(link.link_kind!=='primary'||observation?.status!=='linked'||!inventoryRepairIsCurrent(record,map,observation)||
     map.feature_repairs.findLast(row=>row.observation_id===link.observation_id)!==link)return [];
  return (link.projections??[]).flatMap(({pair})=>{
   try{return measureProjection(inventoryProjectionRecord(record,pair),pair).status==='consistent_candidate'?[pair]:[];}
   catch{return [];}
  });
 });
}

function projectedCirclePairs(proof,stockId,holeId){
 const stock={...proof.stock_projection.pair,feature_id:stockId};
 const {first,second}=stock;
 const [cx,cy]=proof.circle_px.center,r=proof.circle_px.radius;
 const [left,right]=proof.bore_projection.wall_x_px;
 const [top,bottom]=proof.bore_projection.front_y_px,frontY=(top+bottom)/2;
 const side=(frame,y,x1,x2)=>({...frame,origin:[x1,y],target:[x2,y]});
 return [
  {kind:'stock_span',pair:stock},
  {kind:'hole_span',pair:{feature_id:holeId,axis:'X',first:side(first,cy,cx-r,cx+r),second:side(second,frontY,left,right)}},
  {kind:'hole_from_left_datum',pair:{feature_id:holeId,axis:'X',first:side(first,cy,first.origin[0],cx),
   second:side(second,frontY,second.origin[0],(left+right)/2)}},
 ];
}

export async function repairInventoryCircle(store,record,a,base,src,check){
 const fail=status=>({...base,status,fragments:[]});
 if(a.drawing_id!==record.drawing_id||a.source_sha256!==record.source.sha256||a.revision!==record.revision)
  return fail('INVENTORY_CONTEXT_STALE');
 const primary=a.action==='bind_inventory';
 const status=primary?'INVENTORY_LINK_BOUND':'INVENTORY_LINK_REPAIRED';
 const session=record.ocr.managed_reading,map=session.coverage;
 if(!map?.complete||map.sha256!==record.source.sha256)return fail('INVENTORY_COVERAGE_REQUIRED');
 const observation=map.evidence.find(e=>e.id===a.evidence_id);
 if(!observation||observation.kind!=='circle_candidate')return fail('INVENTORY_REPAIR_UNSUPPORTED');
 const known=record.body.features.find(f=>f.id===observation.feature_id);
 if(observation.status==='linked'&&known){
  const prior=map.feature_repairs?.findLast(row=>row.observation_id===observation.id);
  if(!prior||primary!==(prior.link_kind==='primary'))return fail('INVENTORY_LINK_EXISTS');
  if(primary&&a.feature_id!==known.id)return fail('INVENTORY_FEATURE_MISMATCH');
  return inventoryRepairIsCurrent(record,map,observation)?
   {...fail(status),feature_id:known.id,cached:true,repair:prior}:fail('INVENTORY_PROOF_CHANGED');
 }
 const priorRef=observation.feature_id||observation.proposed_feature_id;
 if(primary?(observation.status!=='unresolved'||observation.feature_id):!priorRef||observation.status!=='linked'&&!observation.proposed_feature_id)
  return fail(primary?'INVENTORY_INITIAL_LINK_REQUIRED':'INVENTORY_PRIOR_LINK_REQUIRED');
 const {proofs,bindings}=await check();
 const proof=proofs.plate,construction=record.body.passport.engineering?.construction;
 const [stock,cut]=Array.isArray(construction)?construction:[];
 if(primary&&(!a.feature_id||a.feature_id!==cut?.feature_id))return fail('INVENTORY_FEATURE_MISMATCH');
 if(primary&&observation.proposed_feature_id!==cut?.feature_id&&record.body.features.some(f=>f.id===observation.proposed_feature_id))
  return fail('INVENTORY_FEATURE_MISMATCH');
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
 let projections;
 if(primary){
  const second=record.body.passport.views.find(v=>v.id===proof.bore_projection.view_id&&v.reviewed&&v.kind==='view');
  const reviewed=map.zones.some(z=>z.view_id===second?.id&&z.status==='read'&&
   z.inspection?.source_sha256===record.source.sha256&&isDeepStrictEqual(z.raw_box,second?.box));
  if(!proofs.plate_basis_verified||!second||second.id===view.id||!reviewed)return fail('INVENTORY_PROJECTION_REQUIRED');
  const projected=withSupportingViews(record,feature.id,[second.id]);
  projections=projectedCirclePairs(proof,stock.feature_id,feature.id);
  try{
   for(const item of projections){
    item.check=measureProjection(projected,item.pair);
    if(item.check.status!=='consistent_candidate')return fail('INVENTORY_PROJECTION_CONFLICT');
   }
  }catch{return fail('INVENTORY_PROJECTION_CONFLICT');}
 }
 const repair={observation_id:observation.id,feature_id:feature.id,source_sha256:record.source.sha256,
  view_id:view.id,checked_revision:record.revision,before:structuredClone(observation),
  evidence_key:linkEvidenceKey(record,map,observation),circle:{center,radius},
  source_ref:proof.callout_ref,leader:proof.leader,coordinates:proof.coordinates.map(p=>p.supports),
  ...(primary&&{link_kind:'primary',basis:proof.basis,coordinate_mm:proof.coordinates.map(p=>p.value_mm),
   diameter_mm:proof.diameter_mm,projections})};
 const updated={...map,feature_repairs:[...(map.feature_repairs??[]),repair],evidence:map.evidence.map(e=>{
  if(e!==observation)return e;
  const {proposed_feature_id,...current}=e;
  return {...current,status:'linked',feature_id:feature.id};
 })};
 try{
  const readingSession={...session,coverage:updated};
  const saved=await store.addModelReadings(record.drawing_id,record.revision,[],{readingSession});
  return {...fail(status),revision:saved.revision,evidence_id:observation.id,feature_id:feature.id,cached:false,repair};
 }catch(error){
  if(error.code==='PASSPORT_REVISION_MISMATCH'||/^Passport revision changed/i.test(error.message))return fail('INVENTORY_CONTEXT_STALE');
  throw error;
 }
}
