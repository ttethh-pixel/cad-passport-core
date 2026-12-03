import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {readFile,writeFile,open} from 'node:fs/promises';
import path from 'node:path';
import {McpClient,payload} from '../tests/mcp-client.mjs';
import {validateOwnership} from './coverage-runner.mjs';

const [registration,expectedBridgeHash,mode]=process.argv.slice(2);
const unanchored=mode==='--unanchored-refresh';
const sameReopenedDocument=unanchored||mode==='--same-reopened-doc';
if (!path.isAbsolute(registration ?? '') || (!/^[a-f0-9]{64}$/i.test(expectedBridgeHash ?? '')||(mode!==undefined&&!sameReopenedDocument)))
  throw Error('Usage: probe-datum-bore-edit.mjs <absolute owned.json> <bridge SHA-256> [--same-reopened-doc|--unanchored-refresh]');
const pin=validateOwnership(JSON.parse(await readFile(registration,'utf8')));
const directory=path.dirname(registration);
const journal=await open(path.join(directory,'mcp.jsonl'),'wx');
const client=new McpClient(path.resolve('mcp/engineer-server.mjs'),{env:{TFLEX_RESEARCH_MODE:'1'},timeout:90000});
let doc,connected=false,pending=null;
const report={status:'failed',instance_id:pin.instance_id,cleanup:null};
async function record(row){await journal.write(JSON.stringify({at:new Date().toISOString(),...row})+'\n');await journal.sync();}
async function invoke(name,args={}) {
  const reply=await client.request('tools/call',{name,arguments:args});
  return {error:reply.isError??false,data:payload(reply)};
}
async function call(name,args={}) {
  const result=await invoke(name,args);
  await record({tool:name,args,...result});
  assert.equal(result.error,false,JSON.stringify(result.data));
  return result.data;
}
async function run(id,args={},failure) {
  const input={id,args,operation_id:randomUUID(),...(doc&&{document_id:doc.document_id,expected_revision:doc.revision})};
  await record({intent:input});
  pending=input.operation_id;
  const reply=await invoke('tflex_run',input);
  await record({input,...reply});
  if (!['outcome_unknown','running'].includes(reply.data.status))pending=null;
  if(failure) {
    assert.equal(reply.data.status,'failed');
    assert.match(reply.data.error.message,failure);
    return reply.data;
  }
  assert.equal(reply.error,false,JSON.stringify(reply.data).slice(0,2400));
  assert.equal(reply.data.status,'succeeded');
  if(reply.data.context)doc=reply.data.context.document;
  return reply.data;
}
const fresh=ref=>({...ref,document_id:doc.document_id,revision:doc.revision});
const saved=path.join(directory,'plate-after-edits.grb');
const initial=path.join(directory,'plate-before-edits.grb');
const sha=async file=>createHash('sha256').update(await readFile(file)).digest('hex');
function expectedFeatures(z,newCenter=[48,10]){
  const faceSpecs=[
    [[22,20,z],[38,32,z],2,1],[[22,20,z],[22,32,10],0,1],[[38,20,z],[38,32,10],0,-1],
    [[22,20,z],[38,20,10],1,1],[[22,32,z],[38,32,10],1,-1]
  ];
  return [
    {feature_id:'stock',checks:[{kind:'bounds',expected:{min_mm:[0,0,0],max_mm:[60,40,10]}}]},
    ...[[12,10,6],[...newCenter,10]].map(([x,y,diameter],i)=>({feature_id:'bore'+i,checks:[
      {kind:'bore_z',expected:{center_xy_mm:[x,y],diameter_mm:diameter,z_span_mm:[0,10],void_below:true,void_above:true}}
    ]})),
    {feature_id:'pocket',checks:faceSpecs.map(([min_mm,max_mm,void_axis,void_side])=>(
      {kind:'face',expected:{surface_type:'PlaneSurface',min_mm,max_mm,void_axis,void_side}}))}
  ];
}
async function verify(floor,center){
  const features=expectedFeatures(floor,center);
  const result=await call('tflex_verify_model_features',{
    document_id:doc.document_id,expected_revision:doc.revision,
    required_features:features.map(f=>({feature_id:f.feature_id,source:'Immutable dimensions of test fixture'})),features
  });
  assert.equal(result.all_checks_passed,true);
  assert.equal(result.body_count,1);
  return result;
}
try {
  await client.initialize();
  const conn=await call('tflex_connect',{process_id:pin.process_id});
  connected=true;
  assert.equal(conn.instance_id,pin.instance_id);
  assert.equal(conn.versions.bridge_sha256.toLowerCase(),expectedBridgeHash.toLowerCase());
  assert.equal(conn.test_resize_pocket_depth_candidate,true);
  assert.equal(conn.test_move_plate_bore_candidate,true);
  assert.deepEqual(conn.documents,[]);
  report.bridge=conn.versions;
  await run('create_document',{prototype:'stock_3d_part'});
  await run('activate_test_document');
  const stock=await run('create_block',{x_mm:60,y_mm:40,z_mm:10,center_mm:[30,20,5],name:'Stock'});
  const {faces}=unanchored?{faces:[]}:await call('tflex_list_faces',{target_ref:stock.created_ref});
  const datumRefs = unanchored?[]:[0,1,2].map(axis => {
    const total = [60,40,10];
    const expectedMax = total.map((value, index) => index === axis ? 0 : value);
    const matches=faces.filter(face=>face.surface_type==='PlaneSurface' &&
      face.min_mm.every(value=>Math.abs(value)<0.001) &&
      face.max_mm.every((value,index)=>Math.abs(value-expectedMax[index])<0.001) &&
      Math.abs(face.plane_normal[axis]+1)<0.001);
    assert.equal(matches.length,1,'unique stock minimum plane on axis '+axis);
    return matches[0].ref;
  });
  let target=stock.created_ref;
  let movedTool;
  for(const [x,y,diameter] of [[12,10,6],[48,10,10]]){
    if(diameter===10&&!unanchored) await run('save_document',{path:path.join(directory,'first-bore-baseline.grb')});
    const placement=diameter===10&&!unanchored ? {
      datum_x_face_ref:fresh(datumRefs[0]),datum_y_face_ref:fresh(datumRefs[1]),datum_z_face_ref:fresh(datumRefs[2]),
      datum_offsets_mm:[x,y,5]
    } : {center_mm:[x,y,5]};
    const tool=await run('create_cylinder',{diameter_mm:diameter,height_mm:12,axis:'Z',...placement,name:'Bore '+diameter});
    if(diameter===10)movedTool=tool.created_ref;
    const result=await run('boolean',{type:'Subtract',target_ref:fresh(target),tool_ref:fresh(tool.created_ref),name:'Subtract '+diameter});
    target=result.created_ref;
  }
  const pocket=await run('create_block',{x_mm:16,y_mm:12,z_mm:4,center_mm:[30,26,9],name:'Pocket cutter'});
  const final=await run('boolean',{type:'Subtract',target_ref:fresh(target),tool_ref:fresh(pocket.created_ref),name:'Subtract pocket'});
  target=final.created_ref;
  report.original=await verify(7);
  await run('save_document',{path:initial});
  report.initial_sha256=await sha(initial);
  if(sameReopenedDocument){
    await run('close_test_document');
    doc=null;
    await run('open_document',{path:initial});
    await run('activate_test_document');
    report.initial_reopened=await verify(7);
    report.edits_document_id=doc.document_id;
  }
  function binding(state,offsets) {
    const operation=state.operations.find(op=>op.ref.id===movedTool.id);
    assert(operation && operation.datum_binding, 'datum links must be visible on the original cutter');
    const data=operation.datum_binding;
    assert.equal(data.verified,true,JSON.stringify(data));
    assert.deepEqual(data.offsets_mm,offsets);
    assert.equal(new Set(data.plane_ids).size,3);
    assert.equal(new Set(data.face_reference_ids).size,3);
    return {stock_id:data.stock_id,cutter_id:data.cutter_id,
      plane_ids:data.plane_ids,face_reference_ids:data.face_reference_ids};
  }
  const context=await call('tflex_get_context');
  const sourceBinding=unanchored?null:binding(context,[48,10,5]);
  report.datum_before=sourceBinding;
  const identity=state=>state.operations.map(op=>[op.name,op.ref.id,op.type]).sort();
  const priorIdentity=identity(context);
  if(!sameReopenedDocument){
    const baseRevision=doc.revision;
    const rejected=await run('test_resize_pocket_depth',{
      target_ref:fresh(target),tool_ref:fresh(pocket.created_ref),expected_floor_z_mm:6,depth_mm:5
    },/EXPECTED_FLOOR_MISMATCH/);
    assert.equal((await call('tflex_get_context')).document.revision,baseRevision);
    report.rejected_depth={uuid:rejected.operation_id,message:rejected.error.message};
  }
  const depth=await run('test_resize_pocket_depth',{
    target_ref:fresh(target),tool_ref:fresh(pocket.created_ref),expected_floor_z_mm:7,depth_mm:5
  });
  assert.equal(depth.created_ref.id,target.id);
  assert.equal(depth.pocket_depth_evidence.verified,true);
  report.depth_edit={uuid:depth.operation_id,evidence:depth.pocket_depth_evidence,geometry:await verify(5)};
  const beforeMove=path.join(directory,'plate-before-move.grb');
  let beforeMoveSha;
  if(sameReopenedDocument){
    assert.equal(doc.document_id,report.edits_document_id);
    if(unanchored){
      const refresh=await run('test_regenerate_plate_for_bore_move',{target_ref:fresh(target)});
      assert.equal(doc.document_id,report.edits_document_id);
      assert.ok(Math.abs(refresh.plate_refresh_after.floor_z_mm-5)<.002);
      report.regenerate={uuid:refresh.operation_id,mode:refresh.native_regeneration_mode};
    }
    report.before_move_same_document={document_id:doc.document_id,geometry:await verify(5)};
  }else{
    await run('save_document',{path:beforeMove});
    beforeMoveSha=await sha(beforeMove);
    const builtDocument=doc.document_id;
    await run('close_test_document');
    doc=null;
    await run('open_document',{path:beforeMove});
    await run('activate_test_document');
    assert.notEqual(doc.document_id,builtDocument,'saved GRB must have been reopened');
    const opened=await call('tflex_get_context');
    assert.deepEqual(identity(opened),priorIdentity);
    assert.deepEqual(binding(opened,[48,10,5]),sourceBinding);
    target=opened.operations.find(op=>op.ref.id===target.id).ref;
    movedTool=opened.operations.find(op=>op.ref.id===movedTool.id).ref;
    report.before_move_reopened={sha256:beforeMoveSha,document_id:doc.document_id,geometry:await verify(5)};
  }
  const moveArgs=(expected,requested)=>({
    target_ref:fresh(target),tool_ref:fresh(movedTool),expected_center_xy_mm:expected,center_xy_mm:requested,...(!unanchored&&{require_stock_datums:true})
  });
  if(!sameReopenedDocument){
    const preMove=doc.revision;
    const wrong=await run('test_move_plate_bore',moveArgs([47,10],[53,14]),/EXPECTED_CENTER_MISMATCH/);
    const overlap=await run('test_move_plate_bore',moveArgs([48,10],[30,26]),/DESTINATION_OUTSIDE_OR_OVERLAPPING/);
    assert.equal((await call('tflex_get_context')).document.revision,preMove);
    report.rejected_moves=[wrong,overlap].map(value=>({uuid:value.operation_id,message:value.error.message}));
  }
  const previousDocument=doc.document_id;
  const move=await run('test_move_plate_bore',moveArgs([48,10],[53,14]));
  assert.equal(doc.document_id,previousDocument,'edit must stay in the opened document');
  assert.equal(move.created_ref.id,target.id);
  assert.equal(move.bore_move_evidence.verified,true);
  assert.equal(move.bore_move_evidence.former_center_is_material,true);
  assert.equal(move.bore_move_evidence.cutter_id,'0x'+movedTool.id.toString(16).toUpperCase());
  assert.deepEqual(move.bore_move_evidence.before.bounds_mm,[0,0,0,60,40,10]);
  report.move_edit={uuid:move.operation_id,evidence:move.bore_move_evidence,geometry:await verify(5,[53,14])};
  const afterMove=await call('tflex_get_context');
  assert.deepEqual(identity(afterMove), priorIdentity);
  if(!unanchored)assert.deepEqual(binding(afterMove,[53,14,5]),sourceBinding);
  await run('save_document',{path:saved});
  await run('close_test_document');
  doc=null;
  await run('open_document',{path:saved});
  report.reopened=await verify(5,[53,14]);
  const reopenedContext=await call('tflex_get_context');
  report.reopened_native_ids=identity(reopenedContext);
  report.datum_reopened=unanchored?null:binding(reopenedContext,[53,14,5]);
  assert.deepEqual(report.datum_reopened,sourceBinding);
  assert.deepEqual(report.reopened_native_ids,priorIdentity);
  report.grb_sha256=await sha(saved);
  assert.equal(await sha(initial),report.initial_sha256);
  if(beforeMoveSha)assert.equal(await sha(beforeMove),beforeMoveSha);
  await run('close_test_document');
  doc=null;
  assert.deepEqual((await call('tflex_list_documents')).documents,[]);
  report.cleanup='document_saved_closed';
  report.status='passed';
} catch(error) {
  report.error=error.stack ?? String(error);
  report.pending_operation=pending;
  process.exitCode=1;
  if(connected && !pending)try{
    const current=(await call('tflex_list_documents')).documents;
    if(doc && current.length===1 && current[0].document_id===doc.document_id) {
      doc=(await call('tflex_get_context')).document;
      await run('save_document',{path:path.join(directory,'diagnostic.grb')});
      await run('close_test_document');
      doc=null;
    }
    assert.deepEqual((await call('tflex_list_documents')).documents,[]);
    report.cleanup='document_saved_closed';
  }catch(cleanupError){report.cleanup_error=cleanupError.message;}
} finally {
  if(connected)try{await call('tflex_disconnect');}catch(error){report.disconnect_error=error.message;}
  client.close();
  await journal.close();
  await writeFile(path.join(directory,'report.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({status:report.status,error:report.error,cleanup:report.cleanup,pending}));
}
