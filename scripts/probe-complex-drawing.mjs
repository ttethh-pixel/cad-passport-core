import {createHash, randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir, open, readFile, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {McpClient, payload} from '../tests/mcp-client.mjs';

const usage = 'Usage: node scripts/probe-complex-drawing.mjs <dedicated-empty-cad-pid> <output-directory> <A3-frame.grb> [--resume-empty-document <document-uuid>] [--subsequent-sheet <A3|A4>] [--section-angle]'
const exec = promisify(execFile);
const sheet = 'ПС 28.00.009 — Торцевой вид и разрез';
const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
const near = (a,b,t=0.001) => Number.isFinite(a) && Math.abs(a-b)<=t;
function check(ok, message) { if (!ok) throw new Error(message); }
function contours(view, type, x, y, w, h) {
  return (view?.contours ?? []).filter(c => !c.service && c.geometry_type === type && c.bounds?.length === 4 &&
    [0,1].every((i) => near((c.bounds[i]+c.bounds[i+2])/2, [x,y][i]) &&
      c.bounds[i+2]-c.bounds[i] >= [w,h][i]-0.001 && c.bounds[i+2]-c.bounds[i] <= [w,h][i]+0.6));
}
async function artifact(file) { const data=await readFile(file); check(data.length>0, `Empty ${file}`); return {file, bytes:data.length, sha256:createHash('sha256').update(data).digest('hex')}; }

export function sectionBevelSelector(contours) {
  const point = (value) => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);
  const same = (a,b) => a.every((value,i)=>near(value,b[i]));
  const vector = (a,b) => b.map((value,i)=>value-a[i]);
  const pairs = [];
  const lines = (contours ?? []).filter(contour=>!contour.service).map(contour=>contour.line_in_projection_page_mm)
    .filter(line=>line?.view_scale===1 && point(line.start) && point(line.end));
  for (const xSign of [-1,1]) for (const ySign of [-1,1]) {
    const vertex=[4*xSign,20*ySign], slopeEnd=[10*xSign,14*ySign], datumEnd=[-10*xSign,20*ySign];
    const find = (end) => lines.filter(line=>(same(line.start,vertex)&&same(line.end,end))||(same(line.end,vertex)&&same(line.start,end)));
    const slopes=find(slopeEnd), datums=find(datumEnd);
    if (slopes.length !== 1 || datums.length !== 1) continue;
    pairs.push({vertex, slope:slopes[0], datum:datums[0], slopeEnd, datumEnd});
  }
  if (pairs.length !== 1) return null;
  const {vertex,slope,datum,slopeEnd,datumEnd}=pairs[0];
  const datumRay=vector(datumEnd,vertex), slopeRay=vector(vertex,slopeEnd);
  const cross=datumRay[0]*slopeRay[1]-datumRay[1]*slopeRay[0];
  const dot=datumRay[0]*slopeRay[0]+datumRay[1]*slopeRay[1];
  if (!near(Math.atan2(Math.abs(cross),dot)*180/Math.PI,45)) return null;
  const settings = (line) => ({mid_x_mm:(line.start[0]+line.end[0])/2,mid_y_mm:(line.start[1]+line.end[1])/2,
    length_mm:Math.hypot(...vector(line.start,line.end)),end:same(line.end,vertex)});
  const datumSettings=settings(datum), slopeSettings=settings(slope);
  const datumDirection=datumSettings.end?'Head':'Tail', slopeDirection=slopeSettings.end?'Tail':'Head';
  const [first,second,from,to] = cross > 0 ? [datumSettings,slopeSettings,datumDirection,slopeDirection]
    : [slopeSettings,datumSettings,slopeDirection,datumDirection];
  return {first,second,position:'Between'+from+'And'+to,expected_deg:45,offset_mm:18};
}

function verifyAngularLinks(evidence, selector) {
  const lines = evidence.linked_section_lines;
  check(lines?.length === 2, "Expected two specific section line dependencies");
  for (const expected of [selector.first, selector.second]) {
    const matches = lines.filter(({start,end}) => start?.length === 2 && end?.length === 2 &&
      near((start[0]+end[0])/2,expected.mid_x_mm) && near((start[1]+end[1])/2,expected.mid_y_mm) &&
      near(Math.hypot(end[0]-start[0],end[1]-start[1]),expected.length_mm));
    check(matches.length === 1, "The angular dimension refers to a different section line");
  }
}

async function main(args) {
  if (args.length===1 && args[0]==='--help') { console.log(usage); return; }
  const [pidText, output, frameArg, ...options]=args, pid=Number(pidText);
  let resumeId, subsequentFormat, sectionAngle = false;
  while (options.length) {
    const option = options.shift();
    if (option === '--section-angle' && !sectionAngle) sectionAngle = true;
    else if (option === '--resume-empty-document' && !resumeId) { resumeId = options.shift(); check(resumeId, usage); }
    else if (option === '--subsequent-sheet' && !subsequentFormat) { subsequentFormat = options.shift(); check(subsequentFormat, usage); }
    else throw new Error(usage);
  }
  check(Number.isSafeInteger(pid) && pid>0 && output && frameArg && (!resumeId || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(resumeId)) && (!subsequentFormat || ['A3','A4'].includes(subsequentFormat)), usage);
  check(process.env.TFLEX_EXPECTED_INSTANCE_ID && /^[0-9a-f]{64}$/i.test(process.env.TFLEX_EXPECTED_BRIDGE_SHA256 ?? ''), 'Set TFLEX_EXPECTED_INSTANCE_ID and TFLEX_EXPECTED_BRIDGE_SHA256 before the run');
  const frame=path.resolve(frameArg);
  check(path.extname(frame).toLowerCase()==='.grb' && (await stat(frame)).isFile(), 'Expected an installed A3 GRB frame');
  const runId=randomUUID(), directory=path.resolve(output,`complex-drawing-${runId}`);
  await mkdir(directory,{recursive:true});
  const journalPath=path.join(directory,'journal.jsonl'), journal=await open(journalPath,'ax');
  const client=new McpClient(server,{env:{TFLEX_RESEARCH_MODE:'1'}});
  let instance, context, pending;
  const statuses=Object.fromEntries(['model','drawing','diameter','offset_diameter','section_linear','end_linear','between','radius','leader','angular','roughness','persistence'].map(k=>[k,{status:'not_attempted'}]));
  async function record(entry) { await journal.appendFile(`${JSON.stringify({at:new Date().toISOString(),...entry})}\n`); await journal.sync(); }
  async function request(name,args={}) {
    const response=await client.request('tools/call',{name,arguments:args}), result=payload(response);
    await record({tool:name,args,result:name==='tflex_connect' && result ? {...result,session_id:undefined}:result,is_error:Boolean(response.isError)});
    return {result,isError:Boolean(response.isError)};
  }
  async function call(name,args={}) { const r=await request(name,args); check(!r.isError && r.result?.status==='succeeded', `${name}: ${r.result?.error_code ?? r.result?.error?.message ?? r.result?.status ?? 'no result'}`); return r.result; }
  async function run(id,args={}) {
    const key = id === 'add_end_diameter_dimension' && args.end_diameter?.diameter_mm === 8 ? 'offset_diameter' : ({create_block:'model',create_cylinder:'model',boolean:'model',chamfer_edges:'model',fillet_edges:'model',create_flange_drawing:'drawing',add_end_diameter_dimension:'diameter',add_section_linear_dimension:'section_linear',add_end_linear_dimension:'end_linear',add_section_between_dimension:'between',add_end_radial_dimension:'radius',add_roughness_absolute:'roughness'})[id];
    const input={id,args,operation_id:randomUUID()};
    if(context?.document) Object.assign(input,{document_id:context.document.document_id,expected_revision:context.document.revision});
    if(key) statuses[key]={status:'in_progress',operation_id:input.operation_id};
    pending=input; await record({phase:'intent',instance_id:instance,request:input});
    const r=await request('tflex_run',input), result=r.result;
    check(result?.operation_id===input.operation_id && result.instance_id===instance && !['running','outcome_unknown','committed_unverified'].includes(result.status),`${id}: unknown outcome; STOP ${input.operation_id}`);
    pending=undefined;
    if(key && (r.isError || result.status!=='succeeded')) statuses[key]={status:'failed',operation_id:input.operation_id,result_status:result.status,error:result.error_code ?? result.error?.message};
    check(!r.isError && result.status==='succeeded',`${id}: ${result.status} ${result.error_code ?? result.error?.message ?? ''}`);
    check(result.context?.instance_id===instance && (id==='close_test_document' ? result.context.document===null : result.context.document?.document_id && (!input.document_id || result.context.document.document_id===input.document_id)),`${id}: pinned document mismatch`);
    context=result.context; return result;
  }
  async function checkRemaining() { const remaining=(await call('tflex_list_documents')).documents; check(Array.isArray(remaining) && remaining.length===0,'Unexpected remaining document list'); }
  function pinned(snapshot) { check(snapshot?.instance_id===instance && snapshot.document?.document_id===context.document.document_id && snapshot.document.revision===context.document.revision,'Pinned document/revision changed'); }
  async function activateOwned() {
    await run('activate_test_document');
    const active = await call('tflex_get_context');
    pinned(active);
    check(active.document.active === true, 'Owned document is not active');
  }
  async function exportPdf(name) { const file=path.join(directory,name); pinned(await call('tflex_get_context')); const result=await call('tflex_export_drawing_pdf',{page_name:sheet,path:file}); pinned(await call('tflex_get_context')); const a=await artifact(file); check(result.bytes===a.bytes,'PDF length mismatch'); return a; }
  function drawing(evidence) {
    const end=evidence?.views?.find(v=>v.role==='end_view'), section=evidence?.views?.find(v=>v.role==='section');
    check(end?.source_page && section?.source_page && evidence.drawing_views?.filter(v=>v.page===sheet && v.visible && !v.clipping).length===2,'Expected visible end view and section');
    return {end,section,evidence};
  }
  function dimension(result, type, value, links, kind) {
    const matches=(result.drawing_evidence?.dimensions ?? []).filter(d=>d.native_type===type && near(d.value,value) && d.linked_outline_count===links && (!kind || d.circular_type===kind));
    check(matches.length>=1,`Missing linked ${type} ${value}`); return matches.at(-1);
  }
  try {
    await record({phase:'start',runId,pid,frame,statuses}); await client.initialize();
    const {instances}=await call('tflex_discover_instances'), target=instances?.find(i=>i.pid===pid && i.reachable);
    check(target?.instance_id && target.instance_id===process.env.TFLEX_EXPECTED_INSTANCE_ID,'Expected CAD lifetime unavailable');
    const connection=await call('tflex_connect',{process_id:pid}); instance=connection.instance_id;
    check(connection.pid===pid && instance===target.instance_id && Array.isArray(connection.documents),'CAD lifetime changed or document list unavailable');
    check(resumeId ? connection.documents.length===1 && connection.documents[0].document_id===resumeId : connection.documents.length===0,'Expected exactly the specified document, or an empty instance');
    check(connection.versions?.bridge_sha256?.toLowerCase()===process.env.TFLEX_EXPECTED_BRIDGE_SHA256.toLowerCase(),'Bridge hash mismatch');
    check(connection.drawing_annotations_version>=20 && connection.drawing_end_diameter_candidate,'Bridge drawing support unavailable');
    if (sectionAngle) check(connection.drawing_annotations_version >= 25, 'Directed projection contour diagnostics require bridge annotation version 25');
    if (subsequentFormat) {
      check(connection.subsequent_drawing_sheet_candidate === true, 'Installed bridge lacks subsequent-sheet candidate');
      await exec('pdfinfo', ['-v'], {timeout: 10000, windowsHide: true});
    }
    if(resumeId) {
      context=await call('tflex_bind_document',{document_id:resumeId});
      check(context.instance_id===instance && context.document?.document_id===resumeId && Array.isArray(context.operations) && context.operations.length===0 && Array.isArray(context.profiles) && context.profiles.length===0,'Resume document is not empty or pin changed');
      pinned(await call('tflex_get_context'));
      const measured=await call('tflex_measure'); check(measured.measurement?.body_count===0,'Resume document contains bodies or measurement is unavailable'); pinned(await call('tflex_get_context'));
    } else await run('create_document', connection.drawing_annotations_version>=28?{prototype:'stock_3d_part'}:{});
    await activateOwned();
    // Vendor API members are cited by mcp/catalog.mjs: Cylinder, BooleanOperation,
    // FirstOperands, SecondOperands, EdgeBlending and ChamferLengthAttribute.
    await run('create_block',{name:'Плита 60x40',x_mm:60,y_mm:40,z_mm:20,center_mm:[0,0,0]});
    const ref = name => { const matches=(context.operations ?? []).filter(o=>o.name===name); check(matches.length===1 && matches[0].ref,`Missing or ambiguous fresh operation ${name}`); return matches[0].ref; };
    await run('create_cylinder',{name:'Резец центральный',diameter_mm:20,height_mm:22,center_mm:[0,0,0],axis:'Z'});
    await run('boolean',{name:'Плита с центральным отверстием',target_ref:ref('Плита 60x40'),tool_ref:ref('Резец центральный'),type:'Subtract',expected:{body_count:1,size_mm:[60,40,20],volume_mm3:48000-Math.PI*100*20}});
    await run('create_cylinder',{name:'Резец смещенный',diameter_mm:8,height_mm:22,center_mm:[18,8,0],axis:'Z'});
    const cut=await run('boolean',{name:'Плита с двумя отверстиями',target_ref:ref('Плита с центральным отверстием'),tool_ref:ref('Резец смещенный'),type:'Subtract',expected:{body_count:1,size_mm:[60,40,20],volume_mm3:48000-Math.PI*116*20}});
    for(const [center,radius] of [[[0,0],10],[[18,8],4]]) {
      const faces=await call('tflex_list_faces',{target_ref:cut.created_ref,surface_type:'CylinderSurface',bounds:{min_mm:[center[0]-radius,center[1]-radius,-10],max_mm:[center[0]+radius,center[1]+radius,10],tolerance_mm:0.001}});
      check(faces.matched_count===1,`Bore wall is not unique: ${center}`);
    }
    let edges=await call('tflex_list_edges',{target_ref:cut.created_ref,bounds:{min_mm:[30,20,-10],max_mm:[30,20,10],tolerance_mm:0.001}});
    check(edges.matched_count===1 && edges.edges?.length===1 && edges.edges[0].ref,'Fillet edge is not unique');
    const fillet=await run('fillet_edges',{name:'Скругление R2',edge_refs:[edges.edges[0].ref],radius_mm:2});
    edges=await call('tflex_list_edges',{target_ref:fillet.created_ref,bounds:{min_mm:[-30,-20,-10],max_mm:[-30,-20,10],tolerance_mm:0.001}});
    check(edges.matched_count===1 && edges.edges?.length===1 && edges.edges[0].ref,'Chamfer edge is not unique');
    const chamfer = await run('chamfer_edges',{name:'Фаска 1x45',edge_refs:[edges.edges[0].ref],width_mm:1,angle_deg:45});
    if (sectionAngle) {
      const long = await call('tflex_list_edges',{target_ref:chamfer.created_ref,bounds:{min_mm:[-29,-20,-10],max_mm:[30,-20,-10],tolerance_mm:0.001}});
      check(long.matched_count === 1 && long.edges?.length === 1 && long.edges[0].ref, 'Long bevel edge is not unique');
      const bevel = await run('chamfer_edges',{name:'Фаска разреза 6x45',edge_refs:[long.edges[0].ref],width_mm:6,angle_deg:45,expected:{body_count:1,size_mm:[60,40,20]}});
      for (const [x,y,radius] of [[0,0,10],[18,8,4]]) {
        const walls = await call('tflex_list_faces',{target_ref:bevel.created_ref,surface_type:'CylinderSurface',bounds:{min_mm:[x-radius,y-radius,-10],max_mm:[x+radius,y+radius,10],tolerance_mm:0.001}});
        check(walls.matched_count === 1, 'A bore wall changed after the additional bevel');
      }
    }
    statuses.model={status:'created',bores:[[0,0,20],[18,8,8]],fillet_radius_mm:2,chamfer_width_mm:1,section_bevel_width_mm:sectionAngle?6:null};
    const created=await run('create_flange_drawing',{section_kind:'simple',view_scale:1,end_position_mm:[300,180],section_position_mm:[100,180],frame_template_path:frame,frame_fields:{designation:'УЧ.005',title:'Плита несимметричная',scale:'1:1',format:'A3',sheet_number:1,sheet_count:subsequentFormat?2:1,suppress_auto_mass:true},section_label:{text:'А–А',x_mm:-5,y_mm:54},end_leader:{diameter_mm:20,center_x_mm:0,center_y_mm:0,text:'Отверстие',angle_deg:35,offset_x_mm:34,offset_y_mm:30,arrow_type:3}});
    const view=await call('tflex_open_drawing_view',{page_name:sheet}); pinned(view.context); check(view.page_name===sheet && view.context.document.active===true,'Drawing sheet is not active'); pinned(await call('tflex_get_context'));
    let d=drawing(created.drawing_evidence); statuses.drawing={status:'created'};
    check(contours(d.end,'Circle',0,0,20,20).length===1,'Bore projected circle is not unique');
    const leaders=d.evidence.leaders ?? []; statuses.leader={status:leaders.length===1 && leaders[0].linked_outline_count===1 && leaders[0].page===d.end.source_page?'checked':'unverified',evidence:leaders};
    let r=await run('add_end_diameter_dimension',{end_diameter:{diameter_mm:20,center_x_mm:0,center_y_mm:0,angle_deg:160,offset_mm:30}}); statuses.diameter={status:'checked',evidence:dimension(r,'CircularDimension',20,1,'Diametral')}; d=drawing(r.drawing_evidence);
    const offsetCircles=(d.end.contours ?? []).filter(c=>!c.service && c.geometry_type==='Circle' && c.bounds?.length===4 && near(c.bounds[2]-c.bounds[0],8,0.6) && near(c.bounds[3]-c.bounds[1],8,0.6));
    check(offsetCircles.length===1,'Offset bore projected circle is not unique');
    const oc=offsetCircles[0], ox=(oc.bounds[0]+oc.bounds[2])/2, oy=(oc.bounds[1]+oc.bounds[3])/2;
    check(near(Math.abs(ox),18) && near(Math.abs(oy),8),'Offset bore projected center mismatch');
    r=await run('add_end_diameter_dimension',{end_diameter:{diameter_mm:8,center_x_mm:ox,center_y_mm:oy,angle_deg:40,offset_mm:20}}); statuses.offset_diameter={status:'checked',evidence:dimension(r,'CircularDimension',8,1,'Diametral')}; d=drawing(r.drawing_evidence);
    if (sectionAngle) {
      const exact = (view,x,y,length) => (view.contours ?? []).filter(c=>!c.service).map(c=>c.line_in_projection_page_mm)
        .filter(line=>line?.view_scale===1 && near((line.start[0]+line.end[0])/2,x) && near((line.start[1]+line.end[1])/2,y) &&
          near(Math.hypot(line.end[0]-line.start[0],line.end[1]-line.start[1]),length));
      if (exact(d.section,0,-20,20).length===1) {
        r=await run('add_section_linear_dimension',{section_linear:{mid_x_mm:0,mid_y_mm:-20,length_mm:20,offset_mm:10}});
        statuses.section_linear={status:'checked',evidence:dimension(r,'LinearDimension',20,1)}; d=drawing(r.drawing_evidence);
      } else statuses.section_linear={status:'unknown_contour'};
      statuses.end_linear={status:'unknown_contour',reason:'Full external end-view span has no uniquely verified outer edge'};
      const bottom=exact(d.section,0,-20,20), top=exact(d.section,3,20,14);
      if (bottom.length===1 && top.length===1) {
        const first={mid_x_mm:0,mid_y_mm:-20,length_mm:20,end:near(bottom[0].end[0],10)};
        const second={mid_x_mm:3,mid_y_mm:20,length_mm:14,end:near(top[0].end[0],10)};
        r=await run('add_section_between_dimension',{section_between:{first,second,expected_mm:40,offset_mm:18}});
        statuses.between={status:'checked',evidence:dimension(r,'LinearDimension',40,2)}; d=drawing(r.drawing_evidence);
      } else statuses.between={status:'unknown_contour'};
    } else {
      if(contours(d.section,'Line',0,20,20,0).length===1) { r=await run('add_section_linear_dimension',{section_linear:{mid_x_mm:0,mid_y_mm:20,length_mm:20,offset_mm:-10}}); statuses.section_linear={status:'checked',evidence:dimension(r,'LinearDimension',20,1)}; d=drawing(r.drawing_evidence); } else statuses.section_linear={status:'unknown_contour'};
      if(contours(d.end,'Line',0,20,40,0).length===1) { r=await run('add_end_linear_dimension',{end_linear:{mid_x_mm:0,mid_y_mm:20,length_mm:40,offset_mm:-40}}); statuses.end_linear={status:'checked',evidence:dimension(r,'LinearDimension',40,1)}; d=drawing(r.drawing_evidence); } else statuses.end_linear={status:'unknown_contour'};
      if(contours(d.section,'Line',0,-20,20,0).length===1 && contours(d.section,'Line',0,20,20,0).length===1) { r=await run('add_section_between_dimension',{section_between:{first:{mid_x_mm:0,mid_y_mm:-20,length_mm:20,end:false},second:{mid_x_mm:0,mid_y_mm:20,length_mm:20,end:false},expected_mm:40,offset_mm:18}}); statuses.between={status:'checked',evidence:dimension(r,'LinearDimension',40,2)}; d=drawing(r.drawing_evidence); } else statuses.between={status:'unknown_contour'};
    }
    const arcs=(d.end.contours ?? []).filter(c=>!c.service && c.arc_in_projection_page_mm && near(c.arc_in_projection_page_mm.radius,2));
    if(arcs.length===1) { const a=arcs[0].arc_in_projection_page_mm; check(a.view_scale===1 && [a.center,a.start,a.end].every(v=>v?.length===2 && v.every(Number.isFinite)),'Arc data incomplete'); r=await run('add_end_radial_dimension',{end_radial:{center_x_mm:a.center[0],center_y_mm:a.center[1],radius_mm:a.radius,start_x_mm:a.start[0],start_y_mm:a.start[1],end_x_mm:a.end[0],end_y_mm:a.end[1],angle_deg:295,offset_mm:10}}); statuses.radius={status:'checked',contour:arcs[0],evidence:dimension(r,'CircularDimension',2,1,'Radial')}; } else statuses.radius={status:'unknown_contour',matches:arcs.length};
    statuses.angular={status:'not_attempted',reason:'Section angle requires the long-bevel fixture and directed projection contours'};
    if(connection.roughness_absolute_candidate && connection.technical_annotations_inspection_candidate) {
      const before=await call('tflex_inspect_technical_annotations',{page_name:sheet}); pinned(before); check(before.roughness?.length===0,'Unexpected existing roughness');
      r=await run('add_roughness_absolute',{page_name:sheet,x_mm:200,y_mm:250,ra:'3.2',source:'Owned educational fixture: mixed drawing',test_mode:true});
      const after=await call('tflex_inspect_technical_annotations',{page_name:sheet}); pinned(after);
      const symbol=after.roughness?.[0]; check(r.roughness_evidence?.verified===true && after.roughness.length===1 && symbol?.object_id===r.roughness_evidence.object_id && symbol.height?.parameter_type==='RaNom','Roughness candidate readback mismatch');
      statuses.roughness={status:'candidate_checked',evidence:r.roughness_evidence,readback:symbol,position_and_source_approval:'unverified'};
    } else statuses.roughness={status:'unsupported'};
    if (sectionAngle) {
      const projection = await run('regenerate_flange_drawing');
      const selector = sectionBevelSelector(drawing(projection.drawing_evidence).section.contours);
      if (selector) {
        const checkpoint = path.join(directory, 'complex-before-angle.grb');
        await run('save_document', {path: checkpoint});
        statuses.angular = {status:'candidate', selector, before:await artifact(checkpoint)};
        const angle = await run('add_section_angular_dimension', {section_angular:selector});
        statuses.angular.evidence = dimension(angle, 'AngularDimension', 45, 2);
        verifyAngularLinks(statuses.angular.evidence, selector);
        statuses.angular.status = 'checked';
      } else statuses.angular = {status:'unverified', reason:'Projected bevel and datum endpoints do not identify one 45° sector'};
    }
    const pdf=await exportPdf('complex.pdf'), file=path.join(directory,'complex.grb'); await run('save_document',{path:file}); const saved=await artifact(file); await run('close_test_document'); await checkRemaining();
    await run('open_document',{path:file}); await activateOwned();
    const reopenedView=await call('tflex_open_drawing_view',{page_name:sheet}); pinned(reopenedView.context); check(reopenedView.page_name===sheet && reopenedView.context.document.active===true,'Reopened drawing sheet is not active'); pinned(await call('tflex_get_context'));
    const reopened=await run('regenerate_flange_drawing'); const reopenedDrawing=drawing(reopened.drawing_evidence);
    for(const [key,type,value,links,kind] of [['diameter','CircularDimension',20,1,'Diametral'],['offset_diameter','CircularDimension',8,1,'Diametral'],['section_linear','LinearDimension',20,1],['end_linear','LinearDimension',40,1],['between','LinearDimension',40,2],['radius','CircularDimension',2,1,'Radial'],['angular','AngularDimension',45,2]]) if(statuses[key].status==='checked') statuses[key].reopened_evidence=dimension(reopened,type,value,links,kind);
    if (statuses.angular.status === 'checked') {
      const {evidence: builtAngle,reopened_evidence: reopenedAngle,selector} = statuses.angular;
      check(typeof builtAngle.object_id === 'string' && builtAngle.object_id === reopenedAngle.object_id, 'Angular dimension identity changed after reopening');
      verifyAngularLinks(reopenedAngle,selector);
    }
    if(statuses.leader.status==='checked') check((reopenedDrawing.evidence.leaders ?? []).some(l=>l.linked_outline_count===1 && l.page===reopenedDrawing.end.source_page),'Leader missing after reopen');
    if(statuses.roughness.status==='candidate_checked') { const inspection=await call('tflex_inspect_technical_annotations',{page_name:sheet}); pinned(inspection); check(inspection.roughness?.length===1 && inspection.roughness[0].height?.parameter_type==='RaNom','Roughness missing after reopen'); statuses.roughness.reopened_readback=inspection.roughness[0]; }
    const reopenedPdf=await exportPdf('reopened.pdf');
    const copy=path.join(directory,'complex-reopened.grb'); await run('save_document',{path:copy}); const reopenedCopy=await artifact(copy);
    statuses.persistence={status:'reopened',saved,reopenedCopy,reopenedPdf};
    if(subsequentFormat) {
      check(connection.subsequent_drawing_sheet_candidate===true && statuses.roughness.status==='candidate_checked', 'Subsequent sheet or Ra inspection unavailable');
      const second='Probe sheet 2', bounds=subsequentFormat==='A3'?[0,0,420,297]:[0,0,210,297];
      const before=await call('tflex_drawing_frame_info',{page_name:sheet}); pinned(before.context); check(before.frames?.length===1,'Expected first frame');
      const mutation=await run('add_subsequent_drawing_sheet',{test_mode:true,first_page_name:sheet,page_name:second,sheet_format:subsequentFormat}), ev=mutation.subsequent_sheet_evidence;
      check(ev?.verified===true && ev.page_name===second && ev.format===subsequentFormat && Array.isArray(ev.page_bounds_mm) && ev.page_bounds_mm.length===4 && ev.page_bounds_mm.every((v,i)=>near(v,bounds[i])) && ev.first_frame_unchanged===true && Number.isInteger(ev.page_count_before) && ev.page_count_after===ev.page_count_before+1 && Number.isInteger(ev.fragment_count_before) && ev.fragment_count_after===ev.fragment_count_before+1 && ev.numbering_verified===false && ev.frame_bounds_verified===false && ev.standard_edition_verified===false,'Subsequent sheet evidence mismatch');
      async function inspectD(phase) {
        const pages=[];
        for(const [page,template,size] of [[sheet,'Конструкторский чертеж. Первый лист. ГОСТ 2.104-2006.grb',[420,297]],[second,'Конструкторский чертеж. Последующие листы. ГОСТ 2.104-2006.grb',subsequentFormat==='A3'?[420,297]:[210,297]]]) {
          const info=await call('tflex_drawing_frame_info',{page_name:page}); pinned(info.context); check(info.frames?.length===1 && path.basename(info.frames[0].path ?? '').toLowerCase()===template.toLowerCase(),`${page}: frame mismatch`);
          const source = info.frames[0].source_diagnostic;
          check(source?.visible === true && source.link_is_empty === false && source.link_is_embedded === true, `${page}: visible embedded frame not confirmed`);
          const pdfPath=path.join(directory,`subsequent-${phase}-${pages.length+1}.pdf`), exported=await call('tflex_export_drawing_pdf',{page_name:page,path:pdfPath}); pinned(await call('tflex_get_context')); check(exported.page_name===page && path.resolve(exported.path).toLowerCase()===pdfPath.toLowerCase(),'PDF path mismatch');
          const {stdout}=await exec('pdfinfo',['-box',pdfPath],{timeout:10000,windowsHide:true}), count=Number(stdout.match(/^Pages:\s+(\d+)/m)?.[1]), box=stdout.match(/^MediaBox:\s+([^\r\n]+)/m)?.[1].trim().split(/\s+/).map(Number);
          check(count===1 && box?.length===4 && box.every(Number.isFinite) && near((box[2]-box[0])*25.4/72,size[0],0.1) && near((box[3]-box[1])*25.4/72,size[1],0.1),`${page}: PDF size mismatch`); pages.push({page,frame:info.frames[0],pdf:await artifact(pdfPath),size_mm:size});
        }
        const inspection=await call('tflex_inspect_technical_annotations',{page_name:sheet}); pinned(inspection); const symbol=inspection.roughness?.[0]; check(inspection.roughness?.length===1 && symbol?.height?.parameter_type==='RaNom' && String(symbol.height.maximum_or_nominal).replace(',','.')==='3.2','Ra 3.2 missing');
        return {pages,roughness:symbol};
      }
      const builtView=await call('tflex_open_drawing_view',{page_name:second}); pinned(builtView.context); check(builtView.page_name===second,'Second sheet view unavailable');
      const built=await inspectD('built'), derived=path.join(directory,'subsequent-sheet.grb'); await run('save_document',{path:derived}); const savedDerived=await artifact(derived); await run('close_test_document'); await checkRemaining();
      await run('open_document',{path:derived}); await activateOwned(); const viewD=await call('tflex_open_drawing_view',{page_name:second}); pinned(viewD.context); check(viewD.page_name===second,'Second sheet view unavailable');
      const reopenedD=await inspectD('reopened'); check((await artifact(derived)).sha256===savedDerived.sha256,'Derived GRB changed on reopening');
      check(typeof built.roughness.object_id === 'string' && reopenedD.roughness.object_id === built.roughness.object_id && reopenedD.roughness.attachment_type === built.roughness.attachment_type, 'Reopened Ra identity or attachment changed');
      statuses.subsequent_sheet={status:'native_checks_passed_visual_review_pending',mutation_uuid:mutation.operation_id,evidence:ev,built,reopened:reopenedD,grb:savedDerived,numbering:'unverified',frame_bounds:'unverified',standard_edition:'unverified'};
    }
    await run('close_test_document');
    await checkRemaining();
    check((await artifact(file)).sha256===saved.sha256 && (await artifact(copy)).sha256===reopenedCopy.sha256,'Saved A GRB changed during subsequent checks'); statuses.persistence={status:'reopened',saved,reopenedCopy,reopenedPdf};
    const summary={status:'diagnostic_run_completed',batch_acceptance:'incomplete',runId,instance_id:instance,journalPath,statuses,pdf,visual_review:'pending'}; await record({phase:'finished',...summary}); await writeFile(path.join(directory,'summary.json'),JSON.stringify(summary,null,2)); console.log(JSON.stringify(summary,null,2));
  } catch(error) { const summary={status:'stopped',error:error.message,instance_id:instance,pending_request:pending ?? null,pinned_document:context?.document,statuses,journalPath}; await record({phase:'stopped',...summary}); await writeFile(path.join(directory,'summary.json'),JSON.stringify(summary,null,2)); throw new Error(`${error.message}; journal: ${journalPath}`); }
  finally { try { if(instance && !pending) await call('tflex_disconnect'); } finally { client.close(); await journal.close(); } }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1;});
