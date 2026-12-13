import {retention} from './retain195.mjs';
import {estimateVolume} from './volume195.mjs';
import {innerReview} from './inner195.mjs';

const usable=c=>!c.guard?.blocked&&c.preview.status==='review';
const fraction=v=>v?.stock_mm3>0?v.volume_mm3/v.stock_mm3:null;

// Compare fractions, so a corrected drawing scale alone cannot trigger a loss.
export function materialCodes(v,prior){
 const codes=[];
 if(v.status==='unsupported')return codes;
 const precision=Math.max(.000001,3*v.sampling_change_mm3);
 if(v.volume_mm3<=precision)codes.push('CHECK_EMPTY_RESULT');
 if(v.delta_mm3.slice(1).some(d=>Math.abs(d)<1e-8))codes.push('CHECK_ZERO_CHANGE');
 const a=fraction(prior),b=fraction(v);
 if(a!==null&&b!==null&&Math.abs(a-b)>.15+precision/v.stock_mm3+3*prior.sampling_change_mm3/prior.stock_mm3)
  codes.push('CHECK_MATERIAL_FRACTION');
 return codes;
}

export function inspectVariants(result,context,timings){
 const original=result.candidates[0];
 if(!original)return;
 const timed=(key,fn)=>{
  const start=performance.now(),value=fn();
  if(timings)timings[key]=(timings[key]??0)+performance.now()-start;
  return value;
 };
 for(const c of result.candidates){
  if(c.guard.blocked)continue;
  const rotated=c.frame&&c.frame!=='plan';
  const features=timed('retention',()=>rotated?
    {risk:true,codes:['VERIFY_LOCAL_AXES'],missing:[],changed:[],added:[],before_count:null,after_count:null}:
    retention(original.ops,c.ops));
  const material=timed('volume',()=>estimateVolume(c.ops));
  const internal=timed('internal',()=>innerReview(c.ops,c.frame&&c.frame!=='plan'?{}:context));
  const volume_codes=materialCodes(material,original.engineering?.material);
  const warnings=[...features.codes,...volume_codes,...internal.codes];
  c.engineering={features,material,volume_codes,internal,warnings,prior_review:!!c.guard.review_only};
  if(warnings.length){
   c.guard.review_only=true;
   c.guard.warnings=[...new Set([...c.guard.warnings,...warnings])];
  }
 }
}

// Deferred hypotheses remain addressable for explicit investigation. This
// list only controls the first comparison, never the construction gate.
export function comparison(result,{features=true,volume=true,internal=true,selective=true}={}){
 const eligible=result.candidates.filter(usable);
 const deferred=[],preferred=[];
 for(const c of eligible){
  const a=c.engineering;
  const reasons=[];
  if(features&&a?.features.risk){
   if(a.features.missing.length&&a.features.after_count===0)reasons.push('ALL_FEATURES_LOST');
   else if(a.features.missing.length||a.features.codes.includes('PATTERN_CHANGED'))reasons.push('MISSING_OPERATIONS');
  }
  if(volume&&a?.volume_codes.length)reasons.push(...a.volume_codes);
  if(internal&&a?.internal.risk)reasons.push(...a.internal.codes);
  if(reasons.length)deferred.push({variant_id:c.variant_id,reasons});
  else preferred.push(c);
 }
 const axes=result.summary.unverified_axes??[];
 // A contested dimension is not a reason to keep only the original stock.
 // In a disputed set, separate empty cuts from uncertain feature identities.
 const fallback=!preferred.length||preferred.every(c=>c.origin==='draft'&&
   (axes.length>0||c.preview.score<.5||c.guard.warnings.includes('VERIFY_MATERIAL_CHANGE')))&&deferred.length>0;
 const nonempty=fallback&&volume?eligible.filter(c=>!c.engineering?.volume_codes.some(
   code=>code==='CHECK_EMPTY_RESULT'||code==='CHECK_ZERO_CHANGE')):[];
 const visible=fallback?(nonempty.length?nonempty:eligible):preferred;
 const conflict=visible.some(c=>c.guard?.details?.some(x=>x.code==='CRITICAL_SIZE_CHANGE'));
 const depth=internal&&eligible.some(c=>c.engineering?.internal.risk);
 const axis=depth?'Z':axes[0]??'Z';
 const needs=visible.length>0&&visible.some(c=>c.origin!=='draft')&&
   (selective?(depth||conflict||axes.length>0||fallback):eligible.some(c=>c.engineering?.prior_review));
 return {variant_ids:visible.map(c=>c.variant_id),deferred:deferred.filter(d=>!visible.some(c=>c.variant_id===d.variant_id)),
  all_disputed:fallback&&eligible.length>0,recheck:needs?{axis,reason:depth?'INTERNAL_CONFLICT':conflict||axes.length?'DIMENSION_CONFLICT':'CHECK_VARIANTS'}:null};
}
