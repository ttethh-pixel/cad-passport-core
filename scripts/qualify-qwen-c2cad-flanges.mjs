/** Run the C2CAD flange adaptations through native MCP in an owned CAD. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {McpClient} from '../tests/mcp-client.mjs';
import {launchOwned} from './coverage-runner.mjs';
import {stopEmptyOwned} from './run-owned-missing-packages.mjs';

const [output,executable]=process.argv.slice(2);
assert(output&&executable&&path.isAbsolute(output)&&path.isAbsolute(executable));
const fixture=JSON.parse(await readFile(new URL('../tests/fixtures/c2cad-flange-acceptance.json',import.meta.url),'utf8'));
const bounds={min_mm:[-9,-50,-50],max_mm:[-1,50,50]};
const report={status:'failed',source:fixture.source,adaptation:{outer_diameter_mm:100,bore_mm:50,bounds},cases:[]};
let client,owned,document;
let pendingMutation;
const pin=()=>({document_id:document.document_id,expected_revision:document.revision});
const run=async(id,args={})=>{
  pendingMutation=randomUUID();
  const result=await client.tool('tflex_run',{id,args,operation_id:pendingMutation,...(document&&pin())});
  assert.equal(result.status,'succeeded',JSON.stringify(result.error??{id}));
  const operation=pendingMutation;
  pendingMutation=null;
  document=result.context?.document??null;
  return operation;
};
const cylinder=(key,diameter_mm,height_mm)=>({key,id:'create_cylinder',
  args:{axis:fixture.axis,center_mm:[-5,0,0],diameter_mm,height_mm}});

await mkdir(output);
try {
  owned=await launchOwned({executable,registrationFile:path.join(output,'owned.json')});
  client=new McpClient(path.resolve('mcp/engineer-server.mjs'),{env:{TFLEX_RESEARCH_MODE:'1'}});
  await client.initialize();
  const connection=await client.tool('tflex_connect',{process_id:owned.process_id});
  assert.equal(connection.instance_id,owned.instance_id);
  assert.deepEqual(connection.documents,[]);
  const stages=fixture.cases.map(row=>({query:'Circular array of through holes',
    feature:'circular_hole_array',axis:fixture.axis,params:{
    count:row.count,pitch_circle_diameter_mm:fixture.pitch_diameter_mm,start_angle_deg:0,
    transverse_center_mm:[0,0],target_bounds_mm:bounds,...(row.diameter_mm&&{diameter_mm:row.diameter_mm}),
  }}));
  const routes=(await client.tool('tflex_find_build_routes',{stages})).stages;
  for(const [index,row] of fixture.cases.entries()){
    const result={id:row.id};
    report.cases.push(result);
    const stage=routes[index];
    const route=stage.candidates.find(candidate=>candidate.id==='circular_hole_array');
    assert.ok(route,row.id);
    if(row.expected_missing_input){
      assert.equal(stage.decision,'needs_inputs');
      assert.deepEqual(route.missing_inputs,[row.expected_missing_input]);
      assert.equal(route.suggested_tool_args,undefined);
      Object.assign(result,{status:'needs_inputs',missing_inputs:route.missing_inputs});
      continue;
    }
    assert.equal(stage.decision,'review_route');
    const cutters=route.suggested_tool_args.cutters;
    const tools=cutters.map((args,i)=>({key:'mount_'+(i+1),id:'create_cylinder',args}));
    const steps=[cylinder('stock',100,8),cylinder('hub_bore',50,8.02),...tools,
      {key:'flange',id:'boolean',args:{type:'Subtract',target_ref:{$step:'stock'},
        tool_refs:['hub_bore',...tools.map(tool=>tool.key)].map(key=>({$step:key}))}}];
    await run('create_document');
    await run('activate_test_document');
    const plan=await client.tool('tflex_check_build_plan',{...pin(),steps});
    assert.ok(plan.plan_id,JSON.stringify(plan));
    let command=plan.first_call;
    for(const step of steps){
      assert.equal(command.id,step.id);
      const operation_id=await run(command.id,command.args);
      const progress=await client.tool('tflex_next_build_step',{plan_id:plan.plan_id,operation_id});
      command=progress.next_call;
      if(step.key==='flange')assert.equal(progress.execution_finished,true,JSON.stringify(progress));
    }
    const file=path.join(output,row.id+'.grb');
    await run('save_document',{path:file});
    const former=document.document_id;
    await run('close_test_document');
    await run('open_document',{path:file});
    assert.notEqual(document.document_id,former);
    const bore=(center_uv_mm,diameter_mm)=>({kind:'bore_axis',expected:{axis:fixture.axis,center_uv_mm,
      diameter_mm,axial_span_mm:[-9,-1],tolerance_mm:.01,void_below:true,void_above:true}});
    const requirements=[{feature_id:'stock',checks:[{kind:'bounds',expected:bounds}]},
      {feature_id:'hub_bore',checks:[bore([0,0],50)]},
      ...row.axes_yz_mm.map((center,i)=>({feature_id:'mount_'+(i+1),checks:[bore(center,row.diameter_mm)]}))];
    const verification=await client.tool('tflex_verify_model_features',{...pin(),features:requirements,
      required_features:requirements.map(({feature_id})=>({feature_id,source:row.id+' / '+feature_id}))});
    result.verification=verification;
    assert.equal(verification.all_checks_passed,true,JSON.stringify(verification.error??row.id));
    assert.equal(verification.body_count,1);
    const {measurement}=await client.tool('tflex_measure');
    const expected=8*Math.PI*(50**2-25**2-row.count*(row.diameter_mm/2)**2);
    assert.ok(Math.abs(measurement.volume_mm3-expected)<.001,row.id);
    Object.assign(result,{status:'passed',volume_mm3:measurement.volume_mm3,expected_volume_mm3:expected});
    await run('close_test_document');
  }
  report.status='passed';
} catch(error) {
  report.error=error.message;
  report.pending_mutation=pendingMutation;
  process.exitCode=1;
} finally {
  try {
    if(client){
      if(document&&!pendingMutation){
        await run('save_document',{path:path.join(output,'diagnostic.grb')});
        await run('close_test_document');
      }
      await client.tool('tflex_disconnect');
    }
    if(owned)await stopEmptyOwned(owned);
  } catch(error){
    report.cleanup_error=error.message;
    process.exitCode=1;
  } finally {
    client?.close();
    await writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');
  }
}
