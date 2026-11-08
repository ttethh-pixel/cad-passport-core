import {McpClient,payload}from'../tests/mcp-client.mjs';
import {verifyThreadWorld}from'../mcp/thread-verification.mjs';
import {validateOwnership}from'./coverage-runner.mjs';
import {readFile,writeFile,mkdir,open}from'node:fs/promises';
import{randomUUID,createHash}from'node:crypto';import path from'node:path';
const [registrationFile,outputDirectory]=process.argv.slice(2);
if(!registrationFile||!outputDirectory)throw Error('Usage: node scripts/live-metric-thread.mjs <owned-registration.json> <new-output-directory>');
const folder=path.resolve(outputDirectory);await mkdir(folder,{recursive:false});await mkdir(path.join(folder,'rpc'));
const registration=validateOwnership(JSON.parse(await readFile(registrationFile,'utf8')));
const client=new McpClient(path.resolve('mcp/engineer-server.mjs'),{env:{TFLEX_RESEARCH_MODE:'1',TFLEX_TIMEOUT_MS:'120000'},timeout:125000});
const state={version:1,status:'prepared',registration,passes:[],requests:[],checks:[],created_utc:new Date().toISOString()};let sequence=0;
async function persist(){await writeFile(path.join(folder,'state.json'),JSON.stringify(state,null,2));}
async function call(name,args={}){
 const number=++sequence;const record={number,name,args,status:'intent',time:new Date().toISOString()};state.requests.push(record);await persist();
 const intent=await open(path.join(folder,'rpc',number+'-intent.json'),'wx');try{await intent.writeFile(JSON.stringify({name,args}));await intent.sync();}finally{await intent.close();}
 const response=await client.request('tools/call',{name,arguments:args},125000);const result=payload(response);
 const safe=name==='tflex_connect'?Object.fromEntries(Object.entries(result).filter(([key])=>!['session_id','secret'].includes(key))):result;
 await writeFile(path.join(folder,'rpc',number+'-response.json'),JSON.stringify(safe));record.status='received';record.result_status=result.status;await persist();
 if(response.isError)throw Error(name+': '+result.status+'; preserve UUID and reconcile, no retry');return result;
}
async function context(){return call('tflex_get_context');}
async function mutate(id,args){const c=['create_document','open_document'].includes(id)?{}:await context();const result=await call('tflex_run',{id,args,operation_id:randomUUID(),...(c.document?{document_id:c.document.document_id,expected_revision:c.document.revision}:{})});if(result.status!=='succeeded')throw Error(id+': '+result.status);return result;}
function ref(c,id){const found=c.operations.find(item=>item.ref.id===id);if(!found)throw Error('Expected same-document operation missing');return found.ref;}
function verify(spec,proof,baseline,phase){const checked=verifyThreadWorld(spec,proof);if(checked.status!=='sampled_verified')throw Error('Independent WORLD proof failed: '+checked.error);
 const R=spec.nominal_diameter_mm/2,r=R-5*Math.sqrt(3)*spec.pitch_mm/16,L=spec.length_mm,removed=baseline-proof.volume_mm3;
 const lower=spec.side==='external'?0:Math.PI*r*r*L,upper=spec.side==='external'?Math.PI*(R*R-r*r)*L:Math.PI*R*R*L;
 if(!(removed>lower-.002&&removed<upper+.002))throw Error('Independent material-removal interval failed');
 state.checks.push({phase,world:checked,material_removal:{actual_mm3:removed,independent_lower_mm3:lower,independent_upper_mm3:upper,tolerance_mm3:.002,baseline_capture:'actual selected native target before Boolean'}});
}
try{
 await client.initialize();const connected=await call('tflex_connect',{process_id:registration.process_id});if(connected.instance_id!==registration.instance_id)throw Error('Process lifetime mismatch');state.versions=connected.versions;
 const docs=await call('tflex_list_documents');if(docs.documents.length)throw Error('Owned instance is not empty');state.status='running';await persist();
 for(const side of['external','internal'])for(let pass=1;pass<=2;pass++){
  const prepared=(await call('tflex_prepare_basic_metric_thread',{nominal_diameter_mm:8,pitch_mm:1,length_mm:5,side,max_sampled_deviation_mm:.005,...(side==='internal'?{outer_diameter_mm:12}:{})})).preparation;
  const created=await mutate('create_document',{}),documentId=created.context.document.document_id;
  const blank=await mutate('create_cylinder',{diameter_mm:prepared.required_blank.outside_diameter_mm,height_mm:5,center_mm:[0,0,2.5],axis:'Z'});
  let c=await context();const baselineReply=await call('tflex_measure',{target_ref:ref(c,blank.created_ref.id)});const baseline=baselineReply.measurement.volume_mm3;
  if(!baselineReply.measurement.valid||baselineReply.measurement.geometry_diagnostics?.length!==0)throw Error('Invalid selected target baseline');
  const cutter=await mutate(prepared.helical_construction.id,prepared.helical_construction.args);if(!cutter.helical_verification?.sampled_verified)throw Error('Cutter physical proof failed');
  let bore;if(side==='internal')bore=await mutate(prepared.through_bore_construction.id,prepared.through_bore_construction.args);
  c=await context();const target=ref(c,blank.created_ref.id),tool=ref(c,cutter.created_ref.id);
  const finished=await mutate('boolean',{target_ref:target,type:'Subtract',...(bore?{tool_refs:[tool,ref(c,bore.created_ref.id)]}:{tool_ref:tool})});
  if(Math.abs(finished.measurements.target.before.volume_mm3-baseline)>1e-8)throw Error('Native execution baseline differs from captured target');
  const {baseline_must_be_captured_before_mutation,baseline_is_caller_supplied,native_provenance_verified,...geometrySpec}=prepared.inspection_requirements;
  const spec={...geometrySpec,baseline_volume_mm3:baseline,baseline_volume_source:'native_target_measurement',baseline_kind:'solid_stock'};
  c=await context();const before=await call('tflex_inspect_thread',{target_ref:ref(c,finished.created_ref.id),spec});verify(spec,before.thread_verification,baseline,side+':'+pass+':before-save');
  const saved=path.join(folder,side+'-'+pass+'.grb');await mutate('save_document',{path:saved});await mutate('close_test_document',{});
  const reopened=await mutate('open_document',{path:saved});if(reopened.context.document.document_id===documentId)throw Error('Actual reopen not established');
  c=await context();const after=await call('tflex_inspect_thread',{target_ref:ref(c,finished.created_ref.id),spec});verify(spec,after.thread_verification,baseline,side+':'+pass+':after-open');
  await mutate('close_test_document',{});const remaining=await call('tflex_list_documents');if(remaining.documents.length)throw Error('Cleanup not confirmed');
  state.passes.push({side,pass,document_id:documentId,reopened_document_id:reopened.context.document.document_id,source_closed:true,reopened_closed:true,artifact_sha256:createHash('sha256').update(await readFile(saved)).digest('hex'),baseline_mm3:baseline,before_volume_mm3:before.thread_verification.volume_mm3,after_volume_mm3:after.thread_verification.volume_mm3});await persist();
 }
 state.status='passed';state.finished_utc=new Date().toISOString();await persist();console.log(JSON.stringify({status:state.status,passes:state.passes.length,checks:state.checks.length}));
}catch(error){state.status='stopped';state.error=error.message;await persist();console.error(error.message);process.exitCode=1;}
finally{try{await call('tflex_disconnect');}catch{}client.close();}
