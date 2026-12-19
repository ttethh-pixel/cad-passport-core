import {isDeepStrictEqual} from 'node:util';
import {checkRevision} from './v1.mjs';
import {normalizeSourceObservation} from './source-observations.mjs';

const present=s=>typeof s==='string'&&s.trim().length>0;
const point=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
const pair=a=>Array.isArray(a)&&a.length===2&&a.every(point);
const box=b=>Array.isArray(b)&&b.length===4&&b.every(Number.isFinite)&&b[0]>=0&&b[1]>=0&&b[2]>0&&b[3]>0;
const fail=reason=>({ok:false,reason});
const belongs=(scope,receipt)=>receipt?.scope?.drawing_id===scope.drawing_id&&receipt.scope.source_sha256===scope.source_sha256&&
  Number.isSafeInteger(receipt.scope.revision)&&receipt.scope.revision>=1&&receipt.scope.revision<=scope.revision;

// The adapter authenticates the operator and independently rechecks the source
// support before calling. This changes only the effective reading, not admission.
export function reconcileSourceReading({scope,original,support,operator,readback,question_id,candidate_id}={}){
  if(!checkRevision(scope,support?.scope).ok||!belongs(scope,original)||!belongs(scope,operator)||!belongs(scope,readback))
    return fail('READING_SELECTION_STALE');
  const effectiveId='reading-'+question_id;
  if(!present(question_id)||candidate_id!==undefined&&candidate_id!==effectiveId||effectiveId===original.id||!present(original.id)||
    operator.question_id!==question_id||readback.question_id!==question_id||support.question_id!==question_id||
    operator.ref!==original.id||readback.ref!==original.id||support.ref!==original.id)return fail('READING_SOURCE_MISMATCH');
  if(operator.operator_confirmed!==true||operator.actor!=='operator'||operator.decision!=='observation'||
    operator.unit!=='mm'||!Number.isFinite(operator.value)||operator.value<=0)return fail('OPERATOR_READING_REQUIRED');
  if(readback.review_only!==true||readback.actor!=='addressed_reader'||readback.kind!==original.kind||readback.role!==original.role||
    original.kind!=='linear'||!['size','location'].includes(original.role)||!present(original.view_id)||!box(original.box)||
    readback.view_id!==original.view_id||operator.view_id!==original.view_id||support.view_id!==original.view_id||
    !isDeepStrictEqual(original.box,readback.box)||!isDeepStrictEqual(original.box,support.box)||
    !isDeepStrictEqual(operator.box,original.box))return fail('INDEPENDENT_READING_REQUIRED');
  if(!pair(support.anchors_px)||!Array.isArray(support.extension_ids)||support.extension_ids.length!==2||
    !support.extension_ids.every(present)||new Set(support.extension_ids).size!==2||
    !['X','Y','Z'].includes(support.axis)||operator.axis!==support.axis||readback.axis!==support.axis||!Number.isFinite(support.scale_px_per_mm)||support.scale_px_per_mm<=0||
    !Array.isArray(support.scale_sources)||support.scale_sources.length<2||!support.scale_sources.every(present)||
    new Set(support.scale_sources).size!==support.scale_sources.length||support.scale_sources.includes(original.id)||
    !isDeepStrictEqual(operator.anchors_px,support.anchors_px)||!isDeepStrictEqual(readback.anchors_px,support.anchors_px)||
    !isDeepStrictEqual(operator.extension_ids,support.extension_ids)||!isDeepStrictEqual(readback.extension_ids,support.extension_ids))
    return fail('READING_SUPPORT_MISMATCH');
  const candidate={...original,id:effectiveId,raw:readback.raw,supersedes:original.id,scope:structuredClone(scope),status:'read'};
  delete candidate.fields;
  const normalized=normalizeSourceObservation(candidate);
  const value=normalized.fields.find(f=>f.role==='nominal');
  if(normalized.status!=='read'||normalized.kind!=='linear'||normalized.fields.length!==1||value?.unit!=='mm'||value.value!==operator.value)
    return fail('READING_SOURCES_CONFLICT');
  const [a,b]=support.anchors_px,span=Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]));
  if(span<=0||Math.min(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]))>4||
    Math.abs(span-value.value*support.scale_px_per_mm)>5)return fail('READING_SCALE_CONFLICT');
  return {ok:true,status:'reading_selected',candidate,original:structuredClone(original),
    receipt:{scope:structuredClone(scope),question_id,support:structuredClone(support),operator:structuredClone(operator),readback:structuredClone(readback)},
    ready_for_passport:false,ready_for_construction:false};
}
