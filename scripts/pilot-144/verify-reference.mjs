import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {McpClient} from '../../tests/mcp-client.mjs';

const [grb,input,referenceFile,output,pidArg,mode]=process.argv.slice(2);
assert(grb&&input&&referenceFile&&output&&pidArg,'Usage: node verify-reference.mjs model.grb input.png review-only/manifest.json new-output pid [edit-z|edit-upper]');
assert(mode===undefined||['edit-z','edit-upper'].includes(mode));
const process_id=Number(pidArg);
assert(Number.isSafeInteger(process_id)&&process_id>0);
const sha=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const source=path.resolve(grb);
const originalHash=sha(source);
const root=path.resolve(output);
mkdirSync(root);
const fixtures=JSON.parse(readFileSync(referenceFile,'utf8'));
const entries=fixtures.filter(row=>row.sha256===sha(input));
assert.equal(entries.length,1,'Expected exactly one independent reference for the supplied raster');
const {file,expected,sha256:source_sha256}=entries[0];
assert.equal(entries[0].units,'mm');
if(mode==='edit-z')assert(['plate_thickness','flange_thickness'].includes(expected.edit.parameter),'Expected a thickness variable');
if(mode==='edit-upper')assert.equal(expected.edit.parameter,'upper_outer_diameter');
const server=fileURLToPath(new URL('../../mcp/engineer-server.mjs',import.meta.url));
const client=new McpClient(server,{args:['--dsh-vision'],timeout:120000,env:{
  TFLEX_ASSISTANT_DATA:path.join(root,'data'),
  TFLEX_BRIDGE_DATA:process.env.TFLEX_BRIDGE_DATA??path.join(process.env.LOCALAPPDATA??os.tmpdir(),'TflexAssistant'),
}});
const report={file,source_sha256,grb_sha256:originalHash,parameter_change_verified:false,checks:[]};
const docArgs=({document_id,revision})=>({document_id,expected_revision:revision});
const tolerance=.02;
let documentId=null,connected=false;

function readbacks({min_mm,max_mm},size,upperDiameter){
  const [x0,y0,z0]=min_mm,[x1,y1]=max_mm;
  const cx=(x0+x1)/2,cy=(y0+y1)/2,top=z0+size[2];
  const bore=(x,y,d)=>({kind:'bore_z',expected:{center_xy_mm:[cx+x,cy+y],diameter_mm:d,
    z_span_mm:[z0,top],void_below:true,void_above:true,tolerance_mm:tolerance}});
  const rows=[{feature_id:'outer_bounds',checks:[{kind:'bounds',expected:{
    min_mm,max_mm:min_mm.map((v,i)=>v+size[i]),tolerance_mm:tolerance}}]}];
  const f=expected.feature;
  if(Array.isArray(f.center_xy_mm))rows.push({feature_id:'offset_bore',
    checks:[bore(...f.center_xy_mm,f.through_diameter_mm)]});
  else if(Array.isArray(f.centers_xy_mm)){
    rows.push({feature_id:'axis_bore',checks:[bore(0,0,f.central_bore_mm)]});
    rows.push({feature_id:'bolt_circle',checks:[...f.centers_xy_mm.map(([x,y])=>bore(x,y,f.through_diameter_mm)),
      {kind:'bore_count',expected:{axis:'Z',diameter_mm:f.through_diameter_mm,axial_span_mm:[z0,top],
        count:f.quantity,void_below:true,void_above:true,tolerance_mm:tolerance}}]});
  }else{
    const shoulder=z0+f.shoulder_z_above_bottom_mm;
    const outside=(diameter,lo,hi)=>({kind:'face',expected:{surface_type:'CylinderSurface',
      min_mm:[cx-diameter/2,cy-diameter/2,lo],max_mm:[cx+diameter/2,cy+diameter/2,hi],
      cylinder_axis:'Z',cylinder_diameter_mm:diameter,cylinder_center_uv_mm:[cx,cy],tolerance_mm:tolerance}});
    rows.push({feature_id:'axis_bore',checks:[bore(0,0,f.bore_diameter_mm)]});
    rows.push({feature_id:'outer_step',checks:[outside(f.lower_outer_diameter_mm,z0,shoulder),
      outside(upperDiameter??f.upper_outer_diameter_mm,shoulder,top)]});
  }
  return rows;
}

async function call(tool,args={}){
  const begin=performance.now();
  const answer=await client.tool('tflex_'+tool,args);
  writeFileSync(path.join(root,'events.jsonl'),JSON.stringify({tool,args,result:answer,seconds:(performance.now()-begin)/1000})+'\n',{flag:'a'});
  assert.equal(answer.status,'succeeded',tool);
  return answer;
}

async function mutate(id,args,document){
  const operation_id=randomUUID();
  writeFileSync(path.join(root,'operations.jsonl'),JSON.stringify({id,operation_id,args})+'\n',{flag:'a',flush:true});
  return call('run',{id,operation_id,args,...(document&&docArgs(document))});
}

async function check(stage,size,volume,minZ,upperDiameter){
  const context=await call('get_context');
  assert.equal(context.document.document_id,documentId);
  const result=await call('measure');
  const m=result.measurement;
  assert(m?.valid&&m.body_count===1&&m.min_mm?.length===3&&m.max_mm?.length===3,'Single valid native body required');
  if(minZ!==undefined){
    const expectedMin=[-size[0]/2,-size[1]/2,minZ];
    assert(m.min_mm.every((n,i)=>Math.abs(n-expectedMin[i])<=tolerance),'Independent world datum mismatch');
  }
  const features=readbacks(m,size,upperDiameter);
  const reviewed=await call('verify_model_features',{...docArgs(context.document),features,
    required_features:features.map(({feature_id})=>({feature_id,source:'Frozen independent reference '+file}))});
  const volumeChecked=Number.isFinite(m.volume_mm3)&&Math.abs(m.volume_mm3-volume)<=Math.max(.1,volume*.00001);
  report.checks.push({stage,size_mm:m.size_mm,volume_mm3:m.volume_mm3,expected_volume_mm3:volume,
    model_features:reviewed.features,passed:reviewed.all_checks_passed&&volumeChecked});
  assert(report.checks.at(-1).passed,'Independent reference mismatch');
  return context;
}

async function resize(context,before,after,minZ){
  const top=context.operations.filter(row=>row.top_level);
  assert(top.length===1&&top[0].ref,'Expected one fresh result operation');
  if(mode==='edit-upper'){
    const parameter='SectionRadius2',from_mm=before/2,to_mm=after/2;
    const operation=await mutate('resize_axial_section',{target_ref:top[0].ref,parameter,expected_mm:from_mm,value_mm:to_mm},context.document);
    return {parameter,from_mm,to_mm,status:operation.status};
  }
  if(expected.edit.parameter==='flange_thickness'){
    const f=expected.feature,span_mm=[minZ,minZ+before];
    const operation=await mutate('resize_axial_section',{target_ref:top[0].ref,parameter:'SectionZ2',
      expected_mm:span_mm[1],value_mm:minZ+after,flange_band:{expected_count:f.quantity,
        first_center_xyz_mm:[...f.centers_xy_mm[0],minZ+before/2],span_mm,diameter_mm:f.through_diameter_mm}},context.document);
    return {parameter:'SectionZ2',from_mm:span_mm[1],to_mm:minZ+after,status:operation.status};
  }
  const operation=await mutate('resize_parametric_block',{target_ref:top[0].ref,axis:'Z',expected_mm:before,value_mm:after},context.document);
  assert(operation.parametric_block_evidence?.verified,'Named variable change was not verified');
  return operation.parametric_block_evidence;
}

try{
  await client.initialize();
  await call('connect',{process_id});
  connected=true;
  const list=await call('list_documents');
  assert(Array.isArray(list.documents)&&list.documents.length===0,'Use an isolated empty T-FLEX process');
  const opened=await mutate('open_document',{path:source});
  documentId=opened.context?.document?.document_id;
  assert(documentId,'No document returned by open');
  const minZ=mode==='edit-upper'?0:mode==='edit-z'?-expected.size_mm[2]/2:undefined;
  const before=await check('opened',expected.size_mm,expected.volume_mm3,minZ);
  if(mode){
    const {from_mm,to_mm,expected_size_mm}=expected.edit;
    report.changed=await resize(before,from_mm,to_mm,minZ);
    const upper=mode==='edit-upper';
    const volume=upper?expected.volume_mm3+Math.PI*(to_mm**2-from_mm**2)/4*
      (expected.size_mm[2]-expected.feature.shoulder_z_above_bottom_mm):expected.volume_mm3*to_mm/from_mm;
    const changed=await check('changed',expected_size_mm,volume,
      upper||expected.edit.parameter==='flange_thickness'?minZ:-to_mm/2,upper?to_mm:undefined);
    report.restored=await resize(changed,to_mm,from_mm,minZ);
    await check('restored',expected.size_mm,expected.volume_mm3,minZ);
    report.parameter_change_verified=true;
  }
  assert.equal(sha(source),originalHash,'The saved source GRB changed during readback');
  report.status='REFERENCE_CHECK_PASSED';
}catch(error){
  report.status='REFERENCE_CHECK_FAILED';
  report.failure=error.message;
  process.exitCode=1;
}finally{
  try{if(connected)await call('disconnect');}
  catch(error){report.disconnect_error=error.message;}
  client.close();
  writeFileSync(path.join(root,'summary.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report,null,2));
}
