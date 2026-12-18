import {isDeepStrictEqual} from 'node:util';
import {contains} from './regions.mjs';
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

export function operatorSourceViews(record,src,geometry,draft){
 if(!Array.isArray(draft?.views)||!record.ocr.managed_reading?.questions?.some(q=>q.support_review?.parameters?.length&&q.decisions?.length))return [];
 const declared=new Map((draft.views??[]).map(v=>[v.id,v]));
 const views=geometry.views.map(v=>({...v,kind:declared.get(v.id)?.kind,reviewed:declared.get(v.id)?.reviewed===true}));
 const scoped={...record,body:{...record.body,passport:{...record.body.passport,views}}};
 return answeredSourceViews(record,views,dimensionGraph(scoped,src,geometry));
}
