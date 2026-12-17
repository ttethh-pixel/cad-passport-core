import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';

const overlaps=([x,y,w,h],[u,v,a,b])=>x<u+a&&u<x+w&&y<v+b&&v<y+h;
export function numericGraphicsContext(record,map,label,readings,sourceRef,viewId){
 if(!map.complete||map.sha256!==record.source.sha256)return;
 const matches=readings.filter(c=>overlaps(c.box,label.box));
 const candidate=matches[0],source=readings.find(c=>c.id===sourceRef);
 if(matches.length!==1||!isDeepStrictEqual(candidate.box,label.box)||!['linear','diameter','radius','angle'].includes(candidate.kind)||
    !['size','location'].includes(candidate.role)||!source||source===candidate||!/[0-9]/.test(candidate.text)||
    record.body.ignored_ids?.some(id=>id===candidate.id||id===sourceRef)||
    record.body.features.some(f=>Object.values(f.parameters).some(p=>p.candidate_ids?.includes(candidate.id))))return;
 const view=record.body.passport.views.find(v=>v.id===viewId&&v.reviewed);
 const zone=map.zones.find(z=>z.view_id===viewId&&z.status==='read'&&z.inspection?.source_sha256===record.source.sha256);
 if(!view||!zone||!isDeepStrictEqual(zone.raw_box,view.box))return;
 const {construction,coordinate_system,size_mm,frames}=record.body.passport.engineering??{};
 const params=record.body.features.map(f=>[f.id,f.view_ids,Object.entries(f.parameters).map(([k,p])=>
  [k,p.value,p.unit,p.status,p.candidate_ids,p.source_ref,p.source_box])]);
 const used=new Set(record.body.features.flatMap(f=>Object.values(f.parameters).flatMap(p=>p.candidate_ids??[])));
 const key=createHash('sha256').update(JSON.stringify([record.drawing_id,record.source.sha256,label.id,label.box,
  candidate,source,viewId,view.box,construction,coordinate_system,size_mm,frames,params,
  readings.filter(c=>used.has(c.id)),record.body.ignored_ids?.filter(id=>used.has(id))])).digest('hex');
 return {key,candidate,source,view};
}

export function acceptedNumericGraphics(record,map,readings){
 const result=new Map();
 if(!map?.numeric_graphics_questions?.length)return result;
 for(const q of map.numeric_graphics_questions){
  const label=map.labels.find(l=>l.id===q.label_id);
  if(!label||q.decision?.choice!=='graphics'||q.decision.operator_confirmed!==true)continue;
  const context=numericGraphicsContext(record,map,label,readings,q.source_ref,q.view_id);
  if(context?.key===q.evidence_key)result.set(q.label_id,q);
 }
 return result;
}
