import test from 'node:test';
import assert from 'node:assert/strict';
import {reserveTemplate,reserveArguments,reserveEnabled,reserveAuthorization,reserveEmptyContext,reserveUnsupported,reserveGeometry} from '../mcp/csharp-reserve.mjs';

const op={id:'create_block',args:{x_mm:21,y_mm:32,z_mm:7,center_mm:[0,0,0]},document_id:'test',expected_revision:1,operation_id:'first'};
const passport={drawing_id:'sheet',revision:5};
const approval={...passport,document_id:op.document_id,expected_revision:op.expected_revision,operation_id:op.operation_id,template:reserveTemplate};
const env={TFLEX_CSHARP_RESERVE:'1',TFLEX_CSHARP_RESERVE_AUTHORIZATION:JSON.stringify(approval)};
const context={status:'succeeded',document:{document_id:'test',revision:1,path:'',isolated_test_document:true},
  operations:[],profiles:[],nodes:[],planes:[],paths:[],sketches:[],lcss:[]};
const failed={status:'failed',operation_id:'first',id:'create_block',request_hash:'hash',error:{code:'UNSUPPORTED'},cad_entered:false,mutation_started:false};

test('test-profile authorization binds automatic routing to the verified bridge instance and passport',()=>{
  const profile={...passport,template:reserveTemplate,instance_id:'lab-instance'};
  const local={TFLEX_CSHARP_RESERVE:'1',TFLEX_CSHARP_RESERVE_PROFILE_AUTHORIZATION:JSON.stringify(profile)};
  const bridge={csharpReserve:true,csharpReserveTestProfile:true,instance_id:profile.instance_id};
  assert(reserveAuthorization(local,passport,op,bridge));
  assert(reserveAuthorization(local,passport,{...op,operation_id:'new-approved-plan-step'},bridge));
  assert(!reserveAuthorization(local,passport,op,{...bridge,csharpReserveTestProfile:false}));
  assert(!reserveAuthorization(local,passport,op,{...bridge,instance_id:'foreign'}));
  assert(!reserveAuthorization(local,{...passport,revision:6},op,bridge));
  assert(!reserveAuthorization({...local,TFLEX_CSHARP_RESERVE:'0'},passport,op,bridge));
  const automatic={TFLEX_CSHARP_RESERVE_PROFILE_AUTHORIZATION:JSON.stringify(profile)};
  assert(reserveEnabled(automatic,bridge));
  assert(reserveAuthorization(automatic,passport,op,bridge));
  assert(!reserveAuthorization(automatic,passport,op,{...bridge,csharpReserve:false}));
  assert(!reserveAuthorization(automatic,passport,op,{...bridge,csharpReserveTestProfile:false}));
  assert(!reserveAuthorization(automatic,passport,op,{...bridge,instance_id:'foreign'}));
  assert(!reserveAuthorization(automatic,{...passport,revision:6},op,bridge));
  assert(!reserveAuthorization({...automatic,TFLEX_CSHARP_RESERVE:'0'},passport,op,bridge));
  assert(!reserveAuthorization({...automatic,TFLEX_CSHARP_RESERVE:''},passport,op,bridge));
  assert(!reserveAuthorization({TFLEX_CSHARP_RESERVE_AUTHORIZATION:JSON.stringify(approval)},passport,op,bridge));
  assert(!reserveAuthorization({},passport,op,bridge));
});

test('C# template is opt-in, scoped to passport, document, step and exact contained operation',()=>{
  assert.deepEqual(reserveArguments(op),{size_mm:[21,32,7]});
  for(const args of [{...op.args,center_mm:[1,0,0]},{...op.args,script:'return x;'},{...op.args,z_mm:0},{...op.args,x_mm:Infinity}])
    assert.equal(reserveArguments({...op,args}),null);
  assert.equal(reserveArguments({...op,id:'execute_csharp'}),null);
  assert.equal(reserveAuthorization(env,passport,op),true);
  for(const [e,p,o] of [[{},passport,op],[env,null,op],[env,{...passport,revision:6},op],
    [env,passport,{...op,document_id:'another'}],[env,passport,{...op,operation_id:'repeat'}],[env,passport,{...op,expected_revision:2}]])
    assert.equal(reserveAuthorization(e,p,o),false);
  assert.equal(reserveEmptyContext(context,op),true);
  assert.equal(reserveEmptyContext({...context,document:{...context.document,isolated_test_document:false}},op),false);
  assert.equal(reserveEmptyContext({...context,operations:[{}]},op),false);
});

test('Only an exact failed native receipt with proof of no mutation allows reserve',()=>{
  assert.equal(reserveUnsupported(failed,op,'hash'),true);
  for(const patch of [{error:{code:'TIMEOUT'}},{error:{code:'PDM_POLICY_DENIED'}},{status:'outcome_unknown'},
    {cad_entered:undefined},{mutation_started:true},{operation_id:'other'},{request_hash:'wrong'}])
    assert.equal(reserveUnsupported({...failed,...patch},op,'hash'),false);
});

test('Reserve must prove measured centered solid, native receipt and document revision',()=>{
  const document={...context.document,revision:6};
  const ref={document_id:'test',revision:6,kind:'operation',id:1};
  const after={...context,document,operations:[{ref}]};
  const child={operation_id:'child',request_hash:'childhash'};
  const receipt={...child,status:'succeeded',template:reserveTemplate,document_before:context.document,document_after:document,context:{document},created_ref:ref,result_evidence:{verified:true}};
  const measurement={valid:true,body_count:1,size_mm:[21,32,7],min_mm:[-10.5,-16,-3.5],max_mm:[10.5,16,3.5],volume_mm3:4704};
  const measured={status:'succeeded',context:{document},measurement};
  const parameters=reserveArguments(op);
  assert.equal(reserveGeometry(receipt,after,measured,op,parameters,child),true);
  for(const patch of [{body_count:2},{size_mm:[21,32,6]},{min_mm:[0,0,0]},{volume_mm3:1},{valid:false}])
    assert.equal(reserveGeometry(receipt,after,{...measured,measurement:{...measurement,...patch}},op,parameters,child),false);
  assert.equal(reserveGeometry({...receipt,request_hash:'wrong'},after,measured,op,parameters,child),false);
  assert.equal(reserveGeometry({...receipt,document_before:{...context.document,revision:0}},after,measured,op,parameters,child),false);
  assert.equal(reserveGeometry({...receipt,document_after:{...document,revision:7}},after,measured,op,parameters,child),false);
  assert.equal(reserveGeometry(receipt,{...after,document:{...document,revision:3}},measured,op,parameters,child),false);
});
