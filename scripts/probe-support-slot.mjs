import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {readFile,writeFile,open} from 'node:fs/promises';
import path from 'node:path';
import {McpClient,payload} from '../tests/mcp-client.mjs';
import {validateOwnership} from './coverage-runner.mjs';

const [registration,hash,mode='draw']=process.argv.slice(2);
if(!registration||!hash||!path.isAbsolute(registration)||!/^[a-f0-9]{64}$/i.test(hash))
  throw Error('Usage: node scripts/probe-support-slot.mjs <absolute-owned.json> <loaded bridge SHA-256> [draw|model|existing]');
const pin=validateOwnership(JSON.parse(await readFile(registration,'utf8')));
assert.ok(['model','draw','existing'].includes(mode),'Use model, draw or existing');
const directory=path.dirname(registration);
const journal=await open(path.join(directory,'mcp.jsonl'),'wx');
const client=new McpClient(path.resolve('mcp/engineer-server.mjs'),{env:{TFLEX_RESEARCH_MODE:'1'},timeout:90000});
let doc,connected=false,pending=null;
const report={status:'failed',instance_id:pin.instance_id,mode,cleanup:null};
async function log(row){await journal.write(JSON.stringify({at:new Date().toISOString(),...row})+'\n');await journal.sync();}
async function invoke(name,args={}) {
  const raw=await client.request('tools/call',{name,arguments:args});
  return {error:raw.isError??false,data:payload(raw)};
}
async function call(name,args={}) {
  const result=await invoke(name,args);
  await log({tool:name,args,...result});
  assert.equal(result.error,false,JSON.stringify(result.data));
  return result.data;
}
async function run(id,args={},expectedError) {
  const request={id,args,operation_id:randomUUID(),...(doc&&{document_id:doc.document_id,expected_revision:doc.revision})};
  await log({intent:request});
  pending=request.operation_id;
  const reply=await invoke('tflex_run',request);
  await log({request,...reply});
  if (!['outcome_unknown','running'].includes(reply.data.status))pending=null;
  if(expectedError) {
    assert.equal(reply.data.status,'failed');
    assert.match(reply.data.error.message,expectedError);
    return reply.data;
  }
  assert.equal(reply.error,false,JSON.stringify(reply.data).slice(0,3200));
  assert.equal(reply.data.status,'succeeded');
  if(reply.data.context)doc=reply.data.context.document;
  return reply.data;
}
const beforeFile=path.join(directory,'support-slot-30.grb');
const afterFile=path.join(directory,'support-slot-25.grb');
const sha=async file=>createHash('sha256').update(await readFile(file)).digest('hex');
const fresh=ref=>({...ref,document_id:doc.document_id,revision:doc.revision});
const equal=(a,b)=>Math.abs(a-b)<.002;
const box=async(name,x_mm,y_mm,z_mm,center_mm)=>run('create_block',{name,x_mm,y_mm,z_mm,center_mm});
const cyl=async(name,diameter_mm,height_mm,z)=>run('create_cylinder',{name,diameter_mm,height_mm,center_mm:[0,0,z],axis:'Z'});
async function close(){await run('close_test_document');doc=null;}
try {
 await client.initialize();
 const conn=await call('tflex_connect',{process_id:pin.process_id});connected=true;
 assert.equal(conn.instance_id,pin.instance_id);
 assert.equal(conn.versions.bridge_sha256.toLowerCase(),hash.toLowerCase());
 assert.deepEqual((await call('tflex_list_documents')).documents,[]);
 assert.equal(conn.tower_slot_candidate,true);
 report.bridge=conn.versions;
 await run('create_document',{prototype:'stock_3d_part'});await run('activate_test_document');
 let target=(await box('Support base',120,70,30,[0,0,15])).created_ref;
 async function combine(tool,type){
  target=(await run('boolean',{target_ref:fresh(target),tool_ref:fresh(tool),type})).created_ref;
 }
 for(const sign of [1,-1]){
  const side=await box('Side notch '+sign,16,30,32,[sign*53,0,15]);
  await combine(side.created_ref,'Subtract');
 }
 await combine((await cyl('Tower Ø60',60,70,65)).created_ref,'Unite');
  for(const sign of [1,-1]){
  const points_mm=[[0,-30],[-sign*45,-30],[-sign*30,-80]];
  const p=await run('create_polygon_profile',{points_mm:sign>0?points_mm:points_mm.reverse()});
  const extrusion=await run('extrude',{name:'Rib '+sign,profile_ref:fresh(p.created_ref),depth_mm:10});
  const m=(await call('tflex_measure',{target_ref:fresh(extrusion.created_ref)})).measurement;
  const orientation=m.max_mm[1]<=0.01?-1:1;
  const transformed=await run('transform_operation',{target_ref:fresh(extrusion.created_ref),translation_mm:[0,orientation*5,0],rotation_deg:[orientation*90,0,0]});
  const rib=transformed.created_ref??extrusion.created_ref;
  await combine(rib,'Unite');
 }
 await combine((await cyl('Through bore Ø15',15,102,50)).created_ref,'Subtract');
 await combine((await cyl('Counterbore Ø30',30,51,75.5)).created_ref,'Subtract');
 const cutter=await box('Existing top slot',20,62,31,[0,0,85.5]);
 await combine(cutter.created_ref,'Subtract');
 const area=(r,a)=>2*(a*Math.sqrt(r*r-a*a)+r*r*Math.asin(a/r));
 const volumeDelta=5*(area(30,10)-area(15,10));
 async function verify(floor,volume){
  const m=(await call('tflex_measure')).measurement;
  assert.equal(m.body_count,1);assert.equal(m.valid,true);
  assert(m.size_mm.every((v,i)=>equal(v,[120,70,100][i])));
  assert(Math.abs(m.volume_mm3-volume)<.02);
  const faces=(await call('tflex_list_faces',{target_ref:fresh(target),include_bore_evidence:true})).faces;
  const floors=faces.filter(f=>f.plane_normal&&Math.abs(f.plane_normal[2])>.99&&equal(f.min_mm[2],floor)&&equal(f.max_mm[2],floor));
  assert.equal(floors.length,2);
  assert(floors.every(f=>equal(f.min_mm[0],-10)&&equal(f.max_mm[0],10)));
  const walls=faces.filter(f=>f.plane_normal&&Math.abs(f.plane_normal[0])>.99&&equal(Math.abs(f.min_mm[0]),10)&&equal(f.min_mm[2],floor)&&equal(f.max_mm[2],100));
  assert.equal(walls.length,4);
  const cylinders=faces.filter(f=>[15,30].some(d=>equal(f.cylinder_diameter_mm,d)));
  assert(cylinders.some(f=>equal(f.cylinder_diameter_mm,15)&&equal(f.min_mm[2],0)&&equal(f.max_mm[2],50)));
  assert(cylinders.some(f=>equal(f.cylinder_diameter_mm,30)&&equal(f.min_mm[2],50)&&equal(f.max_mm[2],100)));
  assert(cylinders.every(f=>equal(f.cylinder_axis_origin_mm[0],0)&&equal(f.cylinder_axis_origin_mm[1],0)));
  const slopes=faces.filter(f=>f.plane_normal&&Math.abs(f.plane_normal[0])>.95&&Math.abs(f.plane_normal[2])>.28&&
   equal(f.min_mm[2],30)&&equal(f.max_mm[2],80)&&equal(f.min_mm[1],-5)&&equal(f.max_mm[1],5));
  assert.equal(slopes.length,2);
  assert.equal(slopes.filter(f=>equal(f.min_mm[0],30)&&equal(f.max_mm[0],45)).length,1);
  assert.equal(slopes.filter(f=>equal(f.min_mm[0],-45)&&equal(f.max_mm[0],-30)).length,1);
  const rounded=coordinates=>coordinates.map(value=>Number(value.toFixed(6))+0);
  const ribFacts=slopes.map(f=>({normal:rounded(f.plane_normal),min_mm:rounded(f.min_mm),max_mm:rounded(f.max_mm)})).sort((a,b)=>a.min_mm[0]-b.min_mm[0]);
  const context=await call('tflex_get_context');
  return {measurement:m,floors,walls,cylinders,ribFacts,
    operation_ids:context.operations.map(op=>op.ref.id).sort((a,b)=>a-b)};
 }
 report.before=await verify(70,367618.350807);
 const inspectExisting=async()=>{
   const layout=await call('tflex_inspect_flange_dimension_layout',{include_contours:true,include_rendered_annotations:true});
   assert.equal(layout.rendered_annotation_ink.status,'checked');
   return {views:layout.views.map(v=>[v.object_id,v.name,v.scale,v.contours.filter(c=>c.from_model_operation).length]),
     dimensions:layout.dimensions.map(d=>({id:d.object_id,value:d.value,prefix:d.linear_prefix,support:d.linked_outline_ids})),
     overlaps:layout.rendered_annotation_ink.overlaps.filter(pair=>pair.kind==='nonlinear_overlap').map(pair=>pair.object_ids)};
 };
 if(mode==='existing'){
   const drawing=await call('tflex_codemode_drawing',{document_id:doc.document_id,expected_revision:doc.revision,operation_id:randomUUID()});
   assert.equal(drawing.status,'succeeded');
   doc=(await call('tflex_get_context')).document;
   report.existing_before=await inspectExisting();
   assert.equal(report.existing_before.views.length,3);
   assert.equal(report.existing_before.dimensions.length,17);
 }
 await run('save_document',{path:beforeFile});report.before_sha256=await sha(beforeFile);
 const edit=floor=>({target_ref:fresh(target),tool_ref:fresh(cutter.created_ref),expected_floor_z_mm:floor,depth_mm:25});
 const requestedEdit=floor=>({...edit(floor),...(mode==='existing'&&{update_existing_drawing:true})});
 const rejected=await run('test_resize_tower_slot',requestedEdit(69),/FLOOR_OR_TOP_MISMATCH/);
 report.wrong_floor_rejected=rejected.error.message;
 if(mode==='existing')await run('test_resize_tower_slot',edit(70),/UNSUPPORTED_DEPENDENCIES/);
 const change=await run('test_resize_tower_slot',requestedEdit(70));
 if(mode==='existing'){
   report.existing_transaction=change.tower_slot_drawing_evidence;
   assert.equal(report.existing_transaction.before_commit_verified,true);
   assert.equal(report.existing_transaction.after_commit_verified,true);
   assert.equal(report.existing_transaction.depth_mm,25);
   assert.deepEqual(report.existing_transaction.remaining_overlap_pairs,[]);
 }
 assert.equal(change.created_ref.id,target.id);report.native=change.tower_slot_evidence;
 assert.equal(report.native.verified,true);assert.equal(report.native.verified_before_commit,true);
 report.after=await verify(75,report.before.measurement.volume_mm3+volumeDelta);
 assert.deepEqual(report.before.operation_ids,report.after.operation_ids);
 assert.deepEqual(report.before.ribFacts,report.after.ribFacts);
 await run('save_document',{path:afterFile});report.after_sha256=await sha(afterFile);await close();
 await run('open_document',{path:afterFile});
 report.reopened=await verify(75,report.after.measurement.volume_mm3);
 assert.deepEqual(report.reopened.operation_ids,report.after.operation_ids);
 assert.deepEqual(report.reopened.ribFacts,report.before.ribFacts);
 if(mode==='existing'){
   report.existing_reopened=await inspectExisting();
   assert.deepEqual(report.existing_reopened.views,report.existing_before.views);
   const identities=rows=>rows.map(d=>[d.id,d.prefix,d.support]);
   assert.deepEqual(identities(report.existing_reopened.dimensions),identities(report.existing_before.dimensions));
   const depth=report.existing_transaction.depth_dimension_id;
   assert.equal(report.existing_before.dimensions.find(d=>d.id===depth).value,30);
   assert.equal(report.existing_reopened.dimensions.find(d=>d.id===depth).value,25);
   assert.deepEqual(report.existing_reopened.overlaps,[]);
 }
 if(mode==='draw'){
  await run('activate_test_document');
  await run('create_flange_drawing',{section_kind:'simple',end_view:'top',view_scale:.5,
   end_position_mm:[328,185],section_position_mm:[72,185],show_section_captions:true,
   additional_section:{name:'slot-offset',label:'Б',angle_deg:0,through_model_point_mm:[0,20,75],position_mm:[328,97]},
   frame_fields:{designation:'УЧ.006',title:'Опора',scale:'1:2',format:'A3',sheet_number:1,sheet_count:1,suppress_auto_mass:true}});
  await run('add_section_linear_dimension',{view:'slot-offset',section_linear:{mid_x_mm:0,mid_y_mm:25,
    length_mm:20,direction:'horizontal',offset_mm:15}});
  await run('add_section_linear_dimension',{view:'slot-offset',section_linear:{mid_x_mm:10,mid_y_mm:37.5,
    length_mm:25,direction:'vertical',offset_mm:24}});
  const side=(x,y,length,end)=>({mid_x_mm:x,mid_y_mm:y,length_mm:length,direction:'horizontal',end});
  for(const [value,first,second,offset] of [
   [15,side(25,-7.5,50,false),side(25,7.5,50,true),15],
   [30,side(-12.5,-15,25,true),side(-12.5,15,25,false),-23],
  ]){
   await run('add_section_between_dimension',{view:'section-primary',section_between:{
    first,second,expected_mm:value,prefix:'diameter',offset_mm:offset}});
  }
  const layout=await call('tflex_inspect_flange_dimension_layout',{include_contours:true,include_rendered_annotations:true});
  const dimensionFacts=layout=>layout.dimensions.map(d=>({id:d.object_id,value:Math.round(d.value*1000)/1000,
   prefix:d.linear_prefix,supports:d.linked_outline_ids.slice().sort()})).sort((a,b)=>a.value-b.value);
  const expected=[15,20,25,30];const dimFacts=dimensionFacts(layout);
  assert.deepEqual(dimFacts.map(d=>d.value),expected);
  assert.equal(dimFacts.filter(d=>d.prefix==='Diameter'&&d.supports.length===2).length,2);
  assert.equal(dimFacts.filter(d=>d.supports.length===1).length,2);
  const linked=layout.views.filter(view=>view.role==='section')
   .map(v=>[v.name,v.object_id,v.contours.filter(c=>c.from_model_operation).length]);
  assert.equal(linked.length,2);assert(linked.every(v=>v[2]>0));
  report.drawing={views:layout.views.map(v=>({id:v.object_id,role:v.role,scale:v.scale})),labels:layout.labels,dimensions:dimFacts,linked,ink:layout.rendered_annotation_ink};
  await writeFile(path.join(directory,'support-layout.json'),JSON.stringify(layout,null,2));
  await run('save_document',{path:path.join(directory,'support-drawing.grb')});
  await call('tflex_export_drawing_pdf',{page_name:'ПС 28.00.009 — Торцевой вид и разрез',path:path.join(directory,'support-drawing.pdf')});
  const saved=path.join(directory,'support-drawing.grb');
  report.drawing_sha256=await sha(saved);await close();
  await run('open_document',{path:saved});
  const reopened=await call('tflex_inspect_flange_dimension_layout',{include_contours:true,include_rendered_annotations:true});
  assert.deepEqual(dimensionFacts(reopened),dimFacts);
  assert.deepEqual(reopened.views.filter(v=>v.role==='section')
   .map(v=>[v.name,v.object_id,v.contours.filter(c=>c.from_model_operation).length]),linked);
  await writeFile(path.join(directory,'support-reopened-layout.json'),JSON.stringify(reopened,null,2));
  await call('tflex_export_drawing_pdf',{page_name:'ПС 28.00.009 — Торцевой вид и разрез',path:path.join(directory,'support-reopened.pdf')});
  assert.equal(await sha(saved),report.drawing_sha256);
 }
 await close();
 assert.equal(await sha(beforeFile),report.before_sha256);assert.equal(await sha(afterFile),report.after_sha256);
 assert.deepEqual((await call('tflex_list_documents')).documents,[]);
 report.cleanup='document_saved_closed';report.status='passed';
} catch(error) {
 report.error=error.message;report.pending_operation=pending;process.exitCode=1;
 if(connected&&!pending)try{
   const current=(await call('tflex_list_documents')).documents;
   if(doc&&current.length===1&&current[0].document_id===doc.document_id){
    doc=(await call('tflex_get_context')).document;
    await run('save_document',{path:path.join(directory,'diagnostic.grb')});
    await run('close_test_document');doc=null;
   }
   assert.deepEqual((await call('tflex_list_documents')).documents,[]);
   report.cleanup='document_saved_closed';
 }catch(cleanup){report.cleanup_error=cleanup.message;}
} finally {
 if(connected)try{await call('tflex_disconnect');}catch(error){report.disconnect_error=error.message;}
 client.close();await journal.close();
 await writeFile(path.join(directory,'report.json'),JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify({status:report.status,error:report.error,cleanup:report.cleanup,pending}));
}
