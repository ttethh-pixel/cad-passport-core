// Creates only an isolated test document and unique evidence files.
import {McpClient} from '../tests/mcp-client.mjs';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
const pid=Number(process.argv[2]),outputDir=process.argv[3]&&path.resolve(process.argv[3]);
const selectorText=process.argv[4];
if(!Number.isInteger(pid)||pid<=0||!outputDir)throw Error('Usage: node scripts/probe-shaft-views.mjs <dedicated-pid> <output-directory> [side-selector-json]');
let sideLinear;
if(selectorText!==undefined){
  sideLinear=JSON.parse(selectorText);
  const keys=['mid_x_mm','mid_y_mm','length_mm','offset_mm'];
  if(!sideLinear||Array.isArray(sideLinear)||keys.some(k=>!Number.isFinite(sideLinear[k]))||Object.keys(sideLinear).some(k=>!keys.includes(k))||Math.abs(sideLinear.length_mm-20)>0.001)
    throw Error('Selector requires finite mid_x_mm, mid_y_mm, length_mm=20 and offset_mm');
}
process.env.TFLEX_RESEARCH_MODE='1';await mkdir(outputDir,{recursive:true});
const tag=randomUUID(),journal=path.join(outputDir,`shaft-views-${tag}.json`),file=path.join(outputDir,`shaft-views-${tag}.grb`);
const client=new McpClient(path.resolve('mcp/engineer-server.mjs'));const evidence=[];let context;
const save=()=>writeFile(journal,JSON.stringify(evidence,null,2),'utf8');
async function run(id,args={}){
  const req={id,args,operation_id:randomUUID()};if(context?.document)Object.assign(req,{document_id:context.document.document_id,expected_revision:context.document.revision});
  evidence.push({request:req,status:'running'});await save();const result=await client.tool('tflex_run',req);evidence.push({result});await save();
  if(result.status!=='succeeded')throw Error(`${id}: ${result.status} ${result.error_code||''}`);context=result.context;return result;
}
try{
  await client.initialize();const connection=await client.tool('tflex_connect',{process_id:pid});evidence.push({connection});await save();
  if(connection.status!=='succeeded'||connection.drawing_annotations_version<13)throw Error('Bridge version 13 required');
  await run('create_document');const cylinder=await run('create_cylinder',{diameter_mm:36,height_mm:20,axis:'Z',center_mm:[0,0,0]});
  const args={view_scale:1,end_position_mm:[300,180],side_position_mm:[100,180],end_diameter:{diameter_mm:36,center_x_mm:0,center_y_mm:0,angle_deg:45,offset_mm:10}};
  if(sideLinear)args.side_linear=sideLinear;
  const drawing=await run('create_shaft_drawing',args);
  const views=drawing.drawing_evidence?.views||[];
  const end=views.find(x=>x.name==='Учебный вал — торец'),side=views.find(x=>x.name==='Учебный вал — продольный вид');
  if(!end||!side||end.global_z_projection_length>0.001||side.global_z_projection_length<0.0001)throw Error('Projection orientation unconfirmed');
  const dimensions=drawing.drawing_evidence?.dimensions||[];
  if(!dimensions.some(x=>Math.abs(x.value-36)<0.001&&x.linked_view_names?.includes(end.name)))throw Error('Diameter association unconfirmed');
  if(sideLinear&&!dimensions.some(x=>x.native_type==='LinearDimension'&&Math.abs(x.value-20)<0.001&&x.linked_view_names?.includes(side.name)))throw Error('Length association unconfirmed');
  await run('test_resize_cylinder',{target_ref:{...cylinder.created_ref,revision:context.document.revision},diameter_mm:46,height_mm:30});
  const rebuilt=await run('regenerate_shaft_drawing');const updated=rebuilt.drawing_evidence?.dimensions||[];
  if(!updated.some(x=>x.native_type==='CircularDimension'&&Math.abs(x.value-46)<0.001&&x.linked_view_names?.includes(end.name)))throw Error('Diameter did not update after model change');
  if(sideLinear&&!updated.some(x=>x.native_type==='LinearDimension'&&Math.abs(x.value-30)<0.001&&x.linked_view_names?.includes(side.name)))throw Error('Length did not update after model change');
  await run('save_document',{path:file});
  console.log(JSON.stringify({status:'diagnostic_only',file,journal,note:sideLinear?'Dimensions updated after model change; reopen and visually inspect before acceptance.':'Diameter updated; inspect the initial side view and select its unique length contour for another trial.'}));
}catch(error){evidence.push({status:'stopped',error:String(error?.message||error),note:'An unresolved mutation must be reconciled before retry.'});await save();throw error;}
finally{await save();try{await client.tool('tflex_disconnect')}catch{}client.close();}
