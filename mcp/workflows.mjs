/** Reviewed declarative workflows contain data only. This module never executes a CAD mutation. */
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {listCandidates,saveCandidate} from './recipes.mjs';
import {describeOperation,validateOperation,validateValue} from './catalog.mjs';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function identifier(id){if(!/^[a-z][a-z0-9_-]{0,63}$/.test(id||''))throw new Error('Invalid workflow identifier');return id;}
function parseWorkflow(code) {
  let workflow;try{workflow=JSON.parse(code);}catch{throw new Error('Workflow source must be JSON data, not C# or executable code');}
  if(!workflow||typeof workflow!=='object'||Array.isArray(workflow)||Object.keys(workflow).some(k=>!['version','steps'].includes(k))||workflow.version!==1||!Array.isArray(workflow.steps)||workflow.steps.length<1||workflow.steps.length>20)throw new Error('Workflow must have version:1 and 1..20 steps');
  const keys=new Set();
  for(const step of workflow.steps){
    if(!step||typeof step!=='object'||Array.isArray(step)||Object.keys(step).some(k=>!['key','id','args'].includes(k))||!step.args||typeof step.args!=='object'||Array.isArray(step.args))throw new Error('Invalid workflow step');
    identifier(step.key);if(keys.has(step.key))throw new Error('Duplicate workflow step key');
    describeOperation(step.id);if(['create_document','open_document','close_test_document','activate_test_document'].includes(step.id))throw new Error('Workflow cannot create or switch documents');
    const scan=(value,depth=0)=>{
      if(depth>20)throw new Error('Workflow argument nesting exceeds limit');
      if(value&&typeof value==='object'){
        if('$step' in value){if(Object.keys(value).length!==1||typeof value.$step!=='string'||!keys.has(value.$step))throw new Error('Workflow step reference must point to an earlier step');return;}
        if('$param' in value){if(Object.keys(value).length!==1||typeof value.$param!=='string'||!value.$param)throw new Error('Invalid workflow parameter placeholder');return;}
        if(Object.keys(value).some(k=>k.startsWith('$')))throw new Error('Unsupported workflow placeholder');
        Object.values(value).forEach(x=>scan(x,depth+1));
      }else if(typeof value==='number'&&!Number.isFinite(value))throw new Error('Workflow number must be finite');
    };
    scan(step.args);keys.add(step.key);
  }
  return workflow;
}
async function eligible(root) {
  const {recipes}=await listCandidates(root);return recipes.filter(r=>r.metadata?.kind==='workflow');
}
export async function saveWorkflowCandidate({name,title,inputSchema,steps},root){
  identifier(name);
  if(typeof title!=='string'||!title.trim()||title.length>200)throw Error('Workflow title required (max 200 characters)');
  if(inputSchema?.type!=='object'||inputSchema.additionalProperties!==false||
     !inputSchema.properties||typeof inputSchema.properties!=='object'||Array.isArray(inputSchema.properties))
    throw Error('Workflow inputSchema must describe a closed object');
  const code=JSON.stringify({version:1,steps},null,2);
  const workflow=parseWorkflow(code);
  const verifyParameters=value=>{
    if(!value||typeof value!=='object')return;
    if(Object.hasOwn(value,'$param')&&!Object.hasOwn(inputSchema.properties,value.$param))throw Error('Unknown workflow parameter: '+value.$param);
    for(const child of Object.values(value))verifyParameters(child);
  };
  for(const step of workflow.steps)verifyParameters(step.args);
  return saveCandidate({name,code,metadata:{kind:'workflow',title,inputSchema}},root);
}
async function readVerified(id,root) {
  identifier(id);const records=await eligible(root);const candidates=records.filter(r=>r.name===id);
  // Prefer the published version, but never silently run its unreviewed replacement.
  const record=candidates.find(r=>r.status==='verified'&&r.review?.reviewer&&r.review?.evidence_sha256);
  if(!record)throw new Error('WORKFLOW_NOT_VERIFIED: '+id);
  const source=await readFile(path.join(record.folder,'source.cs'));
  if(hash(source)!==record.source_sha256)throw new Error('WORKFLOW_STALE');
  const evidence=await readFile(path.join(record.folder,'evidence.json'));
  if(hash(evidence)!==record.review.evidence_sha256)throw new Error('WORKFLOW_EVIDENCE_CHANGED');
  const workflow=parseWorkflow(source.toString('utf8'));
  return {record,workflow};
}
export async function listWorkflows(root) {
  const records=await eligible(root);const names=[...new Set(records.map(r=>r.name))];const workflows=[];
  for(const name of names){
    try{const {record,workflow}=await readVerified(name,root);workflows.push({id:name,title:record.metadata.title||name,status:'verified',step_count:workflow.steps.length,source_sha256:record.source_sha256});}
    catch(e){workflows.push({id:name,status:'unavailable',reason:e.message});}
  }
  return {status:'succeeded',workflows};
}
export async function describeWorkflow(id,root) {
  const {record,workflow}=await readVerified(id,root);
  // Validate schema structure without assuming all parameters are optional.
  if(!record.metadata.inputSchema||record.metadata.inputSchema.type!=='object')throw new Error('Workflow inputSchema required');
  return {status:'succeeded',id:record.name,title:record.metadata.title||record.name,source_sha256:record.source_sha256,inputSchema:record.metadata.inputSchema,review:record.review,steps:workflow.steps,
    instructions:'Execute serially in the already pinned document. Resolve {$step:key} to that step created_ref, refresh its revision from current context, and use a distinct child mutation UUID. Never replay an unknown child.'};
}
export async function loadWorkflow(id,args={},root) {
  return compileWorkflow(await describeWorkflow(id,root),args);
}
export async function previewWorkflowCandidate(id,args={},root){
  identifier(id);
  const record=(await eligible(root)).find(row=>row.name===id&&row.status==='candidate');
  if(!record)throw Error('WORKFLOW_CANDIDATE_NOT_AVAILABLE: '+id);
  const source=await readFile(path.join(record.folder,'source.cs'));
  if(hash(source)!==record.source_sha256)throw Error('WORKFLOW_STALE');
  const {steps}=parseWorkflow(source.toString('utf8'));
  const compiled=compileWorkflow({steps,inputSchema:record.metadata.inputSchema},args);
  return {status:'succeeded',candidate_id:id,source_sha256:record.source_sha256,
    direct_run_allowed:false,parameters:compiled.parameters,steps:compiled.steps,
    scope:'schema_preflight_only',note:'Шаги проверены по схемам. $step обозначает ссылку будущего результата; геометрия и ссылки документа здесь не проверяются.'};
}
function compileWorkflow(described,args){
  if(described.inputSchema?.type!=='object')throw Error('Workflow inputSchema required');
  const parameters=validateValue(described.inputSchema,args);
  const noPlaceholders=value=>{if(value&&typeof value==='object'){if(Object.keys(value).some(k=>k.startsWith('$')))throw new Error('Workflow parameter values cannot contain placeholders');Object.values(value).forEach(noPlaceholders);}};
  noPlaceholders(parameters);
  const substitute=value=>{
    if(Array.isArray(value))return value.map(substitute);
    if(value&&typeof value==='object'){
      if('$param' in value){if(!Object.hasOwn(parameters,value.$param))throw new Error('Workflow parameter not supplied: '+value.$param);return structuredClone(parameters[value.$param]);}
      if('$step' in value)return {$step:value.$step};
      return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,substitute(v)]));
    }
    return value;
  };
  const steps=described.steps.map(step=>({...step,args:substitute(step.args)}));
  // Preflight literal arguments and generated-reference kinds before the caller executes any step.
  const outputs=new Map();
  const simulated=value=>{
    if(Array.isArray(value))return value.map(simulated);
    if(value&&typeof value==='object'){
      if('$step' in value){const ref=outputs.get(value.$step);if(!ref)throw new Error('Referenced workflow step does not create an object');return structuredClone(ref);}
      return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,simulated(v)]));
    }
    return value;
  };
  for(const step of steps){
    validateOperation(step.id,simulated(step.args));
    const resultKind=describeOperation(step.id).result_kind;
    if(resultKind==='document')continue;
    const kind={profile:'profile',node:'node',plane:'plane',lcs:'lcs',curve:'path'}[resultKind]||'operation';
    outputs.set(step.key,{document_id:'preflight-document',revision:0,kind,id:outputs.size+1});
  }
  return {...described,parameters,steps};
}
