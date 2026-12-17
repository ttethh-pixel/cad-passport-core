import {isDeepStrictEqual} from 'node:util';
import {calloutDispositions} from './callout-dispositions.mjs';
import {contains} from './regions.mjs';
import {effectiveReadings} from '../reading-source.mjs';

export function repeatedObservations(record,map){
 const zones=new Map(map.zones.map(zone=>[zone.id,zone]));
 const inspected=zone=>zone?.status==='read'&&zone.inspection?.source_sha256===record.source.sha256;
 if(map.sha256!==record.source.sha256)return [];
 return map.evidence.flatMap(row=>{
  const zone=zones.get(row.zone);
  if(row.kind!=='other'||zone?.kind!=='fallback'||!inspected(zone))return [];
  const [x,y,w,h]=row.box;
  const matches=map.evidence.filter(other=>{
   const view=zones.get(other.zone);
   return other.kind!=='other'&&inspected(view)&&view.kind!=='fallback'&&view.view_id&&view.raw_box&&
    contains(view.raw_box,[x,y])&&contains(view.raw_box,[x+w-1,y+h-1])&&isDeepStrictEqual(row.box,other.box);
  });
  return matches.length===1?[{id:row.id,duplicate_of:matches[0].id,box:row.box,view_id:zones.get(matches[0].zone).view_id,
   source_sha256:record.source.sha256}]:[];
 });
}

export function provedGraphicsExclusions(record,map){
 const arrows=[...calloutDispositions(record,map).values()];
 const annotations=exteriorDimensionAnnotations(record,map);
 return new Set(map.evidence.filter(row=>{
  if(!['other','circle_candidate'].includes(row.kind))return false;
  const zone=map.zones.find(zone=>zone.id===row.zone&&zone.status==='read'&&zone.view_id&&
   zone.inspection?.source_sha256===record.source.sha256);
  if(!zone)return false;
  if(arrows.some(arrow=>arrow.kind==='dimension_arrow'&&arrow.view_id===zone.view_id&&isDeepStrictEqual(row.box,arrow.box)))return true;
  if(row.kind!=='circle_candidate')return false;
  const [x,y,w,h]=row.box;
  return annotations.filter(note=>note.view_id===zone.view_id&&
   [[x,y],[x+w-1,y+h-1]].every(p=>contains(note.box,p)&&p[note.across]>note.min&&p[note.across]<note.max)).length===1;
 }).map(row=>row.id));
}

function exteriorDimensionAnnotations(record,map){
 const state=record.ocr?.managed_reading;
 if(map.sha256!==record.source.sha256)return [];
 const readings=effectiveReadings(record);
 return (state?.support_applications??[]).flatMap(proof=>{
  const [featureId,name]=proof.parameter?.split('.')??[];
  const feature=record.body.features.find(f=>f.id===featureId);
  const parameter=feature?.parameters[name];
  const reading=readings.find(r=>r.id===proof.ref&&r.role==='size'&&r.text===parameter?.note);
  const view=record.body.passport.views.find(v=>v.id===proof.view_id&&v.reviewed&&v.kind==='view');
  if(proof.source_sha256!==record.source.sha256||proof.kind!=='overall'||!view||!feature?.view_ids.includes(view.id)||
     parameter?.status!=='confirmed'||parameter.source_ref!==proof.ref||!reading||!isDeepStrictEqual(reading.box,parameter.source_box)||
     proof.outer_support?.contacts?.length!==2||proof.anchors_px?.length!==2)return [];
  const [[x,y],[u,v]]=proof.anchors_px;
  const across=y===v&&x!==u?1:x===u&&y!==v?0:-1;
  if(across<0)return [];
  const shaft=proof.anchors_px[0][across];
  const wall=proof.outer_support.contacts[0][across];
  if(wall!==proof.outer_support.contacts[1][across]||Math.abs(shaft-wall)<10)return [];
  return [{view_id:view.id,box:reading.box,across,min:Math.min(shaft,wall),max:Math.max(shaft,wall)}];
 });
}
