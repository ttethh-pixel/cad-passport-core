import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {findBuildRoutes} from '../mcp/build-routes.mjs';
import {checkAxialBuildPlan,checkLobedFlangeBuildPlan,checkBuildPlan,nextBuildStep,restorePassportBuildPlan} from '../mcp/build-plan.mjs';
import {findRecipeStages} from '../mcp/recipe-guides.mjs';
import {McpClient} from './mcp-client.mjs';

const server=fileURLToPath(new URL('../mcp/engineer-server.mjs',import.meta.url));
const reference=(kind,id,overrides={})=>({document_id:'pinned',revision:4,kind,id,...overrides});
const target=reference('operation',17);
const edge=reference('edge',17,{body_index:0,edge_index:3});
const context={status:'succeeded',document:{document_id:'pinned',revision:4},operations:[{ref:target}],profiles:[{ref:reference('profile',19)}]};
const blank={key:'blank',id:'create_block',args:{x_mm:20,y_mm:10,z_mm:6}};
const blind={key:'blind',id:'hole',args:{target_ref:target,diameter_mm:2,axis:'Z',mode:'blind',depth_mm:3}};
const request=(steps,extra={})=>({document_id:'pinned',expected_revision:4,steps,...extra});
const bounds={min_mm:[-1,-1,0],max_mm:[1,1,3]};

test('derived through-tool dimensions are not treated as missing user inputs',async()=>{
  const query='сквозное отверстие в заданной точке вдоль Z';
  const [unmeasured,measured]= (await findBuildRoutes({stages:[
    {query,params:{diameter_mm:2,transverse_center_mm:[4,1]}},
    {query,params:{diameter_mm:2,transverse_center_mm:[4,1],target_bounds_mm:{min_mm:[-10,-5,-4],max_mm:[10,5,4]}}},
  ]})).stages;
  const [first]=unmeasured.candidates;
  assert.equal(first.id,'offset_bore');
  assert.deepEqual(first.missing_inputs,[]);
  assert.deepEqual(first.required_measurements,['target_bounds_mm']);
  assert.deepEqual(measured.candidates[0].suggested_tool_args,{axis:'Z',center_mm:[4,1,0],height_mm:8.02,diameter_mm:2});
});

test('engineered routes reject wrong placement and incompatible dimensions',async()=>{
  const [angled,round,reversed,axial]= (await findBuildRoutes({stages:[
    'сквозное отверстие Ø2 под углом 45°',
    'выдавить круговой профиль',
    {query:'соосная расточка',params:{diameter_mm:20,counterbore_diameter_mm:10,depth_mm:6}},
    {query:'соосная расточка вдоль X',params:{diameter_mm:10,counterbore_diameter_mm:20,depth_mm:6}},
  ]})).stages;
  assert.equal(angled.decision,'needs_inputs');
  assert.deepEqual(angled.candidates[0].missing_inputs,['diameter_mm','start_mm','end_mm','target_ref']);
  assert.ok(round.candidates.some(candidate=>candidate.id==='extrude_circle'));
  assert.ok(!round.candidates.some(candidate=>candidate.id==='extrude_closed_polygon'));
  assert.equal(reversed.decision,'clarify');
  assert.equal(axial.candidates[0].verification,'operation_only');
});

function dependencies(current=context,edges=[{ref:edge}]){
  const reads=[];
  return {reads,readContext:async()=>{reads.push('context');return current;},
    listTopology:async(kind,source)=>{reads.push({kind,source});return edges;}};
}

test('MCP exposes read-only route search and preserves engineering modes and stage order',async t=>{
  const c=new McpClient(server);
  t.after(()=>c.close());
  await c.initialize();
  const listed=await c.request('tools/list');
  for(const name of ['tflex_find_build_routes','tflex_check_build_plan','tflex_prepare_passport_build_plan']){
    assert.equal(listed.tools.find(tool=>tool.name===name)?.annotations.readOnlyHint,true);
  }
  const stages=[
    {query:'смещённое сквозное отверстие вдоль Z',params:{diameter_mm:2,center_mm:[4,0,0],height_mm:8}},
    {query:'центральное сквозное отверстие вдоль Z',params:{diameter_mm:2}},
    {query:'центральное глухое отверстие вдоль Z',params:{diameter_mm:2}},
    {query:'соосная расточка',position:'center',axis:'Z',params:{diameter_mm:10,counterbore_diameter_mm:20,depth_mm:6}},
    {query:'треугольное ребро через профиль Top',params:{points_mm:[[0,0],[2,0],[0,2]],thickness_mm:1}},
    {query:'скругление одного ребра',params:{radius_mm:2}},
    {query:'фаска',params:{width_mm:2,angle_deg:45}},
    'круговой массив отверстий',
  ];
  const result=await c.tool('tflex_find_build_routes',{stages});
  assert.deepEqual(result.stages.map(row=>row.query),stages.map(stage=>stage.query??stage));
  assert.ok(result.stages.every(row=>row.candidates.length<=3));
  const [offset,through,missing,counterbore,rib,fillet,chamfer,array]=result.stages;
  assert.deepEqual(offset.candidates.map(row=>row.steps),[['create_cylinder','boolean']]);
  assert.equal(offset.candidates[0].matched_features.position,'offset');
  assert.deepEqual(through.candidates.map(row=>row.steps),[['hole']]);
  assert.equal(through.candidates[0].matched_features.mode,'through');
  assert.equal(missing.decision,'needs_inputs');
  assert.deepEqual(missing.candidates[0].missing_inputs,['depth_mm']);
  assert.deepEqual(counterbore.candidates[0].steps,['hole','create_cylinder','boolean']);
  assert.deepEqual(counterbore.candidates[0].checks.filter(check=>check.scope==='face').map(check=>check.surface_type),[
    'CylinderSurface','CylinderSurface','PlaneSurface',
  ]);
  assert.deepEqual(rib.candidates[0].steps,['create_polygon_profile','extrude','transform_operation','boolean']);
  assert.equal(fillet.candidates[0].required_refs.edge_refs,'edge[]');
  assert.deepEqual(chamfer.candidates[0].schema_ids,['chamfer_edges']);
  assert.equal(array.decision,'unsupported');
  assert.deepEqual(array.candidates,[]);
  assert.ok(result.stages.flatMap(row=>row.candidates).every(candidate=>candidate.direct_run_allowed===false));
  await assert.rejects(c.tool('tflex_check_build_plan',request([blind])),/NOT_CONNECTED/);
});

test('axial stations register an independently verified plan in an empty pinned document',async()=>{
  const input={document_id:'pinned',expected_revision:4,axial_stations_mm:[
    [0,32,12],[8,32,12],[8,26,12],[20,26,12],
  ]};
  const empty={...context,operations:[],profiles:[],nodes:[],planes:[],paths:[],sketches:[],lcss:[]};
  const registration=[];
  const deps={...dependencies(empty),register:plan=>{registration.push(plan);return 'plan';}};
  const result=await checkAxialBuildPlan(input,deps);
  assert.equal(result.plan_id,'plan');
  assert.deepEqual(result.steps.map(step=>step.id),['create_cylinder','create_cylinder','create_cylinder','boolean','boolean']);
  assert.deepEqual(result.checks[0].expected.size_mm,[32,32,20]);
  assert.equal(result.checks[0].expected.body_count,1);
  assert.equal(result.checks.filter(check=>check.scope==='face').length,3);
  assert.equal(registration.length,1);
  const withoutMass=await checkAxialBuildPlan(input,{...deps,requiresUnavailableMassProperties:(_id,args)=>args.expected?.volume_mm3!==undefined});
  assert.ok(!('volume_mm3' in withoutMass.checks[0].expected));
  await assert.rejects(checkAxialBuildPlan(input,dependencies({...empty,operations:[{ref:target}]})),
    /AXIAL_PLAN_REQUIRES_EMPTY_DOCUMENT/);
  await assert.rejects(checkAxialBuildPlan({...input,steps:[blank]},deps),/explicit steps/);
});

test('axial plan verifies the axis in each cavity and in the material web between them',async()=>{
  const empty={...context,operations:[],profiles:[],nodes:[],planes:[],paths:[],sketches:[],lcss:[]};
  const input={document_id:'pinned',expected_revision:4,axial_stations_mm:[
    [0,50,42],[18,50,42],[18,50,35],[23,50,35],[23,50,0],[27,50,0],[27,50,42],[40,50,42],
  ]};
  const result=await checkAxialBuildPlan(input,dependencies(empty));
  const material=result.checks.find(check=>check.scope==='material');
  assert.equal(material.after,result.steps.at(-1).key);
  assert.deepEqual(material.expected.samples,[
    {point_mm:[0,0,11.5],enclosure:'outside'},
    {point_mm:[0,0,25],enclosure:'inside'},
    {point_mm:[0,0,33.5],enclosure:'outside'},
  ]);
});

test('flange preflight pins one body and checks the independently expected hole faces',async()=>{
  const req={document_id:'pinned',expected_revision:4,lobed_flange:{
    target_ref:target,outer_diameter_mm:66,axial_start_mm:64,axial_end_mm:67,pitch_diameter_mm:70,
    ear_radius_mm:6,clip_x_mm:26.5,center_bore_mm:42,
    ear_holes:[{angle_deg:90,diameter_mm:5},{angle_deg:180,diameter_mm:6.5}],
  }};
  const pinned={...context,operations:[{top_level:true,ref:target}]};
  const proof=await checkLobedFlangeBuildPlan(req,dependencies(pinned));
  assert.equal(proof.checks.length,3);
  assert.deepEqual(proof.checks[1].selector.bounds,{min_mm:[-2.5,32.5,64],max_mm:[2.5,37.5,67]});
  assert.equal(proof.first_call.id,'create_cylinder');
  await assert.rejects(checkLobedFlangeBuildPlan(req,dependencies({...pinned,operations:[
    ...pinned.operations,{top_level:true,ref:reference('operation',18)}
  ]})),/LOBED_FLANGE_REQUIRES_ONE_CURRENT_BODY/);
});

test('route search rejects contradictory modes and hides chains missing available operations',async()=>{
  const stages=[
    {query:'смещённое сквозное отверстие',position:'center'},
    {query:'центральное глухое отверстие',mode:'through'},
    {query:'смещённое сквозное отверстие'},
    {query:'центральное сквозное отверстие'},
  ];
  const result=await findBuildRoutes({stages,operation_ids:['create_cylinder','hole']});
  assert.deepEqual(result.stages.map(row=>row.decision),['clarify','clarify','unsupported','needs_inputs']);
  assert.ok(result.stages.slice(0,3).every(row=>row.candidates.length===0));
  assert.equal(result.stages[3].candidates[0].id,'center_through');
  const [unsupported]= (await findBuildRoutes({stages:['внутренняя петля замкнутого профиля']})).stages;
  assert.equal(unsupported.decision,'unsupported');
});

test('recipe cache reloads edited phrase and index files within the same process',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'tflex-route-cache-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const indexPath=path.join(root,'catalog','checked-recipes','index.json');
  const phrasesPath=path.join(root,'catalog','recipe-search-phrases.json');
  await mkdir(path.dirname(indexPath),{recursive:true});
  const recipe={id:'guide:sample:scale-0',source_scene_id:'sample',title:'Sample',purpose:'Sample',
    tags:[],request_examples:[],operation_ids:['hole']};
  await writeFile(indexPath,JSON.stringify({recipes:[recipe]}));
  await writeFile(phrasesPath,JSON.stringify({by_recipe:{'guide:sample':['aliasalpha']}}));
  const stages=['aliasalpha','aliasbetamore'];
  const search=()=>findRecipeStages({stages,limit:1},root);
  assert.deepEqual((await search()).stages.map(row=>row.match_kind),['all_terms','none']);
  await writeFile(phrasesPath,JSON.stringify({by_recipe:{'guide:sample':['aliasbetamore']}}));
  assert.deepEqual((await search()).stages.map(row=>row.match_kind),['none','all_terms']);
  await writeFile(indexPath,JSON.stringify({recipes:[]}));
  assert.deepEqual((await search()).stages.map(row=>row.match_kind),['none','none']);
});

test('plan preflight validates every schema and reference before permitting sequential work',async()=>{
  const deps=dependencies();
  const result=await checkBuildPlan(request([blind]),deps);
  assert.deepEqual(deps.reads,['context']);
  assert.deepEqual(result.steps,[{key:'blind',id:'hole'}]);
  assert.equal(result.direct_run_allowed,false);
  assert.deepEqual(result.first_call,{id:'hole',args:blind.args,document_id:'pinned',expected_revision:4});

  for(const [patch,error] of [
    [{document_id:'foreign'},/STALE_BUILD_PLAN_INPUT/],
    [{revision:3},/STALE_BUILD_PLAN_INPUT/],
    [{id:999},/BUILD_PLAN_OBJECT_MISSING/],
    [{kind:'profile',id:19},/operation reference required/],
  ]){
    await assert.rejects(checkBuildPlan(request([{...blind,args:{...blind.args,target_ref:{...target,...patch}}}]),dependencies()),error);
  }
  await assert.rejects(checkBuildPlan(request([blind],{expected_revision:3}),dependencies()),/BUILD_PLAN_DOCUMENT_OR_REVISION_MISMATCH/);
  await assert.rejects(checkBuildPlan(request([{...blind,args:{...blind.args,depth_mm:undefined}}]),dependencies()),/depth_mm/);
  const forward={...blind,args:{...blind.args,target_ref:{$step:'blank'}}};
  await assert.rejects(checkBuildPlan(request([forward,blank]),dependencies()),/earlier step/);
  const wrongKind={key:'stretch',id:'extrude',args:{profile_ref:{$step:'blank'},depth_mm:2}};
  await assert.rejects(checkBuildPlan(request([blank,wrongKind]),dependencies()),/profile reference required/);
});

test('plan preflight validates literal topology and never reuses it after a prior mutation',async()=>{
  const fillet={key:'round',id:'fillet_edges',args:{edge_refs:[edge],radius_mm:1}};
  const deps=dependencies();
  await checkBuildPlan(request([fillet]),deps);
  assert.deepEqual(deps.reads,['context',{kind:'edge',source:target},'context']);
  await assert.rejects(checkBuildPlan(request([fillet]),dependencies(context,[])),/BUILD_PLAN_TOPOLOGY_MISSING/);
  await assert.rejects(checkBuildPlan(request([blank,fillet]),dependencies()),/topology selector/i);

  let reads=0;
  await assert.rejects(checkBuildPlan(request([fillet]),{
    readContext:async()=>++reads===1?context:{...context,document:{...context.document,revision:5}},
    listTopology:async()=>[{ref:edge}],
  }),/BUILD_PLAN_DOCUMENT_OR_REVISION_MISMATCH/);
});

test('the first step resolves exactly one measured edge and never returns an ambiguous call',async()=>{
  const fillet={key:'round',id:'fillet_edges',args:{
    edge_refs:[{$select:{kind:'edge',target,bounds}}],radius_mm:1,
  }};
  const row={ref:edge,...bounds};
  const deps=dependencies(context,[row]);
  const ready=await checkBuildPlan(request([fillet]),deps);
  assert.equal(ready.deferred_selectors,0);
  assert.equal(ready.direct_run_allowed,false);
  assert.deepEqual(ready.first_call,{id:'fillet_edges',args:{edge_refs:[edge],radius_mm:1},
    document_id:'pinned',expected_revision:4});
  assert.deepEqual(deps.reads,['context',{kind:'edge',source:target},'context']);
  await assert.rejects(checkBuildPlan(request([fillet]),dependencies(context,[row,{...row,ref:{...edge,edge_index:4}}])),
    /BUILD_PLAN_TOPOLOGY_AMBIGUOUS/);
  await assert.rejects(checkBuildPlan(request([fillet]),dependencies(context,[{...row,ref:{...edge,revision:3}}])),
    /BUILD_PLAN_TOPOLOGY_MISSING/);
});

test('legacy plan rejects unavailable scoped volume even if the operations only need dimensions',async()=>{
  const deps={...dependencies(),requiresUnavailableMassProperties:(_id,args)=>'volume_mm3' in (args.expected||{})};
  const checks=[{after:'blank',scope:'model',expected:{volume_mm3:1200}}];
  await assert.rejects(checkBuildPlan(request([blank],{checks}),deps),/CAD_API_MASS_PROPERTIES_UNAVAILABLE/);
  assert.deepEqual(deps.reads,[]);
});

test('checked continuation uses exact previous receipt and the fresh native edge',async()=>{
  const fillet={key:'round',id:'fillet_edges',args:{
    edge_refs:[{$select:{kind:'edge',target:{$step:'blank'},bounds}}],radius_mm:1,
  }};
  const first={id:'create_block',args:blank.args,document_id:'pinned',expected_revision:4};
  const freshTarget={...target,revision:5},freshEdge={...edge,revision:5};
  const snapshot={...context,document:{...context.document,revision:5},operations:[{ref:freshTarget}]};
  const receipt={status:'succeeded',id:first.id,request_hash:'expected',operation_id:'executed',
    created_ref:freshTarget,context:snapshot,
    measurements:{model:{after:{body_count:1,size_mm:[20,10,6]}}}};
  const plan={steps:[blank,fillet],checks:[{after:'blank',scope:'model',expected:{body_count:1}}],
    current:first,completed:[],refs:new Map()};
  const deps={...dependencies(snapshot,[{ref:freshEdge,...bounds}]),requestHash:()=> 'expected'};
  await assert.rejects(nextBuildStep(plan,{...receipt,request_hash:'different'},deps),
    /BUILD_PLAN_STEP_RECEIPT_NOT_CONFIRMED/);
  await assert.rejects(nextBuildStep(plan,{...receipt,measurements:{model:{after:{body_count:2}}}},deps),
    /BUILD_PLAN_CHECK_FAILED/);
  assert.equal(plan.completed.length,0);
  const result=await nextBuildStep(plan,receipt,deps);
  assert.deepEqual(result.next_call,{id:'fillet_edges',args:{edge_refs:[freshEdge],radius_mm:1},
    document_id:'pinned',expected_revision:5});
  assert.equal(result.completed[0].checks_passed,1);
  assert.deepEqual(await nextBuildStep(plan,receipt,deps),result);
  assert.equal(plan.completed.length,1);
  const moved=dependencies({...snapshot,document:{...snapshot.document,revision:6}});
  await assert.rejects(nextBuildStep(plan,receipt,{...deps,...moved}),/BUILD_PLAN_DOCUMENT_OR_REVISION_MISMATCH/);
});

test('material checks gate only the following step and reject unpinned or uncertain evidence',async()=>{
  const samples=[{point_mm:[0,0,0],enclosure:'inside'},{point_mm:[0,0,8],enclosure:'outside'}];
  const check={after:'blank',scope:'material',expected:{samples}};
  const drill={...blind,args:{...blind.args,target_ref:{$step:'blank'}}};
  const {first_call}=await checkBuildPlan(request([blank,drill],{checks:[check]}),dependencies());
  const target_ref={...target,revision:5};
  const snapshot={...context,document:{...context.document,revision:5},operations:[{ref:target_ref}]};
  const receipt={status:'succeeded',id:first_call.id,request_hash:'expected',operation_id:'written',
    created_ref:target_ref,context:snapshot};
  const plan={steps:[blank,drill],checks:[check],current:first_call,completed:[],refs:new Map()};
  const deps={...dependencies(snapshot),requestHash:()=> 'expected'};
  const evidence={status:'succeeded',target_ref,samples};
  const advance=observed=>nextBuildStep(plan,receipt,{...deps,sampleMaterial:async(ref,points)=>{
    assert.deepEqual(ref,target_ref);
    assert.deepEqual(points,samples.map(sample=>sample.point_mm));
    return observed;
  }});
  await assert.rejects(advance({...evidence,target_ref:target}),/MATERIAL_EVIDENCE_UNAVAILABLE/);
  await assert.rejects(advance({...evidence,samples:samples.toReversed()}),/MATERIAL_EVIDENCE_UNAVAILABLE/);
  for(const enclosure of ['undefined','on','outside'])
    await assert.rejects(advance({...evidence,samples:[{...samples[0],enclosure},samples[1]]}),error=>{
      assert.match(error.message,/blank material.*expected inside/);
      assert.equal(error.repairCandidate,undefined);
      return true;
    });
  assert.equal(plan.completed.length,0);
  assert.equal(plan.current,first_call);
  const accepted=await advance(evidence);
  assert.equal(accepted.next_call.id,'hole');
  assert.deepEqual(accepted.completed[0].material_samples,samples);
  assert.equal(deps.reads.length,7);
  const single={...check,expected:{samples:[samples[0]]}};
  await assert.rejects(nextBuildStep({...plan,current:first_call,last:undefined,completed:[],checks:[single]},receipt,
    {...deps,sampleMaterial:async()=>({...evidence,samples:[{...samples[0],enclosure:'outside'}]})}),error=>{
      assert.deepEqual(error.repairCandidate.steps,[{...drill,args:{...drill.args,target_ref}}]);
      assert.deepEqual(error.repairCandidate.checks,[{...single,after:'blind'}]);
      assert.deepEqual(error.repairCandidate.original_check,single);
      return true;
    });
  await assert.rejects(checkBuildPlan(request([blank],{checks:[{...check,expected:{samples:[]}}]}),dependencies()),
    /samples/);
  await assert.rejects(checkBuildPlan(request([blank],{checks:[{...check,expected:{
    samples:[{point_mm:[0,0,0],enclosure:'on'}],
  }}]}),dependencies()),/enclosure/);
});

test('plan preflight keeps deferred topology and validates scoped measurements separately',async()=>{
  const fillet={key:'round',id:'fillet_edges',args:{edge_refs:[{$select:{kind:'edge',target:{$step:'blank'},bounds}}],radius_mm:1}};
  const checks=[
    {after:'round',scope:'result_body',expected:{volume_mm3:1190,size_mm:[20,10,6]}},
    {after:'round',scope:'model',expected:{body_count:1,volume_delta_mm3:-10}},
    {after:'round',scope:'face',selector:{kind:'face',target:{$step:'round'},bounds,surface_type:'CylinderSurface'}},
  ];
  const deps=dependencies();
  const result=await checkBuildPlan(request([blank,fillet],{checks}),deps);
  assert.deepEqual(deps.reads,['context']);
  assert.deepEqual(result.checks,checks);
  assert.equal(result.deferred_selectors,1);
  assert.equal(result.direct_run_allowed,false);
  await assert.rejects(checkBuildPlan(request([blank],{
    checks:[{after:'blank',scope:'result_body',expected:{volume_delta_mm3:-10}}],
  }),dependencies()),/volume_delta_mm3/);
  await assert.rejects(checkBuildPlan(request([blank],{
    checks:[{after:'blank',scope:'face',expected:{volume_mm3:1},selector:{kind:'face',target:{$step:'blank'},bounds}}],
  }),dependencies()),/selector|volume/i);
  await assert.rejects(checkBuildPlan(request([fillet,blank]),dependencies()),/earlier step/);
});


test('passport plan replay requires the exact original receipts and the live CAD revision',async()=>{
  const baseline={status:'succeeded',instance_id:'cad',document:{document_id:'pinned',revision:4},
    operations:[],profiles:[],nodes:[],planes:[{type:'StandardWorkplane'}],paths:[],sketches:[],lcss:[]};
  const follow={...blind,args:{...blind.args,target_ref:{$step:'blank'}}};
  const steps=[blank,follow];
  const {first_call}=await checkBuildPlan(request(steps),dependencies(baseline));
  const fresh=reference('operation',17,{revision:5});
  const after={...baseline,document:{document_id:'pinned',revision:5},operations:[{ref:fresh}]};
  const receipt={id:blank.id,operation_id:'earlier',status:'succeeded',instance_id:'cad',
    request_hash:JSON.stringify(first_call),context:after,created_ref:fresh,
    rollback_before:{healthy:true,revision_read_start:4,revision_read_end:4,facts:{context:baseline}}};
  const deps={...dependencies(after),requestHash:JSON.stringify};
  const resumed=request(steps,{expected_revision:5});
  const plan=await restorePassportBuildPlan(resumed,[receipt],deps);
  assert.equal(plan.completed[0].operation_id,'earlier');
  assert.equal(plan.current.id,'hole');
  assert.deepEqual(plan.current.args.target_ref,fresh);
  await assert.rejects(restorePassportBuildPlan(resumed,[{...receipt,instance_id:'another-process'}],deps),
    /PASSPORT_PLAN_JOURNAL_INSTANCE_MISMATCH/);
  await assert.rejects(restorePassportBuildPlan(resumed,[{...receipt,request_hash:'wrong'}],deps),
    /BUILD_PLAN_STEP_RECEIPT_NOT_CONFIRMED/);
  const changed={...after,document:{...after.document,revision:6}};
  await assert.rejects(restorePassportBuildPlan(resumed,[receipt],{...deps,...dependencies(changed)}),
    /BUILD_PLAN_DOCUMENT_OR_REVISION_MISMATCH/);
});

test('checked plans type-check supported result paths before touching CAD',async()=>{
  const later=(binding,args={})=>({key:'cylinder',id:'create_cylinder',
    args:{diameter_mm:3,height_mm:binding,...args}});
  const output='/measurements/result/after/size_mm';
  for(const [step,error] of [
    [later({$step:'blank',path:output+'/4'}),/BUILD_PLAN_OUTPUT_PATH_UNAVAILABLE/],
    [later({$step:'blank',path:'/created_ref/revision'}),/BUILD_PLAN_OUTPUT_PATH_UNAVAILABLE/],
    [later({$step:'blank',path:output}),/BUILD_PLAN_OUTPUT_TYPE_MISMATCH/],
    [later(6,{name:{$step:'blank',path:output+'/2'}}),/BUILD_PLAN_OUTPUT_TYPE_MISMATCH/],
  ]){
    const deps=dependencies();
    await assert.rejects(checkBuildPlan(request([blank,step]),deps),error);
    assert.deepEqual(deps.reads,[]);
  }
  const deps=dependencies();
  const result=await checkBuildPlan(request([blank,later({$step:'blank',path:output+'/2'})]),deps);
  assert.equal(result.first_call.id,'create_block');
  assert.equal(result.direct_run_allowed,false);
});

test('measured binding resolves only from the verified receipt of the source object',async()=>{
  const height={$step:'blank',path:'/measurements/result/after/size_mm/2'};
  const later={key:'cylinder',id:'create_cylinder',args:{diameter_mm:3,height_mm:height}};
  const snapshot={...context,document:{...context.document,revision:5}};
  const ref={...target,revision:5};
  const result=await checkBuildPlan(request([blank,later]),dependencies());
  const receipt={status:'succeeded',id:blank.id,request_hash:'expected',operation_id:'executed',
    created_ref:ref,context:snapshot,result_evidence:{verified:true},
    measurements:{result:{after:{bounds_valid:true,ref,size_mm:[20,10,6]}}}};
  const plan={steps:[blank,later],checks:[],current:result.first_call,completed:[],refs:new Map()};
  const deps={...dependencies(snapshot),requestHash:()=> 'expected'};
  await assert.rejects(nextBuildStep(plan,{...receipt,result_evidence:{verified:false}},deps),
    /BUILD_PLAN_STEP_MEASUREMENT_UNCONFIRMED/);
  await assert.rejects(nextBuildStep(plan,{...receipt,created_ref:{...ref,id:99}},deps),
    /BUILD_PLAN_STEP_MEASUREMENT_UNCONFIRMED/);
  assert.equal(plan.completed.length,0);
  const resumed=await nextBuildStep(plan,receipt,deps);
  assert.deepEqual(resumed.next_call.args,{diameter_mm:3,height_mm:6});
});

test('an extrusion can combine a profile reference and a measured extent from the same receipt',async()=>{
  const profile={key:'profile',id:'create_rectangle_profile',args:{x_mm:40,y_mm:7}};
  const extrusion={key:'extrude',id:'extrude',args:{profile_ref:{$step:'profile'},
    depth_mm:{$step:'profile',path:'/measurements/result/after/size_mm/1'}}};
  const result=await checkBuildPlan(request([profile,extrusion]),dependencies());
  const ref=reference('profile',17,{revision:5});
  const snapshot={...context,document:{...context.document,revision:5},profiles:[{ref}]};
  const receipt={status:'succeeded',id:profile.id,request_hash:'expected',operation_id:'profile',
    created_ref:ref,context:snapshot,result_evidence:{verified:true},
    measurements:{result:{after:{bounds_valid:true,ref,size_mm:[40,7,0]}}}};
  const plan={steps:[profile,extrusion],checks:[],current:result.first_call,completed:[],refs:new Map()};
  const deps={...dependencies(snapshot),requestHash:()=> 'expected'};
  const bad={...receipt,measurements:{result:{after:{bounds_valid:true,ref:{...ref,id:18},size_mm:[40,7,0]}}}};
  await assert.rejects(nextBuildStep(plan,bad,deps),/BUILD_PLAN_STEP_MEASUREMENT_UNCONFIRMED/);
  const zero={...extrusion,args:{...extrusion.args,depth_mm:{$step:'profile',path:'/measurements/result/after/size_mm/2'}}};
  await assert.rejects(nextBuildStep({...plan,steps:[profile,zero]},receipt,deps),/depth_mm/);
  assert.equal(plan.completed.length,0);
  const next=await nextBuildStep(plan,receipt,deps);
  assert.deepEqual(next.next_call.args,{profile_ref:ref,depth_mm:7});
});

test('C2CAD flanges preserve the specified X axis and ask for the diameter of an unspecified hole',async t=>{
  const fixtures=JSON.parse(await readFile(new URL('./fixtures/c2cad-flange-acceptance.json',import.meta.url),'utf8'));
  const c=new McpClient(server);
  t.after(()=>c.close());
  await c.initialize();
  const stages=fixtures.cases.map(row=>({
    query:'круговой массив сквозных отверстий вокруг оси X', feature:'circular_hole_array',axis:fixtures.axis,
    params:{count:row.count,pitch_circle_diameter_mm:fixtures.pitch_diameter_mm, start_angle_deg:0,
      transverse_center_mm:[0,0],target_bounds_mm:{min_mm:[-9,-50,-50],max_mm:[-1,50,50]},
      ...(row.diameter_mm&&{diameter_mm:row.diameter_mm})}
  }));
  const {stages:actual}=await c.tool('tflex_find_build_routes',{stages});
  fixtures.cases.forEach((row,index)=>{
    const stage=actual[index], route=stage.candidates.find(candidate=>candidate.id==='circular_hole_array');
    assert.ok(route,row.id);
    if (row.expected_missing_input) {
      assert.equal(stage.decision,'needs_inputs');
      assert.deepEqual(route.missing_inputs,[row.expected_missing_input]);
      assert.equal(route.suggested_tool_args,undefined);
      return;
    }
    assert.equal(stage.decision,'review_route');
    const cutters=route.suggested_tool_args.cutters;
    assert.equal(cutters.length,row.count);
    cutters.forEach(({axis,center_mm:[x,y,z],diameter_mm},index)=>{
      assert.equal(axis,'X');
      assert.equal(x,-5);
      assert.equal(diameter_mm,row.diameter_mm);
      const [expectedY,expectedZ]=row.axes_yz_mm[index];
      assert.ok(Math.hypot(y-expectedY,z-expectedZ)<.001,row.id);
    });
  });
});
