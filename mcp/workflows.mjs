/** Reviewed declarative workflows contain data only. This module never executes a CAD mutation. */
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {listCandidates,saveCandidate} from './recipes.mjs';
import {describeOperation,validateOperation,validateValue} from './catalog.mjs';
import {stepOutputBinding} from './operation-output.mjs';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const MAX_REVIEWED_STEPS=32;
const MAX_BUILD_PLAN_STEPS=20;
function identifier(id){if(!/^[a-z][a-z0-9_-]{0,63}$/.test(id||''))throw new Error('Invalid workflow identifier');return id;}
function requireClosedInputSchema(inputSchema){
  if(inputSchema?.type!=='object'||inputSchema.additionalProperties!==false||
     !inputSchema.properties||typeof inputSchema.properties!=='object'||Array.isArray(inputSchema.properties))
    throw Error('Workflow inputSchema must describe a closed object');
}
function parseWorkflow(code,allowSelectors=false,maxSteps=allowSelectors?MAX_BUILD_PLAN_STEPS:MAX_REVIEWED_STEPS,reviewedRevolution=false) {
  let workflow;try{workflow=JSON.parse(code);}catch{throw new Error('Workflow source must be JSON data, not C# or executable code');}
  const fields=workflow?.version===2?['version','steps','inputSchema']:['version','steps'];
  if(!workflow||typeof workflow!=='object'||Array.isArray(workflow)||Object.keys(workflow).some(k=>!fields.includes(k))||![1,2].includes(workflow.version)||!Array.isArray(workflow.steps)||workflow.steps.length<1||workflow.steps.length>maxSteps)throw new Error('Workflow must have version:1 or 2 and 1..'+maxSteps+' steps');
  if(workflow.version===2)requireClosedInputSchema(workflow.inputSchema);
  const keys=new Set();
  for(const step of workflow.steps){
    if(!step||typeof step!=='object'||Array.isArray(step)||Object.keys(step).some(k=>!['key','id','args'].includes(k))||!step.args||typeof step.args!=='object'||Array.isArray(step.args))throw new Error('Invalid workflow step');
    identifier(step.key);if(keys.has(step.key))throw new Error('Duplicate workflow step key');
    const operation=describeOperation(step.id);if(['create_document','open_document','close_test_document','close_step_analysis','activate_test_document'].includes(step.id))throw new Error('Workflow cannot create or switch documents');
    if(allowSelectors&&(operation.result_kind==='document'||operation.status.startsWith('experimental')&&!(reviewedRevolution&&step.id==='revolve_profile')))throw Error('Operation unavailable for build plan: '+step.id);
    const scan=(value,depth=0)=>{
      if(depth>20)throw new Error('Workflow argument nesting exceeds limit');
      if(value&&typeof value==='object'){
        if('$step' in value){
          const fields=Object.keys(value);
          if(fields.some(key=>key!=='$step'&&(key!=='path'||workflow.version!==2||typeof value.path!=='string'))||
             typeof value.$step!=='string'||!keys.has(value.$step))
            throw new Error('Workflow step reference must point to an earlier step');
          return;
        }
        if('$param' in value){if(Object.keys(value).length!==1||typeof value.$param!=='string'||!value.$param)throw new Error('Invalid workflow parameter placeholder');return;}
        if(allowSelectors&&'$select' in value){if(Object.keys(value).length!==1)throw Error('Invalid topology selector');scan(value.$select,depth+1);return;}
        if(Object.keys(value).some(k=>k.startsWith('$')))throw new Error('Unsupported workflow placeholder');
        Object.values(value).forEach(x=>scan(x,depth+1));
      }else if(typeof value==='number'&&!Number.isFinite(value))throw new Error('Workflow number must be finite');
    };
    scan(step.args);keys.add(step.key);
  }
  return workflow;
}
async function eligible(root,runtime) {
  const {recipes}=await listCandidates(root,runtime);return recipes.filter(r=>r.metadata?.kind==='workflow');
}
export async function saveWorkflowCandidate({name,title,inputSchema,steps},root,helperPaths=[]){
  identifier(name);
  if(typeof title!=='string'||!title.trim()||title.length>200)throw Error('Workflow title required (max 200 characters)');
  requireClosedInputSchema(inputSchema);
  const code=JSON.stringify({version:2,steps,inputSchema},null,2);
  const workflow=parseWorkflow(code);
  const verifyParameters=value=>{
    if(!value||typeof value!=='object')return;
    if(Object.hasOwn(value,'$param')&&!Object.hasOwn(inputSchema.properties,value.$param))throw Error('Unknown workflow parameter: '+value.$param);
    for(const child of Object.values(value))verifyParameters(child);
  };
  for(const step of workflow.steps)verifyParameters(step.args);
  const metadata={kind:'workflow',title};
  if(helperPaths.length)metadata.helper_paths=helperPaths;
  return saveCandidate({name,code,metadata},root);
}
async function readVerified(id,root,runtime) {
  identifier(id);const records=await eligible(root,runtime);const candidates=records.filter(r=>r.name===id);
  // Prefer the published version, but never silently run its unreviewed replacement.
  const record=candidates.find(r=>r.status==='verified'&&r.review?.reviewer&&r.review?.evidence_sha256);
  if(!record){
    const changedDependencies=candidates.some(r=>r.status==='stale'&&
      r.source_sha256_actual===r.source_sha256&&r.dependencies_current===false);
    const reason=candidates.find(r=>r.qualification_reason)?.qualification_reason||
      (changedDependencies?'WORKFLOW_DEPENDENCIES_CHANGED':'WORKFLOW_NOT_VERIFIED');
    throw new Error(reason+': '+id);
  }
  const source=await readFile(path.join(record.folder,'source.cs'));
  if(hash(source)!==record.source_sha256)throw new Error('WORKFLOW_STALE');
  const evidence=await readFile(path.join(record.folder,'evidence.json'));
  if(hash(evidence)!==record.review.evidence_sha256)throw new Error('WORKFLOW_EVIDENCE_CHANGED');
  const proof=JSON.parse(evidence);
  if(proof.source_sha256!==record.source_sha256||proof.status!=='passed'||
     proof.run_id!==record.review.run_id||proof.tflex_version!==record.review.tflex_version||
     !Array.isArray(proof.checks)||!proof.checks.length||proof.checks.some(check=>check?.passed!==true)||
     ((record.dependencies?.length||proof.dependency_digest)&&(proof.dependency_digest!==record.dependency_digest||
       hash(JSON.stringify(record.dependencies??[]))!==record.dependency_digest)))throw Error('WORKFLOW_EVIDENCE_CHANGED');
  const workflow=parseWorkflow(source.toString('utf8'));
  return {record,workflow};
}
export async function listWorkflows(root,runtime) {
  const records=await eligible(root,runtime);const names=[...new Set(records.map(r=>r.name))];const workflows=[];
  for(const name of names){
    try{const {record,workflow}=await readVerified(name,root,runtime);workflows.push({id:name,title:record.metadata.title||name,status:'verified',step_count:workflow.steps.length,source_sha256:record.source_sha256});}
    catch(e){workflows.push({id:name,status:'unavailable',reason:e.message});}
  }
  return {status:'succeeded',workflows};
}
export async function describeWorkflow(id,root,runtime) {
  const {record,workflow}=await readVerified(id,root,runtime);
  const inputSchema=workflow.version===2?workflow.inputSchema:record.metadata.inputSchema;
  // Validate schema structure without assuming all parameters are optional.
  if(inputSchema?.type!=='object')throw new Error('Workflow inputSchema required');
  return {status:'succeeded',id:record.name,title:record.metadata.title||record.name,source_sha256:record.source_sha256,inputSchema,review:record.review,steps:workflow.steps,
    instructions:'Execute serially in the already pinned document. A plain {$step:key} uses that step created_ref refreshed against current context. A typed path uses only the confirmed native measurement from that receipt. Each mutation has its own child UUID. Never replay an unknown child.'};
}
export async function loadWorkflow(id,args={},root,runtime) {
  return compileWorkflow(await describeWorkflow(id,root,runtime),args);
}
export async function previewWorkflowCandidate(id,args={},root,runtime){
  identifier(id);
  const record=(await eligible(root,runtime)).find(row=>row.name===id&&row.status==='candidate');
  if(!record)throw Error('WORKFLOW_CANDIDATE_NOT_AVAILABLE: '+id);
  const source=await readFile(path.join(record.folder,'source.cs'));
  if(hash(source)!==record.source_sha256)throw Error('WORKFLOW_STALE');
  const workflow=parseWorkflow(source.toString('utf8'));
  const inputSchema=workflow.version===2?workflow.inputSchema:record.metadata.inputSchema;
  const compiled=compileWorkflow({steps:workflow.steps,inputSchema},args);
  return {status:'succeeded',candidate_id:id,source_sha256:record.source_sha256,
    direct_run_allowed:false,parameters:compiled.parameters,steps:compiled.steps,
    scope:'schema_preflight_only',note:'Шаги проверены по схемам. $step обозначает ссылку будущего результата; геометрия и ссылки документа здесь не проверяются.'};
}
export function compileBuildPlan({steps,inputSchema={type:'object',additionalProperties:false,properties:{}},args={}},{resolveSelector,passportPlan=false,reviewedRevolution=false}={}){
  requireClosedInputSchema(inputSchema);
  const workflow=parseWorkflow(JSON.stringify({version:2,steps,inputSchema}),true,
    passportPlan?MAX_REVIEWED_STEPS:MAX_BUILD_PLAN_STEPS,reviewedRevolution);
  return compileWorkflow(workflow,args,resolveSelector);
}
export function compileWorkflow(described,args,resolveSelector){
  if(described.inputSchema?.type!=='object')throw Error('Workflow inputSchema required');
  const parameters=validateValue(described.inputSchema,args);
  const noPlaceholders=value=>{if(value&&typeof value==='object'){if(Object.keys(value).some(k=>k.startsWith('$')))throw new Error('Workflow parameter values cannot contain placeholders');Object.values(value).forEach(noPlaceholders);}};
  noPlaceholders(parameters);
  const substitute=value=>{
    if(Array.isArray(value))return value.map(substitute);
    if(value&&typeof value==='object'){
      if('$param' in value){if(!Object.hasOwn(parameters,value.$param))throw new Error('Workflow parameter not supplied: '+value.$param);return structuredClone(parameters[value.$param]);}
      if('$step' in value)return {$step:value.$step,...(value.path!==undefined&&{path:value.path})};
      return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,substitute(v)]));
    }
    return value;
  };
  const steps=described.steps.map(step=>({...step,args:substitute(step.args)}));
  // Preflight literal arguments and generated-reference kinds before the caller executes any step.
  const outputs=new Map();
  for(const step of steps){
    const operation=describeOperation(step.id);
    validateOperation(step.id,simulateStepBindings(step.args,operation.inputSchema,step.key,outputs,resolveSelector));
    if(operation.result_kind!=='document')outputs.set(step.key,{kind:operation.result_kind||'operation',id:outputs.size+1});
  }
  return {...described,parameters,steps};
}

export function simulateStepBindings(value,schema,argument,outputs,resolveSelector){
  const simulated=(item,target,field)=>simulateStepBindings(item,target,field,outputs,resolveSelector);
  if(Array.isArray(value))return value.map((item,index)=>simulated(item,schema?.items,argument+'/'+index));
  if(value&&typeof value==='object'){
    if('$step' in value){
      if(typeof value.$step!=='string'||Object.keys(value).some(key=>key!=='$step'&&key!=='path')||
         (Object.hasOwn(value,'path')&&typeof value.path!=='string'))
        throw Error('INVALID_STEP_OUTPUT_REFERENCE: '+argument);
      const output=outputs.get(value.$step);
      if(!output)throw new Error('Referenced workflow step does not create an object');
      const binding=stepOutputBinding(output.kind,value.path);
      if(binding.kind==='reference')
        return {document_id:'preflight-document',revision:0,kind:binding.refKind,id:output.id};
      const scalar=binding.index!==null;
      const target=scalar?schema:schema?.items;
      if(schema?.type!==(scalar?'number':'array')||target?.type!=='number'||target.enum)
        throw Error('BUILD_PLAN_OUTPUT_TYPE_MISMATCH: '+argument+' <- '+value.$step+value.path);
      const sample=target.minimum??(target.exclusiveMinimum===undefined?1:target.exclusiveMinimum+1);
      const sampleValue=Math.min(sample,target.maximum??sample);
      return scalar?sampleValue:[sampleValue,sampleValue,sampleValue];
    }
    if('$select' in value&&resolveSelector)return resolveSelector(simulated(value.$select,undefined,argument+'/$select'));
    if(Object.keys(value).some(key=>key.startsWith('$')))throw Error('Unsupported workflow placeholder');
    return Object.fromEntries(Object.entries(value).map(([key,item])=>
      [key,simulated(item,schema?.properties?.[key],argument+'/'+key)]));
  }
  return value;
}
