import {draftBindings,checkRules} from './repair.mjs';
import {semantics} from './layers.mjs';
import {valid} from './regions.mjs';
const text=(s,n=500)=>typeof s==='string'&&s.trim().length>0&&s.length<=n;
export function stage(r,g,d){
 if(!d||!text(d.description,3000)||!text(d.datum,600)||!Array.isArray(d.views)||!d.views.length||d.views.length>30||
    !Array.isArray(d.gaps)||!d.gaps.every(t=>text(t))||!Array.isArray(d.size_mm)||d.size_mm.length!==3||!d.size_mm.every(v=>Number.isFinite(v)&&v>0))
   throw Error('Expected description, datum, views, gaps and positive XYZ size_mm');
 const {features,source_requirements,rejected,issues}=draftBindings(r,d.rows);
 if(!features.length)return {saved:false,rejected,issues,next:'tflex_review_bindings'};
 const ids=new Set(),views=[],unresolved=[...d.gaps];
 for(const v of d.views){
  const id=v.id,detected=g.views.find(q=>q.id===id);
  if(!text(id,80)||ids.has(id)||!['view','section','detail','isometry','title','notes'].includes(v.kind)||(!v.box&&!detected)){
   unresolved.push('CHECK_VIEW '+String(id));continue;
  }
  ids.add(id);
  views.push({id,kind:v.kind,box:valid(v.box??detected.box,r.source),reviewed:v.reviewed===true,label:text(v.label)?v.label:id});
 }
 if(!views.length)return {saved:false,rejected,issues,unresolved,next:'tflex_detect_views'};
 for(const f of features){
  const missing=f.view_ids.filter(id=>!ids.has(id));
  if(missing.length)unresolved.push('UNLINKED_VIEW '+f.id+' '+missing.join(','));
  f.view_ids=f.view_ids.filter(id=>ids.has(id));
 }
 const rules=checkRules({...r,body:{...r.body,features}},d.rules??[]);
 for(const item of rejected)unresolved.push('BINDING '+item.index+' '+item.reason);
 for(const item of rules.rejected)unresolved.push('RULE '+item.index+' '+item.reason);
 const steps=[];
 for(const [i,o] of (d.operations??[]).entries()){
  if(!features.some(f=>f.id===o.feature)||!text(o.operation,1400)||!text(o.check,700)){unresolved.push('OPERATION '+(i+1));continue;}
  steps.push({id:'step_'+(i+1),operation:o.operation,feature_ids:[o.feature],check:o.check});
 }
 const gaps=unresolved.map(question=>({question,box:[0,0,r.source.width,r.source.height]}));
 const passport={views,source_requirements,steps,gaps,interpretation:{datum:d.datum,size_mm:d.size_mm,description:d.description,
  rules:rules.valid,rejected_rules:rules.rejected,rejected_rows:rejected}};
 const candidate_ids=r.ocr.candidates.map(c=>c.id);
 const labels=semantics({...r,body:{...r.body,passport}});
 const ignored_ids=labels.filter(t=>t.confirmed_service).map(t=>t.id);
 return {body:{features,candidate_ids,ignored_ids,passport},issues,rejected,rules,unresolved};
}
