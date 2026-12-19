import {effectiveReadings,numericGraphicsDispositions} from '../reading-source.mjs';
import {PNG} from 'pngjs';
import {tiles} from '../vision-sweep.mjs';
import {dimensions} from './graphics.mjs';
import {coverage116} from './recheck116.mjs';
import {center,contains,clip,cropTransform,labelCrop,valid} from './regions.mjs';
import {parseMark,mapRows,compactReading,rotatedReadingFrame} from './batch.mjs';
import {captionsNearEndpoint} from './detail-target.mjs';
import {catalogue} from './shape.mjs';
import {readTypedObservation} from './passport-core/observations.mjs';
import {evidenceKey} from './human-review.mjs';
import {dimensionGraph} from './graph.mjs';
import {calloutDispositions,detectArrowDispositions} from './callout-dispositions.mjs';
import {inventoryRepairIsCurrent} from './inventory-repair.mjs';
import {rasterInventoryReceipt,currentRasterInventory} from './inventory-raster-review.mjs';
import {repairedClaim} from './claim-repair.mjs';
import {numericArrowProof,numericGraphicsQuestion,classifyNumericGraphics} from './numeric-graphics-review.mjs';
import {confirmedMetadata,confirmMetadata} from './sheet-metadata.mjs';
import {applyInventory,inventoryStatuses} from './feature-inventory.mjs';
import {provedGraphicsExclusions,repeatedObservations} from './evidence-identity.mjs';
import {coverageTicket,readingRequest} from './passport-next.mjs';
import {contourIssues} from './passport-core/geometry.mjs';

const zoneFeatureKinds=['cavity','section','profile','hole','other'];
export const zoneFeatureKindHint='Допустимые visible.kind: '+zoneFeatureKinds.join(', ')+'. Рамку листа и вспомогательную графику описывай в observation.';

const key=b=>b.join(',');
const inside=([x,y,w,h],b)=>contains(b,[x,y])&&contains(b,[x+w-1,y+h-1]);
function bounds(src,boxes,pad){
 return clip(Math.min(...boxes.map(b=>b[0]))-pad,Math.min(...boxes.map(b=>b[1]))-pad,
   Math.max(...boxes.map(b=>b[0]+b[2]))+pad,Math.max(...boxes.map(b=>b[1]+b[3]))+pad,src);
}
function window(src,box,maxSide=1600){
 const [x,y,width,height]=valid(box,src);
 const scale=Math.min(1,maxSide/Math.max(width,height));
 const w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale));
 const img=new PNG({width:w,height:h});
 if(scale===1)PNG.bitblt(src,img,x,y,w,h,0,0);
 else for(let j=0;j<h;j++)for(let i=0;i<w;i++){
  const from=4*((y+Math.floor(j*height/h))*src.width+x+Math.floor(i*width/w));
  src.data.copy(img.data,4*(j*w+i),from,from+4);
 }
 return {box,png:PNG.sync.write(img).toString('base64'),...cropTransform(box,0,scale),width:w,height:h,
   source_from_image:[[width/w,0,x],[0,height/h,y]]};
}
// In-box strokes are useful crop hints, never independent support evidence.
export function supportHint(box,option){
 const [x,y,w,h]=box;
 const points=option?.anchors;
 if(!points)return {};
 const internal=points.length===2&&points.every(([u,v])=>u>=x&&u<x+w&&v>=y&&v<y+h);
 if(internal)return {rejected_hint:{reason:'BOTH_ENDPOINTS_IN_LABEL',points,extensions:option.extensions}};
 return {anchors:points,extensions:option.extensions};
}
export function mapSheet(r,src,found,g){
 const plan=tiles(src);
 const views=[...r.body.passport.views.filter(v=>v.reviewed&&['view','section','detail'].includes(v.kind)),...g.views];
 const hints=coverage116({material:{views}},src);
 const zones=[],unique=new Set();
 function add(box,kind,view){
  if(unique.has(key(box)))return;
  unique.add(key(box));
  zones.push({id:'z'+(zones.length+1),box,kind,view_id:view?.id,raw_box:view?.box,labels:[],status:'pending'});
 }
 const margin=Math.max(28,Math.round(Math.min(src.width,src.height)*.055));
 for(const v of views)add(bounds(src,[v.box],margin),v.kind??v.kind_hint,v);
 const byId=new Map(g.segments.map(s=>[s.id,s]));
 const lines=dimensions(src,g,found);
 const labels=[];
 const seen=new Set();
 for(const [index,l] of found.entries()){
  if(seen.has(key(l.box)))continue;
  seen.add(key(l.box));
  const o=lines[index]?.options?.[0],endpoints=[...(o?.anchors??[])];
  for(const id of o?.extensions??[]){
   const line=byId.get(id);
   if(line)endpoints.push(line.a,line.b);
  }
  const near=bounds(src,[l.box],Math.max(24,Math.min(l.box[2],l.box[3])));
  for(const s of g.segments)if(s.axis==='oblique'&&(contains(near,s.a)||contains(near,s.b)))endpoints.push(s.a,s.b);
  const rims=g.circles.filter(c=>c.radius<margin*2&&endpoints.some(([x,y])=>
    Math.abs(Math.hypot(x-c.center[0],y-c.center[1])-c.radius)<14))
    .map(({center:[x,y],radius:t})=>[x-t,y-t,2*t,2*t]);
  const context=bounds(src,[l.box,...rims,...endpoints.map(([x,y])=>[x,y,1,1])],Math.max(margin,Math.min(160,Math.round(l.box[2]*.3))));
  labels.push({id:l.id,box:l.box,context,...supportHint(l.box,o)});
 }
 // Each uncovered pixel is in at least one original overlapping tile.
 for(const box of plan)if(!zones.some(z=>inside(box,z.box)))add(box,'fallback');
 for(const l of labels){
  let owner=zones.find(z=>inside(l.context,z.box))??zones.find(z=>inside(l.box,z.box));
  if(!owner){add(l.context,'callout');owner=zones.find(z=>inside(l.box,z.box))}
  owner.labels.push(l.id);l.zone=owner.id;
 }
 const evidence=[];
 for(const c of g.circles.filter(c=>c.support>=.8)){
  const zone=zones.find(z=>contains(z.box,c.center));
  if(!zone)continue;
  const [x,y]=c.center,t=c.radius;
  if(evidence.some(e=>Math.hypot(e.center[0]-x,e.center[1]-y)<3&&Math.abs(e.radius-t)<3))continue;
  evidence.push({id:'circle'+(evidence.length+1),zone:zone.id,center:c.center,radius:t,
   box:clip(x-t,y-t,x+t+1,y+t+1,src),kind:'circle_candidate',status:'unresolved'});
 }
 return {sha256:r.source.sha256,zones,labels,evidence,hints,claims:[],retries:[],complete:false};
}
export function statement(c){
 const raw=c.text,mark=parseMark(raw);
 const typed=readTypedObservation(raw),threadObservation=typed?.kind==='thread'?typed:undefined;
 const thread=raw.match(/(?:^|\s|[x×])([MМ]\s*\d+(?:[.,]\d+)?(?:[x×]\d+(?:[.,]\d+)?)?(?:-\w+)?)/iu);
 const standard=raw.match(/(?:ГОСТ|ISO|DIN|ASME)\s*[\w.:-]+/iu);
 return {role:c.role,source:c.id,box:c.box,raw,origin:'read',mark,thread:thread?.[1],standard:standard?.[0],
  ...(threadObservation&&{thread_observation:threadObservation}),through:mark?.through??threadObservation?.through??(/\bTHR(?:U|OUGH)\b|сквоз/iu.test(raw)||undefined),
  tolerance:raw.match(/±\s*\d+(?:[.,]\d+)?/u)?.[0],status:c.role==='note'&&raw!=='?'||c.role==='reference'?'not_dimension':
   (mark||threadObservation)&&['size','location'].includes(c.role)?'accepted_reading':'disputed'};
}
export function ledger(r,m){
 const byBox=new Map();
 for(const c of effectiveReadings(r)){
  const k=key(c.box);if(!byBox.has(k))byBox.set(k,[]);byBox.get(k).push(statement(c));
 }
 const dispositions=calloutDispositions(r,m),metadata=confirmedMetadata(r,m);
 return m.labels.map(l=>{
  const readings=byBox.get(key(l.box))??[];
  // Keep nearby continuation lines as evidence only. Never infer a binding from proximity.
  const [x,y,w,h]=l.box;
  const notes=readings[0]?.mark?.pitch_diameter_mm?r.ocr.candidates.filter(c=>c.role==='note'&&
   Math.abs(c.box[0]-x)<h&&c.box[1]>=y+h&&c.box[1]<=y+2.5*h&&c.box[2]<=w+h&&
   /^(?:EQUALLY SPACED|РАВНОМЕРНО)$/iu.test(c.text.trim())):[];
  const continuation=notes.map(c=>({source:c.id,raw:c.text,box:c.box,status:'candidate'}));
  const disposition=dispositions.get(l.id)??metadata.get(l.id);
  return {id:l.id,zone:l.zone,box:l.box,readings,...(continuation.length&&{continuation}),...(disposition&&{disposition}),
   status:disposition?'not_dimension':readings.length===1?readings[0].status:'disputed'};
 });
}
function groupedContourIssues(r,m,callouts,excluded){
 if(!m.complete||m.sha256!==r.source.sha256)return [];
 const ops=r.body.passport.engineering?.construction;
 if(!Array.isArray(ops))return [];
 const features=new Map(r.body.features.map(f=>[f.id,f]));
 const parameter=(op,key)=>typeof op[key]==='string'&&op[key].startsWith(op.feature_id+'.')?
  features.get(op.feature_id)?.parameters?.[op[key].slice(op.feature_id.length+1)]:undefined;
 const contourConflicts=m.evidence.flatMap(e=>{
  if(excluded.has(e.id)||e.status!=='linked'||e.kind!=='hole')return [];
  const op=ops.find(o=>o.feature_id===e.feature_id);
  return op&&['block','profile','pad','pocket','protrusion'].includes(op.type)?[{code:'CONTOUR_FEATURE_KIND_MISMATCH',id:e.id,feature_id:e.feature_id,zone:e.zone,box:e.box,observed_kind:e.kind,operation:op.type}]:[];
 });
 const groups=callouts.flatMap(l=>{
  const [t]=l.readings;
  if(l.status!=='accepted_reading'||t?.role!=='size'||t.mark?.kind!=='diameter'||!(t.mark.quantity>1))return [];
  const matches=ops.filter(o=>['hole','pattern'].includes(o.type)&&parameter(o,'diameter')?.source_ref===t.source&&parameter(o,'diameter').status==='confirmed'&&parameter(o,'diameter').value===t.mark.value_mm);
  return [{source:t.source,box:t.box,count:t.mark.quantity,feature_ids:matches.map(o=>o.feature_id),planned:matches.reduce((n,o)=>n+(o.type==='hole'?1:parameter(o,'count')?.status==='confirmed'&&parameter(o,'count').source_ref===t.source+'.count'?parameter(o,'count').value??0:0),0)}];
 });
 if(!groups.length)return contourConflicts;
 const observations=m.evidence.flatMap(e=>{
  if(excluded.has(e.id)||e.kind!=='circle_candidate'||e.status!=='linked'||!Array.isArray(e.center)||e.center.length!==2||!e.center.every(Number.isFinite)||!inventoryRepairIsCurrent(r,m,e))return [];
  const z=m.zones.find(z=>z.id===e.zone),view=r.body.passport.views.find(v=>v.id===z?.view_id&&v.reviewed&&v.kind==='view');
  if(!view||z.status!=='read'||z.inspection?.source_sha256!==r.source.sha256||!features.get(e.feature_id)?.view_ids?.includes(view.id)||!contains(view.box,e.center))return [];
  return [{id:e.id,feature_id:e.feature_id,view_id:view.id,center:e.center,radius:e.radius,box:e.box}];
 });
 return [...contourConflicts,...contourIssues({groups,observations})];
}
export function semantic(r,m=r.ocr?.managed_reading?.coverage){
 if(!m)return [];
 const issues=[],marks=catalogue(r);
 if(!m.complete||m.zones.some(z=>z.status==='pending'))issues.push({code:'ZONE_SWEEP_PENDING'});
 for(const z of m.zones)if(z.status==='unreadable'||z.status==='excluded'&&!z.reason?.trim())issues.push({code:'ZONE_UNRESOLVED',zone:z.id});
 const callouts=ledger(r,m);
 for(const [label_id,observations] of Object.entries(m.addressed_readbacks??{})){
  const observation=observations.at(-1);
  if(observation?.status==='READBACK_CONFLICT'&&observation.source_sha256===r.source.sha256&&
     callouts.some(l=>l.id===label_id&&key(l.box)===key(observation.box)&&
      l.readings.some(row=>row.source===observation.ref&&row.raw===observation.original)))
   issues.push({code:'READBACK_CONFLICT',id:label_id,ref:observation.ref,box:observation.box,view_id:observation.view_id});
 }
 for(const l of callouts){
  if(l.readings.some(t=>t.thread)){
   if(!r.body.features.some(f=>f.thread?.source_ref===l.readings[0].source))issues.push({code:'THREAD_SOURCE_UNBOUND',id:l.id,zone:l.zone});
  }
  else if(l.readings.some(t=>(['size','location'].includes(t.role)&&!t.mark)))
   issues.push({code:'UNSUPPORTED_CALLOUT',id:l.id,zone:l.zone});
  const [t]=l.readings;
  if(t?.mark?.pitch_diameter_mm){
   const bound=(op,key,suffix,value)=>{
    const f=r.body.features.find(x=>x.id===op.feature_id);
    const param=Object.entries(f?.parameters??{}).find(([k])=>op[key]===op.feature_id+'.'+k)?.[1];
    return param?.source_ref===t.source+suffix&&param.value===value;
   };
   if(!r.body.passport.engineering?.construction?.some(op=>op.type==='pattern'&&
     bound(op,'diameter','',t.mark.value_mm)&&bound(op,'count','.count',t.mark.quantity)&&
     bound(op,'pcd','.pcd',t.mark.pitch_diameter_mm)&&(!t.through||op.through===true)))
    issues.push({code:'INCOMPLETE_PATTERN_BINDING',id:l.id,source:t.source});
  }
  if(l.status==='disputed')issues.push({code:'UNRESOLVED_CALLOUT',id:l.id,zone:l.zone});
 }
 const duplicates=new Set(repeatedObservations(r,m).map(row=>row.id));
 const raster=currentRasterInventory(r);
 if(raster?.whole_sheet.uncovered)issues.push({code:'UNACCOUNTED_RASTER',count:raster.whole_sheet.uncovered,
  first_px:raster.whole_sheet.first_uncovered});
 const exclusions=m.evidence.some(row=>row.status==='excluded')?provedGraphicsExclusions(r,m):new Set();
 for(const e of m.evidence){
  if(duplicates.has(e.id)||e.status==='excluded'&&exclusions.has(e.id)||rasterInventoryReceipt(r,m,e))continue;
  const f=r.body.features.find(f=>f.id===e.feature_id);
  const current=inventoryRepairIsCurrent(r,m,e);
  if(e.status!=='linked'||!f||!current||!f.view_ids.some(id=>r.body.passport.views.some(v=>v.reviewed&&v.id===id&&contains(v.box,center(e.box)))))
   issues.push({code:'UNACCOUNTED_FEATURE',id:e.id,zone:e.zone,status:e.status,
    ...(e.status==='excluded'?{reason:'EXCLUSION_PROOF_REQUIRED'}:!current?{reason:'FEATURE_LINK_STALE'}:{})});
 }
 issues.push(...groupedContourIssues(r,m,callouts,new Set([...duplicates,...exclusions])));
 const metadata=confirmedMetadata(r,m);
 for(const id of new Set(m.metadata_dispositions?.map(note=>note.label_id)??[])){
  if(!metadata.has(id))issues.push({code:'METADATA_PROOF_CHANGED',id});
 }
 const units=[...new Set([...metadata.values()].filter(note=>note.kind==='sheet_unit').map(note=>note.unit))];
 if(units.length>1)issues.push({code:'SHEET_UNIT_CONFLICT',units});
 else if(units.length===1&&units[0]!=='mm')issues.push({code:'SHEET_UNIT_UNSUPPORTED',unit:units[0]});
 const numericGraphics=numericGraphicsDispositions(r,m);
 for(const q of m.numeric_graphics_questions??[]){
  const row=callouts.find(l=>l.id===q.label_id);
  if(!numericGraphics.has(q.label_id)&&row?.readings.some(reading=>reading.source===q.candidate_id)&&
     !issues.some(i=>i.code==='NUMERIC_GRAPHICS_CONFLICT'&&i.id===q.label_id))
   issues.push({code:'NUMERIC_GRAPHICS_CONFLICT',id:q.label_id,view_id:q.view_id});
 }
 const labels=new Map(callouts.map(l=>[l.id,l]));
 for(const original of m.claims){
  const repaired=repairedClaim(r,m,original,labels,marks);
  if(!repaired&&m.claim_repairs?.some(row=>row.claim_id===original.id)){
   issues.push({code:'UNPROVED_CLAIM',id:original.id,reason:'CLAIM_PROOF_CHANGED'});
   continue;
  }
  const claim=repaired??original;
  const inputs=claim.refs.map(ref=>marks.find(m=>m.ref===ref));
  if(!inputs.length||inputs.some(v=>!v)||claim.origin==='unknown')issues.push({code:'UNPROVED_CLAIM',id:claim.id});
  else if(claim.origin==='computed'){
   const [a,b]=inputs;
   if(inputs.length!==2||a.unit!==b.unit||a.ref===b.ref||!['sum','sub'].includes(claim.formula)||
    Math.abs((claim.formula==='sum'?a.value+b.value:a.value-b.value)-claim.value)>1e-6)
    issues.push({code:'INVALID_FORMULA',id:claim.id});
   // Arithmetic establishes only a scalar, never the existence of a geometric feature.
   if(claim.kind!=='scalar')issues.push({code:'UNPROVED_GEOMETRIC_MEANING',id:claim.id});
  }else if(claim.origin!=='read'||inputs.length!==1||inputs[0].value!==claim.value||inputs[0].kind!==claim.kind)
   issues.push({code:'READING_MISMATCH',id:claim.id});
 }
 return issues;
}
// Pilot only. The common frame is unscaled and the ordered detail images
// keep the original labels. frame and zone_detail remain single-target.
export function packetFrames(src,found,m,packet,enabled=process.env.TFLEX_SHARED_CONTEXT==='1'){
 const separate=()=>packet.flatMap(item=>contextual(src,found,m,item.id));
 if(!enabled||packet.length<2)return separate();
 const labels=packet.map(item=>m.labels.find(t=>t.id===item.id));
 if(labels.some(l=>!l))return separate();
 const contexts=labels.map(l=>l.context);
 const box=bounds(src,contexts,0);
 const area=b=>b[2]*b[3];
 if(Math.max(...box.slice(2))>1600||area(box)>.8*contexts.reduce((n,b)=>n+area(b),0))return separate();
 const rows=labels.map(({id,box:[x,y,w,h],context},i)=>({
  row:i+1,label_id:id,box_in_image:[x-box[0],y-box[1],w,h],source_context:context
 }));
 const overview={purpose:'shared_supports',rows,...window(src,box)};
 return [overview,...packet.flatMap((item,i)=>details(src,item,labels[i],m))];
}
function details(src,item,l,m){
 return Math.min(...l.box.slice(2))<42||m.retries.includes(l.id)
  ?[{...labelCrop(src,{...item,reading_box120:undefined}),purpose:'detail'}]:[];
}
export function contextual(src,found,m,id){
 const l=m.labels.find(t=>t.id===id),item=found.find(v=>v.id===id);
 if(!l||!item)return [];
 const images=[{label_id:id,purpose:'supports',...window(src,l.context)}];
 return [...images,...details(src,item,l,m)];
}
export function coverageFrame(src,zones){
 const pending=zones.filter(z=>z.status==='pending');
 if(!pending.length)return null;
 const selected=[pending[0]];
 let box=pending[0].box;
 for(const zone of pending.slice(1,32)){
  const union=bounds(src,[box,zone.box],0);
  if(Math.max(...union.slice(2))>1800||union[2]*union[3]>2_200_000)break;
  selected.push(zone);
  box=union;
 }
 return {selected,box};
}
function zoneReportError(r,m,src,zone,report,{inspect,early}){
 if(!zone)return {code:'ZONE_NOT_OFFERED',field:'zone_id'};
 if(!['read','unreadable','excluded'].includes(report.outcome))return {code:'ZONE_OUTCOME_INVALID',field:'outcome'};
 if(typeof report.observation!=='string'||!report.observation.trim())return {code:'ZONE_OBSERVATION_REQUIRED',field:'observation'};
 if(report.observation.length>600)return {code:'ZONE_OBSERVATION_TOO_LONG',field:'observation',length:report.observation.length,max:600};
 if(inspect&&!Array.isArray(report.visible))return {code:'ZONE_VISIBLE_REQUIRED',field:'visible'};
 const visible=report.visible??[];
 if(!Array.isArray(visible)||visible.length>32)return {code:'ZONE_VISIBLE_INVALID',field:'visible',max:32};
 const known=m.evidence.filter(e=>e.status!=='excluded'&&inside(e.box,zone.box));
 if(inspect&&report.outcome==='excluded'&&(early||visible.length||known.length||
    ledger(r,m).some(l=>inside(l.box,zone.box)&&l.status!=='not_dimension')))
  return {code:'ZONE_EXCLUSION_HAS_EVIDENCE',field:'outcome'};
 if(inspect&&report.outcome==='read'){
  if(report.empty===true&&(visible.length||known.length||
      ledger(r,m).some(l=>inside(l.box,zone.box)&&l.status==='accepted_reading')))
   return {code:'ZONE_EMPTY_CONFLICT',field:'empty',known_features:known.map(e=>e.id)};
  if(!visible.length&&report.empty!==true)return {code:'ZONE_VISIBLE_REQUIRED',field:'visible'};
 }
 const byBox=new Map();
 for(const [i,item] of visible.entries()){
  let box;
  try{box=valid(item?.box,src)}catch{return {code:'INVALID_FEATURE_REGION',field:'visible.box',item_index:i}};
  if(!inside(box,zone.box))return {code:'INVALID_FEATURE_REGION',field:'visible.box',item_index:i,box,zone_box:zone.box};
  if(!zoneFeatureKinds.includes(item.kind))
   return {code:'INVALID_FEATURE_KIND',field:'visible.kind',item_index:i,allowed:zoneFeatureKinds};
  const previous=byBox.get(key(box));
  if(previous&&previous!==item.kind)return {code:'ZONE_FEATURE_CONFLICT',field:'visible.kind',item_index:i,box};
  byBox.set(key(box),item.kind);
 }
}
export function applyZoneReports(r,m,src,reports,offered,options={}){
 const accepted=[],errors=[];
 if(!offered||!Array.isArray(reports)||!reports.length||reports.length>32)
  return {accepted,errors:[{code:'ZONE_REPORT_REQUIRED',field:'reports'}]};
 const allowed=new Set(offered.map(z=>z.id));
 const counts=new Map();
 for(const {zone_id} of reports.filter(Boolean))counts.set(zone_id,(counts.get(zone_id)??0)+1);
 for(const [index,report] of reports.entries()){
  const zone_id=report?.zone_id;
  const zone=allowed.has(zone_id)?m.zones.find(z=>z.id===zone_id&&z.status==='pending'):null;
  const error=(counts.get(zone_id)>1?{code:'ZONE_REPORT_CONFLICT',field:'zone_id'}:
   zoneReportError(r,m,src,zone,report,options));
  if(error){errors.push({zone_id,index,...error});continue}
  zone.status=report.outcome;
  zone.reason=report.observation.trim();
  if(options.inspect)zone.inspection={source_sha256:m.sha256,revision:r.revision,frame_box:options.inspectionBox??zone.box};
  for(const item of report.visible??[]){
   if(!m.evidence.some(e=>key(e.box)===key(item.box)&&e.kind===item.kind))
    m.evidence.push({zone:zone.id,id:'visible'+(m.evidence.length+1),box:item.box,kind:item.kind,status:'unresolved'});
  }
  accepted.push(zone.id);
 }
 m.complete=m.zones.every(z=>z.status!=='pending');
 return {accepted,errors};
}
export function earlyZoneFrame(src,m,packet){
 if(!m||!packet.length)return null;
 const offer=coverageFrame(src,m.zones);
 const labels=packet.map(item=>m.labels.find(l=>l.id===item.id));
 if(!offer||Math.max(...offer.box.slice(2))>1800||offer.box[2]*offer.box[3]>2_200_000||
    labels.some(l=>!l||!inside(l.context,offer.box)))return null;
 const rows=labels.map(({id,box:[x,y,w,h]},i)=>({
  row:i+1,label_id:id,box_in_image:[x-offer.box[0],y-offer.box[1],w,h]
 }));
 return {...offer,images:()=>[
  {purpose:'reading_and_zone_overview',rows,zones:offer.selected.map(z=>z.id),...window(src,offer.box,1800)},
  ...packet.flatMap((item,i)=>details(src,item,labels[i],m))
 ]};
}
export async function zones(store,r,a,base,src,found,g,supportReview){
 const session=r.ocr.managed_reading;
 const m=structuredClone(session.coverage??mapSheet(r,src,found,g));
 const fail=status=>({...base,status,fragments:[]});
 if(m.sha256!==r.source.sha256)return fail('COVERAGE_SOURCE_CHANGED');
 const ticket=coverageTicket(r);
 const frame=process.env.TFLEX_ZONE_BATCH!=='0'&&coverageFrame(src,m.zones);
 const writing=['zone_batch','zone_submit','zone_detail','zone_resolve','inventory','review_graphics','answer_graphics','confirm_metadata'].includes(a.action);
 const currentProgress=async()=>{
  const latest=await store.get(r.drawing_id);
  return zones(store,latest,{action:'coverage'},{...base,revision:latest.revision},src,found,g);
 };
 const staleProgress=async()=>{
  const latest=await currentProgress();
  return {...latest,status:'COVERAGE_STALE',next_status:latest.status,
   ...(a.action==='inventory'&&latest.status==='COVERAGE_RECORDED'&&{
    next:{action:'inventory',ticket:latest.ticket,revision:latest.revision},
    continuation:readingRequest({action:'inventory',ticket:latest.ticket,revision:latest.revision},['entries or claims']),
    instruction:'Запись не выполнена. Сверь id с текущим evidence и повтори только нужные строки с ticket и revision из next.'})};
 };
 const reviewAlias=['zone_batch','zone_submit'].includes(a.action)?a.zone_review_ticket:undefined;
 if(writing&&((a.ticket??reviewAlias)!==ticket||reviewAlias!==undefined&&reviewAlias!==ticket))return staleProgress();
 if(['zone_detail','zone_resolve'].includes(a.action)&&(
    a.revision!==undefined&&a.revision!==r.revision||a.drawing_id!==undefined&&a.drawing_id!==r.drawing_id||
    a.source_sha256!==undefined&&a.source_sha256!==r.source.sha256))return staleProgress();
 let zoneResult,inventory;
 let graphics,numeric,metadata;
 let recovered=[],readingObservation;
 let addressedReadback;
 if(a.action==='confirm_metadata'){
  metadata=confirmMetadata(r,m,src,a);
  if(metadata.status!=='METADATA_CONFIRMED'||metadata.cached)return {...base,ticket,...metadata,fragments:[]};
 }
 if((a.action==='review_graphics'||a.action==='answer_graphics')&&a.label_id!==undefined){
  const label=m.labels.find(l=>l.id===a.label_id);
  if(!label)return fail('CALLOUT_NOT_FOUND');
  const proof=numericArrowProof(r,m,label,src,g);
  if(a.action==='answer_graphics'){
   numeric=classifyNumericGraphics(m,proof,r,a);
   if(numeric.status!=='GRAPHICS_DECISION_RECORDED')return {...fail(numeric.status),ticket};
   if(numeric.cached)return {...base,...numeric,ticket,fragments:[]};
  }else if(proof){
   numeric={status:'GRAPHICS_QUESTION_REQUIRED',...numericGraphicsQuestion(m,proof,r)};
   if(numeric.cached)return graphicsQuestionResponse(base,ticket,numeric,src,a.include_image);
  }
 }
 if(a.action==='answer_graphics'&&!numeric)return fail('GRAPHICS_QUESTION_STALE');
 if(a.action==='review_graphics'&&!numeric){
  if(!m.complete||m.zones.some(z=>z.status==='pending'))return fail('ZONE_SWEEP_PENDING');
  if(a.label_id!==undefined&&!m.labels.some(label=>label.id===a.label_id))return fail('CALLOUT_NOT_FOUND');
  const edges=dimensionGraph(r,src,g,{includeLocations:true});
  graphics=detectArrowDispositions(r,m,src,edges,a.label_id);
  if(!graphics.length)return {...await currentProgress(),status:'NO_GRAPHICS_DISPOSITION',graphics:[]};
  m.graphics_dispositions=[...(m.graphics_dispositions??[]),...graphics];
 }
 const conflict=(entry)=>entry&&session.questions?.find(q=>{
  const proof=q.operator_review,decision=q.decisions.at(-1);
  return !q.resolved&&proof&&q.drawing_id===r.drawing_id&&q.source_sha256===r.source.sha256&&
   decision?.scope==='source_observation'&&decision.ref===proof.ref&&
   key(entry.box)===key(proof.source_box)&&entry.readings.some(row=>row.source===proof.ref)&&
   q.evidence_key===evidenceKey(r,q);
 });
 const needsDetail=entry=>entry?.status==='disputed'||!!conflict(entry);
 const detailTarget=a.label_id??m.active_detail?.label_id;
 const singleFrames=id=>{
  const images=contextual(src,found,m,id);
  const item=found.find(l=>l.id===id);
  if(!item)return images;
  const tight=images.find(f=>f.purpose==='detail')??{...labelCrop(src,item),purpose:'detail'};
  return [tight,...rotatedReadingFrame(src,m,item,tight),...images.filter(f=>f.purpose!=='detail')];
 };
 if(a.action==='frame'){
  let fragments=singleFrames(a.label_id);
  if(a.label_id===undefined&&a.view_box!==undefined){
   try{fragments=[{purpose:'support_review',...window(src,a.view_box)}];}
   catch{return fail('DETAIL_BOX_INVALID');}
  }
  return fragments.length?{...base,ticket,status:'READING_FRAME',label_id:a.label_id,fragments}:fail('DETAIL_TARGET_UNKNOWN');
 }
 const redirect=entry=>{
  const label=m.labels.find(l=>l.id===entry.id);
  if(!label||entry.readings.some(row=>row.raw!=='?')||conflict(entry))return;
  const alternatives=captionsNearEndpoint(m,label);
  if(!alternatives.length)return;
  const targets=ledger(r,m).filter(l=>alternatives.includes(l.id)&&needsDetail(l));
  return {...base,ticket,status:'DETAIL_TARGET_REQUIRED',
   detail_options:targets.map(target=>({label_id:target.id,box:target.box})),
   ...(targets.length===1&&{next:{action:'zone_detail',ticket,label_id:targets[0].id}}),
   instruction:targets.length===1?'Рамка находится у конца размерной линии. Запроси отдельную вырезку предложенной надписи. Ответ не записан.':
    'У конца размерной линии нельзя однозначно выбрать непрочитанную надпись. Проверь предложенные рамки в контексте или оставь вопрос. Ответ не записан.',
   fragments:targets.length===1?singleFrames(targets[0].id):contextual(src,found,m,entry.id)};
 };
 if(a.action==='zone_resolve'){
  const entry=ledger(r,m).find(l=>l.id===detailTarget);
  const addressed=m.active_detail?.ref&&m.active_detail.label_id===entry?.id?m.active_detail:undefined;
  if(!entry||!addressed&&(!m.retries.includes(entry.id)||m.responses?.[entry.id]||!needsDetail(entry)))return fail('RECHECK_NOT_REQUIRED');
  const alternative=redirect(entry);
  if(alternative)return alternative;
  const raw=a.readings??a.rows;
  const compact=raw?.length===1&&Array.isArray(raw[0])?raw[0]:undefined;
  const savedFrame=m.detail_frames?.[entry.id];
  const pin=m.active_detail;
  if(!savedFrame||savedFrame.source_sha256!==r.source.sha256||key(savedFrame.box)!==key(entry.box)||
     (pin?pin.revision!==r.revision||pin.label_id!==entry.id:a.label_id===undefined||savedFrame.revision!==r.revision))
   return {...fail('DETAIL_FRAME_REQUIRED'),ticket,next:{action:'zone_detail',ticket,label_id:entry.id,...(addressed&&{ref:addressed.ref})}};
  const invalid=()=>({...fail('INVALID_DETAIL_ROW'),ticket,detail:{label_id:entry.id,box:entry.box},
   instruction:'Верни zone_resolve с этим ticket и text: прочитанная строка или "?". Рамка уже закреплена.'});
  if(a.text!==undefined&&raw!==undefined||a.readings!==undefined&&a.rows!==undefined||
     compact&&(compact[0]!==entry.id||compact.length<2||compact.length>3))return invalid();
  const rows=a.text!==undefined?[compactReading(a.text)]:compact?[compactReading(compact[1],compact[2])]:raw;
  let row;
  try{[row]=mapRows([entry],rows)}catch{return invalid()}
  if(addressed){
   if((a.ref!==undefined&&a.ref!==addressed.ref)||!entry.readings.some(r=>r.source===addressed.ref&&r.raw===addressed.original))return invalid();
   const {revision,ref,original,view_id}=addressed;
   const status=row.text===original?'SUPPORT_REVIEW_REQUIRED':'READBACK_CONFLICT';
   addressedReadback={status,ref,original,observed:row.text,label_id:entry.id,box:entry.box,view_id,
    source_sha256:r.source.sha256,frame_revision:revision};
   m.addressed_readbacks??={};
   m.addressed_readbacks[entry.id]=[...(m.addressed_readbacks[entry.id]??[]),addressedReadback];
   delete m.active_detail;
  }else{
   m.responses??={};
   const q=conflict(entry);
   const frame=m.detail_frames?.[entry.id];
   m.responses[entry.id]={before:entry.readings,text:row.text,role:row.role,revision:r.revision,kind:row.kind,
    ...(frame&&{label_id:entry.id,source_sha256:r.source.sha256,box:entry.box,frame_revision:frame.revision}),
    ...(q&&{question_id:q.id,source_ref:q.operator_review.ref,kind:row.kind,source_sha256:r.source.sha256,
     view_id:q.view_id,box:entry.box,review_only:true})};
   if(entry.readings.length===1&&entry.readings[0].raw==='?'&&row.mark?.value_mm>0&&['size','location'].includes(row.role)&&!r.body.ignored_ids?.includes(entry.readings[0].source)){
    recovered=[{text:row.text,kind:row.kind,role:row.role,detected:true,box:entry.box}];
    const c=r.ocr.candidates.find(c=>c.id===entry.readings[0].source);
    if(c.kind!=='note'||c.source!=='model_vision')return fail('UNSAFE_RECOVERY');
    readingObservation={label_id:entry.id,ref:c.id,box:entry.box,text:row.text,zone_id:entry.zone,
     source_sha256:r.source.sha256};
    m.callouts=ledger({...r,ocr:{...r.ocr,candidates:r.ocr.candidates.map(x=>x===c?{...x,...recovered[0]}:x)}},m);
   }
  }
 }
 if(a.action==='zone_detail'){
  if(!m.complete)return fail('ZONE_SWEEP_PENDING');
  const entry=ledger(r,m).find(l=>l.id===a.label_id);
  let addressed;
  if(a.ref!==undefined){
   const c=entry?.readings.length===1&&entry.readings.find(row=>row.source===a.ref&&row.status==='accepted_reading');
   const scoped=(supportReview?.support_options??[]).filter(option=>option.ref===a.ref);
   if(!c||supportReview?.revision!==r.revision)return fail('READBACK_TARGET_MISMATCH');
   const missing=(supportReview.support_missing??[]).some(row=>row.ref===a.ref);
   if(!missing&&(!scoped.length||scoped.length===1&&scoped[0].status==='candidate'))return fail('RECHECK_NOT_REQUIRED');
   const prior=m.addressed_readbacks?.[entry.id]?.findLast(row=>row.ref===a.ref&&row.original===c.raw&&row.source_sha256===r.source.sha256);
   if(prior)return readbackResponse({...fail(prior.status),ticket},prior,singleFrames(entry.id));
   addressed={ref:a.ref,original:c.raw,view_id:m.zones.find(z=>z.id===entry.zone)?.view_id};
  }else if(!needsDetail(entry)||m.responses?.[entry.id])return fail('RECHECK_NOT_REQUIRED');
  const alternative=redirect(entry);
  if(alternative)return alternative;
  const issued=m.active_detail;
  if(issued?.label_id===entry.id&&issued.revision===r.revision&&issued.ref===addressed?.ref)
   return detailResponse(base,ticket,entry.id,entry.box,singleFrames(entry.id),issued.ref);
  if(!addressed&&!m.retries.includes(entry.id))m.retries.push(entry.id);
  if(found.some(l=>l.id===entry.id&&key(l.box)===key(entry.box))){
   const label=m.labels.find(l=>l.id===entry.id);
   (m.detail_frames??={})[entry.id]={revision:r.revision+1,source_sha256:r.source.sha256,box:label.box,context:label.context};
   m.active_detail={label_id:entry.id,revision:r.revision+1,...addressed};
  }else return fail('DETAIL_TARGET_UNKNOWN');
 }
 if(['zone_submit','zone_batch'].includes(a.action)){
  const batch=a.action==='zone_batch';
  const reports=batch?a.reports:[a];
  const offered=batch?frame?.selected:m.zones.filter(z=>z.status==='pending').slice(0,1);
  zoneResult=applyZoneReports(r,m,src,reports,offered,{inspect:!!frame,inspectionBox:batch?frame.box:undefined});
 }
 if(a.action==='inventory'){
  if(!m.complete)return fail('ZONE_SWEEP_PENDING');
  if(a.revision!==undefined&&a.revision!==r.revision||a.drawing_id!==undefined&&a.drawing_id!==r.drawing_id||
     a.source_sha256!==undefined&&a.source_sha256!==r.source.sha256)return staleProgress();
  inventory=applyInventory(r,m,a);
 }
 const reportInventory=response=>({...response,
  ...(inventory.errors.length&&{
   status:inventory.entries.length||inventory.claims.length?'INVENTORY_PARTIAL':inventory.errors[0].code,
   next:{action:'inventory',ticket:response.ticket},
   continuation:readingRequest({action:'inventory',ticket:response.ticket,revision:response.revision},
    [...new Set(inventory.errors.map(row=>row.collection))]),
   instruction:'Исправь только строки из inventory_errors и отправь их с ключом из next. Спорные признаки сохраняй как unresolved.'}),
  inventory_accepted:inventory.entries,inventory_claims_accepted:inventory.claims,
  inventory_pending_links:inventory.pending_links,inventory_errors:inventory.errors});
 if(inventory&&!inventory.entries.length&&!inventory.claims.length)return reportInventory(await currentProgress());
 const next=m.zones.find(z=>z.status==='pending');
 m.complete=!next;
 if(!recovered.length)m.callouts=ledger(r,m);
 if(zoneResult&&!zoneResult.accepted.length){
  const latest=await currentProgress();
  return {...latest,status:zoneResult.errors[0].code,next_status:latest.status,zone_accepted:[],zone_errors:zoneResult.errors};
 }
 if(!session.coverage||writing&&JSON.stringify(m)!==JSON.stringify(session.coverage)){
  const readingSession={...session,phase:next?'coverage':'cross_review',coverage:m};
  let saved;
  try{saved=await store.addModelReadings(r.drawing_id,r.revision,recovered,{readingSession,recoverUnread:!!recovered.length})}
  catch(error){
   if(error.code!=='PASSPORT_REVISION_MISMATCH'&&!/^Passport revision changed/i.test(error.message))throw error;
   return staleProgress();
  }
  const current=await store.get(r.drawing_id);
  if(saved.revision!==current.revision)return staleProgress();
  const response=await zones(store,current,{action:'coverage'}, {...base,revision:saved.revision},src,found,g);
  if(a.action==='zone_detail')return detailResponse({...base,revision:saved.revision},response.ticket,a.label_id,
   m.detail_frames?.[a.label_id]?.box,singleFrames(a.label_id),m.active_detail.ref);
  if(graphics)return {...response,status:'GRAPHICS_REVIEWED',graphics};
  if(metadata)return {...response,...metadata};
  if(numeric)return graphicsQuestionResponse(response,response.ticket,numeric,src,a.include_image);
  if(readingObservation)return {...response,reading_observation:readingObservation};
  if(addressedReadback)return readbackResponse(response,addressedReadback,a.include_image===false?[]:singleFrames(addressedReadback.label_id));
  if(inventory)return reportInventory(response);
  return zoneResult?{...response,zone_accepted:zoneResult.accepted,zone_errors:zoneResult.errors}:response;
 }
 const common={...base,ticket,zone_count:m.zones.length,remaining:m.zones.filter(z=>z.status==='pending').length};
 if(next&&frame)return {...common,status:'ZONE_BATCH_REQUIRED',
  next:{action:'zone_batch',ticket},
  continuation:readingRequest({action:'zone_batch',ticket},['reports']),
  zones:frame.selected.map(z=>({...z,evidence:m.evidence.filter(e=>e.zone===z.id)})),
  fragments:[{purpose:'zone_overview',zones:frame.selected.map(z=>z.id),...window(src,frame.box,1800)}],
  instruction:'Осмотри указанные зоны на общем кадре по координатам. Вызови zone_batch с ticket и reports. Для каждой осмотренной зоны укажи zone_id, outcome, observation до 600 символов и visible (признаки с рамками внутри этой зоны). Пустой visible для read требует empty=true и описания осмотренной зоны. Уточняй только зоны из zone_errors по новому ticket. Нечитаемое отметь unreadable. Ответы о надписях не закрывают зоны. '+zoneFeatureKindHint};
 if(next)return {...common,status:'ZONE_REQUIRED',zone:next,evidence:m.evidence.filter(e=>e.zone===next.id),fragments:[{zone:next.id,...window(src,next.box)}],
  next:{action:'zone_submit',ticket,zone_id:next.id},
  continuation:readingRequest({action:'zone_submit',ticket,zone_id:next.id},['outcome','observation','visible']),
  instruction:'Осмотри всю область, включая пропущенные выноски и полости. zone_submit с ticket, zone_id, outcome, observation и visible. '+zoneFeatureKindHint};
 const response={...common,status:'COVERAGE_RECORDED',fragments:[],evidence:m.evidence,feature_duplicates:repeatedObservations(r,m),
  continuation:readingRequest({action:'catalogue'}),
  disputed:ledger(r,m).filter(l=>needsDetail(l)&&!m.retries.includes(l.id)).map(l=>l.id),awaiting_response:m.retries.filter(id=>!m.responses?.[id]),
  issues:semantic(r,m),instruction:`Обход учтён. Для inventory используй ticket и entries с id из evidence. Статусы: ${inventoryStatuses.join(', ')}. Для linked укажи feature_id. При сомнении используй unresolved. Для очереди используй next.`};
 return inventory?reportInventory(response):response;
}

const readbackQuestion='Что написано на вырезке и к каким двум опорам размерной линии относится надпись? Если связь не видна, укажи «По чертежу не определить».';
function readbackResponse(response,readback,fragments){
 return {...response,status:readback.status,readback,question:readbackQuestion,fragments,
  continuation:{stop:readback.status,label_id:readback.label_id,ref:readback.ref,question:readbackQuestion}};
}
function detailResponse(base,ticket,label_id,box,fragments,ref){
 return {...base,ticket,status:'ZONE_DETAIL',detail:{label_id,box,...(ref&&{ref})},
  next:{action:'zone_resolve',ticket},
  continuation:readingRequest({action:'zone_resolve',ticket},['text']),
  instruction:'Прочитай закреплённую рамку. rotated_reading показывает ту же надпись после поворота, supports — окружение. Верни text или "?" с ticket.',fragments};
}

function graphicsQuestionResponse(base,ticket,numeric,src,includeImage){
 const {question}=numeric;
 if(numeric.status!=='GRAPHICS_QUESTION_REQUIRED')return {...base,ticket,...numeric,fragments:[]};
 return {...base,ticket,...numeric,options:['Надпись','Элемент размерной линии','По чертежу не определить'],
  user_message:'Вид '+question.view_id+'. На первом кадре размерная линия '+question.source_label_id+' и обе её опоры. На втором кадре спорная рамка '+question.label_id+
   '. Это надпись или элемент размерной линии? Если определить нельзя, так и укажите.',
  fragments:includeImage===false?[]:[
   {...window(src,question.crop),purpose:'numeric_graphics_review',label_id:question.label_id},
   {...labelCrop(src,{id:question.label_id,box:question.box},0),purpose:'numeric_graphics_target'},
  ],
 };
}

export {window as coverageWindow};
