import {createHash} from 'node:crypto';
import {checkRevision,checkSupportId} from './v1.mjs';
import {contourIssues,evaluateFormula,provenanceIssues} from './geometry.mjs';
import {normalizeSourceObservation} from './source-observations.mjs';
import {coordinateCandidate,geometryCompleteness} from './coordinate-geometry.mjs';
import {checkExteriorSupport} from './exterior-support.mjs';

export const preparationVersion='1.2.0';
const identity=value=>typeof value==='string'&&value.trim().length>0;
const unique=values=>Array.isArray(values)&&values.every(identity)&&new Set(values).size===values.length;
const validBox=(box,sheet)=>Array.isArray(box)&&box.length===4&&box.every(Number.isFinite)&&
  box[0]>=0&&box[1]>=0&&box[2]>0&&box[3]>0&&box[0]+box[2]<=sheet.width&&box[1]+box[3]<=sheet.height;
const keyOf=value=>value?.parameter;
const fieldOf=(row,role)=>row?.fields.find(f=>f.role===role);
const centerInView=(row,view)=>{const [x,y,w,h]=row.box,[a,b,c,d]=view.box;return x+w/2>=a&&x+w/2<=a+c&&y+h/2>=b&&y+h/2<=b+d;};
const sourceField=(ref,field)=>field==='nominal'?ref:ref+'.'+field;
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?
  Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const digest=value=>createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const reviewedView=(views,id)=>views.find(v=>v.id===id&&v.reviewed&&['view','section','detail','isometry'].includes(v.kind));
const within=(box,outer)=>box[0]>=outer[0]&&box[1]>=outer[1]&&box[0]+box[2]<=outer[0]+outer[2]&&box[1]+box[3]<=outer[1]+outer[3];

function validateCatalogue(evidence,proposal){
  const scope=checkRevision(evidence?.scope,proposal?.scope);
  if(!scope.ok)return scope.reason;
  const sheet=evidence.sheet;
  if(!identity(sheet?.id)||!(sheet.width>0&&sheet.height>0)||!Number.isFinite(sheet.width)||!Number.isFinite(sheet.height))
    return 'SHEET_REQUIRED';
  const fields=['views','readings','support_options','required_parameters','groups','contours'];
  for(const field of fields)if(!Array.isArray(evidence[field]))return 'CATALOGUE_REQUIRED';
  if(!unique(evidence.views.map(v=>v?.id))||!unique(evidence.readings.map(r=>r?.id))||
    !unique(evidence.support_options.map(s=>s?.id))||!unique(evidence.required_parameters.map(keyOf))||
    !unique(evidence.groups.map(g=>g?.source))||!unique(evidence.contours.map(c=>c?.id)))return 'CATALOGUE_ID_AMBIGUOUS';
  if(!Array.isArray(proposal.parameters)||!unique(proposal.parameters.map(keyOf)))return 'PARAMETER_PROPOSAL_INVALID';
  if(!evidence.required_parameters.length||evidence.required_parameters.some(r=>
    !/^[^.]+\.[^.]+$/u.test(r.parameter)||!['overall','coordinate','group','formula','unresolved'].includes(r.proof)||!identity(r.field)))return 'PARAMETER_REQUIREMENT_INVALID';
  const viewIds=new Set(evidence.views.map(v=>v.id));
  if(evidence.views.some(v=>typeof v.reviewed!=='boolean'||!Array.isArray(v.box)||!validBox(v.box,sheet)))return 'VIEW_CATALOGUE_INVALID';
  if(evidence.readings.some(r=>r.sheet_id!==sheet.id||r.scope&&!checkRevision(evidence.scope,r.scope).ok||!validBox(r.box,sheet)||
    (r.view_id!=null&&!viewIds.has(r.view_id))))return 'READING_SCOPE_INVALID';
  if(evidence.support_options.some(s=>s.sheet_id!==sheet.id||!viewIds.has(s.view_id)||
    !evidence.readings.some(r=>r.id===s.ref)||s.scope&&!checkRevision(evidence.scope,s.scope).ok))return 'SUPPORT_SCOPE_INVALID';
  if(evidence.contours.some(c=>c.sheet_id!==sheet.id||c.scope&&!checkRevision(evidence.scope,c.scope).ok||
    (!viewIds.has(c.view_id)&&!(c.view_id==null&&c.status!=='observed'))||
    !Array.isArray(c.box)||!validBox(c.box,sheet)))return 'CONTOUR_SCOPE_INVALID';
  if(evidence.groups.some(g=>!Array.isArray(g.box)||!validBox(g.box,sheet)||!unique(g.feature_ids)||!g.feature_ids.length||
     !unique(g.view_ids)||!g.view_ids.length||g.view_ids.some(v=>!viewIds.has(v))||!Number.isSafeInteger(g.count)||g.count<1))
    return 'CONTOUR_GROUP_INVALID';
}

function readingParameter(row,field){
  const value=fieldOf(row,field);
  return {value:value.value,unit:value.unit,status:'confirmed',
    candidate_ids:[row.id],source_ref:sourceField(row.id,field),source_box:row.box,
    provenance:{kind:'read'}};
}

function question(scope,requirement,reason,candidates){
  const evidence_key=digest({source_sha256:scope.source_sha256,requirement,reason,candidates});
  return {id:'q-'+evidence_key.slice(0,20),scope:structuredClone(scope),parameter:requirement.parameter??null,
    ...(requirement.ref&&{ref:requirement.ref,box:requirement.box}),view_id:requirement.view_id??null,reason,evidence_key,candidates,
    choices:candidates.some(c=>c.selectable)?['select','unknown']:['unknown']};
}

function candidateFor(row,support,field){
  const value=fieldOf(row,field);
  return {ref:row.id,raw:row.raw,field,view_id:support.view_id,support_id:support.id,axis:support.axis,
    box:row.box,value:value.value,unit:value.unit,anchors_px:support.anchors_px,extension_ids:support.extension_ids,
    ...(support.supports&&{supports:support.supports}),...(support.outer_support&&{outer_support:support.outer_support}),
    ...(support.projection_view_id&&{projection_view_id:support.projection_view_id}),...(support.shaft_segments&&{shaft_segments:support.shaft_segments})};
}

function resolveGroups(evidence,readings,issues){
  const circles=evidence.contours.filter(c=>c.kind==='circle'&&c.status==='observed');
  const valid=new Set();
  for(const group of evidence.groups){
    const groupRequirements=evidence.required_parameters.filter(r=>r.proof==='group'&&r.source_ref===group.source&&
      group.feature_ids.includes(r.parameter.split('.')[0]));
    if(group.feature_ids.length!==1||!['nominal',...(group.count===1&&evidence.geometry_review?[]:['count'])].every(field=>groupRequirements.some(r=>r.field===field))){
      issues.push({code:'CONTOUR_PARAMETER_CATALOGUE_REQUIRED',source:group.source});
      continue;
    }
    const row=readings.get(group.source);
    const count=fieldOf(row,'count');
    const implicitSingle=Boolean(evidence.geometry_review)&&group.count===1&&row?.status==='read'&&row.kind==='diameter'&&!count;
    if(row?.status!=='read'||row.kind!=='diameter'||!group.view_ids.includes(row.view_id)||(!implicitSingle&&(count?.value!==group.count||count.unit!=='pcs'))){
      issues.push({code:'CONTOUR_COUNT_SOURCE_UNPROVED',source:group.source});
      continue;
    }
    const members=circles.filter(c=>group.feature_ids.includes(c.feature_id));
    const errors=contourIssues({groups:[{...group,planned:group.count}],observations:members});
    for(const view of group.view_ids)if(!members.some(c=>c.view_id===view))
      errors.push({code:'CONTOUR_VIEW_MISSING',source:group.source,view_id:view});
    if(members.some(c=>{const view=reviewedView(evidence.views,c.view_id);return !group.view_ids.includes(c.view_id)||!view||!within(c.box,view.box);}))
      errors.push({code:'CONTOUR_VIEW_UNPROVED',source:group.source});
    if(evidence.groups.some(other=>other.source!==group.source&&other.feature_ids.some(id=>group.feature_ids.includes(id))))
      errors.push({code:'CONTOUR_GROUP_AMBIGUOUS',source:group.source});
    if(errors.length)issues.push(...errors);else valid.add(group.source);
  }
  for(const contour of evidence.contours){
    if(contour.status==='excluded'&&identity(contour.exclusion_proof))continue;
    if(evidence.geometry_review&&contour.kind==='profile'&&contour.status==='observed')continue;
    // Non-circular observations remain visible for the next geometry profile.
    if(contour.kind!=='circle'||contour.status!=='observed'||
       !evidence.groups.some(g=>g.feature_ids.includes(contour.feature_id)&&g.view_ids.includes(contour.view_id)))
      issues.push({code:'CONTOUR_UNRESOLVED',id:contour.id,view_id:contour.view_id});
  }
  return valid;
}

// Preparation owns the draft values; adapters supply independently established
// source geometry, scope, coverage and the required parameter/feature catalogue.
// Proposals select evidence IDs; they never supply engineering values.
export function preparePassport(evidence,proposal,operatorSelections=[]){
  const problem=validateCatalogue(evidence,proposal);
  const base={scope:structuredClone(evidence?.scope),ready_for_passport:false,ready_for_construction:false};
  if(problem)return {...base,state:'blocked',issues:[{code:problem}],questions:[],body:null};
  const readings=new Map(evidence.readings.map(row=>[row.id,normalizeSourceObservation(row)]));
  const issues=[],questions=[],parameters=new Map(),features=new Map();
  const selected=new Map(proposal.parameters.map(p=>[p.parameter,p]));
  const requirements=new Set(evidence.required_parameters.map(keyOf));
  const groupProof=resolveGroups(evidence,readings,issues);
  for(const row of readings.values())if(!['read','excluded'].includes(row.status)){
    issues.push({code:'READING_UNRESOLVED',ref:row.id,view_id:row.view_id,box:row.box,reason:row.status});
    questions.push(question(evidence.scope,{ref:row.id,view_id:row.view_id,box:row.box,raw:row.raw},'READING_UNRESOLVED',[]));
  }
  if(evidence.coverage_complete!==true||evidence.views.some(v=>!v.reviewed))
    issues.push({code:'SHEET_COVERAGE_UNCONFIRMED'});
  for(const p of proposal.parameters)if(!requirements.has(p.parameter)||Object.hasOwn(p,'value'))
    issues.push({code:'PARAMETER_PROPOSAL_INVALID',parameter:p.parameter});

  const pending=[];
  const ordered=[...evidence.required_parameters].sort((a,b)=>Number(a.proof==='coordinate')-Number(b.proof==='coordinate'));
  for(const req of ordered){
    const [feature,name]=req.parameter.split('.');
    if(!features.has(feature))features.set(feature,{id:feature,required:[],view_ids:[],parameters:{}});
    const item=features.get(feature);
    item.required.push(name);
    if(req.view_id&&!item.view_ids.includes(req.view_id))item.view_ids.push(req.view_id);
    const put=value=>{item.parameters[name]=value;parameters.set(req.parameter,value);};
    if(req.proof==='formula'){pending.push({req,put});continue;}

    const proposalRow=selected.get(req.parameter);
    const considered=evidence.support_options.filter(s=>{
      const row=readings.get(s.ref);
      return (req.proof==='overall'&&s.kind!=='coordinate'||req.proof==='coordinate'&&s.kind==='coordinate')&&req.field==='nominal'&&row?.status==='read'&&row.kind==='linear'&&
        (row.view_id===req.view_id||req.proof==='overall'&&row.view_id==null&&evidence.source_geometry)&&s.view_id===req.view_id&&s.axis===req.axis&&
        reviewedView(evidence.views,req.view_id)&&(!req.source_ref||req.source_ref===s.ref)&&
        fieldOf(row,req.field)?.unit==='mm';
    }).map(s=>{
      const coordinateOptions=evidence.support_options.filter(o=>o.kind==='coordinate'&&o.ref===s.ref&&o.view_id===s.view_id&&o.axis===s.axis&&o.status==='candidate');
      let check=req.proof==='coordinate'?(coordinateOptions.length===1?coordinateCandidate(evidence,req,s,readings.get(s.ref),parameters):
        {ok:false,reason:'COORDINATE_SUPPORT_AMBIGUOUS'}):
        checkSupportId(evidence.support_options,{support_id:s.id,ref:s.ref,view:s.view_id,axis:s.axis},{overallPair:true});
      const row=readings.get(s.ref),view=reviewedView(evidence.views,s.view_id);
      const needsExterior=req.proof==='overall'&&(evidence.geometry_review||evidence.source_geometry)&&(row.view_id==null||!centerInView(row,view));
      const exterior=check.ok&&needsExterior?checkExteriorSupport(evidence,s,row.original):null;
      if(exterior&&!exterior.ok)check=exterior;
      return {...candidateFor(row,s,req.field),selectable:check.ok,...(exterior?.ok&&{source_view_proof:exterior}),...(check.ok&&req.proof==='coordinate'&&{coordinate:check}),...(!check.ok&&{reason:check.reason})};
    }).sort((a,b)=>a.ref.localeCompare(b.ref)||a.support_id.localeCompare(b.support_id));
    const eligible=considered.filter(c=>c.selectable);
    const supportQuestion=question(evidence.scope,req,'SUPPORT_NOT_PROVED',considered);
    const operatorChoice=Array.isArray(operatorSelections)&&operatorSelections.find(d=>d.operator_confirmed===true&&
      checkRevision(evidence.scope,d.scope).ok&&d.evidence_key===supportQuestion.evidence_key&&d.question_id===supportQuestion.id);
    const selectedOption=proposalRow&&eligible.find(c=>c.ref===proposalRow.ref&&c.support_id===proposalRow.support_id);
    // A model selection can identify a unique proved pair. Competing pairs
    // require a separately authenticated operator decision on current evidence.
    const chosen=eligible.length===1&&considered.length===1?(proposalRow?selectedOption:eligible[0]):operatorChoice&&
      eligible.find(c=>c.ref===operatorChoice.ref&&c.support_id===operatorChoice.support_id&&
        (!proposalRow||c===selectedOption));
    if(chosen&&!Object.hasOwn(proposalRow??{},'value')){
      put({...readingParameter(readings.get(chosen.ref),req.field),binding:chosen});
      continue;
    }
    const group=req.proof==='group'&&evidence.groups.find(g=>g.source===req.source_ref&&g.feature_ids.includes(feature)&&g.view_ids.includes(req.view_id));
    if(group&&group.feature_ids.length===1&&groupProof.has(group.source)&&fieldOf(readings.get(group.source),req.field)&&['nominal','count','through','depth'].includes(req.field)&&
       (!proposalRow||proposalRow.ref===group.source&&!Object.hasOwn(proposalRow,'value'))){
      put({...readingParameter(readings.get(group.source),req.field),binding:{kind:'contour_group',source:group.source,
        feature_id:feature,view_ids:group.view_ids,contour_ids:evidence.contours.filter(c=>c.kind==='circle'&&c.status==='observed'&&
          group.feature_ids.includes(c.feature_id)&&group.view_ids.includes(c.view_id)).map(c=>c.id)}});
      continue;
    }
    const row=readings.get(req.source_ref);
    const reason=['overall','coordinate'].includes(req.proof)?'SUPPORT_NOT_PROVED':req.proof==='group'?'CONTOUR_LINK_UNPROVED':'PARAMETER_BINDING_REQUIRED';
    const candidates=considered.length?considered:row?[{ref:row.id,field:req.field,view_id:row.view_id,box:row.box}]:[];
    questions.push(question(evidence.scope,req,reason,candidates));
    put({value:null,status:'ambiguous',...(row&&{source_ref:sourceField(row.id,req.field),source_box:row.box})});
  }

  // Resolve formulas only from proven facts. A stalled dependency stays
  // pending; it does not become a new guessed engineering dimension.
  const remaining=[...pending];
  while(remaining.length){
    const pendingCount=remaining.length;
    for(let i=remaining.length-1;i>=0;i--){
      const {req,put}=remaining[i];
      if(!unique(req.from)||!req.from.length)continue;
      const inputs=req.from.map(ref=>parameters.get(ref));
      if(inputs.some(p=>!p||!['confirmed','derived'].includes(p.status)||!Number.isFinite(p.value))||
         inputs.some(p=>p.unit!==inputs[0].unit))continue;
      const value=evaluateFormula(req.formula,inputs.map(p=>p.value));
      if(!Number.isFinite(value))continue;
      put({value,unit:inputs[0].unit,status:'derived',provenance:{kind:'calculated',from:req.from,formula:req.formula}});
      remaining.splice(i,1);
    }
    if(remaining.length===pendingCount)break;
  }
  for(const {req,put} of remaining){
    put({value:null,status:'ambiguous',provenance:{kind:'calculated',from:req.from,formula:req.formula}});
    issues.push({code:'DEPENDENCY_UNPROVED',parameter:req.parameter,dependencies:req.from});
  }
  const body={candidate_ids:[...readings.keys()],ignored_ids:[...readings.values()].filter(r=>r.status==='excluded').map(r=>r.id),
    features:[...features.values()],passport:{views:structuredClone(evidence.views),gaps:questions.map(q=>({parameter:q.parameter,reason:q.reason}))}};
  const used=new Set([...parameters.values()].filter(p=>p.status==='confirmed').map(p=>p.source_ref));
  for(const row of readings.values())if(row.status==='read')for(const field of row.fields){
    if(!used.has(sourceField(row.id,field.role)))issues.push({code:'READING_FIELD_UNASSIGNED',ref:row.id,field:field.role,view_id:row.view_id,box:row.box});
  }
  // Existing core verifies arithmetic, sources and cycles for proved parameters.
  issues.push(...provenanceIssues(body));
  if(evidence.geometry_review){
    const geometryIssues=geometryCompleteness(evidence,parameters);
    issues.push(...geometryIssues);
    for(const error of geometryIssues){
      const contour=evidence.contours.find(c=>c.id===error.id);
      const feature=Array.isArray(evidence.geometry_review.features)?evidence.geometry_review.features.find(f=>f?.id===error.feature_id):null;
      const diameter=parameters.get(feature?.diameter_parameter);
      const row=readings.get(diameter?.source_ref);
      if(['HOLE_EXTENT_UNPROVED','GEOMETRY_DIAMETER_LEADER_UNPROVED','GEOMETRY_LOCATION_INCOMPLETE','GEOMETRY_CONTOUR_UNPROVED'].includes(error.code)){
        const parameter=error.parameter??(error.code==='HOLE_EXTENT_UNPROVED'?feature?.through_parameter:feature?.diameter_parameter)??null;
        questions.push(question(evidence.scope,{parameter,view_id:contour?.view_id??row?.view_id,
          ref:contour?.id??row?.id,box:contour?.box??row?.box},error.code,[]));
      }
    }
    body.passport.gaps=questions.map(q=>({parameter:q.parameter,reason:q.reason}));
    body.passport.geometry_review=structuredClone(evidence.geometry_review);
    body.passport.source_scope=structuredClone(evidence.scope);
    if(Array.isArray(evidence.geometry_review.features))for(const feature of body.features){
      const geometry=evidence.geometry_review.features.find(f=>f?.id===feature.id);
      if(geometry)feature.geometry=structuredClone(geometry);
    }
  }
  const ready=!issues.length&&!questions.length;
  return {...base,state:ready?'ready_for_passport':questions.length?'needs_clarification':'blocked',
    ready_for_passport:ready,body,readings:[...readings.values()],observed_contours:structuredClone(evidence.contours),
    issues,questions,operatorSelections:structuredClone(operatorSelections)};
}

// Strict admission for new product integration. The historical draft API stays
// compatible, but cannot be mistaken for the full engineering admission.
export function prepareCompletePassport(evidence,proposal,operatorSelections=[]){
  const result=preparePassport(evidence,proposal,operatorSelections);
  if(!evidence?.geometry_review)return {...result,ready_for_passport:false,passport_admitted:false,state:'blocked',
    issues:[...result.issues,{code:'GEOMETRY_REVIEW_REQUIRED'}]};
  return {...result,passport_admitted:result.ready_for_passport};
}

export function applyPreparationAnswer(evidence,proposal,previous,answer){
  const scope=checkRevision(evidence?.scope,answer?.scope);
  if(!scope.ok)return scope;
  const previousSelections=previous?.operatorSelections??[];
  const current=preparePassport(evidence,proposal,previousSelections);
  const saved=previous?.questions?.find(q=>q.id===answer.question_id);
  const question=current.questions.find(q=>q.id===answer.question_id);
  if(!saved||!question||!checkRevision(evidence.scope,saved.scope).ok||saved.evidence_key!==question.evidence_key||answer.evidence_key!==question.evidence_key)
    return {ok:false,reason:'QUESTION_EVIDENCE_CHANGED'};
  if(answer.operator_confirmed!==true)return {ok:false,reason:'OPERATOR_CONFIRMATION_REQUIRED'};
  if(answer.choice==='unknown')return {ok:true,proposal:structuredClone(proposal),result:current,decision:'unknown',
    operatorDecision:{scope:structuredClone(evidence.scope),question_id:question.id,evidence_key:question.evidence_key,choice:'unknown'}};
  const selected=question.candidates.find(c=>c.selectable&&c.ref===answer.ref&&c.support_id===answer.support_id);
  if(answer.choice!=='select'||!selected)return {ok:false,reason:'SUPPORT_NOT_PROVED'};
  const next=structuredClone(proposal);
  next.parameters=next.parameters.filter(p=>p.parameter!==question.parameter);
  next.parameters.push({parameter:question.parameter,ref:selected.ref,support_id:selected.support_id});
  const operatorSelections=[...previousSelections.filter(d=>d.question_id!==question.id),{
    scope:structuredClone(evidence.scope),question_id:question.id,evidence_key:question.evidence_key,
    ref:selected.ref,support_id:selected.support_id,operator_confirmed:true}];
  const result=preparePassport(evidence,next,operatorSelections);
  return {ok:true,proposal:next,result,decision:'select'};
}

// The same authenticated support answer mechanism is used by both products.
export function applyCompletePreparationAnswer(evidence,proposal,previous,answer){
  const response=applyPreparationAnswer(evidence,proposal,previous,answer);
  if(!response.ok)return response;
  return {...response,result:prepareCompletePassport(evidence,response.proposal,response.result.operatorSelections)};
}
