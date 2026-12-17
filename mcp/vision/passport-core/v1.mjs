import {isDeepStrictEqual} from 'node:util';

export const version='1.1.0';

const approved=Object.freeze({ok:true});
const reject=reason=>({ok:false,reason});

export function checkRevision(current,request){
 if(!current.drawing_id||request.drawing_id!==current.drawing_id)return reject('DRAWING_MISMATCH');
 if(!current.source_sha256||request.source_sha256!==current.source_sha256)return reject('SOURCE_MISMATCH');
 if(!Number.isSafeInteger(current.revision)||current.revision<1||request.revision!==current.revision)return reject('REVISION_STALE');
 return approved;
}

export function checkSupportId(options,request,{overallPair=false}={}){
 const {support_id,ref,view,axis}=request;
 const picked=options.find(option=>option.id===support_id);
 if(!support_id||!picked)return reject('SUPPORT_NOT_FOUND');
 if(picked.ref!==ref)return reject('SUPPORT_SOURCE_MISMATCH');
 if(picked.view_id!==view)return reject('SUPPORT_VIEW_MISMATCH');
 if((overallPair||axis!==undefined)&&(!['X','Y','Z'].includes(axis)||picked.axis!==axis))return reject('SUPPORT_AXIS_MISMATCH');
 if((axis||overallPair)&&picked.kind!=='overall')return reject('SUPPORT_KIND_MISMATCH');
 if(picked.status!=='candidate')return reject('SUPPORT_UNCONFIRMED');
 if(overallPair){
  const matching=options.filter(o=>o.ref===ref&&o.status==='candidate'&&o.kind==='overall'&&o.axis===axis);
  if(matching.length!==1)return reject('SUPPORT_AMBIGUOUS');
  const {anchors_px,extension_ids}=picked;
  if(anchors_px?.length!==2||extension_ids?.length!==2||new Set(extension_ids).size!==2||extension_ids.some(id=>!id))
   return reject('SUPPORT_PAIR_INCOMPLETE');
 }
 return {ok:true,support:picked};
}

export function checkClarification(current,request,question,currentEvidenceKey){
 const scope=checkRevision(current,request);
 if(!scope.ok)return scope;
 if(!question||question.id!==request.question_id)return reject('QUESTION_NOT_FOUND');
 if(question.drawing_id!==current.drawing_id||question.source_sha256!==current.source_sha256)return reject('QUESTION_SCOPE_MISMATCH');
 if(!question.evidence_key||question.evidence_key!==currentEvidenceKey)return reject('QUESTION_EVIDENCE_CHANGED');
 return approved;
}

export function sameSupportEvidence(saved,current){
 if(!saved||!current||current.status!=='candidate')return false;
 return ['ref','view_id','projection_view_id','axis','kind','anchors_px','supports','extension_ids','outer_support','shaft_segments']
  .every(key=>isDeepStrictEqual(saved[key],current[key]));
}
