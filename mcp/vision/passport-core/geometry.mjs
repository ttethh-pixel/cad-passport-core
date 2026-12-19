import {isDeepStrictEqual} from 'node:util';

export const version='1.0.0';
const close=(a,b)=>Math.abs(a-b)<=1e-8*Math.max(1,Math.abs(a),Math.abs(b));
const keyOf=(f,k)=>`${f.id}.${k}`;
const facts=body=>new Map((body.features??[]).flatMap(f=>Object.entries(f.parameters??{}).map(([k,p])=>[keyOf(f,k),{feature:f,parameter:k,p}])));
const linked=(p)=>p?.provenance?.from??[];
const usable=p=>p&&['confirmed','derived'].includes(p.status);
const featureGraph=body=>new Map((body.features??[]).map(f=>[f.id,Array.isArray(f.depends_on)?f.depends_on:[]]));
const graphOf=rows=>new Map([...rows].map(([id,{p}])=>[id,Array.isArray(linked(p))?linked(p):[]]));

export function descendants(seeds,graph){
 const affected=new Set(seeds);
 for(let previous=-1;previous!==affected.size;){
  previous=affected.size;
  for(const [id,parents] of graph)if(parents.some(p=>affected.has(p)))affected.add(id);
 }
 return affected;
}

function evaluate(formula,values){
 if(formula==='identity'&&values.length===1)return values[0];
 if(formula==='half'&&values.length===1)return values[0]/2;
 if(formula==='sum'&&values.length>=2)return values.reduce((sum,n)=>sum+n,0);
 if(formula==='sub'&&values.length===2)return values[0]-values[1];
 return NaN;
}

// The caller still validates source/geometry. Arithmetic cannot confirm an unproved input.
export function provenanceIssues(body,{confirmedRefs=new Set()}={}){
 const rows=facts(body),graph=graphOf(rows),issues=[];
 for(const [id,{feature,parameter,p}] of rows){
  const proof=p?.provenance;if(!proof)continue;const parents=linked(p);
  const issue=(reason)=>issues.push({code:'DIMENSION_PROVENANCE',feature_id:feature.id,parameter,ref:id,reason,dependencies:parents});
  if(!['read','calculated','confirmed','assumed'].includes(proof.kind)||!Array.isArray(parents)||
     parents.some(ref=>typeof ref!=='string'||!rows.has(ref))||new Set(parents).size!==parents.length){issue('UNKNOWN_DEPENDENCY');continue;}
  if(parents.some(ref=>descendants([id],graph).has(ref))){issue('CYCLIC_DEPENDENCY');continue;}
  if(proof.invalidated_by?.length){issue('SOURCE_CHANGED');continue;}
  if(parents.length&&!['calculated','read'].includes(proof.kind)){issue('DEPENDENCY_KIND_MISMATCH');continue;}
  if(proof.kind==='read'&&(!p.candidate_ids?.length||p.status!=='confirmed'||parents.length&&proof.formula!=='identity')){issue('READING_UNPROVED');continue;}
  if(proof.kind==='calculated'||parents.length){
   const inputs=parents.map(ref=>rows.get(ref).p);
   if(!parents.length||!usable(p)||proof.kind==='calculated'&&p.status!=='derived'||
      inputs.some(x=>!usable(x)||x.status==='derived'&&!x.provenance||x.unit!==p.unit||!Number.isFinite(x.value))||
      !Number.isFinite(p.value)||!close(evaluate(proof.formula,inputs.map(x=>x.value)),p.value))issue('FORMULA_OR_SOURCE_UNPROVED');
  }else if(proof.kind==='confirmed'&&!(p.status==='confirmed'&&p.candidate_ids?.length===1&&confirmedRefs.has(p.candidate_ids[0])))issue('CONFIRMATION_UNPROVED');
  else if(proof.kind==='assumed'&&p.status!=='assumed')issue('ASSUMPTION_STATUS_MISMATCH');
 }
 const blocked=descendants(issues.map(i=>i.ref),graph);
 for(const id of blocked){if(issues.some(i=>i.ref===id))continue;const {feature,parameter}=rows.get(id);
  issues.push({code:'DIMENSION_PROVENANCE',feature_id:feature.id,parameter,ref:id,reason:'DEPENDENCY_UNPROVED',dependencies:graph.get(id)});}
 const featureDependencies=featureGraph(body);
 for(const f of body.features??[]){
  const parents=f.depends_on;if(parents===undefined)continue;
  if(!Array.isArray(parents)||parents.some(id=>typeof id!=='string'||!featureDependencies.has(id))||new Set(parents).size!==parents.length||parents.some(id=>descendants([f.id],featureDependencies).has(id)))
   issues.push({code:'GEOMETRY_FEATURE_DEPENDENCY',feature_id:f.id,dependencies:parents,reason:'UNKNOWN_OR_CYCLIC'});
 }
 return issues;
}

const signature=p=>p&&[p.value,p.unit,p.status,p.candidate_ids,p.source_ref,p.source_box,p.locator,p.requirement_ids,p.source,p.provenance?.kind,p.provenance?.from,p.provenance?.formula];
const readingSignature=r=>r&&[r.id,r.text,r.role,r.kind,r.box];
const refsIn=(value,refs)=>typeof value==='string'?refs.has(value):Array.isArray(value)?value.some(v=>refsIn(v,refs)):
 value&&typeof value==='object'?Object.values(value).some(v=>refsIn(v,refs)):false;

// Requires the adapter's current-revision check before calling. No revision or source IDs are accepted from the model here.
export function invalidateDependentFacts(previous,body,{oldReadings=[],readings=[],revision}={}){
 if(!previous)return {body,invalidated:[],features:[],steps:[]};
 const before=facts(previous),next=facts(body),oldById=new Map(oldReadings.map(r=>[r.id,r])),newById=new Map(readings.map(r=>[r.id,r]));
 const changed=new Set(),changedDeclarations=new Set();
 const context=(b,f,p)=>[f.view_ids,(b.passport?.views??[]).filter(v=>f.view_ids?.includes(v.id)),(b.passport?.engineering?.frames??[]).filter(v=>f.view_ids?.includes(v.view_id)),(b.passport?.source_requirements??[]).filter(r=>p?.requirement_ids?.includes(r.id))];
 for(const [id,{p:old,feature}] of before){
  const current=next.get(id)?.p;
  if(old?.provenance&&!isDeepStrictEqual([old.provenance.kind,old.provenance.from,old.provenance.formula],[current?.provenance?.kind,current?.provenance?.from,current?.provenance?.formula])){
   if(current&&!current.provenance)current.provenance=structuredClone(old.provenance);
   else if(current)changedDeclarations.add(id);
   changed.add(id);
  }
  if(!isDeepStrictEqual(signature(old),signature(current))||next.get(id)&&!isDeepStrictEqual(context(previous,feature,old),context(body,next.get(id).feature,current))||(old?.candidate_ids??[]).some(ref=>
    !isDeepStrictEqual(readingSignature(oldById.get(ref)),readingSignature(newById.get(ref)))||
    !previous.ignored_ids?.includes(ref)&&body.ignored_ids?.includes(ref)))changed.add(id);
 }
 const graph=graphOf(next),affected=descendants(changed,graph),invalidated=[];
 for(const id of affected){
  const row=next.get(id);if(!row?.p?.provenance||!changedDeclarations.has(id)&&(!graph.get(id)?.length||!graph.get(id).some(p=>affected.has(p))))continue;
  const causes=[...changed].filter(ref=>ref!==id&&descendants([ref],graph).has(id));
  if(changedDeclarations.has(id))causes.push(id);
  if(!causes.length)continue;
  row.p.status='estimated';row.p.provenance={...row.p.provenance,invalidated_by:causes,invalidated_revision:revision};invalidated.push(id);
 }
 const featureIds=new Set([...affected].map(id=>next.get(id)?.feature.id).filter(Boolean));
 for(const op of body.passport?.engineering?.construction??[])if(refsIn(op,affected))featureIds.add(op.feature_id);
 const priorDependencies=featureGraph(previous),currentDependencies=featureGraph(body);
 for(const [id,parents] of currentDependencies)if(!isDeepStrictEqual(priorDependencies.get(id),parents))featureIds.add(id);
 const affectedFeatures=descendants(featureIds,currentDependencies);
 const steps=(body.passport?.steps??[]).filter(step=>step.feature_ids?.some(id=>affectedFeatures.has(id))).map(step=>step.id);
 return {body,invalidated,features:[...affectedFeatures],steps,changed:[...changed]};
}

// Input observations are already scoped to reviewed views, with exclusions proven by the adapter.
export function contourIssues({groups,observations}){
 const issues=[];
 for(const group of groups){
  const linked=observations.filter(o=>group.feature_ids.includes(o.feature_id));
  if(group.planned!==group.count)issues.push({code:'CONTOUR_PLANNED_COUNT',source:group.source,feature_ids:group.feature_ids,expected:group.count,actual:group.planned});
  const views=new Map();
  for(const o of linked){
   if(!views.has(o.view_id))views.set(o.view_id,[]);
   const list=views.get(o.view_id);
   if(!list.some(x=>Math.hypot(x.center[0]-o.center[0],x.center[1]-o.center[1])<3))list.push(o);
  }
  if(!views.size){issues.push({code:'CONTOUR_GROUP_UNKNOWN',source:group.source,feature_ids:group.feature_ids,expected:group.count,box:group.box});continue;}
  for(const [view_id,rows] of views){
   if(rows.length!==group.count)issues.push({code:'CONTOUR_VIEW_COUNT',source:group.source,feature_ids:group.feature_ids,view_id,expected:group.count,actual:rows.length,contour_ids:rows.map(o=>o.id),box:group.box});
   const radii=rows.map(o=>o.radius);
   if(radii.some(r=>!Number.isFinite(r)||r<=0)||Math.max(...radii)-Math.min(...radii)>Math.max(2,.1*Math.max(...radii)))
    issues.push({code:'CONTOUR_FORM_CONFLICT',source:group.source,feature_ids:group.feature_ids,view_id,contour_ids:rows.map(o=>o.id),radii_px:radii,box:group.box});
  }
 }
 return issues;
}
