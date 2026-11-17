// Creates only an isolated test document and unique evidence files.
import {McpClient} from '../tests/mcp-client.mjs';
import {checkShaftSheetBounds,shaftDrawingPositions} from '../mcp/shaft-drawing-layout.mjs';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
const pid=Number(process.argv[2]),outputDir=process.argv[3]&&path.resolve(process.argv[3]);
const selectorText=process.argv[4];
const sheetFormat=process.env.TFLEX_TEST_SHEET_FORMAT||'A3';
if(!['A3','A4'].includes(sheetFormat))throw Error('TFLEX_TEST_SHEET_FORMAT must be A3 or A4');
const viewScale=Number(process.env.TFLEX_TEST_SCALE||1);
if(![0.5,1,2].includes(viewScale))throw Error('TFLEX_TEST_SCALE must be 0.5, 1 or 2');
const diameterOffset=Number(process.env.TFLEX_TEST_DIAMETER_OFFSET||10);
if(!Number.isFinite(diameterOffset)||diameterOffset<=0)throw Error('TFLEX_TEST_DIAMETER_OFFSET must be positive');
const reopenPid=process.argv[5]===undefined?null:Number(process.argv[5]);
if(!Number.isInteger(pid)||pid<=0||!outputDir||(reopenPid!==null&&(!Number.isInteger(reopenPid)||reopenPid<=0||reopenPid===pid)))throw Error('Usage: node scripts/probe-shaft-views.mjs <dedicated-pid> <output-directory> [side-selector-json] [other-dedicated-pid]');
let sideLinear;
if(selectorText!==undefined&&selectorText!=='-'){
  // Selector coordinates belong to the projection page. For the Ø36 × 20 fixture,
  // the right edge midpoint is [18,0] in the projection and [228,110] on the sheet.
  sideLinear=JSON.parse(selectorText);
  const keys=['mid_x_mm','mid_y_mm','length_mm','offset_mm'];
  if(!sideLinear||Array.isArray(sideLinear)||keys.some(k=>!Number.isFinite(sideLinear[k]))||Object.keys(sideLinear).some(k=>!keys.includes(k))||Math.abs(sideLinear.length_mm-20)>0.001)
    throw Error('Selector requires finite mid_x_mm, mid_y_mm, length_mm=20 and offset_mm');
}
process.env.TFLEX_RESEARCH_MODE='1';await mkdir(outputDir,{recursive:true});
const tag=randomUUID(),journal=path.join(outputDir,`shaft-views-${tag}.json`),file=path.join(outputDir,`shaft-views-${tag}.grb`);
const client=new McpClient(path.resolve('mcp/engineer-server.mjs'));const evidence=[];let context;
const save=()=>writeFile(journal,JSON.stringify(evidence,null,2),'utf8');
function inspectViews(result){
  if(sheetFormat==='A4'&&JSON.stringify(result.drawing_evidence?.page_bounds_mm)!==JSON.stringify([0,0,210,297]))throw Error('Physical A4 sheet bounds unconfirmed');
  const views=result.drawing_evidence?.views||[];
  const end=views.find(x=>x.name==='Учебный вал — торец'),side=views.find(x=>x.name==='Учебный вал — продольный вид');
  if(!Number.isFinite(end?.global_z_projection_length)||!Number.isFinite(side?.global_z_projection_length)
    ||end.global_z_projection_length>0.001||side.global_z_projection_length<0.0001)throw Error('Projection orientation unconfirmed');
  return {end,side,sheetLayoutConfirmed:checkShaftSheetBounds(side.bounds_in_sheet_mm,end.bounds_in_sheet_mm)};
}
async function run(id,args={}){
  const req={id,args,operation_id:randomUUID()};if(context?.document)Object.assign(req,{document_id:context.document.document_id,expected_revision:context.document.revision});
  evidence.push({request:req,status:'running'});await save();const result=await client.tool('tflex_run',req);evidence.push({result});await save();
  if(result.status!=='succeeded')throw Error(`${id}: ${result.status} ${result.error_code||''}`);context=result.context;return result;
}
try{
  await client.initialize();const connection=await client.tool('tflex_connect',{process_id:pid});evidence.push({connection});await save();
  if(connection.status!=='succeeded'||connection.drawing_annotations_version<13)throw Error('Bridge version 13 required');
  await run('create_document');const cylinder=await run('create_cylinder',{diameter_mm:36,height_mm:20,axis:'Z',center_mm:[0,0,0]});
  const args={view_scale:viewScale,sheet_format:sheetFormat,...shaftDrawingPositions({sheet_format:sheetFormat}),end_diameter:{diameter_mm:36,center_x_mm:0,center_y_mm:0,angle_deg:45,offset_mm:diameterOffset}};
  if(process.env.TFLEX_TEST_FRAME_PATH)Object.assign(args,{frame_template_path:path.resolve(process.env.TFLEX_TEST_FRAME_PATH),frame_fields:{designation:'УЧ.001',title:'Вал учебный',material:'Сталь 35',scale:({'0.5':'1:2','1':'1:1','2':'2:1'})[String(viewScale)],format:sheetFormat,sheet_number:1,sheet_count:1}});
  if(sideLinear)args.side_linear=sideLinear;
  const drawing=await run('create_shaft_drawing',args);
  const {end,side,sheetLayoutConfirmed:createdLayoutConfirmed}=inspectViews(drawing);
  const dimensions=drawing.drawing_evidence?.dimensions||[];
  if(!dimensions.some(x=>x.circular_type==='Diametral'&&x.prefix_symbol==='Diameter'&&Math.abs(x.value-36)<0.001&&x.linked_view_names?.includes(end.name)))throw Error('Diameter association unconfirmed');
  if(sideLinear&&!dimensions.some(x=>x.native_type==='LinearDimension'&&Math.abs(x.value-20)<0.001&&x.linked_view_names?.includes(side.name)))throw Error('Length association unconfirmed');
  await run('test_resize_cylinder',{target_ref:{...cylinder.created_ref,revision:context.document.revision},diameter_mm:46,height_mm:30});
  const rebuilt=await run('regenerate_shaft_drawing');const updated=rebuilt.drawing_evidence?.dimensions||[];
  let sheetLayoutConfirmed=inspectViews(rebuilt).sheetLayoutConfirmed&&createdLayoutConfirmed;
  if(!updated.some(x=>x.native_type==='CircularDimension'&&x.circular_type==='Diametral'&&x.prefix_symbol==='Diameter'&&Math.abs(x.value-46)<0.001&&x.linked_view_names?.includes(end.name)))throw Error('Diameter did not update after model change');
  if(sideLinear&&!updated.some(x=>x.native_type==='LinearDimension'&&Math.abs(x.value-30)<0.001&&x.linked_view_names?.includes(side.name)))throw Error('Length did not update after model change');
  await run('save_document',{path:file});
  await run('close_test_document');
  if(reopenPid!==null){
    await client.tool('tflex_disconnect');context=null;
    const reopenedConnection=await client.tool('tflex_connect',{process_id:reopenPid});evidence.push({reopenedConnection});await save();
    if(reopenedConnection.status!=='succeeded'||reopenedConnection.drawing_annotations_version<13)throw Error('Reopening bridge version 13 required');
    await run('open_document',{path:file});const again=await run('regenerate_shaft_drawing');const sizes=again.drawing_evidence?.dimensions||[];
    sheetLayoutConfirmed=inspectViews(again).sheetLayoutConfirmed&&sheetLayoutConfirmed;
    if(!sizes.some(x=>x.native_type==='CircularDimension'&&x.circular_type==='Diametral'&&x.prefix_symbol==='Diameter'&&Math.abs(x.value-46)<0.001&&x.linked_view_names?.includes(end.name)))throw Error('Reopened diameter association unconfirmed');
    if(sideLinear&&!sizes.some(x=>x.native_type==='LinearDimension'&&Math.abs(x.value-30)<0.001&&x.linked_view_names?.includes(side.name)))throw Error('Reopened length association unconfirmed');
  }
  console.log(JSON.stringify({status:'diagnostic_only',file,journal,reopened:reopenPid!==null,sheet_layout_confirmed:sheetLayoutConfirmed,note:sideLinear?'Numerical associations checked; visually inspect and verify frame before acceptance.':'Inspect the initial side view and select its unique length contour for another trial.'}));
}catch(error){evidence.push({status:'stopped',error:String(error?.message||error),note:'An unresolved mutation must be reconciled before retry.'});await save();console.error(`Trial stopped; inspect ${journal}`);process.exitCode=1;}
finally{await save();try{await client.tool('tflex_disconnect')}catch{}client.close();}
