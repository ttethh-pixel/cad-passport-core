import {viewRoles,assignedReport} from './views110.mjs';
import {materialEvidence,materialMatch} from './material110.mjs';
import {dimensionLinks,dimensionMatch} from './dimensions110.mjs';
import {generateSheet,acrossViews} from './hypotheses110.mjs';
import {comparison} from './engineering195.mjs';
import {machiningReview} from './preserve111.mjs';

export async function interpretSheet(ctx){
 const timings_ms={};
 let t=performance.now();
 const mark=k=>{const n=performance.now();timings_ms[k]=n-t;t=n;};
 const roles=viewRoles(ctx),report=assignedReport(ctx.report,roles);
 mark('roles');
 const data={...ctx,report};
 const material=materialEvidence(data);mark('boundaries');
 const dimensions=dimensionLinks(data);mark('bindings');
 const sheet=await generateSheet(data);mark('hypotheses');
 const hypotheses=sheet.seeds.map(({outline,holes,...seed})=>({...seed,agreement:acrossViews(seed.preview)}));
 return {report,sheet,roles,material,dimensions,hypotheses,timings_ms};
}
export function annotate(result,reading,ppm,timings){
 const ctx={report:reading.report,ppm};
 const t=performance.now();
 for(const c of result.candidates){
  if(c.guard.blocked)continue;
  const rotated=c.frame&&c.frame!=='plan';
  const material=rotated?null:materialMatch(c.ops,reading.material,ctx);
  const dimensions=rotated?null:dimensionMatch(c.ops,reading.dimensions,ctx);
  c.sheet_check={material,dimensions,agreement:acrossViews(c.preview)};
  const warnings=[...(material?.codes??[]),...(dimensions?.codes??[])];
  if(c.frame)warnings.push('VERIFY_SHEET_HYPOTHESIS');
  if(rotated)warnings.push('VERIFY_LOCAL_AXES');
  if(warnings.length){
   c.guard.review_only=true;
   c.guard.warnings.push(...warnings);
  }
 }
 if(timings)timings.sheet_checks=performance.now()-t;
}
export const mechanisms=['roles','boundaries','bindings','hypotheses','agreement','families'];
// A silhouette alone cannot justify replacing a machined alternative.
// Keep competing sheet seeds in candidates for explicit review.
export function protectsMachining(c){
 return c.origin!=='draft'&&!c.frame&&(c.ops.length>1||c.ops[0]?.[0]==='ring');
}
export function compareSheet(result,enabled=mechanisms,protect=true){
 const use=k=>enabled.includes(k);
 const base=result.candidates.filter(c=>!c.frame);
 const previous=protect&&base.some(protectsMachining)?comparison({...result,candidates:base}):null;
 const references=previous?base.filter(c=>protectsMachining(c)&&previous.variant_ids.includes(c.variant_id)):[];
 const detailed=protect&&process.env.TFLEX_LEGACY_RETENTION!=='1';
 const held=[],retention=[];
 const candidates=result.candidates.filter(c=>{
  if(!c.frame)return true;
  if(!(use('hypotheses')&&c.origin.startsWith('sheet_')||use('families')&&c.family_match))return false;
  if(!references.length)return true;
  if(detailed&&!c.guard.blocked){
   const audit=machiningReview(references,c);
   retention.push(audit);
   if(!audit.held)return true;
  }
  if(!c.guard.blocked)held.push({variant_id:c.variant_id,reasons:['VERIFY_MACHINING_BEFORE_REPLACEMENT']});
  return false;
 });
 const prior=comparison({...result,candidates});
 const visible=candidates.filter(c=>prior.variant_ids.includes(c.variant_id));
 const deferred=[],notes=[];
 const scored=visible.map(c=>c.sheet_check?.agreement?.score??0);
 const best=Math.max(0,...scored);
 // A fallback list may reintroduce old stock-only candidates. Preserve
 // an alternative with the complete machining sequence when available.
 const complete=detailed&&visible.some(c=>c.origin!=='draft'&&c.engineering?.features?.before_count>0&&
   c.engineering.features.missing.length===0&&c.engineering.features.changed.length===0&&
   !c.engineering.volume_codes.length);
 for(const [i,c] of visible.entries()){
  const check=c.sheet_check,reasons=[];
  if(complete&&c.engineering?.features?.missing.length)reasons.push('VERIFY_LOST_MACHINING');
  if(use('boundaries')&&check?.material?.risk)reasons.push(...check.material.codes);
  if(use('bindings')&&check?.dimensions?.risk)reasons.push(...check.dimensions.codes);
  if(use('agreement')&&best>.6&&scored[i]+.25<best&&check?.agreement?.weakest<.5)
   reasons.push('WEAK_PROJECTION');
  if(use('families')&&c.origin==='stock'&&visible.some(x=>x.family_match&&x.ops.length&&
     (x.ops.length>1||x.ops[0][0]==='ring')&&x.preview.score>=c.preview.score-.04))
   reasons.push('CHECK_MISSING_INTERNAL_PROFILE');
  if(reasons.length)deferred.push({variant_id:c.variant_id,reasons});
  if(use('bindings'))notes.push(...(check?.dimensions?.pixel_warnings??[]));
 }
 const remain=visible.filter(c=>!deferred.some(x=>x.variant_id===c.variant_id));
 const keep=remain.length>0&&remain.some(c=>c.origin!=='draft');
 const changed=keep&&deferred.length;
 const choice=changed?remain:visible;
 const section=use('roles')&&result.summary.section_axes?.find(a=>a.includes('Z'));
 const recheck=prior.recheck??(choice.some(c=>c.origin!=='draft')?
   section?{axis:'Z',reason:'VERIFY_SECTION'}:notes.length?{axis:'Z',reason:'CHECK_DIMENSION_ANCHORS'}:null:null);
 return {...prior,variant_ids:choice.map(c=>c.variant_id),deferred:[...prior.deferred,...held,...(changed?deferred:[])],
  all_disputed:prior.all_disputed||!!(visible.length&&!remain.length),
  recheck,check_labels:[...new Set(notes)].slice(0,8),sheet_conflicts:deferred,
  ...(detailed&&{retention})};
}
