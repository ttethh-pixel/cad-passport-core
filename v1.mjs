import {isDeepStrictEqual} from 'node:util';

export const version='1.2.0';

const approved=Object.freeze({ok:true});
const reject=reason=>({ok:false,reason});
const identity=value=>typeof value==='string'&&!!value.trim();
const point=value=>Array.isArray(value)&&value.length===2&&value.every(Number.isFinite);
const pair=value=>Array.isArray(value)&&value.length===2&&value.every(point)&&value[0].some((coordinate,index)=>coordinate!==value[1][index]);
const completePair=option=>pair(option.anchors_px)&&Array.isArray(option.extension_ids)&&option.extension_ids.length===2&&option.extension_ids.every(identity)&&new Set(option.extension_ids).size===2;

export function checkRevision(current,request){
 if(!identity(current?.drawing_id)||request?.drawing_id!==current.drawing_id)return reject('DRAWING_MISMATCH');
 if(!identity(current.source_sha256)||request.source_sha256!==current.source_sha256)return reject('SOURCE_MISMATCH');
 if(!Number.isSafeInteger(current.revision)||current.revision<1||request.revision!==current.revision)return reject('REVISION_STALE');
 return approved;
}

export function checkSupportId(options,request,{overallPair=false}={}){
 const {support_id,ref,view,axis}=request??{};
 if(!identity(support_id)||!Array.isArray(options))return reject('SUPPORT_NOT_FOUND');
 const matches=options.filter(option=>option?.id===support_id);
 if(matches.length>1)return reject('SUPPORT_AMBIGUOUS');
 const [picked]=matches;
 if(!picked)return reject('SUPPORT_NOT_FOUND');
 if(!identity(ref)||picked.ref!==ref)return reject('SUPPORT_SOURCE_MISMATCH');
 if(!identity(view)||picked.view_id!==view)return reject('SUPPORT_VIEW_MISMATCH');
 if((overallPair||axis!==undefined)&&(!['X','Y','Z'].includes(axis)||picked.axis!==axis))return reject('SUPPORT_AXIS_MISMATCH');
 if((axis||overallPair)&&picked.kind!=='overall')return reject('SUPPORT_KIND_MISMATCH');
 if(picked.status!=='candidate')return reject('SUPPORT_UNCONFIRMED');
 if(overallPair){
  const matching=options.filter(o=>o?.ref===ref&&o.status==='candidate'&&o.kind==='overall'&&o.axis===axis);
  if(matching.length!==1)return reject('SUPPORT_AMBIGUOUS');
  if(!completePair(picked))
   return reject('SUPPORT_PAIR_INCOMPLETE');
 }
 return {ok:true,support:picked};
}

export function checkClarification(current,request,question,currentEvidenceKey){
 const scope=checkRevision(current,request);
 if(!scope.ok)return scope;
 if(!identity(question?.id)||question.id!==request.question_id)return reject('QUESTION_NOT_FOUND');
 if(question.drawing_id!==current.drawing_id||question.source_sha256!==current.source_sha256)return reject('QUESTION_SCOPE_MISMATCH');
 if(!question.evidence_key||question.evidence_key!==currentEvidenceKey)return reject('QUESTION_EVIDENCE_CHANGED');
 return approved;
}

export function sameSupportEvidence(saved,current){
 if(!saved||!current||current.status!=='candidate'||!identity(saved.ref)||!identity(saved.view_id)||!identity(saved.kind)||!pair(saved.anchors_px)||
    saved.kind==='overall'&&(!['X','Y','Z'].includes(saved.axis)||!completePair(saved)||!completePair(current)))return false;
 return ['ref','view_id','projection_view_id','axis','kind','anchors_px','supports','extension_ids','outer_support','shaft_segments',
  'arrow_evidence','flags','source_view_proof',...(saved.kind==='coordinate'?['frame_id','from','contour_ids','base_profile_id','base_contact_px']:[])]
  .every(key=>isDeepStrictEqual(saved[key],current[key]));
}
