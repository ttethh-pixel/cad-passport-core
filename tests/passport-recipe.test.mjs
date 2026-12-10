import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir, mkdtemp, readFile, writeFile, unlink, rm} from 'node:fs/promises';
import {createHash, randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import os from 'node:os';
import path from 'node:path';
import {passportRecipes,projectBracketSteps,projectPassportSteps} from '../mcp/passport-recipe-definitions.mjs';
import {matchPassportRecipe} from '../mcp/passport-recipe.mjs';
import {call,tools} from '../mcp/engineer-server.mjs';
import {compileBuildPlan, listWorkflows, loadWorkflow, previewWorkflowCandidate, saveWorkflowCandidate} from '../mcp/workflows.mjs';
import {hexSupportPassportModules, listCandidates, promoteCandidate} from '../mcp/recipes.mjs';
import {McpClient} from './mcp-client.mjs';
import {directedBoreMaterial,planDirectedBore} from '../mcp/directed-bore-plan.mjs';

const observed=(value,unit)=>({value,unit,status:'confirmed',source_box:[10,10,20,20]});
const feature=(id,parameters)=>({id,required:Object.keys(parameters),parameters});
const hole=(id,x,y,d)=>feature(id,{axis:observed('Z'),mode:observed('through'),
  x:observed(x,'mm'),y:observed(y,'mm'),diameter:observed(d,'mm')});
const record=features=>({revision:2,drawing_id:'unit-passport',audit:{issues:[],missing:[]},
  body:{passport:{gaps:[],views:[{kind:'view',reviewed:true}],
    source_requirements:features.map(f=>({feature_id:f.id}))},features}});
const passport=()=>record([
  feature('base',{shape:observed('rectangle'),length:observed(40,'mm'),width:observed(30,'mm'),thickness:observed(10,'mm')}),
  hole('hole_1',-10,0,6),hole('hole_2',10,0,8)]);
const flange=()=>record([
  feature('flange',{shape:observed('circle'),diameter:observed(80,'mm'),thickness:observed(8,'mm')}),
  feature('hub',{shape:observed('circle'),diameter:observed(40,'mm'),exposed_height:observed(12,'mm')}),
  hole('center_bore',0,0,20),hole('hole_1',30,0,6),hole('hole_2',0,30,6),
  hole('hole_3',-30,0,6),hole('hole_4',0,-30,6)
]);

function bracketRecord(axisDistance=70,mountOffset=34){
  const shape=(id,values)=>feature(id,Object.fromEntries(Object.entries(values)
    .map(([key,value])=>[key,observed(value,typeof value==='number'?'mm':undefined)])));
  return record([
    shape('arm',{shape:'rounded_arm',coordinate_basis:'world_xyz',axis_distance:axisDistance,
      left_outer_radius:21,arm_width:42,lower_arm_height:30}),
    shape('stem',{shape:'circle',diameter:42,height:62}),
    shape('flange',{shape:'two_ear_flange',center_diameter:52,thickness:18,overall_height:80,
      ear_radius:10,mounting_hole_distance:2*mountOffset}),
    shape('left_bore',{axis:'Z',mode:'blind',x:0,y:0,diameter:28,depth:25}),
    shape('stem_bore',{axis:'Z',mode:'through',x:axisDistance,y:0,diameter:22,
      counterbore_diameter:32,counterbore_depth:23,counterbore_side:'high'}),
    hole('mount_1',axisDistance,-mountOffset,10),hole('mount_2',axisDistance,mountOffset,10),
    shape('channel',{shape:'rectangular_channel',coordinate_basis:'world_xyz',axis:'X',
      x_min:18,y_min:-8,z_min:7,x_max:axisDistance-10,y_max:8,z_max:22}),
  ]);
}

test('MCP describes bracket passport structure without a document or nominal values',async()=>{
  const name='tflex_describe_passport_structure';
  const tool=tools.find(entry=>entry.name===name);
  assert.equal(tool.annotations.readOnlyHint,true);
  assert.deepEqual(tool.inputSchema.required,['kind']);
  assert.deepEqual(tool.inputSchema.properties.kind.enum,['two_ear_bracket','rounded_hex_support']);

  const result=await call(name,{kind:'two_ear_bracket'});
  assert.equal(result.status,'succeeded');
  assert.equal(result.kind,'two_ear_bracket');
  assert.equal(result.units,'mm');
  assert.deepEqual(result.features,bracketRecord().body.features.map(({id,required,parameters})=>({
    id,required,enum_values:Object.fromEntries(Object.entries(parameters)
      .filter(([,parameter])=>typeof parameter.value==='string')
      .map(([key,parameter])=>[key,parameter.value])),
  })));
  assert.deepEqual(Object.keys(result).sort(),['features','hints','kind','status','units']);
  await assert.rejects(call(name,{kind:'unknown'}),/Unknown passport structure kind/);
  await assert.rejects(call(name,{kind:'two_ear_bracket',ready:true}),/one passport structure kind/);
});

async function hexSupportRecord(scale=1,orientation=0){
  const guide=await call('tflex_describe_passport_structure',{kind:'rounded_hex_support'});
  const dimensions={
    base:{length:120,width:60,thickness:20,radius:10},boss:{diameter:40,height:50},
    ribs:{thickness:12,foot_x:50,top_z:60},mounts:{center_x:50,center_y:20,diameter:10},
    hex_socket:{across_vertices:30,depth:35,orientation},pilot:{diameter:12},underside_relief:{radius:10,rise:9},
  };
  return record(guide.features.map(({id,enum_values})=>feature(id,Object.fromEntries(
    Object.entries({...enum_values,...dimensions[id]}).map(([key,value])=>[key,
      typeof value==='number'?observed(key==='orientation'?value:value*scale,key==='orientation'?'deg':'mm'):
        observed(value)])
  ))));
}

test('an audited hex support gets a pinned native plan with separate required geometry facts',async()=>{
  const ready=await hexSupportRecord();
  const accepted=await matchPassportRecipe(ready);
  assert.equal(accepted.reason,'typed_rounded_hex_support_operations');
  assert.equal(accepted.match,null);
  assert.equal(accepted.candidate.steps.length,32);
  assert.equal(accepted.candidate.drawing_id,'unit-passport');
  assert.deepEqual(accepted.candidate.size_mm,[120,60,70]);
  assert.ok(Math.abs(accepted.candidate.expected_volume_mm3-181843.2477686947)<.05);
  assert.equal(compileBuildPlan({steps:accepted.candidate.steps},{passportPlan:true}).steps.length,32);
  const relief=ready.body.features.find(row=>row.id==='underside_relief');
  relief.parameters.axis={value:'Y',status:'assumed',note:'Направление явно разрешено как допущение.'};
  assert.equal((await matchPassportRecipe(ready)).candidate,undefined);
  ready.body.allow_assumptions=true;
  assert.equal((await matchPassportRecipe(ready)).candidate.kind,'rounded_hex_support');
  delete relief.parameters.rise;
  assert.equal((await matchPassportRecipe(ready)).candidate,undefined);
});

test('one-sided relief preserves the stated stop and bypasses the full-width recipe',async()=>{
  const passport=await hexSupportRecord();
  const feature=passport.body.features.find(row=>row.id==='underside_relief');
  feature.parameters.span=observed('one_side');
  assert.equal((await matchPassportRecipe(passport)).candidate,undefined);
  feature.parameters.open_end=observed('max');
  feature.parameters.closed_end_mm=observed(0,'mm');
  feature.required.push('open_end','closed_end_mm');
  const result=await matchPassportRecipe(passport);
  assert.equal(result.match,null);
  assert.equal(result.candidate.relief.start,0);
  assert.equal(result.candidate.relief.end,30);
  const tool=result.candidate.steps.find(step=>step.key==='slot');
  assert.equal(tool.args.height_mm,31);
  assert.deepEqual(tool.args.center_mm,[0,15.5,-1]);
  assert.ok(Math.abs(result.candidate.expected_volume_mm3-185474.4164)<.1);
  assert.equal(compileBuildPlan({steps:result.candidate.steps},{passportPlan:true}).steps.length,32);
  feature.parameters.open_end=observed('min');
  const mirror=await matchPassportRecipe(passport);
  assert.deepEqual(mirror.candidate.steps.find(step=>step.key==='slot').args.center_mm,[0,-15.5,-1]);
});

test('rounded hex support previews two passport sizes and matches only with a current named review',async t=>{
  const profile=await mkdtemp(path.join(os.tmpdir(),'tflex-hex-workflow-'));
  const root=path.join(profile,'TflexAssistant','recipes');
  t.after(()=>rm(profile,{recursive:true,force:true,maxRetries:3,retryDelay:50}));
  const bridge=path.join(profile,'Program','TflexAssistantBridge.dll');
  const bridgeBytes='synthetic test bridge bytes';
  const digest=value=>createHash('sha256').update(value).digest('hex');
  await mkdir(path.dirname(bridge),{recursive:true});
  await writeFile(bridge,bridgeBytes);
  const dependencies=[bridge,...hexSupportPassportModules.map(name=>
    fileURLToPath(new URL('../mcp/'+name,import.meta.url)))];
  const definition=passportRecipes.hexSupport;
  const wrongScope=path.join(profile,'wrong-scope');
  await saveWorkflowCandidate(definition,wrongScope,dependencies.map(dependency=>
    dependency.endsWith('hex-support-plan.mjs')?
      fileURLToPath(new URL('../mcp/bracket-plan.mjs',import.meta.url)):dependency));
  await assert.rejects(previewWorkflowCandidate(definition.name,{},wrongScope),/WORKFLOW_CANDIDATE_NOT_AVAILABLE/);
  await assert.rejects(promoteCandidate(definition.name,{reviewer:'unit fixture',evidencePath:'unused.json'},
    wrongScope),/HEX_SUPPORT_WORKFLOW_DEPENDENCIES_INVALID: dependency_manifest_changed/);

  const saved=await saveWorkflowCandidate(definition,root,dependencies);
  assert.equal(saved.source_sha256,definition.source_sha256);
  const client=new McpClient(fileURLToPath(new URL('../mcp/engineer-server.mjs',import.meta.url)),
    {env:{LOCALAPPDATA:profile}});
  t.after(()=>client.close());
  await client.initialize();

  const runtime={bridgeSha256:digest(bridgeBytes),bridgeLoadedPath:bridge,
    tflexVersion:'unit-fixture',nativeMassProperties:true};
  const nominal=await hexSupportRecord();
  const resized=await hexSupportRecord(.8,30);
  for(const drawing of [nominal,resized]){
    const fallback=await matchPassportRecipe(drawing,root,runtime);
    assert.equal(fallback.match,null);
    const {candidate}=fallback;
    const preview=await client.tool('tflex_preview_workflow_candidate',{
      id:candidate.recipe_name,args:projectPassportSteps(candidate).args,
    });
    assert.equal(preview.direct_run_allowed,false);
    assert.equal(preview.source_sha256,definition.source_sha256);
    assert.deepEqual(preview.steps,JSON.parse(JSON.stringify(candidate.steps)));
    assert.deepEqual(preview.steps.find(step=>step.key==='web_solid').args.profile_ref,{$step:'web_profile'});
    assert.throws(()=>compileBuildPlan({steps:preview.steps}),/1\.\.20 steps/);
    await assert.rejects(loadWorkflow(definition.name,projectPassportSteps(candidate).args,root,runtime),
      /WORKFLOW_NOT_VERIFIED/);
  }
  const noReview=await client.request('tools/call',{name:'tflex_run',arguments:{
    id:'recipe:'+definition.name,args:{},operation_id:randomUUID(),document_id:'unit-doc',expected_revision:0,
  }});
  assert.equal(noReview.structuredContent.mutation_started,false);
  assert.equal(noReview.structuredContent.error.code,'WORKFLOW_DEPENDENCIES_CHANGED');
  assert.equal((await client.request('tools/list')).tools.find(tool=>
    tool.name==='tflex_save_workflow_candidate').inputSchema.properties.steps.maxItems,20);

  // Only this isolated unit registry uses synthetic evidence and a test reviewer.
  const evidencePath=path.join(profile,'unit-evidence.json');
  await writeFile(evidencePath,JSON.stringify({status:'passed',source_sha256:saved.source_sha256,
    dependency_digest:saved.dependency_digest,tflex_version:runtime.tflexVersion,
    run_id:'unit-fixture',checks:[{passed:true}]}));
  await assert.rejects(promoteCandidate(definition.name,{evidencePath},root),/Named reviewer required/);
  await promoteCandidate(definition.name,{reviewer:'unit fixture',evidencePath},root);
  for(const [drawing,size] of [[nominal,[120,60,70]],[resized,[96,48,56]]]){
    const {match}=await matchPassportRecipe(drawing,root,runtime);
    assert.equal(match.id,'recipe:'+definition.name);
    assert.equal(match.kind,'rounded_hex_support');
    assert.equal(match.revision,drawing.revision);
    assert.equal(match.drawing_id,drawing.drawing_id);
    assert.equal(match.source_sha256,definition.source_sha256);
    assert.deepEqual(match.size,size);
    assert.deepEqual(match.verify_features,drawing.body.features.map(feature=>feature.id));
    const forced=await matchPassportRecipe(drawing,root,runtime,{stepwiseOnly:true});
    assert.equal(forced.match,null);
    assert.equal(forced.candidate.steps.length,32);
    assert.equal(match.volume,forced.candidate.expected_volume_mm3);
    assert.deepEqual(match.args,projectPassportSteps(forced.candidate).args);
  }
  const changed=await hexSupportRecord();
  changed.body.features.find(feature=>feature.id==='mounts').parameters.center_x.value=49;
  const conflict=await matchPassportRecipe(changed,root,runtime);
  assert.equal(conflict.match,null);
  assert.equal(conflict.candidate,undefined);
  for(const environment of [undefined,{...runtime,tflexVersion:'changed'},{...runtime,nativeMassProperties:false}]){
    const fallback=await matchPassportRecipe(nominal,root,environment);
    assert.equal(fallback.match,null);
    assert.equal(fallback.candidate.steps.length,32);
  }

  const manifest=path.join(root,'verified',definition.name,'recipe.json');
  const reviewed=JSON.parse(await readFile(manifest,'utf8'));
  reviewed.dependencies.find(entry=>entry.path.endsWith('hex-support-plan.mjs')).sha256=digest('changed module');
  reviewed.dependency_digest=digest(JSON.stringify(reviewed.dependencies));
  await writeFile(manifest,JSON.stringify(reviewed));
  const {recipes}=await listCandidates(root,runtime);
  assert.deepEqual(recipes.find(entry=>entry.folder===path.dirname(manifest)).dependency_issue,
    {code:'module_changed',file:'hex-support-plan.mjs'});
  const fallback=await matchPassportRecipe(nominal,root,runtime);
  assert.equal(fallback.match,null);
  assert.equal(fallback.candidate.steps.length,32);
});

test('an audited bracket passport produces only an experimental parametric plan',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'tflex-bracket-unreviewed-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:50}));
  for(const [axis,mount,bounds] of [[70,34,[117,88,80]],[75,32,[122,84,80]]]){
    const result=await matchPassportRecipe(bracketRecord(axis,mount),root);
    assert.equal(result.reason,'bracket_candidate_needs_native_review');
    assert.equal(result.match,null);
    assert.equal(result.stepwise,undefined);
    assert.equal(result.candidate.drawing_id,'unit-passport');
    assert.equal(result.candidate.revision,2);
    assert.equal(result.candidate.steps.length,29);
    assert.throws(()=>compileBuildPlan({steps:result.candidate.steps}),/1\.\.20 steps/);
    const checked=compileBuildPlan({steps:result.candidate.steps},{passportPlan:true});
    assert.deepEqual(checked.steps,result.candidate.steps);
    assert.deepEqual(result.candidate.size_mm,bounds);
    assert.deepEqual(result.candidate.channel_check.max_mm,[axis-10,8,22]);
  }
});

test('one bracket workflow previews both geometries, while the candidate stays unavailable for execution',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'tflex-bracket-workflow-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:50}));
  const definition=passportRecipes.bracket;
  const saved=await saveWorkflowCandidate(definition,root);
  assert.equal(saved.source_sha256,definition.source_sha256);
  for(const axis of [70,75]){
    const result=await matchPassportRecipe(bracketRecord(axis),root);
    assert.equal(result.match,null);
    assert.equal(result.candidate.recipe_name,definition.name);
    const {args}=projectBracketSteps(result.candidate);
    const preview=await previewWorkflowCandidate(definition.name,args,root);
    assert.equal(preview.direct_run_allowed,false);
    // JSON normalizes negative zero in the source and in parameter transport.
    assert.deepEqual(preview.steps,JSON.parse(JSON.stringify(result.candidate.steps)));
  }
});

test('a bracket plan requires consistent audited geometry and explicit permission for assumed values',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'tflex-bracket-unreviewed-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:50}));
  const find=(r,id)=>r.body.features.find(f=>f.id===id).parameters;
  for(const change of [
    r=>{find(r,'mount_1').y.value=-32;},
    r=>{find(r,'stem').height.value=80;},
    r=>{find(r,'channel').x_min.value=2;},
    r=>{find(r,'channel').x_max.value=69;},
    r=>{find(r,'channel').z_min.value=3;},
    r=>{find(r,'stem_bore').counterbore_diameter.value=44;},
    r=>{find(r,'stem_bore').counterbore_side.value='low';},
    r=>{find(r,'flange').chamfer=observed(2,'mm');},
  ]){
    const r=bracketRecord();
    change(r);
    const result=await matchPassportRecipe(r,root);
    assert.equal(result.reason,'bracket_passport_geometry_conflict');
    assert.equal(result.candidate,undefined);
  }
  const r=bracketRecord();
  Object.assign(find(r,'channel').z_min,{status:'assumed',note:'Положение дна принято по разрезу.'});
  assert.equal((await matchPassportRecipe(r,root)).candidate,undefined);
  r.body.allow_assumptions=true;
  assert.ok((await matchPassportRecipe(r,root)).candidate);
  r.audit.uncertain=['channel'];
  assert.equal((await matchPassportRecipe(r,root)).reason,'passport_not_ready');
});

test('a verified coaxial sleeve passport selects stepwise through-bore construction on legacy CAD',async()=>{
  const sleeve=()=>record([
    feature('base',{shape:observed('circle'),diameter:observed(64,'mm'),thickness:observed(40,'mm')}),
    hole('center_bore',0,0,28),
  ]);
  const {match,stepwise}=await matchPassportRecipe(sleeve(),undefined,{nativeMassProperties:false});
  assert.equal(match,null);
  assert.deepEqual(stepwise,{kind:'axial_bushing_through_bore',outer_diameter_mm:64,
    inner_diameter_mm:28,height_mm:40,drawing_id:'unit-passport',revision:2});
  for(const adjust of [
    features=>{features[1].parameters.x.value=1;},
    features=>{features[1].parameters.mode.value='blind';},
    features=>{features[1].parameters.diameter.value=64;},
    features=>{features[0].parameters.chamfer=observed(2,'mm');},
  ]){
    const invalid=sleeve();
    adjust(invalid.body.features);
    assert.equal((await matchPassportRecipe(invalid)).stepwise,undefined);
  }
});

test('coaxial station dimensions select one verified body and retain independent extra features',async()=>{
  const values=[[0,32,12],[8,32,12],[8,26,12],[20,26,12]];
  const params={shape:observed('axial_section'),axis:observed('Z')};
  for(const [i,row] of values.entries()){
    for(const [j,key] of ['z','outer','inner'].entries())params[key+'_'+(i+1)]=observed(row[j],'mm');
  }
  const base=feature('axial_body',params);
  const standalone=await matchPassportRecipe(record([base]));
  assert.equal(standalone.reason,'typed_axial_section_operations');
  assert.deepEqual(standalone.stepwise.stations_mm,values);
  assert.equal(standalone.stepwise.partial,false);
  const mixed=await matchPassportRecipe(record([base,hole('hole_1',12,0,3)]));
  assert.equal(mixed.stepwise.partial,true);
  assert.equal(mixed.stepwise.feature_id,'axial_body');
  const flangeParams=Object.fromEntries(Object.entries({
    outer_diameter:46,axial_start:15,axial_end:20,pitch_diameter:46,ear_radius:5,clip_x:20,center_bore:12,
  }).map(([key,value])=>[key,observed(value,'mm')]));
  Object.assign(flangeParams,{shape:observed('lobed_flange'),axis:observed('Z'),
    ear_angle_1:observed(90,'deg'),ear_angle_2:observed(270,'deg'),
    hole_diameter_1:observed(4,'mm'),hole_diameter_2:observed(4,'mm'),
  });
  const winged=feature('flange',flangeParams);
  const flanged=await matchPassportRecipe(record([base,winged]));
  assert.equal(flanged.stepwise.flange.feature_id,'flange');
  assert.deepEqual(flanged.stepwise.flange.dimensions.ear_holes,[{angle_deg:90,diameter_mm:4},{angle_deg:270,diameter_mm:4}]);
  const flush=structuredClone(winged);
  flush.parameters.axial_start.value=20;
  flush.parameters.axial_end.value=23;
  assert.ok((await matchPassportRecipe(record([base,flush]))).stepwise.flange);
  flush.parameters.axial_start.value=20.5;
  assert.equal((await matchPassportRecipe(record([base,flush]))).stepwise.flange,undefined);
  const conflict=structuredClone(winged);
  conflict.parameters.center_bore.value=10;
  assert.equal((await matchPassportRecipe(record([base,conflict]))).stepwise.flange,undefined);
  const assumed=structuredClone(base);
  assumed.parameters.outer_1={unit:'mm',value:32,status:'assumed',note:'Принят типовой диаметр'};
  const uncertain=record([assumed]);
  assert.equal((await matchPassportRecipe(uncertain)).stepwise,undefined);
  uncertain.body.allow_assumptions=true;
  assert.ok((await matchPassportRecipe(uncertain)).stepwise);
  const skipped=structuredClone(base);
  skipped.required=skipped.required.filter(name=>name!=='inner_2');
  assert.equal((await matchPassportRecipe(record([skipped]))).stepwise,undefined);
});

test('passport selects only a reviewed workflow with exact declared source and parameter geometry',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'tflex-passport-match-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:50}));
  for(const [definition,make] of [[passportRecipes.plate,passport],[passportRecipes.flange,flange]]){
    const candidate=await saveWorkflowCandidate(definition,root);
    assert.equal(candidate.source_sha256,definition.source_sha256);
    const fallback=await matchPassportRecipe(make(),root);
    assert.equal(fallback.reason,'workflow_not_verified');
    assert.equal(fallback.match,null);
    if(definition===passportRecipes.plate){
      assert.equal(fallback.stepwise.revision,2);
      assert.equal(fallback.stepwise.kind,'rectangular_plate_two_through_holes');
      assert.deepEqual([fallback.stepwise.args.a_d,fallback.stepwise.args.b_d],[6,8]);
    }else{
      assert.equal(fallback.stepwise.kind,'flanged_bushing_four_through_holes');
      assert.equal(fallback.stepwise.bores.length,5);
      assert.deepEqual(fallback.stepwise.bores.map(({feature_id,x,y,top})=>[feature_id,x,y,top]),[
        ['center_bore',0,0,20],['hole_1',30,0,8],['hole_2',0,30,8],
        ['hole_3',-30,0,8],['hole_4',0,-30,8],
      ]);
    }
    const evidencePath=path.join(root,definition.name+'.json');
    await writeFile(evidencePath,JSON.stringify({status:'passed',source_sha256:candidate.source_sha256,
      tflex_version:'unit-fixture',run_id:'unit-fixture',checks:[{passed:true}]}));
    await promoteCandidate(definition.name,{reviewer:'unit fixture',evidencePath},root);
    const {match}=await matchPassportRecipe(make(),root);
    assert.equal(match.id,'recipe:'+definition.name);
    assert.equal(match.revision,2);
    assert.ok(match.volume>0);
    const forced=await matchPassportRecipe(make(),root,undefined,{stepwiseOnly:true});
    assert.equal(forced.match,null);
    assert.equal(forced.reason,'stepwise_requested');
    assert.equal(forced.stepwise.revision,2);
    assert.deepEqual(forced.stepwise.args,match.args);
    const withoutMass=await matchPassportRecipe(make(),root,{nativeMassProperties:false});
    assert.equal(withoutMass.match,null);
    assert.equal(withoutMass.reason,'cad_api_mass_properties_unavailable');
    assert.ok(withoutMass.stepwise?.kind);
    const changed=make();
    changed.body.features.at(-1).parameters.mode.value='blind';
    assert.equal((await matchPassportRecipe(changed,root)).reason,'no_supported_geometry');
  }
  const assumed=passport();
  assumed.body.features[0].parameters.width={value:30,unit:'mm',status:'assumed',note:'Comparable stock width'};
  assert.equal((await matchPassportRecipe(assumed,root)).match,null);
  assumed.body.allow_assumptions=true;
  assert.equal((await matchPassportRecipe(assumed,root)).match.args.w,30);
  assumed.body.features[0].parameters.width.value=19;
  assert.equal((await matchPassportRecipe(assumed,root)).match,null);
  const extra=passport();
  extra.body.features[0].parameters.fillet=observed(2,'mm');
  const extraResult=await matchPassportRecipe(extra,root);
  assert.equal(extraResult.reason,'additional_geometry');
  assert.equal(extraResult.stepwise,undefined);
  const ambiguous=passport();
  ambiguous.body.features[0].parameters.width.status='ambiguous';
  assert.equal((await matchPassportRecipe(ambiguous,root)).match,null);
  const incomplete=passport();
  incomplete.body.passport.views.push({kind:'section',reviewed:false});
  const incompleteResult=await matchPassportRecipe(incomplete,root);
  assert.equal(incompleteResult.reason,'passport_not_ready');
  assert.equal(incompleteResult.stepwise,undefined);
  const contact=passport();
  contact.body.features[2].parameters.x.value=-10;
  assert.equal((await matchPassportRecipe(contact,root)).match,null);
});


test('moving the reviewed passport installation preserves only byte-identical dependencies', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tflex-passport-relocation-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const archived = path.join(root, 'previous', 'mcp');
  await mkdir(archived, {recursive: true});
  const files = ['catalog', 'engineer-server', 'workflows', 'workflow-refs',
    'passport-recipe-definitions', 'passport-recipe'];
  const dependencies = [];
  for (const file of files) {
    const name = file + '.mjs';
    const entry = path.join(archived, name);
    await writeFile(entry, await readFile(new URL('../mcp/' + name, import.meta.url)));
    dependencies.push(entry);
  }
  const recordedDll = path.join(root, 'previous', 'Program', 'TflexAssistantBridge.dll');
  const loadedDll = path.join(root, 'TflexAssistantBridge.dll');
  const recordedBytes = Buffer.from('bridge bytes for this unit test');
  const digest = bytes => createHash('sha256').update(bytes).digest('hex');
  await mkdir(path.dirname(recordedDll), {recursive: true});
  await writeFile(recordedDll, recordedBytes);
  await writeFile(loadedDll, recordedBytes);
  dependencies.unshift(recordedDll);
  const selected = passportRecipes.plate;
  const saved = await saveWorkflowCandidate(selected, root, dependencies);
  const detached = path.join(root, 'evidence.json');
  await writeFile(detached, JSON.stringify({status:'passed', source_sha256:saved.source_sha256,
    dependency_digest:saved.dependency_digest, tflex_version:'unit-fixture',
    run_id:'relocation-fixture', checks:[{passed:true}]}));
  await promoteCandidate(selected.name, {reviewer:'unit fixture', evidencePath:detached}, root);
  const verified = path.join(root, 'verified', selected.name, 'recipe.json');
  const reviewedBytes = await readFile(verified);
  const running = {bridgeSha256:digest(recordedBytes), bridgeLoadedPath:loadedDll, tflexVersion:'unit-fixture'};

  assert.equal((await matchPassportRecipe(passport(), root, running)).match?.id, 'recipe:' + selected.name);
  await writeFile(loadedDll, 'different binary');
  const different = {...running, bridgeSha256:digest('different binary')};
  const issue = async runtime => (await listCandidates(root, runtime)).recipes
    .find(item => item.name === selected.name && path.dirname(item.folder) === path.dirname(path.dirname(verified)))
    .dependency_issue;
  assert.deepEqual(await issue(different), {code:'loaded_bridge_changed'});
  assert.deepEqual(await issue(running), {code:'dependency_file_changed',file:'TflexAssistantBridge.dll'});
  const changedBridge = await matchPassportRecipe(passport(), root, different);
  assert.equal(changedBridge.match, null);
  assert.equal(changedBridge.reason, 'workflow_dependencies_changed');
  assert.equal(changedBridge.stepwise.kind, 'rectangular_plate_two_through_holes');
  assert.equal(changedBridge.stepwise.revision, 2);
  assert.equal((await matchPassportRecipe(passport(), root, running)).match, null);
  await writeFile(loadedDll, recordedBytes);
  for (const dependency of dependencies) await unlink(dependency);

  const {workflows} = await listWorkflows(root, running);
  assert.equal(workflows.find(item => item.id === selected.name)?.status, 'verified');
  assert.equal((await matchPassportRecipe(passport(), root, running)).match?.id, 'recipe:' + selected.name);
  assert.equal((await matchPassportRecipe(passport(), root, {
    bridgeSha256:null, bridgeLoadedPath:null,
  })).match, null);
  assert.equal((await matchPassportRecipe(passport(), root, {
    ...running, tflexVersion:'other CAD version',
  })).match, null);
  assert.deepEqual(await issue({...running,tflexVersion:'other CAD version'}), {code:'cad_version_changed'});
  assert.deepEqual(await issue(running), null);
  assert.deepEqual(await readFile(verified), reviewedBytes, 'relocation must not rewrite the reviewed record');

  const differentSource = JSON.parse(reviewedBytes);
  const module = differentSource.dependencies.find(entry => path.basename(entry.path) === 'engineer-server.mjs');
  module.sha256 = digest('different module');
  differentSource.dependency_digest = digest(JSON.stringify(differentSource.dependencies));
  await writeFile(verified, JSON.stringify(differentSource));
  assert.deepEqual(await issue(running), {code:'module_changed',file:'engineer-server.mjs'});
  assert.equal((await matchPassportRecipe(passport(), root, running)).match, null);

  const tampered = JSON.parse(reviewedBytes);
  tampered.dependencies[0].path = path.join(root, 'altered-record', 'Program', 'TflexAssistantBridge.dll');
  tampered.dependency_digest = digest(JSON.stringify(tampered.dependencies));
  await writeFile(verified, JSON.stringify(tampered));
  assert.equal((await matchPassportRecipe(passport(), root, running)).match, null);
});


test('checked world-coordinate plate routes all isolated pockets and rejects missing or overlapping cuts',async()=>{
  const mm=value=>observed(value,'mm');
  const base=feature('base',{shape:observed('rectangle'),length:mm(60),width:mm(40),thickness:mm(10),
    coordinate_basis:observed('world_xyz'),x_min:mm(0),y_min:mm(0),z_min:mm(0)});
  const drill=(id,x,y,d)=>feature(id,{...hole(id,x,y,d).parameters,coordinate_basis:observed('world_xy')});
  const cut=(id,lo,hi,depth)=>feature(id,{shape:observed('rectangle'),mode:observed('blind'),axis:observed('Z'),
    coordinate_basis:observed('world_xyz'),x_min:mm(lo[0]),y_min:mm(lo[1]),x_max:mm(hi[0]),y_max:mm(hi[1]),
    top_z:mm(10),depth:mm(depth)});
  const left=drill('hole_1',12,10,6), right=drill('hole_2',48,10,10);
  const single=await matchPassportRecipe(record([base,left]));
  assert.equal(single.stepwise.kind,'rectangular_plate_through_bores');
  assert.deepEqual(single.stepwise.bores,[{feature_id:'hole_1',x:12,y:10,d:6}]);
  assert.deepEqual(single.stepwise.pockets,[]);
  assert.equal((await matchPassportRecipe(record([base,drill('hole_1',0,10,6)]))).stepwise,undefined);
  const ambiguous=hole('hole_1',12,10,6);
  assert.equal((await matchPassportRecipe(record([base,ambiguous]))).stepwise,undefined);
  base.parameters.coordinate_basis={value:'world_xyz',status:'derived',note:'CAD origin at lower corner'};
  left.parameters.coordinate_basis={value:'world_xy',status:'derived',note:'Same origin as base'};
  assert.equal((await matchPassportRecipe(record([base,left]))).stepwise.kind,'rectangular_plate_through_bores');
  left.parameters.coordinate_basis.status='assumed';
  assert.equal((await matchPassportRecipe(record([base,left]))).stepwise,undefined);
  left.parameters.coordinate_basis=observed('world_xy');
  const pocket=cut('pocket',[22,20],[38,32],3), slot=cut('slot',[4,24],[12,30],5);
  const result=await matchPassportRecipe(record([base,left,right,pocket,slot]));
  assert.equal(result.match,null);
  assert.equal(result.stepwise.kind,'rectangular_plate_with_pockets');
  assert.deepEqual(result.stepwise.max_mm,[60,40,10]);
  assert.deepEqual(result.stepwise.pockets.map(p=>[p.feature_id,p.floor_z_mm,p.checks.length]),
    [['pocket',7,5],['slot',5,5]]);
  assert.equal((await matchPassportRecipe(record([base,left,cut('slot',[10,9],[18,15],3)]))).stepwise,undefined);
  assert.equal((await matchPassportRecipe(record([base,cut('pocket',[22,20],[38,32],10)]))).stepwise,undefined);
  const extra=feature('rib',{height:mm(5)});
  assert.equal((await matchPassportRecipe(record([base,left,right,pocket,extra]))).stepwise,undefined);
});


test('scopes an angled bore to its reviewed feature and rejects unresolved or unapproved coordinates',async()=>{
  const bore=feature('angled_link',{
    shape:observed('directed_bore'),diameter:observed(.8,'mm'),
    start_x:observed(0,'mm'),start_y:observed(14,'mm'),start_z:observed(47,'mm'),
    end_x:observed(0,'mm'),end_y:observed(12.36,'mm'),end_z:observed(42.5,'mm'),
  });
  const passport=record([bore]);
  assert.deepEqual((await matchPassportRecipe(passport)).scoped_stages,[{
    drawing_id:'unit-passport',revision:2,scope:'directed_bore',feature_id:'angled_link',
  }]);
  passport.audit.issues.push({code:'GAP'});
  assert.equal((await matchPassportRecipe(passport)).scoped_stages,undefined);
  passport.audit.issues.pop();
  bore.parameters.end_y={value:12.36,unit:'mm',status:'assumed',note:'inferred from section'};
  assert.equal((await matchPassportRecipe(passport)).scoped_stages,undefined);
  passport.body.allow_assumptions=true;
  assert.equal((await matchPassportRecipe(passport)).scoped_stages.length,1);
  bore.parameters.end_y.note='';
  assert.equal((await matchPassportRecipe(passport)).scoped_stages,undefined);
});

test('directed bore controls prove interior removal without confusing the adjacent wall with the cut',()=>{
  const spec={start_mm:[0,18.5,47],end_mm:[0,17.867566,42.5],diameter_mm:.8,target_ref:{kind:'operation',id:9}};
  const plan=planDirectedBore(spec);
  assert.deepEqual(plan.suggested_steps.map(step=>step.id),['create_cylinder','transform_operation','boolean']);
  assert.equal(plan.suggested_steps[2].args.target_ref,spec.target_ref);
  const before=directedBoreMaterial(spec,false),after=directedBoreMaterial(spec,true);
  assert.equal(before.length,6);
  assert.ok(before.every(sample=>sample.enclosure==='inside'));
  for(let i=0;i<after.length;i+=2){
    assert.deepEqual(after[i],{...before[i],enclosure:'outside'});
    assert.deepEqual(after[i+1],before[i+1]);
    assert.ok(Math.abs(after[i+1].point_mm[0]-.6)<1e-9);
    assert.equal(after[i].point_mm[2],after[i+1].point_mm[2]);
  }
  assert.throws(()=>planDirectedBore({...spec,end_mm:spec.start_mm}),/DISTINCT_ENDPOINTS/);
});


test('builds a complete rectangular stock and directed bore route only for matching reviewed features',async()=>{
  const base=feature('base',{
    shape:observed('rectangle'),coordinate_basis:observed('world_xyz'),
    length:observed(40,'mm'),width:observed(30,'mm'),thickness:observed(20,'mm'),
    x_min:observed(-20,'mm'),y_min:observed(-15,'mm'),z_min:observed(-10,'mm'),
  });
  const bore=feature('oblique',{
    shape:observed('directed_bore'),diameter:observed(3,'mm'),
    start_x:observed(-9,'mm'),start_y:observed(-3,'mm'),start_z:observed(-13,'mm'),
    end_x:observed(9,'mm'),end_y:observed(3,'mm'),end_z:observed(13,'mm'),
  });
  const matched=await matchPassportRecipe(record([base,bore]));
  assert.deepEqual(matched.stepwise,{kind:'directed_bore_block',drawing_id:'unit-passport',revision:2,
    min_mm:[-20,-15,-10],max_mm:[20,15,10],stock_id:'base',bore_ids:['oblique']});
  assert.equal((await matchPassportRecipe(record([{...base,id:'f1'},bore]))).stepwise.stock_id,'f1');
  assert.equal((await matchPassportRecipe(record([base,bore,hole('hole_1',5,5,6)]))).stepwise,undefined);
  const outside={...bore,parameters:{...bore.parameters,start_y:observed(40,'mm'),end_y:observed(40,'mm')}};
  const partial=await matchPassportRecipe(record([base,outside]));
  assert.equal(partial.stepwise,undefined);
  assert.equal(partial.scoped_stages[0].feature_id,'oblique');
});
