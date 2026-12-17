import {isDeepStrictEqual} from 'node:util';
import {effectiveReadings,numericGraphicsDispositions} from '../reading-source.mjs';
import {dimensionArrowEvidence} from './service-review144.mjs';

const overlaps=([x,y,w,h],[u,v,a,b])=>x<u+a&&u<x+w&&y<v+b&&v<y+h;
function unresolvedBox(box,readings){
 const nearby=readings.filter(c=>overlaps(c.box,box));
 return nearby.length===0||nearby.length===1&&isDeepStrictEqual(nearby[0].box,box)&&
  nearby[0].role==='note'&&nearby[0].text==='?';
}
function sourceView(record,reading,viewId){
 const view=record.body.passport.views.find(v=>v.id===viewId&&v.reviewed&&['view','section','detail'].includes(v.kind));
 if(!view||record.body.ignored_ids?.includes(reading.id))return;
 return record.body.features.some(f=>f.view_ids?.includes(view.id)&&Object.values(f.parameters).some(p=>
  p.status==='confirmed'&&p.candidate_ids?.length===1&&p.candidate_ids[0]===reading.id&&
  isDeepStrictEqual(p.source_box,reading.box)))?view:null;
}
export function calloutDispositions(record,map=record.ocr?.managed_reading?.coverage){
 const dispositions=numericGraphicsDispositions(record,map);
 if(!map?.graphics_dispositions?.length||map.sha256!==record.source.sha256)return dispositions;
 const readings=effectiveReadings(record);
 const labels=new Map(map.labels.map(l=>[l.id,l]));
 for(const d of map.graphics_dispositions){
  const label=labels.get(d.label_id),reading=readings.find(c=>c.id===d.source_ref);
  if(d.kind!=='dimension_arrow'||d.source_sha256!==record.source.sha256||!label||
     !isDeepStrictEqual(label.box,d.box)||!unresolvedBox(label.box,readings)||
     !reading||!isDeepStrictEqual(reading,d.source_reading))continue;
  const view=sourceView(record,reading,d.view_id);
  if(view&&isDeepStrictEqual(view.box,d.view_box))dispositions.set(d.label_id,d);
 }
 return dispositions;
}
export function detectArrowDispositions(record,map,src,graph,onlyLabel){
 const existing=calloutDispositions(record,map),readings=effectiveReadings(record);
 const edges=graph.edges.filter(edge=>{
  const reading=readings.find(c=>c.id===edge.id);
  return reading&&sourceView(record,reading,edge.view_id);
 });
 return map.labels.flatMap(label=>{
  if(onlyLabel!==undefined&&label.id!==onlyLabel||existing.has(label.id)||!unresolvedBox(label.box,readings))return [];
  const evidence=dimensionArrowEvidence(src,label.box,edges);
  if(!evidence)return [];
  const edge=edges.find(e=>e.id===evidence.source_ref),reading=readings.find(c=>c.id===edge.id);
  const view=sourceView(record,reading,edge.view_id);
  return [structuredClone({kind:'dimension_arrow',label_id:label.id,box:label.box,source_sha256:record.source.sha256,
   checked_revision:record.revision,source_ref:edge.id,source_reading:reading,view_id:view.id,view_box:view.box,
   tip_px:evidence.tip_px,base_px:evidence.base_px,supports_px:edge.line.anchors,extensions:edge.line.extensions})];
 });
}
