import {retention} from './retain195.mjs';

const study=process.env.TFLEX_STUDY_113;
export const enabled113=k=>!['links','pattern','wall','preserve','views'].includes(study)||study===k;

// Protect only coherent groups. A partial match does not prove a whole array.
export function protectedOps(review){
 const {features=[],checks=[]}=review?.holes??{};
 const ops=new Set();
 for(const {op} of features){
  const rows=checks.filter(x=>x.op===op);
  const matched=rows.filter(x=>x.code==='RIM_MATCH'&&x.sources?.includes('wall')&&
    x.center_delta_px<=2&&x.diameter_delta_px<=2);
  if(matched.length===features.filter(x=>x.op===op).length&&rows.every(x=>x.code==='RIM_MATCH'))ops.add(op);
 }
 return ops;
}
export function lost113(before,after,review){
 const protectedSet=protectedOps(review);
 if(!protectedSet.size)return [];
 const delta=retention(before,after);
 if(delta.codes.includes('RETENTION_UNRESOLVED'))return [...protectedSet];
 return [...new Set([...delta.missing,...delta.changed].map(x=>x.op).filter(i=>protectedSet.has(i)))];
}

// Require support from each distinct orthographic view, including internal rims.
// Compare the same physical views even when candidates use different frames.
function evidence(c){
 if(c.preview?.status!=='review')return;
 const v=['front','plan','side'].map(k=>c.preview.views?.[k]);
 if(!v.every(x=>x?.id&&[x.span_fit,x.edge_support,x.inner_rims,x.unmatched_rims].every(Number.isFinite))||
    new Set(v.map(x=>x.id)).size!==3)return;
 return v.map(x=>({id:x.id,fit:x.span_fit,edge:x.edge_support,miss:x.unmatched_rims,rims:x.inner_rims}));
}
function dominates(a,b){
 let gain=0;
 for(const x of a){
  const y=b.find(t=>t.id===x.id);
  if(!y||x.rims!==y.rims||x.miss>y.miss||x.fit<y.fit||x.edge<y.edge)return false;
  if(x.edge-y.edge>.04||x.fit-y.fit>.04||x.miss<y.miss)gain++;
 }
 return gain>=2;
}
export function select113(result,enabled=enabled113){
 const {comparison:cmp,candidates}=result;
 const draft=candidates.find(c=>c.origin==='draft'&&!c.guard.blocked);
 const available=candidates.filter(c=>!c.guard.blocked&&cmp.variant_ids.includes(c.variant_id));
 const log=[];
 if(enabled('preserve')&&draft){
  for(const c of available){
   if(c===draft)continue;
   const lost=lost113(draft.ops,c.ops,draft.feature_review);
   if(lost.length){
    c.guard.blocked=true;
    c.guard.reasons.push('SUPPORTED_FEATURE_LOST');
    log.push({variant_id:c.variant_id,reason:'SUPPORTED_FEATURE_LOST',ops:lost});
   }
  }
 }
 const kept=available.filter(c=>!c.guard.blocked);
 if(!kept.length&&draft&&available.length)kept.push(draft);
 if(enabled('views')){
  const rows=kept.map(c=>({variant_id:c.variant_id,views:evidence(c)})).filter(x=>x.views);
  cmp.view_checks=rows;
  for(const x of rows){
   const winner=rows.find(y=>dominates(y.views,x.views));
   if(winner&&x.variant_id!==draft?.variant_id){
    log.push({variant_id:x.variant_id,reason:'MULTIVIEW_DOMINATED',by:winner.variant_id});
   }
  }
 }
 cmp.deferred.push(...log);
 cmp.variant_ids=kept.filter(c=>!log.some(x=>x.variant_id===c.variant_id)).map(c=>c.variant_id);
 cmp.audit113=log;
 result.summary.rejected=candidates.filter(c=>c.guard.blocked).map(c=>[c.origin,c.guard.reasons]);
 if(!kept.some(c=>c.origin===result.recommended_origin&&cmp.variant_ids.includes(c.variant_id)))delete result.recommended_origin;
}
