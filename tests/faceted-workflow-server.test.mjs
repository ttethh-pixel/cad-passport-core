import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {McpClient,payload} from './mcp-client.mjs';
import {facetedPassportCandidate} from '../mcp/faceted-passport-candidate.mjs';
import {facetedPassportModules,promoteCandidate} from '../mcp/recipes.mjs';
import {saveWorkflowCandidate} from '../mcp/workflows.mjs';
import {facetedPassportFixture} from './faceted-passport-fixture.mjs';

const serverPath=fileURLToPath(new URL('../mcp/engineer-server.mjs',import.meta.url));

async function fixture(t,{reviewed=true,badMaterial=false,loseFinalCheck=false}={}){
  const folder=await mkdtemp(path.join(os.tmpdir(),'tflex-faceted-workflow-'));
  const data=path.join(folder,'data');
  const drawing_id=randomUUID(),document_id='faceted-test';
  const record={...facetedPassportFixture(),drawing_id,source:{sha256:'a'.repeat(64)}};
  const candidate=facetedPassportCandidate(record);
  const registry=path.join(folder,'TflexAssistant','recipes');
  const bridgePath=path.join(folder,'Program','TflexAssistantBridge.dll');
  await mkdir(path.dirname(bridgePath),{recursive:true});
  const syntheticBridge='synthetic bridge identity';
  await writeFile(bridgePath,syntheticBridge);
  const versions={native_mass_properties:true,tflex_version:'synthetic-only',bridge_loaded_path:bridgePath,
    bridge_sha256:createHash('sha256').update(syntheticBridge).digest('hex')};
  const manifest=await saveWorkflowCandidate(candidate.definition,registry,[bridgePath,
    ...facetedPassportModules.map(name=>fileURLToPath(new URL('../mcp/'+name,import.meta.url)))]);
  if(reviewed){
    const evidencePath=path.join(folder,'synthetic-only.json');
    await writeFile(evidencePath,JSON.stringify({status:'passed',source_sha256:manifest.source_sha256,
      dependency_digest:manifest.dependency_digest,checks:[{passed:true}],run_id:'unit-mock',tflex_version:versions.tflex_version}));
    await promoteCandidate(candidate.definition.name,{reviewer:'unit-test-fixture',evidencePath},registry);
  }
  const passportPath=path.join(data,'drawing-passports',drawing_id);
  await mkdir(passportPath,{recursive:true});
  await writeFile(path.join(passportPath,'revision-2.json'),JSON.stringify(record));
  const executed=[],references=[],receipts=new Map(),material=candidate.steps.flatMap(({key})=>
    [candidate.checks.before[key]?.material,candidate.checks.after[key]?.material].filter(Boolean));
  const ref=entry=>({document_id,revision:executed.length,kind:entry.kind,id:entry.id});
  const context=()=>({status:'succeeded',document:{document_id,revision:executed.length},
    operations:references.filter(row=>row.kind==='operation').map(row=>({top_level:row===references.at(-1),ref:ref(row)})),
    profiles:references.filter(row=>row.kind==='profile').map(row=>({ref:ref(row)}))});
  const reply=value=>({status:'succeeded',...value});
  const bridge=http.createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;
    const {args:a}=JSON.parse(raw);
    let value;
    switch(a.action){
      case 'connect': value=reply({pid:process.pid,instance_id:'faceted-test-instance',session_id:a.session_id,
        arc_line_profile:true,versions,documents:[context().document]});break;
      case 'bind': case 'context': value=context();break;
      case 'disconnect': value=reply({});break;
      case 'reconcile': value=reply({operation:receipts.get(a.operation_id),context:context()});break;
      case 'run': {
        const step=candidate.steps[executed.length];
        assert.equal(a.id,step.id);assert.equal(a.expected_revision,executed.length);
        executed.push(step.key);
        const row={kind:a.id==='create_arc_line_profile'?'profile':'operation',id:executed.length};
        references.push(row);
        value=reply({id:a.id,operation_id:a.operation_id,request_hash:a.request_hash,created_ref:ref(row),context:context()});
        receipts.set(a.operation_id,value);
        break;
      }
      case 'measure': {
        const spec=candidate.checks.after.base_stock.body;
        value=reply({measurement:{valid:true,body_count:1,min_mm:spec.min_mm,max_mm:spec.max_mm}});break;
      }
      case 'faces': {
        const slot=candidate.checks.before.top_slot_tool;
        const {boss,upperBore}=slot;
        const face=(fields,index)=>({surface_type:'CylinderSurface',bounds_valid:true,
          ref:{...a.target_ref,kind:'face',body_index:0,face_index:index},...fields});
        value=reply({faces:executed.at(-1)==='base_stock'?
          candidate.checks.after.base_stock.stockFaces.map(({expected},i)=>face(expected,i)):[
            face({min_mm:[-29,-29,boss.z_min],max_mm:[29,29,boss.z_max],cylinder_axis:[0,0,1],
              cylinder_axis_origin_mm:[boss.x,boss.y,0],cylinder_diameter_mm:boss.diameter},0),
            face({min_mm:[-21,-21,boss.z_max-upperBore.depth],max_mm:[21,21,boss.z_max],cylinder_axis:[0,0,1],
              cylinder_axis_origin_mm:[upperBore.x,upperBore.y,0],cylinder_diameter_mm:upperBore.diameter},1),
          ]});break;
      }
      case 'sample_material': {
        const expected=material.shift();
        if(loseFinalCheck&&!material.length){res.destroy();return;}
        assert.deepEqual(a.points_mm,expected.map(row=>row.point_mm));
        const samples=structuredClone(expected);
        if(badMaterial&&executed.at(-1)==='upper_seat')
          samples[0].enclosure=samples[0].enclosure==='inside'?'outside':'inside';
        value=reply({target_ref:a.target_ref,samples});break;
      }
      default: assert.fail(a.action);
    }
    res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(value));
  });
  bridge.listen(0,'127.0.0.1');await once(bridge,'listening');
  const instances=path.join(data,'instances');
  await mkdir(instances,{recursive:true});
  await writeFile(path.join(instances,process.pid+'.json'),JSON.stringify({pid:process.pid,
    instance_id:'faceted-test-instance',secret:'synthetic-fixture',url:'http://127.0.0.1:'+bridge.address().port+'/command'}));
  const client=new McpClient(serverPath,{env:{TFLEX_ASSISTANT_DATA:data,LOCALAPPDATA:folder}});
  t.after(async()=>{client.close();bridge.closeAllConnections();await new Promise(resolve=>bridge.close(resolve));
    await rm(folder,{recursive:true,force:true});});
  await client.initialize();await client.tool('tflex_connect',{process_id:process.pid});
  await client.tool('tflex_bind_document',{document_id});
  return {client,candidate,executed,drawing_id,request:{id:'recipe:'+candidate.definition.name,args:candidate.args,
    operation_id:randomUUID(),document_id,expected_revision:0,passport_source:{drawing_id,revision:2}}};
}

test('one approved faceted workflow call executes all checks and preserves one target',async t=>{
  const {client,request,drawing_id,executed,candidate}=await fixture(t);
  const {match}=await client.tool('tflex_match_passport_recipe',{drawing_id});
  assert.equal(match.id,request.id);
  assert.deepEqual(match.verify_features,candidate.built_features);
  assert.deepEqual(match.deferred_features,['outline']);
  const result=await client.tool('tflex_run',request);
  assert.equal(result.status,'succeeded');
  assert.equal(result.children.length,candidate.steps.length);
  assert.equal(result.stage_checks.length,11);
  assert.equal(result.context.document.document_id,request.document_id);
  assert.deepEqual(executed,candidate.steps.map(step=>step.key));
  const again=await client.tool('tflex_run',request);
  assert.deepEqual(again.stage_checks,result.stage_checks);
  assert.equal(executed.length,candidate.steps.length);
});

test('a faceted workflow stops before cutting the slot when material conflicts with the passport',async t=>{
  const {client,request,executed}=await fixture(t,{badMaterial:true});
  const result=payload(await client.request('tools/call',{name:'tflex_run',arguments:request}));
  assert.equal(result.status,'verification_failed');
  assert.equal(result.error.code,'FACETED_STAGE_CHECK_FAILED');
  assert.equal(result.error.issue,'material_mismatch');
  assert.equal(result.failed_step,'upper_seat');
  assert.equal(executed.at(-1),'upper_seat');
  assert.ok(!executed.includes('top_slot_tool'));
});

test('unreviewed faceted candidate remains stepwise and writes nothing via Codemode',async t=>{
  const {client,request,drawing_id,executed}=await fixture(t,{reviewed:false});
  const found=await client.tool('tflex_match_passport_recipe',{drawing_id});
  assert.equal(found.match,null);
  assert.equal(found.stepwise.kind,'tangent_lobed_base');
  const result=payload(await client.request('tools/call',{name:'tflex_run',arguments:request}));
  assert.equal(result.status,'failed');
  assert.equal(result.mutation_started,false);
  assert.equal(executed.length,0);
});
test('reconciliation preserves unverified status when every native write landed but final check was lost',async t=>{
  const {client,request,candidate,executed}=await fixture(t,{loseFinalCheck:true});
  const result=payload(await client.request('tools/call',{name:'tflex_run',arguments:request}));
  assert.equal(result.status,'outcome_unknown');
  assert.equal(executed.length,candidate.steps.length);
  const reconciled=payload(await client.request('tools/call',{name:'tflex_operation_reconcile',
    arguments:{operation_id:request.operation_id}}));
  assert.equal(reconciled.status,'verification_failed');
  assert.equal(reconciled.error.code,'FACETED_STAGE_UNCONFIRMED');
  assert.equal(executed.length,candidate.steps.length);
});