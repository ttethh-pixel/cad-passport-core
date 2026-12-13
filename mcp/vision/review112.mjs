import {holeReview,centerReview} from './holes112.mjs';
import {turnReview} from './turn112.mjs';

// Individual experiments only affect read-only proposals. Commits always
// run the complete set. Unknown switch values also run the full set.
const solo=['labels','holes','center','turn','json'].find(x=>x===process.env.TFLEX_STUDY_112);
export function reviewFeatures(sheet,draft,all=false){
 const enabled=k=>all||!solo||solo===k;
 const holes=enabled('holes')?holeReview(sheet,draft):null;
 const center=enabled('center')?centerReview(sheet,draft):null;
 const turn=enabled('turn')?turnReview(sheet,draft):null;
 const blockers=[...(center?.blocked?[center.reason]:[]),
  ...(turn?.checks.filter(c=>c.blocking).map(c=>c.code)??[])];
 const advice=[turn?.advice,center?.advice,holes?.advice].filter(Boolean).join(' ');
 return {holes,center,turn,blocked:!!blockers.length,blockers,advice};
}
export function reviewVariants(sheet,result){
 for(const c of result.candidates){
  if(c.guard.blocked)continue;
  const check=reviewFeatures(sheet,c);
  c.feature_review=check;
  if(check.blocked){
   c.guard.blocked=true;
   c.guard.reasons.push(...check.blockers);
  }
  if(check.advice)c.guard.review_only=true;
 }
 // Recompute the public summary after the new vetoes.
 const rejected=result.candidates.filter(c=>c.guard.blocked);
 result.summary.rejected=rejected.map(c=>[c.origin,c.guard.reasons]);
 if(rejected.some(c=>c.origin===result.recommended_origin))delete result.recommended_origin;
}
