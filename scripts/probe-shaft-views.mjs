// Creates only an isolated test document and unique evidence files.
import {McpClient} from '../tests/mcp-client.mjs';
import {checkShaftSheetBounds,shaftDrawingPositions} from '../mcp/shaft-drawing-layout.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {checkDrawingPdfInspector,measureDrawingPdfPage} from './drawing-pdf-page.mjs';
const usage='Usage: node scripts/probe-shaft-views.mjs <dedicated-pid> <output-directory> [side-selector-json] [same-dedicated-pid-for-reopen]';
const pageName='Учебный вал — обычные виды';

async function main(){
  if(process.argv[2]==='--help'){console.log(usage);return;}
  const pid=Number(process.argv[2]),outputDir=process.argv[3]&&path.resolve(process.argv[3]);
  const selectorText=process.argv[4];
  const expectedBridgeHash=process.env.TFLEX_EXPECTED_BRIDGE_SHA256?.trim().toLowerCase();
  if(expectedBridgeHash&&!/^[a-f0-9]{64}$/.test(expectedBridgeHash))throw Error('TFLEX_EXPECTED_BRIDGE_SHA256 must be a SHA-256 digest');
  const sheetFormat=process.env.TFLEX_TEST_SHEET_FORMAT||'A3';
  if(!['A3','A4'].includes(sheetFormat))throw Error('TFLEX_TEST_SHEET_FORMAT must be A3 or A4');
  const viewScale=Number(process.env.TFLEX_TEST_SCALE||1);
  if(![0.5,1,2].includes(viewScale))throw Error('TFLEX_TEST_SCALE must be 0.5, 1 or 2');
  const diameterOffset=Number(process.env.TFLEX_TEST_DIAMETER_OFFSET||10);
  if(!Number.isFinite(diameterOffset)||diameterOffset<=0)throw Error('TFLEX_TEST_DIAMETER_OFFSET must be positive');
  const reopenPid=process.argv[5]===undefined?null:Number(process.argv[5]);
  if(!Number.isInteger(pid)||pid<=0||!outputDir||(reopenPid!==null&&(!Number.isInteger(reopenPid)||reopenPid!==pid)))throw Error(usage);
  let sideLinear;
  if(selectorText!==undefined&&selectorText!=='-'){
    // Selector coordinates belong to the projection page. For the Ø36 × 20 fixture,
    // the right edge midpoint is [18,0] in the projection and [228,110] on the sheet.
    sideLinear=JSON.parse(selectorText);
    const keys=['mid_x_mm','mid_y_mm','length_mm','offset_mm'];
    if(!sideLinear||Array.isArray(sideLinear)||keys.some(k=>!Number.isFinite(sideLinear[k]))||Object.keys(sideLinear).some(k=>!keys.includes(k))||Math.abs(sideLinear.length_mm-20)>0.001)
      throw Error('Selector requires finite mid_x_mm, mid_y_mm, length_mm=20 and offset_mm');
  }
  await checkDrawingPdfInspector();
  process.env.TFLEX_RESEARCH_MODE='1';await mkdir(outputDir,{recursive:true});
  const tag=randomUUID(),journal=path.join(outputDir,`shaft-views-${tag}.json`),file=path.join(outputDir,`shaft-views-${tag}.grb`);
  const client=new McpClient(path.resolve('mcp/engineer-server.mjs'));const evidence=[];let context,instance;
  const save=()=>writeFile(journal,JSON.stringify(evidence,null,2),'utf8');
  async function connect(owned){
    const result=await client.tool('tflex_connect',{process_id:owned.pid});
    if(result.status!=='succeeded'||result.pid!==owned.pid||result.instance_id!==owned.instance_id||
      !Array.isArray(result.documents)||result.documents.length!==0||result.drawing_annotations_version<17){
      throw Error('Expected a matching dedicated CAD with no open documents and bridge version 17 or newer');
    }
    if(expectedBridgeHash&&result.versions?.bridge_sha256?.toLowerCase()!==expectedBridgeHash)
      throw Error('Loaded bridge hash differs from the expected build');
    instance=result.instance_id;
    return result;
  }
  async function fileEvidence(filePath,signature){
    const bytes=await readFile(filePath);
    if(!bytes.length||(signature&&bytes.subarray(0,signature.length).toString('ascii')!==signature))
      throw Error('Invalid or empty evidence: '+filePath);
    return {path:filePath,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
  }
  async function captureOutput(stage,grb){
    const pdf=path.join(outputDir,'shaft-views-'+tag+'-'+stage+'.pdf');
    const frame=await client.tool('tflex_drawing_frame_info',{page_name:pageName});
    await client.tool('tflex_export_drawing_pdf',{page_name:pageName,path:pdf});
    const artifacts={stage,frame,grb:await fileEvidence(grb),
      pdf:{...await fileEvidence(pdf,'%PDF-'),...await measureDrawingPdfPage(pdf,sheetFormat)},
      print_review:'not_verified'};
    evidence.push(artifacts);
    await save();
    return artifacts;
  }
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
    if(result.status!=='succeeded'||result.operation_id!==req.operation_id||result.context?.instance_id!==instance)
      throw Error(id+': unsuccessful mutation or mismatched journal/instance');
    context=result.context;
    return result;
  }
  try{
    await client.initialize();
    const {instances}=await client.tool('tflex_discover_instances');
    const owned=(instances||[]).find(item=>item.pid===pid&&item.reachable&&item.instance_id);
    if(!owned)throw Error('Dedicated CAD lifetime must be reachable');
    const expectedInstance=process.env.TFLEX_EXPECTED_INSTANCE_ID;
    if(expectedInstance&&expectedInstance!==owned.instance_id)throw Error('Expected CAD lifetime differs from discovery');
    const connection=await connect(owned);evidence.push({connection});await save();
    await run('create_document');
    await run('activate_test_document');
    const cylinder=await run('create_cylinder',{diameter_mm:36,height_mm:20,axis:'Z',center_mm:[0,0,0]});
    const args={view_scale:viewScale,sheet_format:sheetFormat,...shaftDrawingPositions({sheet_format:sheetFormat}),end_diameter:{diameter_mm:36,center_x_mm:0,center_y_mm:0,angle_deg:45,offset_mm:diameterOffset}};
    args.frame_fields={designation:'УЧ.001',title:'Вал учебный',scale:({'0.5':'1:2','1':'1:1','2':'2:1'})[String(viewScale)],
      format:sheetFormat,sheet_number:1,sheet_count:1,suppress_auto_mass:true};
    if(process.env.TFLEX_TEST_FRAME_PATH)args.frame_template_path=path.resolve(process.env.TFLEX_TEST_FRAME_PATH);
    if(sideLinear)args.side_linear=sideLinear;
    const drawing=await run('create_shaft_drawing',args);
    const {end,side,sheetLayoutConfirmed:createdLayoutConfirmed}=inspectViews(drawing);
    const dimensions=drawing.drawing_evidence?.dimensions||[];
    if(!dimensions.some(x=>x.circular_type==='Diametral'&&x.prefix_symbol==='Diameter'&&Math.abs(x.value-36)<0.001&&x.linked_view_names?.includes(end.name)))throw Error('Diameter association unconfirmed');
    if(sideLinear&&!dimensions.some(x=>x.native_type==='LinearDimension'&&Math.abs(x.value-20)<0.001&&x.linked_view_names?.includes(side.name)))throw Error('Length association unconfirmed');
    const baselineFile=path.join(outputDir,'shaft-views-'+tag+'-initial.grb');
    await run('save_document',{path:baselineFile});
    await captureOutput('initial',baselineFile);
    await run('test_resize_cylinder',{target_ref:{...cylinder.created_ref,revision:context.document.revision},diameter_mm:46,height_mm:30});
    const rebuilt=await run('regenerate_shaft_drawing');const updated=rebuilt.drawing_evidence?.dimensions||[];
    let sheetLayoutConfirmed=inspectViews(rebuilt).sheetLayoutConfirmed&&createdLayoutConfirmed;
    if(!updated.some(x=>x.native_type==='CircularDimension'&&x.circular_type==='Diametral'&&x.prefix_symbol==='Diameter'&&Math.abs(x.value-46)<0.001&&x.linked_view_names?.includes(end.name)))throw Error('Diameter did not update after model change');
    if(sideLinear&&!updated.some(x=>x.native_type==='LinearDimension'&&Math.abs(x.value-30)<0.001&&x.linked_view_names?.includes(side.name)))throw Error('Length did not update after model change');
    await run('save_document',{path:file});
    const changed=await captureOutput('rebuilt',file);
    await run('close_test_document');
    if(reopenPid!==null){
      // Reopen in the same bridge session to preserve ownership of the verified saved GRB.
      await run('open_document',{path:file});
      await run('activate_test_document');
      const again=await run('regenerate_shaft_drawing');const sizes=again.drawing_evidence?.dimensions||[];
      sheetLayoutConfirmed=inspectViews(again).sheetLayoutConfirmed&&sheetLayoutConfirmed;
      if(!sizes.some(x=>x.native_type==='CircularDimension'&&x.circular_type==='Diametral'&&x.prefix_symbol==='Diameter'&&Math.abs(x.value-46)<0.001&&x.linked_view_names?.includes(end.name)))throw Error('Reopened diameter association unconfirmed');
      if(sideLinear&&!sizes.some(x=>x.native_type==='LinearDimension'&&Math.abs(x.value-30)<0.001&&x.linked_view_names?.includes(side.name)))throw Error('Reopened length association unconfirmed');
      if((await fileEvidence(file)).sha256!==changed.grb.sha256)
        throw Error('The reopened GRB differs from the saved artifact');
      const reopenedFile=path.join(outputDir,'shaft-views-'+tag+'-reopened.grb');
      await run('save_document',{path:reopenedFile});
      await captureOutput('reopened',reopenedFile);
      await run('close_test_document');
    }
    console.log(JSON.stringify({status:'diagnostic_only',file,journal,reopened:reopenPid!==null,sheet_layout_confirmed:sheetLayoutConfirmed,note:sideLinear?'Numerical associations checked; visually inspect and verify frame before acceptance.':'Inspect the initial side view and select its unique length contour for another trial.'}));
  }catch(error){evidence.push({status:'stopped',error:String(error?.message||error),note:'An unresolved mutation must be reconciled before retry.'});await save();console.error(`Trial stopped; inspect ${journal}`);process.exitCode=1;}
  finally{try{await save();}finally{try{await client.tool('tflex_disconnect')}catch{}client.close();}}
}

main().catch(error=>{
  console.error(JSON.stringify({status:'stopped',error:String(error?.message||error)}));
  process.exitCode=1;
});
