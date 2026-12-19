import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,rm,cp,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {McpClient,payload} from './mcp-client.mjs';

// A privately stored, independently verified synthetic centered-block passport.
// The fixture and compiled test executable are supplied by the test operator.
const fixture=process.env.TFLEX_RESERVE_TEST_PASSPORT;
const revision=Number(process.env.TFLEX_RESERVE_TEST_REVISION);
const stub=process.env.TFLEX_RESERVE_TEST_STUB;
const skip=!(fixture&&revision&&stub);

async function lab(t,mode){
  const profile=mode.startsWith('profile-'),explicitProfile=mode==='profile-reserve';
  if(profile)mode=mode.slice('profile-'.length);
  const root=await mkdtemp(join(tmpdir(),'tflex-csharp-reserve-'));
  const drawing_id=basename(fixture),operation_id=randomUUID(),document_id='isolated-test';
  const instance_id=randomUUID(),pid=process.pid,calls=[];
  await mkdir(join(root,'drawing-passports'),{recursive:true});
  await cp(fixture,join(root,'drawing-passports',drawing_id),{recursive:true,filter:file=>{
    const match=/^revision-(\d+)\.json$/.exec(basename(file));return !match||Number(match[1])<=revision;
  }});
  await mkdir(join(root,'instances'),{recursive:true});
  const context={status:'succeeded',document:{document_id,revision:0,path:'',isolated_test_document:mode!=='not-isolated'},
    operations:[],profiles:[],nodes:[],planes:[],paths:[],sketches:[],lcss:[]};
  let primary,measurement;
  const server=createServer(async(req,res)=>{
    let text='';for await(const part of req)text+=part;
    const {args:a}=JSON.parse(text);calls.push(a);
    let result={status:'succeeded'};
    if(a.action==='connect')result={...result,pid,instance_id,csharp_reserve_version:mode==='old'?0:1,
      csharp_reserve_templates:['centered-block-v1'],csharp_reserve_test_profile:profile&&mode!=='untrusted'};
    if(a.action==='context')result=context;
    if(a.action==='run'){
      primary={status:'failed',operation_id:a.operation_id,id:a.id,request_hash:a.request_hash,
        error:{code:mode==='permission'?'PDM_POLICY_DENIED':'NOT_IMPLEMENTED'},cad_entered:false,mutation_started:false};
      if(mode==='normal')primary={...primary,status:'succeeded'};
      if(mode==='primary-unknown')primary={...primary,status:'outcome_unknown',cad_entered:undefined,mutation_started:undefined};
      if(mode==='changed')context.document.revision++;
      result=primary;
    }
    if(a.action==='operation_status')result=mode==='unknown'?{...primary,status:'outcome_unknown'}:primary;
    if(a.action==='reserve_step'){
      assert.deepEqual(Object.keys(a.parameters),['size_mm']);
      const document_before=structuredClone(context.document);
      const proc=spawnSync(stub,a.parameters.size_mm.map(String),{encoding:'utf8',windowsHide:true});
      assert.equal(proc.status,0,proc.stderr);
      const size_mm=proc.stdout.trim().split(',').map(Number);
      context.document.revision+=5;
      const ref={document_id,revision:context.document.revision,kind:'operation',id:1};
      context.operations=[{ref}];
      measurement={valid:true,body_count:1,size_mm,min_mm:size_mm.map(n=>-n/2),max_mm:size_mm.map(n=>n/2),volume_mm3:size_mm.reduce((x,y)=>x*y,1)};
      if(mode==='bad-measure')measurement.body_count=2;
      result={status:'succeeded',operation_id:a.operation_id,request_hash:a.request_hash,template:a.template,created_ref:ref,
        document_before,document_after:structuredClone(context.document),context:structuredClone(context),result_evidence:{verified:true}};
    }
    if(a.action==='measure')result={status:'succeeded',measurement,context};
    res.end(JSON.stringify(result));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  await writeFile(join(root,'instances',pid+'.json'),JSON.stringify({pid,instance_id,url:`http://127.0.0.1:${server.address().port}/command`,secret:randomUUID()}));
  const c=new McpClient(fileURLToPath(new URL('../mcp/engineer-server.mjs',import.meta.url)),{args:['--dsh-vision'],env:{
    TFLEX_ASSISTANT_DATA:root,TFLEX_BRIDGE_DATA:root,TFLEX_CSHARP_RESERVE:mode==='off'?'0':profile&&!explicitProfile?undefined:'1',TFLEX_DISABLE_OPTIONAL_OCR:'1',
    TFLEX_CSHARP_RESERVE_AUTHORIZATION:profile?undefined:JSON.stringify({drawing_id,revision:mode==='stale'?revision+1:revision,document_id,
      expected_revision:0,template:'centered-block-v1',operation_id}),
    TFLEX_CSHARP_RESERVE_PROFILE_AUTHORIZATION:profile&&mode!=='no-approval'?JSON.stringify({drawing_id,revision:mode==='stale'?revision+1:revision,instance_id:mode==='foreign'?'wrong-instance':instance_id,template:'centered-block-v1'}):undefined}});
  t.after(async()=>{c.close();server.close();await rm(root,{recursive:true,force:true,maxRetries:4});});
  await c.initialize();await c.tool('tflex_connect',{process_id:pid});
  if(mode==='unverified'){
    await assert.rejects(c.tool('tflex_prepare_passport_build_plan',{drawing_id,passport_revision:revision,document_id,expected_revision:0}),/PASSPORT_REVIEW_REQUIRED/);
    assert(!calls.some(a=>['run','reserve_step'].includes(a.action)));return null;
  }
  const verified=await c.tool('tflex_verify_passport',{drawing_id,revision});
  assert.equal(verified.ready_for_construction,true,JSON.stringify(verified));
  const plan=await c.tool('tflex_prepare_passport_build_plan',{drawing_id,passport_revision:revision,document_id,expected_revision:0});
  assert.equal(plan.first_call.id,'create_block');
  const args={...plan.first_call,operation_id};
  if(mode==='passport-stale'){
    const dir=join(root,'drawing-passports',drawing_id);
    const record=JSON.parse(await readFile(join(dir,`revision-${revision}.json`),'utf8'));
    record.revision=revision+1;await writeFile(join(dir,`revision-${revision+1}.json`),JSON.stringify(record));
    await assert.rejects(c.tool('tflex_run',args),/PASSPORT_REVISION_MISMATCH|PASSPORT_REVIEW_REQUIRED/);
    assert(!calls.some(a=>['run','reserve_step'].includes(a.action)));return null;
  }
  const result=payload(await c.request('tools/call',{name:'tflex_run',arguments:args}));
  return {c,calls,plan,args,result};
}

for(const mode of ['reserve','profile-reserve','normal','off','old','permission','unknown','changed','stale','bad-measure','not-isolated','passport-stale','unverified',
  'profile-default','profile-off','profile-old','profile-normal','profile-unknown','profile-primary-unknown','profile-no-approval','profile-foreign','profile-untrusted','profile-stale']){
  test('MCP fixed C# reserve: '+mode,{skip},async t=>{
    const session=await lab(t,mode);if(!session)return;
    const {c,calls,plan,args,result}=session;
    const reserveCalls=()=>calls.filter(a=>a.action==='reserve_step').length;
    const expectsReserve=['reserve','profile-reserve','profile-default','bad-measure'].includes(mode);
    assert.equal(reserveCalls(),expectsReserve?1:0);
    if(['reserve','profile-reserve','profile-default'].includes(mode)){
      assert.equal(result.status,'succeeded');assert.equal(result.reserve.attempted,true);
      const completed=await c.tool('tflex_next_build_step',{plan_id:plan.plan_id,operation_id:args.operation_id});
      assert.equal(completed.status,'succeeded');
    }
    if(mode==='bad-measure'){
      assert.equal(result.status,'outcome_unknown');
      const readback=payload(await c.request('tools/call',{name:'tflex_operation_status',arguments:{operation_id:args.operation_id}}));
      assert.equal(readback.status,'outcome_unknown');
    }
    if(['off','old','permission','changed','stale','not-isolated','profile-off','profile-old','profile-no-approval','profile-foreign','profile-untrusted','profile-stale'].includes(mode))assert.equal(result.status,'failed');
    if(['unknown','profile-unknown','profile-primary-unknown'].includes(mode))assert.equal(result.status,'outcome_unknown');
    if(['normal','profile-normal'].includes(mode)){assert.equal(result.status,'succeeded');assert(!result.reserve?.attempted);}
    const repeated=payload(await c.request('tools/call',{name:'tflex_run',arguments:args}));
    assert.equal(repeated.status,result.status);
    assert.equal(reserveCalls(),expectsReserve?1:0);
    assert.equal(calls.filter(a=>a.action==='run').length,1);
    const {tools}=await c.request('tools/list');assert(!tools.some(tool=>tool.name==='tflex_execute_csharp'));
  });
}
