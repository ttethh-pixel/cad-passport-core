import {describeOperation,validateOperation,validateValue} from './catalog.mjs';
import {planAxialSection} from './axial-section-plan.mjs';
import {planLobedFlange} from './lobed-flange-plan.mjs';
import {compileBuildPlan} from './workflows.mjs';
import {measuredStepOutput,readStepMeasurement,stepOutputBinding} from './operation-output.mjs';

const object = properties=>({type:'object',additionalProperties:false,properties});
const numeric = {type:'number'};
const tolerance = {type:'number',minimum:0};
const xyz = {type:'array',items:numeric,minItems:3,maxItems:3};
const text = {type:'string',minLength:1};
const boundsSchema = {...object({min_mm:xyz,max_mm:xyz,tolerance_mm:tolerance}),required:['min_mm','max_mm']};
const selectorSchema = {...object({kind:{type:'string',enum:['edge','face']},bounds:boundsSchema,surface_type:text}),
  required:['kind','bounds']};
const metrics = {
  body_count:{type:'integer',minimum:0},volume_mm3:{type:'number',minimum:0},size_mm:xyz,
  volume_delta_mm3:numeric,tolerance_mm:tolerance,tolerance_mm3:tolerance,
};
const materialSample={...object({point_mm:xyz,enclosure:{type:'string',enum:['inside','outside']}}),
  required:['point_mm','enclosure']};
const materialExpected={...object({samples:{type:'array',items:materialSample,minItems:1,maxItems:64}}),required:['samples']};
const checkSchema = {...object({after:text,scope:{type:'string',enum:['result_body','model','face','edge','material']}}),
  required:['after','scope']};
const refGroups = ['operations','profiles','nodes','planes','paths','sketches','lcss'];
export function emptyPassportConstruction(context){
  return refGroups.every(key=>Array.isArray(context?.[key])&&
    (key==='planes'?context[key].every(plane=>plane.type==='StandardWorkplane'):context[key].length===0));
}
const sameRef = (a,b)=>['document_id','revision','kind','id','body_index','face_index','edge_index'].every(key=>a[key]===b[key]);
const isRef = value=>['document_id','revision','kind','id'].every(key=>Object.hasOwn(value,key));

function validateSelector(value){
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Topology selector required');
  const {target,...fields}=value;
  if(!target||typeof target!=='object'||Array.isArray(target))throw Error('Topology selector target required');
  return {...validateValue(selectorSchema,fields),target};
}
export function selectorRef(value){
  const selector=validateSelector(value);
  const {kind,target,bounds,surface_type}=selector;
  if(!isRef(target)||target.kind!=='operation'||typeof target.document_id!=='string'||!Number.isInteger(target.revision)||!Number.isInteger(target.id))
    throw Error('Topology selector requires an operation or an earlier operation step');
  if(bounds.min_mm.some((x,i)=>x>bounds.max_mm[i]))throw Error('Topology selector bounds must be ordered');
  if(kind==='edge'&&surface_type!==undefined)throw Error('surface_type applies to faces only');
  return {...target,kind,body_index:0,[kind+'_index']:0};
}

export async function resolveBuildArguments(value,{document,topologyOf,currentRef,stepRefs=new Map(),stepMeasures=new Map(),stepKinds=new Map()}) {
  const resolve=item=>resolveBuildArguments(item,{document,topologyOf,currentRef,stepRefs,stepMeasures,stepKinds});
  if(Array.isArray(value)){
    const items=[];
    for(const item of value)items.push(await resolve(item));
    return items;
  }
  if(!value||typeof value!=='object')return value;
  if(Object.hasOwn(value,'$step')){
    const binding=stepOutputBinding(stepKinds.get(value.$step),value.path);
    if(binding.kind==='measured'){
      return readStepMeasurement(binding,stepMeasures.get(value.$step),value.$step,value.path);
    }
    const ref=stepRefs.get(value.$step);
    if(!ref)throw Error('BUILD_PLAN_STEP_RESULT_MISSING');
    return currentRef(ref);
  }
  if(isRef(value))return currentRef(value);
  if(Object.hasOwn(value,'$select')){
    const {kind,target,bounds,surface_type}=value.$select;
    const source=await resolve(target);
    const tolerance=bounds.tolerance_mm??.001;
    const near=(actual,wanted)=>Array.isArray(actual)&&actual.length===3&&
      actual.every((x,i)=>Number.isFinite(x)&&Math.abs(x-wanted[i])<=tolerance);
    const matches=(await topologyOf(kind,source)).filter(row=>row.ref?.kind===kind&&
      row.ref.id===source.id&&row.ref.document_id===document.document_id&&row.ref.revision===document.revision&&
      (surface_type===undefined||row.surface_type===surface_type)&&
      near(row.min_mm,bounds.min_mm)&&near(row.max_mm,bounds.max_mm));
    if(matches.length!==1)throw Error(matches.length?'BUILD_PLAN_TOPOLOGY_AMBIGUOUS':'BUILD_PLAN_TOPOLOGY_MISSING');
    return matches[0].ref;
  }
  const entries=[];
  for(const [key,item] of Object.entries(value))entries.push([key,await resolve(item)]);
  return Object.fromEntries(entries);
}

export async function checkAxialBuildPlan({axial_stations_mm,document_id,expected_revision,...other},dependencies){
  if(Object.keys(other).length)throw Error('Pass axial_stations_mm or explicit steps, not both');
  const axial=planAxialSection(axial_stations_mm,{primitives:true});
  const steps=axial.suggested_steps;
  const final=steps.at(-1);
  const [bounds,...walls]=axial.expected_feature_checks;
  const expected={body_count:1,size_mm:bounds.expected.max_mm.map((value,i)=>value-bounds.expected.min_mm[i])};
  const volume={volume_mm3:axial.expected_volume_mm3,tolerance_mm3:.003};
  if(!dependencies.requiresUnavailableMassProperties?.(final.id,{expected:volume}))Object.assign(expected,volume);
  const checks=[{after:final.key,scope:'model',expected},...walls.map(({expected:wall})=>({
    after:final.key,scope:'face',selector:{kind:'face',target:{$step:final.key},
      surface_type:wall.surface_type,bounds:{min_mm:wall.min_mm,max_mm:wall.max_mm}},
  }))];
  if(axial.axial_material_samples.length)
    checks.push({after:final.key,scope:'material',expected:{samples:axial.axial_material_samples}});
  return checkBuildPlan({document_id,expected_revision,steps,checks},{
    ...dependencies,extendedPlan:true,readContext:async()=>{
      const context=await dependencies.readContext();
      if(!emptyPassportConstruction(context))throw Error('AXIAL_PLAN_REQUIRES_EMPTY_DOCUMENT');
      return context;
    },
  });
}

export async function checkLobedFlangeBuildPlan({lobed_flange,document_id,expected_revision,...other},dependencies){
  if(Object.keys(other).length)throw Error('Pass lobed_flange or explicit steps, not both');
  const flange=planLobedFlange(lobed_flange);
  const steps=flange.suggested_steps;
  const final=steps.at(-1);
  const checks=[{after:final.key,scope:'model',expected:{body_count:1}},...flange.expected_feature_checks.map(({expected})=>{
    const [x,y]=expected.center_xy_mm,r=expected.diameter_mm/2,[lo,hi]=expected.z_span_mm;
    return {after:final.key,scope:'face',selector:{kind:'face',target:{$step:final.key},
      surface_type:'CylinderSurface',bounds:{min_mm:[x-r,y-r,lo],max_mm:[x+r,y+r,hi]}}};
  })];
  return checkBuildPlan({document_id,expected_revision,steps,checks},{
    ...dependencies,extendedPlan:true,readContext:async()=>{
      const context=await dependencies.readContext();
      const top=(context.operations??[]).filter(row=>row.top_level);
      if(top.length!==1||!top[0].ref||!sameRef(top[0].ref,lobed_flange.target_ref))
        throw Error('LOBED_FLANGE_REQUIRES_ONE_CURRENT_BODY');
      return context;
    },
  });
}

export async function checkBuildPlan(request,{readContext,listTopology,requiresUnavailableMassProperties,register,passportPlan=false,extendedPlan=false,reviewedRevolution=false}={}){
  const {steps,inputSchema,args,checks=[],document_id,expected_revision}=request;
  if(typeof document_id!=='string'||!document_id.trim()||!Number.isInteger(expected_revision)||expected_revision<0)
    throw Error('document_id and expected_revision are required');
  if(!Array.isArray(checks)||checks.length>40)throw Error('Expected up to 40 scoped checks');
  const compiled=compileBuildPlan({steps,inputSchema,args},{resolveSelector:selectorRef,passportPlan:passportPlan||extendedPlan,reviewedRevolution});
  const stepKinds=new Map(compiled.steps.map(step=>[step.key,describeOperation(step.id).result_kind]));
  const unsupported=compiled.steps.find(step=>requiresUnavailableMassProperties?.(step.id,step.args));
  if(unsupported)throw Error('CAD_API_MASS_PROPERTIES_UNAVAILABLE: '+unsupported.key);
  for(const raw of checks){
    if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Scoped check must be an object');
    const {expected:rawExpected,selector:rawSelector,...fields}=raw;
    const check=validateValue(checkSchema,fields);
    if(!stepKinds.has(check.after))throw Error('Unknown check step: '+check.after);
    if(check.scope!=='model'&&!['solid','preserve_selected'].includes(stepKinds.get(check.after)))
      throw Error('Scoped check requires a solid result step');
    if(['face','edge'].includes(check.scope)){
      if(rawExpected!==undefined)throw Error('Topology checks use a selector, not volume metrics');
      const selector=validateSelector(rawSelector);
      if(selector.kind!==check.scope||selector.target.$step!==check.after||Object.keys(selector.target).length!==1)
        throw Error('Topology check must select a face or edge on its result step');
      selectorRef({...selector,target:{document_id:'preflight-document',revision:0,id:0,kind:'operation'}});
    }else if(check.scope==='material'){
      if(rawSelector!==undefined)throw Error('Material samples apply to the result of the checked step');
      validateValue(materialExpected,rawExpected);
    }else{
      if(rawSelector!==undefined)throw Error('Volume and bounds checks do not take a topology selector');
      const allowedMetrics={...metrics};
      if(check.scope==='result_body'){delete allowedMetrics.volume_delta_mm3;delete allowedMetrics.body_count;}
      const expected=validateValue(object(allowedMetrics),rawExpected);
      const checkedStep=compiled.steps.find(step=>step.key===check.after);
      if(requiresUnavailableMassProperties?.(checkedStep.id,{expected}))
        throw Error('CAD_API_MASS_PROPERTIES_UNAVAILABLE: '+check.after);
      if(expected.size_mm?.some(size=>size<0))throw Error('Expected dimensions must be nonnegative');
      if(!Object.keys(expected).some(key=>!key.startsWith('tolerance_')))throw Error('A scoped check must specify a metric');
    }
  }
  const verifyDocument=context=>{
    if(context?.status!=='succeeded'||context.document?.document_id!==document_id||context.document.revision!==expected_revision)
      throw Error('BUILD_PLAN_DOCUMENT_OR_REVISION_MISMATCH');
    return context;
  };
  const context=verifyDocument(await readContext());
  const objects=refGroups.flatMap(key=>context[key]||[]).map(value=>value.ref).filter(Boolean);
  const topology=new Map();
  async function topologyOf(kind,target) {
    const source=objects.find(ref=>ref.kind==='operation'&&sameRef(ref,target));
    if(!source)throw Error('BUILD_PLAN_OBJECT_MISSING');
    const key=kind+':'+source.id;
    if(!topology.has(key))topology.set(key,await listTopology(kind,source));
    return topology.get(key);
  }
  let deferred=0;
  async function visit(value,stepIndex){
    if(!value||typeof value!=='object')return;
    if(Object.hasOwn(value,'$select')){
      if(stepIndex>0)deferred++;
      await visit(value.$select.target,stepIndex);
      return;
    }
    if(isRef(value)){
      if(value.document_id!==document_id||value.revision!==expected_revision)throw Error('STALE_BUILD_PLAN_INPUT');
      if(['face','edge'].includes(value.kind)){
        if(stepIndex>0)throw Error('Use a topology selector after an earlier mutation');
        const source=objects.find(ref=>ref.kind==='operation'&&ref.id===value.id);
        const rows=await topologyOf(value.kind,source||value);
        if(!rows.some(row=>row.ref&&sameRef(row.ref,value)))throw Error('BUILD_PLAN_TOPOLOGY_MISSING');
      }else if(!objects.some(ref=>sameRef(ref,value)))throw Error('BUILD_PLAN_OBJECT_MISSING');
      return;
    }
    for(const child of Object.values(value))await visit(child,stepIndex);
  }
  for(const [index,step] of compiled.steps.entries())await visit(step.args,index);
  const first=compiled.steps[0];
  const firstArgs=validateOperation(first.id,await resolveBuildArguments(first.args,{
    document:context.document,topologyOf,currentRef:ref=>ref,
  }));
  if(topology.size)verifyDocument(await readContext());
  const first_call={id:first.id,args:firstArgs,document_id,expected_revision};
  const plan_id=register?.({steps:compiled.steps,checks,firstCall:first_call});
  return {status:'succeeded',scope:'schemas_and_pinned_inputs',document_id,expected_revision,
    steps:compiled.steps.map(({key,id})=>({key,id})),checks,deferred_selectors:deferred,direct_run_allowed:false,
    first_call,...(plan_id&&{plan_id}),
    note:'Ничего не построено. Выполните first_call через tflex_run с новым UUID. Затем передайте plan_id и UUID в tflex_next_build_step. Геометрию проверяйте отдельно.'};
}


function measuredPlanMetrics(receipt,check){
  const model=receipt.measurements?.model;
  const result=check.scope==='model'?model?.after:receipt.measurements?.result?.after;
  const {expected}=check;
  for(const [key,wanted] of Object.entries(expected)){
    if(key.startsWith('tolerance_'))continue;
    const near=(actual,value,tolerance)=>Number.isFinite(actual)&&Math.abs(actual-value)<=tolerance;
    let actual=result?.[key],passed;
    if(key==='body_count')passed=actual===wanted;
    else if(key==='size_mm'){
      passed=Array.isArray(actual)&&actual.length===3&&
        actual.every((value,i)=>near(value,wanted[i],expected.tolerance_mm??.001));
    }else{
      if(key==='volume_delta_mm3')actual=Number.isFinite(model?.before?.volume_mm3)&&Number.isFinite(model?.after?.volume_mm3)
        ?model.after.volume_mm3-model.before.volume_mm3:null;
      passed=near(actual,wanted,expected.tolerance_mm3??.001);
    }
    if(!passed)throw Error('BUILD_PLAN_CHECK_FAILED: '+check.after+' '+check.scope+' '+key);
  }
}


export async function nextBuildStep(plan,receipt,{readContext,listTopology,sampleMaterial,requestHash}){
  const {steps,checks,current,completed,refs,last}=plan;
  if(last&&receipt?.operation_id===last.operation_id){
    const context=await readContext();
    if(context?.status!=='succeeded'||context.document?.document_id!==last.document_id||
       context.document.revision!==last.revision)throw Error('BUILD_PLAN_DOCUMENT_OR_REVISION_MISMATCH');
    return last.result;
  }
  const step=steps[completed.length];
  if(!step||!current||receipt?.status!=='succeeded'||receipt.id!==current.id||
     receipt.request_hash!==requestHash(current))
    throw Error('BUILD_PLAN_STEP_RECEIPT_NOT_CONFIRMED');
  const document=receipt.context?.document;
  if(document?.document_id!==current.document_id||
     !Number.isInteger(document.revision)||document.revision<=current.expected_revision)
    throw Error('BUILD_PLAN_STEP_RECEIPT_NOT_CONFIRMED');
  const verifyContext=async()=>{
    const ctx=await readContext();
    if(ctx?.status!=='succeeded'||ctx.document?.document_id!==document.document_id||ctx.document.revision!==document.revision)
      throw Error('BUILD_PLAN_DOCUMENT_OR_REVISION_MISMATCH');
    return ctx;
  };
  const context=await verifyContext();
  const stepRefs=new Map(refs);
  const stepMeasures=new Map(plan.measurements);
  if(receipt.created_ref)stepRefs.set(step.key,receipt.created_ref);
  const measurement=measuredStepOutput(receipt,document);
  if(measurement)stepMeasures.set(step.key,measurement);
  const next=steps[completed.length+1];
  const objects=refGroups.flatMap(key=>context[key]||[]).map(value=>value.ref).filter(Boolean);
  const currentRef=ref=>{
    const found=objects.find(item=>item.document_id===document.document_id&&
      item.revision===document.revision&&item.kind===ref.kind&&item.id===ref.id);
    if(ref.document_id!==document.document_id||!found)throw Error('BUILD_PLAN_OBJECT_MISSING');
    return found;
  };
  const cache=new Map();
  const topologyOf=async(kind,target)=>{
    const key=kind+':'+target.id;
    if(!cache.has(key))cache.set(key,await listTopology(kind,target));
    return cache.get(key);
  };
  const stepKinds=new Map(steps.map(step=>[step.key,describeOperation(step.id).result_kind]));
  const resolve=value=>resolveBuildArguments(value,{document,topologyOf,currentRef,stepRefs,stepMeasures,stepKinds});
  const checked=checks.filter(check=>check.after===step.key);
  const materialEvidence=[];
  for(const check of checked){
    if(check.scope==='material'){
      const result=receipt.created_ref;
      if(!sampleMaterial||result?.kind!=='operation'||result.revision!==document.revision)
        throw Error('BUILD_PLAN_MATERIAL_EVIDENCE_UNAVAILABLE: '+step.key+' result reference');
      const {samples}=check.expected;
      const selected=currentRef(result);
      const observed=await sampleMaterial(selected,samples.map(sample=>sample.point_mm));
      if(observed?.status!=='succeeded'||!observed.target_ref||!sameRef(observed.target_ref,selected)||
         !Array.isArray(observed.samples)||observed.samples.length!==samples.length)
        throw Error('BUILD_PLAN_MATERIAL_EVIDENCE_UNAVAILABLE: '+step.key+' native response');
      for(const [index,{point_mm,enclosure}] of samples.entries()){
        const actual=observed.samples[index];
        if(!Array.isArray(actual?.point_mm)||actual.point_mm.length!==3||
           actual.point_mm.some((value,i)=>!Number.isFinite(value)||Math.abs(value-point_mm[i])>1e-8))
          throw Error('BUILD_PLAN_MATERIAL_EVIDENCE_UNAVAILABLE: '+step.key+' sample coordinates');
        if(actual.enclosure!==enclosure){
          const error=Error('BUILD_PLAN_CHECK_FAILED: '+step.key+' material ['+point_mm.join(', ')+
            '] expected '+enclosure+', actual '+actual.enclosure);
          if(checked.length===1&&samples.length===1&&next&&completed.length+2===steps.length&&
             ['inside','outside'].includes(actual.enclosure)&&
             describeOperation(next.id).result_kind==='solid'){
            let args;
            try{args=validateOperation(next.id,await resolve(next.args));}catch{}
            if(args?.target_ref&&sameRef(args.target_ref,selected)){
              await verifyContext();
              error.repairCandidate={document_id:document.document_id,expected_revision:document.revision,
                steps:[{...next,args}],
                checks:[...checks.filter(item=>item.after===next.key),{...check,after:next.key}],
                original_check:check};
            }
          }
          throw error;
        }
      }
      materialEvidence.push(...observed.samples);
    }else if(check.selector)await resolve({$select:check.selector});
    else measuredPlanMetrics(receipt,check);
  }
  let next_call=null;
  if(next){
    const args=validateOperation(next.id,await resolve(next.args));
    next_call={id:next.id,args,document_id:document.document_id,expected_revision:document.revision};
  }
  if(cache.size||materialEvidence.length)await verifyContext();
  completed.push({key:step.key,operation_id:receipt.operation_id,checks_passed:checked.length,
    ...(materialEvidence.length&&{material_samples:materialEvidence}),
    ...(receipt.created_ref&&{created_ref:receipt.created_ref})});
  plan.refs=stepRefs;
  plan.measurements=stepMeasures;
  plan.current=next_call;
  const result={status:'succeeded',completed:[...completed],next_call,
    ...(next_call?{}:{execution_finished:true,verification_pending:checks.length===0})};
  plan.last={operation_id:receipt.operation_id,document_id:document.document_id,revision:document.revision,result};
  return result;
}


export async function restorePassportBuildPlan(request,receipts,{readContext,listTopology,requestHash,
  requiresUnavailableMassProperties,reviewedRevolution=false}){
  const {document_id,expected_revision,steps,checks}=request;
  const first=receipts[0]?.rollback_before;
  const baseline=first?.facts?.context;
  if(!receipts.length||receipts.length>steps.length||!first?.healthy||
     first.revision_read_start!==first.revision_read_end||
     baseline?.document?.document_id!==document_id||
     baseline.document.revision!==first.revision_read_end||!emptyPassportConstruction(baseline))
    throw Error('PASSPORT_PLAN_INITIAL_STATE_UNCONFIRMED');

  let plan;
  await checkBuildPlan({document_id,expected_revision:baseline.document.revision,steps,...(checks&&{checks})},{
    passportPlan:true,readContext:async()=>baseline,listTopology,requiresUnavailableMassProperties,reviewedRevolution,
    register:({firstCall,...definition})=>{
      plan={...definition,current:firstCall,completed:[],refs:new Map()};
    },
  });
  for(const [index,receipt] of receipts.entries()){
    if(receipt?.instance_id!==baseline.instance_id)
      throw Error('PASSPORT_PLAN_JOURNAL_INSTANCE_MISMATCH');
    const last=index===receipts.length-1;
    await nextBuildStep(plan,receipt,{
      requestHash,
      readContext:last?async()=>{
        const live=await readContext();
        if(live?.instance_id!==baseline.instance_id||live.document?.document_id!==document_id||
           live.document.revision!==expected_revision)
          throw Error('BUILD_PLAN_DOCUMENT_OR_REVISION_MISMATCH');
        return live;
      }:async()=>receipt.context,
      listTopology:async()=>{throw Error('PASSPORT_PLAN_HISTORICAL_TOPOLOGY_UNAVAILABLE');},
    });
  }
  return plan;
}
