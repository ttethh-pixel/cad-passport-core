import {isDeepStrictEqual} from 'node:util';
import {contains,center} from './regions.mjs';
import {dimensionGraph} from './graph.mjs';
import {evidenceKey} from './human-review.mjs';
import {verifiedOperatorActor} from './operator-provenance.mjs';

// The answer identifies the same observed annotation; the raster must also
// establish its two actual contacts in exactly one reviewed source view.
// This proves view membership, not the world axis or full stock extent.
export function answeredSourceViews(record,views,graph){
 return (record.ocr.managed_reading?.questions??[]).flatMap(q=>{
  const d=q.decisions?.at(-1),s=q.support_review;
  if(!s?.parameters?.length||q.drawing_id!==record.drawing_id||q.source_sha256!==record.source.sha256||
     q.evidence_key!==evidenceKey(record,q)||!verifiedOperatorActor(d?.actor)||d.scope!=='source_observation'||
     d.observation!=='applies'||d.ref!==s.ref)return [];
  const edges=graph.edges.filter(e=>e.id===s.ref&&isDeepStrictEqual(e.box,s.box));
  if(edges.length!==1)return [];
  const [edge]=edges,line=edge.line,outer=line?.outer_support??line?.local_outer_support;
  if(edge.flags.includes('CHECK_ALTERNATE_LINE')||!outer||outer.contacts?.length!==2||
     !line.arrow_evidence?.every(Boolean)||line.arrow_evidence.length!==2||
     line.extensions?.length!==2||new Set(line.extensions).size!==2||line.extensions.some(id=>!id)||
     !isDeepStrictEqual(line.anchors,s.anchors_px)||!isDeepStrictEqual(line.extensions,s.extension_ids))return [];
  const owners=views.filter(v=>v.reviewed&&['view','section','detail'].includes(v.kind)&&outer.contacts.every(p=>contains(v.box,p)));
  if(owners.length!==1||edge.view_id!==owners[0].id||s.view_id&&s.view_id!==owners[0].id)return [];
  return s.parameters.filter(p=>p.reason==='OUTSIDE_VIEW').map(p=>({question_id:q.id,parameter:p.parameter,ref:s.ref,
   view_id:owners[0].id,source_sha256:record.source.sha256,anchors_px:line.anchors,contacts_px:outer.contacts,
   extension_ids:line.extensions,scope:'source_view_observation'}));
 });
}

// Geometry can establish the owner of an exterior dimension even when the
// label lies outside a view. This proof is limited to source membership; axis
// and parameter compatibility are still checked separately by the verifier.
export function gappedSourceViews(record,views,graph){
 const questions=record.ocr.managed_reading?.questions??[];
 return graph.edges.flatMap(edge=>{
  const line=edge.line,outer=line?.outer_support??line?.local_outer_support;
  if(edge.kind!=='linear'||edge.flags.some(f=>['CHECK_ALTERNATE_LINE','SCALE_OUTLIER','CHECK_ENDPOINTS'].includes(f))||
     !outer?.extension_gaps||outer.contacts?.length!==2||line.arrow_evidence?.length!==2||!line.arrow_evidence.every(Boolean)||
     line.extensions?.length!==2||line.extensions.some(id=>!id)||new Set(line.extensions).size!==2)return [];
  const owners=views.filter(v=>v.reviewed&&['view','section','detail'].includes(v.kind)&&outer.contacts.every(p=>contains(v.box,p)));
  if(owners.length!==1||edge.view_id!==owners[0].id||views.some(v=>contains(v.box,center(edge.box))))return [];
  const proof={ref:edge.id,view_id:owners[0].id,source_sha256:record.source.sha256,anchors_px:line.anchors,
   contacts_px:outer.contacts,extension_ids:line.extensions,extension_gaps:outer.extension_gaps,scope:'gapped_extension_observation'};
  const existing=questions.filter(q=>q.support_review?.ref===edge.id&&q.drawing_id===record.drawing_id&&q.source_sha256===record.source.sha256);
  // A contradictory operator observation remains an unresolved conflict.
  if(existing.some(q=>q.decisions?.at(-1)?.observation==='does_not_apply'))return [];
  const matching=existing.flatMap(q=>{
   const s=q.support_review;
   if(q.evidence_key!==evidenceKey(record,q)||!isDeepStrictEqual(s.box,edge.box)||!isDeepStrictEqual(s.anchors_px,line.anchors)||
      s.extension_ids?.length!==2||s.extension_ids.some((id,i)=>id&&id!==line.extensions[i])||s.view_id&&s.view_id!==proof.view_id)return [];
   return (s.parameters??[]).filter(p=>p.reason==='OUTSIDE_VIEW').map(p=>({...proof,question_id:q.id,parameter:p.parameter}));
  });
  return matching.length?matching:[proof];
 });
}

export function operatorSourceViews(record,src,geometry,draft){
 if(!Array.isArray(draft?.views))return [];
 const declared=new Map((draft.views??[]).map(v=>[v.id,v]));
 const views=geometry.views.map(v=>({...v,kind:declared.get(v.id)?.kind,reviewed:declared.get(v.id)?.reviewed===true}));
 const exterior=record.ocr.candidates.some(c=>c.role==='size'&&!views.some(v=>contains(v.box,center(c.box))));
 if(!exterior&&!record.ocr.managed_reading?.questions?.some(q=>q.support_review?.parameters?.length&&q.decisions?.length))return [];
 const scoped={...record,body:{...record.body,passport:{...record.body.passport,views}}};
 const graph=dimensionGraph(scoped,src,geometry);
 return [...answeredSourceViews(record,views,graph),...gappedSourceViews(record,views,graph)];
}
