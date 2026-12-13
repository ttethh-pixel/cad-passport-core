import {scale114} from './scale114.mjs';
import {enabled114} from './recovery114.mjs';
import {wall113} from './wall113.mjs';
import {enabled113} from './select113.mjs';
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
 const wall=all||enabled113('wall')?wall113(draft):null;
 const scale=all||enabled114('scale')?scale114(sheet,draft):null;
 const blockers=[...(scale?.issues??[]).map(x=>x.code),...(wall?.issues??[]).map(i=>i.code),...(center?.blocked?[center.reason]:[]),
  ...(turn?.checks.filter(c=>c.blocking).map(c=>c.code)??[])];
 const advice=[...(scale?.issues??[]).map(x=>x.message),...(wall?.issues??[]).map(i=>i.message),turn?.advice,center?.advice,holes?.advice].filter(Boolean).join(' ');
 return {holes,center,turn,wall,scale:scale?.evidence,blocked:!!blockers.length,blockers,advice};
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
