import {isDeepStrictEqual} from 'node:util';
import {checkRevision} from './passport-core/v1.mjs';
import {passportScope} from './passport-context.mjs';
import {dimensionGraph} from './graph.mjs';
import {operatorSourceViews} from './source-view-proof.mjs';
import {resumePassportAttempt} from './passport-attempts.mjs';
import {shapeDraft} from './shape.mjs';
import {threadedPlateGeometry,correctedThreadDraft} from './thread-geometry.mjs';

export async function reviewThreadGeometry(store,record,args,base,src,geometry){
 const fail=(status,extra={})=>({...base,status,ready_for_construction:false,fragments:[],...extra});
 if(!checkRevision(passportScope(record),args).ok)return fail('THREAD_CONTEXT_STALE');
 const session=record.ocr.managed_reading,previous=session.thread_geometry_review;
 if(record.body.features.length){
  if(previous&&previous.source_sha256===record.source.sha256&&isDeepStrictEqual(record.body.passport.engineering?.construction,previous.construction))
   return fail('THREAD_GEOMETRY_SAVED',{cached:true,proof:previous.proof});
  return fail('THREAD_EXISTING_FEATURES_REQUIRE_REVIEW');
 }
 const checkpoint=await resumePassportAttempt(store,record),draft=checkpoint?.draft;
 if(!draft)return fail('THREAD_DRAFT_REQUIRED');
 const reviewed=draft.views??[];
 const scoped={...record,body:{...record.body,passport:{...record.body.passport,views:reviewed}}};
 const graph=dimensionGraph(scoped,src,geometry,{includeLocations:true});
 const proof=threadedPlateGeometry(record,draft,geometry,graph,src);
 if(proof.kind!=='thread_geometry_proved')return fail(proof.reason??'THREAD_GEOMETRY_UNPROVED',{proof});
 const corrected=correctedThreadDraft(draft,proof);
 const sourceViews=operatorSourceViews(record,src,geometry,draft);
 const result=shapeDraft(record,geometry,corrected,undefined,[],sourceViews,proof);
 if(result.problems.length||result.links.some(link=>!link.confirmed))return fail('THREAD_DRAFT_PROOF_INCOMPLETE',{proof,problems:result.problems,links:result.links});
 const receipt={source_sha256:record.source.sha256,checked_revision:record.revision,proof,original_draft:structuredClone(draft),
  corrected_draft:corrected,construction:result.body.passport.engineering.construction};
 const saved=await store.save({...result.body,drawing_id:record.drawing_id,expected_revision:record.revision},undefined,
  {readingSession:{...session,thread_geometry_review:receipt}});
 return fail('THREAD_GEOMETRY_SAVED',{revision:saved.revision,proof,links:result.links,compilation:result.plan,
  correction:{previous:draft.ops[1],current:corrected.ops[1]}});
}
