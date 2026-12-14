import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,statSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {McpClient} from '../../tests/mcp-client.mjs';
import {pilotEnvironment144} from './settings.mjs';

const [progressFile,output,buildPid,reopenPid,mode]=process.argv.slice(2);
assert(mode===undefined||mode==='named-stock','Only named-stock is supported as the optional plan mode');
assert(progressFile&&output,'Usage: node handoff.mjs progress.json new-output [build-pid reopen-pid [named-stock]]');
const pids=[buildPid,reopenPid].filter(v=>v!==undefined).map(Number);
assert(!pids.length||pids.length===2&&pids.every(pid=>Number.isSafeInteger(pid)&&pid>0)&&pids[0]!==pids[1],
  'Native build and independent reopen require two distinct T-FLEX PIDs');
const dir=path.resolve(output);
mkdirSync(dir);
const progress=JSON.parse(readFileSync(progressFile,'utf8'));
const data=path.resolve(path.dirname(progressFile),'..','data');
const server=fileURLToPath(new URL('../../mcp/engineer-server.mjs',import.meta.url));
const env=pilotEnvironment144(data);
if(pids.length)env.TFLEX_BRIDGE_DATA=process.env.TFLEX_BRIDGE_DATA??path.join(process.env.LOCALAPPDATA,'TflexAssistant');
const began=performance.now();
const state={status:'NO_PASSPORT',source_sha256:progress.source_sha256,cad_operations:0,
  opened_in_independent_instance:false,parameter_change_verified:false};
const sha=file=>createHash('sha256').update(readFileSync(file)).digest('hex');

function callWith(client){
  return async function call(tool,args={}){
    const start=performance.now();
    const r=await client.request('tools/call',{name:'tflex_'+tool,arguments:args});
    const body=r.structuredContent;
    writeFileSync(path.join(dir,'events.jsonl'),JSON.stringify({tool,args,seconds:(performance.now()-start)/1000,
      failed:!!r.isError,result:body??r.content.find(c=>c.type==='text')?.text})+'\n',{flag:'a'});
    if(r.isError||!body)throw Error(r.content[0]?.text??tool);
    return body;
  };
}
const succeeded=(body,message)=>assert.equal(body.status,'succeeded',message);
const bodyRef=({document_id,revision})=>({document_id,expected_revision:revision});

async function close(client,connected){
  try{if(connected)await callWith(client)('disconnect');}
  catch(error){(state.disconnect_errors??=[]).push(error.message);}
  finally{client.close();}
}
async function ownInstance(call,pid,markConnected){
  const connected=await call('connect',{process_id:pid});
  succeeded(connected,'T-FLEX bridge connection failed');
  markConnected();
  const list=await call('list_documents');
  assert(Array.isArray(list.documents)&&list.documents.length===0,
    'Use an isolated T-FLEX instance without open documents');
}
async function runOperation(call,operation){
  const operation_id=randomUUID();
  state.pending_operation=operation_id;
  writeFileSync(path.join(dir,'operations.jsonl'),JSON.stringify({operation_id,operation})+'\n',{flag:'a',flush:true});
  const result=await call('run',{...operation,operation_id});
  state.cad_operations++;
  succeeded(result,'CAD operation failed; inspect the saved operation UUID');
  delete state.pending_operation;
  return {operation_id,result};
}
function sourceReference(){
  const record=progress.passport_record;
  if(!record?.drawing_id||!Number.isSafeInteger(record.revision))return null;
  assert.equal(record.drawing_id,progress.drawing_id);
  assert.equal(record.revision,progress.revision);
  return {drawing_id:record.drawing_id,revision:record.revision};
}
async function handoff(){
  const ref=sourceReference();
  if(!ref)return;
  let builderConnected=false;
  const builder=new McpClient(server,{args:['--dsh-vision'],env,timeout:120000});
  try{
    await builder.initialize();
    const call=callWith(builder);
    const stored=await call('get_drawing_passport',{drawing_id:ref.drawing_id});
    assert.equal(stored.revision,ref.revision,'Passport revision changed');
    assert.equal(stored.source.sha256,progress.source_sha256,'Passport source changed');
    state.passport_revision=ref.revision;
    state.status='VERIFYING_PASSPORT';
    const check=await call('verify_passport',ref);
    state.issues=check.issues??[];
    if(check.ready_for_construction!==true||check.compilation?.accepted!==true){
      state.status='PASSPORT_REQUIRES_EVIDENCE';
      return;
    }
    state.status='PASSPORT_VERIFIED';
    if(!pids.length)return;
    await ownInstance(call,pids[0],()=>{builderConnected=true;});
    const {result:created}=await runOperation(call,{id:'create_document',args:{}});
    const createdDoc=created.context?.document;
    assert(createdDoc?.document_id,'No document returned for native construction');
    const plan=await call('prepare_passport_build_plan',{drawing_id:ref.drawing_id,
      passport_revision:ref.revision,...bodyRef(createdDoc),...(mode==='named-stock'&&{use_named_stock:true})});
    succeeded(plan,'Native build plan not prepared');
    assert(plan.plan_id&&plan.first_call&&plan.steps.length>0&&plan.steps.length<=32);
    let step=plan.first_call;
    for(let n=0;n<plan.steps.length;n++){
      assert.equal(step?.document_id,createdDoc.document_id);
      assert.equal(step.id,plan.steps[n].id);
      const {operation_id}=await runOperation(call,step);
      const receipt=await call('next_build_step',{plan_id:plan.plan_id,operation_id});
      succeeded(receipt,'Native step verification failed');
      step=receipt.next_call;
      if(n===plan.steps.length-1)assert(receipt.execution_finished===true&&!step,'Native plan unfinished');
    }
    const context=await call('get_context');
    assert.equal(context.document.document_id,createdDoc.document_id);
    const file=path.join(dir,'model.grb');
    assert(!existsSync(file),'GRB output already exists');
    await runOperation(call,{id:'save_document',args:{path:file},...bodyRef(context.document)});
    assert(statSync(file).size>0,'GRB is empty');
    state.grb_sha256=sha(file);
    state.status='GRB_SAVED';
    let secondConnected=false;
    const second=new McpClient(server,{args:['--dsh-vision'],env,timeout:120000});
    try{
      await second.initialize();
      const read=callWith(second);
      await ownInstance(read,pids[1],()=>{secondConnected=true;});
      const {result:opened}=await runOperation(read,{id:'open_document',args:{path:file}});
      const doc=opened.context?.document;
      assert(doc?.document_id,'No document returned after opening GRB');
      state.opened_in_independent_instance=true;
      const report=await read('verify_model_features',{...bodyRef(doc),drawing_id:ref.drawing_id,
        passport_revision:ref.revision,features:[]});
      assert.equal(sha(file),state.grb_sha256,'GRB changed during verification');
      state.model_verification={geometry_valid:report.geometry_valid,body_count:report.body_count,
        checked_features:report.features?.length??0,all_checks_passed:report.all_checks_passed};
      state.status=report.all_checks_passed&&report.features?.length?'GRB_GEOMETRY_VERIFIED':'GRB_REQUIRES_REVIEW';
    }finally{await close(second,secondConnected);}
  }finally{await close(builder,builderConnected);}
}

try{await handoff();}
catch(error){state.failure=error.message;process.exitCode=1;}
finally{
  writeFileSync(path.join(dir,'summary.json'),JSON.stringify({...state,total_s:(performance.now()-began)/1000},null,2)+'\n');
  console.log(JSON.stringify(state,null,2));
}
