import {describeOperation,validateOperation,validateValue} from './catalog.mjs';
import {compileBuildPlan} from './workflows.mjs';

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
const checkSchema = {...object({after:text,scope:{type:'string',enum:['result_body','model','face','edge']}}),
  required:['after','scope']};
const refGroups = ['operations','profiles','nodes','planes','paths','sketches','lcss'];
const sameRef = (a,b)=>['document_id','revision','kind','id','body_index','face_index','edge_index'].every(key=>a[key]===b[key]);
const isRef = value=>['document_id','revision','kind','id'].every(key=>Object.hasOwn(value,key));

function validateSelector(value){
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Topology selector required');
  const {target,...fields}=value;
  if(!target||typeof target!=='object'||Array.isArray(target))throw Error('Topology selector target required');
  return {...validateValue(selectorSchema,fields),target};
}
function selectorRef(value){
  const selector=validateSelector(value);
  const {kind,target,bounds,surface_type}=selector;
  if(!isRef(target)||target.kind!=='operation'||typeof target.document_id!=='string'||!Number.isInteger(target.revision)||!Number.isInteger(target.id))
    throw Error('Topology selector requires an operation or an earlier operation step');
  if(bounds.min_mm.some((x,i)=>x>bounds.max_mm[i]))throw Error('Topology selector bounds must be ordered');
  if(kind==='edge'&&surface_type!==undefined)throw Error('surface_type applies to faces only');
  return {...target,kind,body_index:0,[kind+'_index']:0};
}

export async function checkBuildPlan(request,{readContext,listTopology,requiresUnavailableMassProperties}={}){
  const {steps,inputSchema,args,checks=[],document_id,expected_revision}=request;
  if(typeof document_id!=='string'||!document_id.trim()||!Number.isInteger(expected_revision)||expected_revision<0)
    throw Error('document_id and expected_revision are required');
  if(!Array.isArray(checks)||checks.length>40)throw Error('Expected up to 40 scoped checks');
  const compiled=compileBuildPlan({steps,inputSchema,args},{resolveSelector:selectorRef});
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
  async function resolveFirst(value){
    if(Array.isArray(value)){
      const items=[];
      for(const item of value)items.push(await resolveFirst(item));
      return items;
    }
    if(!value||typeof value!=='object')return value;
    if(Object.hasOwn(value,'$select')){
      const {kind,target,bounds,surface_type}=value.$select;
      const tolerance=bounds.tolerance_mm??.001;
      const near=(actual,wanted)=>Array.isArray(actual)&&actual.length===3&&
        actual.every((x,i)=>Number.isFinite(x)&&Math.abs(x-wanted[i])<=tolerance);
      const matches=(await topologyOf(kind,target)).filter(row=>row.ref?.kind===kind&&
        row.ref.id===target.id&&row.ref.document_id===document_id&&row.ref.revision===expected_revision&&
        (surface_type===undefined||row.surface_type===surface_type)&&
        near(row.min_mm,bounds.min_mm)&&near(row.max_mm,bounds.max_mm));
      if(matches.length!==1)throw Error(matches.length?'BUILD_PLAN_TOPOLOGY_AMBIGUOUS':'BUILD_PLAN_TOPOLOGY_MISSING');
      return matches[0].ref;
    }
    const entries=[];
    for(const [key,item] of Object.entries(value))entries.push([key,await resolveFirst(item)]);
    return Object.fromEntries(entries);
  }
  const first=compiled.steps[0];
  const firstArgs=validateOperation(first.id,await resolveFirst(first.args));
  if(topology.size)verifyDocument(await readContext());
  return {status:'succeeded',scope:'schemas_and_pinned_inputs',document_id,expected_revision,
    steps:compiled.steps.map(({key,id})=>({key,id})),checks,deferred_selectors:deferred,direct_run_allowed:false,
    first_call:{id:first.id,args:firstArgs,document_id,expected_revision},
    note:'Ничего не построено. Для первого шага используйте first_call через tflex_run с новым UUID. После каждого изменения перечитайте ссылки и подтвердите следующий шаг. Геометрию проверяйте отдельно.'};
}
