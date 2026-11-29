import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {compileBuildPlan} from '../mcp/workflows.mjs';
import {McpClient,payload} from '../tests/mcp-client.mjs';

// Visible acceptance fixture for a reviewed two-step test input. No model-generated code runs.
async function main([registration,planFile,directory]) {
  if(!registration||!planFile||!directory)throw Error('Expected owned registration, two-step JSON plan, new result directory');
  const pin=JSON.parse(await fs.readFile(registration));
  assert.equal(pin.owned,true);assert.equal(pin.registered_by,'coverage-runner');
  const bridge=process.env.TFLEX_EXPECTED_BRIDGE_SHA256;
  assert.match(bridge??'',/^[0-9a-f]{64}$/i);
  const bytes=await fs.readFile(planFile), plan=JSON.parse(bytes);
  compileBuildPlan({steps:plan.steps});
  assert.deepEqual(plan.steps.map(s=>s.id),['create_block','hole']);
  const [blank,bore]=plan.steps, stock=blank.args, cut=bore.args;
  assert.deepEqual(stock.center_mm??[0,0,0],[0,0,0]);assert.equal(cut.axis,'Z');assert.equal(cut.mode,'blind');
  assert.deepEqual(cut.target_ref,{$step:blank.key});
  const {x_mm:x,y_mm:y,z_mm:z}=stock,r=cut.diameter_mm/2,h=cut.depth_mm;
  assert.ok(h<z&&2*r<Math.min(x,y));
  const size=[x,y,z], upper=size.map(n=>n/2), lower=upper.map(n=>-n),volume=x*y*z-Math.PI*r*r*h;
  if(plan.expected?.volume_mm3!==undefined)assert.ok(Math.abs(plan.expected.volume_mm3-volume)<0.001);
  await fs.mkdir(directory);
  const journal=await fs.open(path.join(directory,'journal.jsonl'),'ax');
  const c=new McpClient('mcp/engineer-server.mjs',{env:{TFLEX_RESEARCH_MODE:'1'}});
  const result={instance_id:pin.instance_id,plan_sha256:createHash('sha256').update(bytes).digest('hex'),bridge_sha256:bridge,status:'started'};
  const log=async row=>{await journal.appendFile(JSON.stringify(row)+'\n');await journal.sync();};
  let doc;
  async function run(id,args={}) {
    const request={id,args,operation_id:randomUUID(),...(doc?{document_id:doc.document_id,expected_revision:doc.revision}:{})};
    await log({phase:'intent',request});result.pending=request.operation_id;
    const reply=payload(await c.request('tools/call',{name:'tflex_run',arguments:request}));
    await log({phase:'outcome',operation_id:request.operation_id,status:reply.status,error:reply.error,document_after:reply.document_after});
    assert.equal(reply.operation_id,request.operation_id);assert.equal(reply.instance_id,pin.instance_id);assert.equal(reply.status,'succeeded',reply.error?.message);
    if(doc&&id!=='close_test_document')assert.equal(reply.context.document.document_id,doc.document_id);
    doc=reply.context.document;delete result.pending;return reply;
  }
  async function measure(ref) {
    assert.equal(ref.document_id,doc.document_id);assert.equal(ref.revision,doc.revision);
    const m=(await c.tool('tflex_measure',{target_ref:ref})).measurement;
    const model=(await c.tool('tflex_measure')).measurement;
    assert.equal(m.valid,true);assert.equal(model.body_count,1);assert.ok(Math.abs(m.volume_mm3-volume)<0.001);
    for(const [key,vector] of [['size_mm',size],['min_mm',lower],['max_mm',upper]])assert.ok(vector.every((v,i)=>Math.abs(m[key][i]-v)<0.001));
    const faces=[];
    for(const [surface_type,min_mm,max_mm] of [['CylinderSurface',[-r,-r,z/2-h],[r,r,z/2]],['PlaneSurface',[-r,-r,z/2-h],[r,r,z/2-h]]]){
      const q=await c.tool('tflex_list_faces',{target_ref:ref,surface_type,bounds:{min_mm,max_mm,tolerance_mm:0.001}});
      assert.equal(q.matched_count,1);const [face]=q.faces;faces.push({surface_type:face.surface_type,min_mm:face.min_mm,max_mm:face.max_mm});
    }
    return {document_id:doc.document_id,revision:doc.revision,measurement:m,body_count:model.body_count,faces};
  }
  try {
    await c.initialize();const connected=await c.tool('tflex_connect',{process_id:pin.process_id});
    assert.equal(connected.instance_id,pin.instance_id);assert.equal(connected.versions.bridge_sha256.toLowerCase(),bridge.toLowerCase());
    assert.equal(connected.documents.length,0);assert.ok(connected.drawing_annotations_version>=28);
    await run('create_document',{prototype:'stock_3d_part'});await run('activate_test_document');assert.equal(doc.active,true);
    const base=await run(blank.id,stock);const final=await run(bore.id,{...cut,target_ref:base.created_ref});
    result.before=await measure(final.created_ref);
    const builtOps=final.context.operations.filter(o=>o.ref?.id===final.created_ref.id);
    assert.equal(builtOps.length,1);
    const finalName=builtOps[0].name;
    const file=path.resolve(directory,'block-bore.grb');await run('save_document',{path:file});await run('close_test_document');
    assert.equal((await c.tool('tflex_list_documents')).documents.length,0);await run('open_document',{path:file});
    await run('activate_test_document');assert.equal(doc.active,true);
    const state=await c.tool('tflex_get_context');assert.equal(state.document.document_id,doc.document_id);
    const matches=state.operations.filter(o=>o.name===finalName&&o.ref);assert.equal(matches.length,1);
    result.reopened=await measure(matches[0].ref);result.artifact_sha256=createHash('sha256').update(await fs.readFile(file)).digest('hex');
    await run('close_test_document');assert.equal((await c.tool('tflex_list_documents')).documents.length,0);result.status='passed';
  }catch(error){result.status='stopped';result.error=error.message;throw error;}
  finally{c.close();await journal.close();await fs.writeFile(path.join(directory,'result.json'),JSON.stringify(result,null,2));}
  console.log(JSON.stringify({status:result.status,volume_mm3:result.reopened.measurement.volume_mm3,directory}));
}
main(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1;});
