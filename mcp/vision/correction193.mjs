import {namedDimensions} from './shape.mjs';
import {guardVariant} from './guard193.mjs';
import {snapProfile} from './nominals193.mjs';

// Project the two actual witness lines onto the XY profile. A number alone,
// even an exact match, cannot anchor a vertex. Do not infer axes from text.
export function anchoredProfile(stock,view,graph,marks,ppm){
 const unchanged={stock,applied:[],warnings:[]};
 if(!graph||stock?.[0]!=='profile'||view?.axes?.join('')!=='XY'||!(ppm>0))return unchanged;
 const used=new Set(graph.conflicts.flatMap(t=>t.ids));
 const labels=new Map(marks.filter(m=>m.field==='value'&&m.unit==='mm'&&m.kind==='linear'&&
   !['possible_grid','metadata'].includes(m.hint)).map(m=>[m.candidate_id,m]));
 const anchors=[];
 const spans=[0,1].map(i=>[...new Set(stock[2].map(p=>p[i]))]);
 for(const e of graph.edges){
  const line=e.line,m=labels.get(e.id);
  if(!m||e.flags.length||used.has(e.id)||e.view_id!==view.source_view||e.mm!==m.value||
     !line||!['x','y'].includes(line.axis)||line.anchors?.length!==2||
     line.extensions?.length!==2||!line.extensions.every(Boolean)||new Set(line.extensions).size!==2||
     line.arrow_evidence?.length!==2||!line.arrow_evidence.every(Boolean))continue;
  const i=line.axis==='x'?0:1,levels=spans[i],lo=Math.min(...levels),hi=Math.max(...levels);
  const [x,y,w,h]=view.box,extent=i?h:w;
  if(!(extent>0&&hi>lo)||Math.abs(extent/ppm-(hi-lo))>Math.max(5/ppm,.03*(hi-lo)))continue;
  function level(pt){
   const px=i?y+h-pt[1]:pt[0]-x;
   const matches=levels.filter(n=>Math.abs((n-lo)/(hi-lo)*extent-px)<=3);
   return matches.length===1?matches[0]:null;
  }
  const [a,b]=line.anchors.map(level);
  if(a==null||b==null||a===b)continue;
  anchors.push({axis:i?'Y':'X',from_mm:a,to_mm:b,value_mm:m.value,ref:m.ref});
 }
 return snapProfile(stock,anchors);
}

export function operationLocks(assessment){
 return assessment.links.filter(x=>x.confirmed).map(x=>({
  op:Number(/^f(\d+)\./u.exec(x.parameter)?.[1])-1,ref:x.ref
 }));
}

export function screenVariants(result,draft,locks,flags={}){
 if(!result.candidates.length)return;
 const original=result.candidates[0];
 const before={ops:original.ops,size_mm:namedDimensions(draft.size_mm)};
 for(const c of result.candidates){
  if(c.origin==='draft'){
   c.guard={blocked:false,reasons:[],warnings:['UNCHANGED_DRAFT'],details:[]};
   if(flags.material!==false){
    const audit=guardVariant(before,before,locks,true);
    c.guard.material=audit.material;
    if(audit.material.no_effect.length||audit.material.uncertain.length||audit.material.incomplete)
     c.guard.warnings.push('VERIFY_MATERIAL_CHANGE');
   }
   continue;
  }
  const after={ops:c.ops,size_mm:c.size_mm??result.scaling.candidate_mm,frame:c.frame};
  c.guard=guardVariant(before,after,locks,flags.material!==false);
  if(locks.some(({op})=>JSON.stringify(before.ops[op])!==JSON.stringify(after.ops[op]))){
   c.guard.blocked=true;c.guard.reasons.push('CONFIRMED_REFERENCE_MOVED');
  }
  if(c.limitations?.includes('CHECK_PATTERN_STOCK_CONFLICT')){
   c.guard.blocked=true;c.guard.reasons.push('CHECK_PATTERN_STOCK_CONFLICT');
  }
  if(c.preview.status!=='review'){
   c.guard.blocked=true;c.guard.reasons.push('PREVIEW_UNAVAILABLE');
  }
  // Only unverified differences may be referred for human/model review.
  // A conflicting lock or invalid geometry always vetoes the entire variant.
  const g=c.guard;
  const reviewable=code=>
   (flags.dimensions!==false&&code==='CRITICAL_SIZE_CHANGE'&&!locks.some(l=>l.op===0))||
   (flags.soft!==false&&code==='REQUIRED_OPERATION_CHANGED');
  if(g.blocked&&g.reasons.every(reviewable)){
   g.review_reasons=g.reasons;
   g.reasons=[];
   g.blocked=false;
   g.review_only=true;
   g.warnings.push(...g.review_reasons);
  }
  if(g.material?.uncertain.length||g.material?.incomplete)g.review_only=true;
 }
 const eligible=result.candidates.filter(c=>!c.guard.blocked&&c.preview.status==='review');
 result.summary.scores=eligible.slice().sort((a,b)=>b.preview.score-a.preview.score)
  .map(c=>[c.origin,Number(c.preview.score.toFixed(3))]);
 result.summary.rejected=result.candidates.filter(c=>c.guard.blocked).map(c=>[c.origin,c.guard.reasons]);
 result.summary.review_only=eligible.filter(c=>c.guard.review_only).map(c=>[c.origin,c.guard.warnings]);
 if(result.summary.stock_to_check&&!eligible.some(c=>JSON.stringify(c.ops[0])===JSON.stringify(result.summary.stock_to_check)))
  delete result.summary.stock_to_check;
 // Only propose a local correction. No persistence, no approval, no choice
 // between indistinguishable silhouettes with different hole treatments.
 const shortlist=eligible.filter(c=>c.origin!=='draft'&&!c.guard.review_only&&!c.guard.warnings.includes('CHECK_ADDED_OPERATIONS')&&
  !c.guard.warnings.includes('VERIFY_CHANGED_DIMENSIONS')&&
  !c.preview.warnings.some(w=>['NO_CHANGE_AT_GRID_RESOLUTION','CHECK_UNMATCHED_RIM_IN_SECTION'].includes(w))&&
  original.preview.status==='review'&&
  (c.origin==='anchored_profile'?c.preview.score>=original.preview.score-.005:
   c.origin==='outline_with_operations'&&c.preview.score>original.preview.score+.08));
 if(shortlist.length===1)return shortlist[0];
 return null;
}

// Preserve the source expression and its original locator only on the same
// operation, in the same slot. The ordinary compiler rechecks the bindings.
export function keepBindings(draft,proposal,locks){
 if(!locks.length)return proposal;
 const retained=new Set(locks.map(l=>l.op));
 for(const index of retained)proposal.ops[index]=structuredClone(draft.ops[index]);
 proposal.datum=structuredClone(draft.datum);
 proposal.views=structuredClone(draft.views??[]);
 proposal.evidence=structuredClone((draft.evidence??[]).filter(e=>locks.some(l=>l.op+1===e.op&&l.ref===e.ref)));
 return proposal;
}
