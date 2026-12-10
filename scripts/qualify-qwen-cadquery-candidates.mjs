/** Execute translated teaching candidates in an owned CAD, without an import route. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {McpClient} from '../tests/mcp-client.mjs';
import {launchOwned} from './coverage-runner.mjs';
import {stopEmptyOwned} from './run-owned-missing-packages.mjs';

const [manifest, output, executable]=process.argv.slice(2);
assert([manifest,output,executable].every(value=>value&&path.isAbsolute(value)));
const rows=JSON.parse(await readFile(manifest,'utf8')).cadquery.candidates;
await mkdir(output);
const report={cases:[]};
let owned,client,document,pending;
const run=async(id,args={})=>{
  pending=randomUUID();
  const reply=await client.tool('tflex_run',{id,args,operation_id:pending,
    ...(document&&{document_id:document.document_id,expected_revision:document.revision})});
  assert.equal(reply.status,'succeeded',id);
  const operation=pending;
  pending=null;
  document=reply.context?.document??null;
  return operation;
};
try{
  owned=await launchOwned({executable,registrationFile:path.join(output,'owned.json')});
  client=new McpClient(path.resolve('mcp/engineer-server.mjs'),{env:{TFLEX_RESEARCH_MODE:'1'}});
  await client.initialize();
  const connected=await client.tool('tflex_connect',{process_id:owned.process_id});
  assert.equal(connected.instance_id,owned.instance_id);
  assert.deepEqual(connected.documents,[]);
  for(const row of rows){
    const result={id:row.id};
    report.cases.push(result);
    await run('create_document');
    await run('activate_test_document');
    assert(row.steps.every(step=>!/^import|^open_document/.test(step.id)));
    const plan=await client.tool('tflex_check_build_plan',{document_id:document.document_id,
      expected_revision:document.revision,steps:row.steps});
    assert.ok(plan.plan_id,JSON.stringify(plan));
    let next=plan.first_call;
    for(let i=0;i<row.steps.length;i++){
      assert.equal(next.id,row.steps[i].id);
      const operation_id=await run(next.id,next.args);
      if(i+1<row.steps.length){
        const response=await client.tool('tflex_next_build_step',{plan_id:plan.plan_id,operation_id});
        next=response.next_call;
      }
    }
    const {measurement,context}=await client.tool('tflex_measure');
    const {stock,height_mm,through_bores}=row.passport;
    const r=stock.diameter_mm/2;
    const area=stock.kind==='cylinder'?Math.PI*r*r:Math.abs(stock.points_mm.reduce((sum,[x,y],i,all)=>{
      const [u,v]=all[(i+1)%all.length];
      return sum+x*v-y*u;
    },0))/2;
    const expected=(area-through_bores.reduce((sum,bore)=>sum+Math.PI*(bore.diameter_mm/2)**2,0))*height_mm;
    assert.equal(measurement.valid,true,row.id);
    assert.equal(measurement.body_count,1,row.id);
    assert.ok(Math.abs(measurement.volume_mm3-expected)<Math.max(.005,expected*1e-5),row.id);
    if(through_bores.length){
      const target=context.operations.find(operation=>operation.top_level);
      const points_mm=through_bores.flatMap(bore=>[height_mm*.15,height_mm*.5,height_mm*.85]
        .map(z=>[...bore.center_xy_mm,z]));
      const proof=await client.tool('tflex_sample_material',{target_ref:target.ref,points_mm});
      assert.equal(proof.status,'succeeded');
      assert.equal(proof.samples.length,points_mm.length);
      assert(proof.samples.every(sample=>sample.enclosure==='outside'),row.id);
      result.bore_samples=proof.samples;
    }
    Object.assign(result,{status:'passed',volume_mm3:measurement.volume_mm3,expected_volume_mm3:expected});
    await run('save_document',{path:path.join(output,row.id+'.grb')});
    await run('close_test_document');
  }
  report.status='passed';
}catch(error){
  report.status='failed';
  report.error=error.message;
  report.pending_operation=pending;
  process.exitCode=1;
}finally{
  try{
    if(client){
      if(document&&!pending){
        await run('save_document',{path:path.join(output,'diagnostic.grb')});
        await run('close_test_document');
      }
      await client.tool('tflex_disconnect');
    }
    if(owned)await stopEmptyOwned(owned);
  }catch(error){report.cleanup_error=error.message;process.exitCode=1;}
  finally{client?.close();await writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');}
}
