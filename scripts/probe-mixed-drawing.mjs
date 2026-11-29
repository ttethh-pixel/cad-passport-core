import {createHash, randomUUID} from 'node:crypto';
import {mkdir, open, readFile, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {McpClient, payload} from '../tests/mcp-client.mjs';

const usage = 'Usage: node scripts/probe-mixed-drawing.mjs <dedicated-empty-cad-pid> <output-directory> <A3-frame.grb>';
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

async function main(args) {
  if (args.length===1 && args[0]==='--help') { console.log(usage); return; }
  const [pidText, output, frameArg]=args, pid=Number(pidText);
  check(args.length===3 && Number.isSafeInteger(pid) && pid>0 && output && frameArg, usage);
  const frame=path.resolve(frameArg);
  check(path.extname(frame).toLowerCase()==='.grb' && (await stat(frame)).isFile(), 'Expected an installed A3 GRB frame');
  const runId=randomUUID(), directory=path.resolve(output,`mixed-drawing-${runId}`);
  await mkdir(directory,{recursive:true});
  const journalPath=path.join(directory,'journal.jsonl'), journal=await open(journalPath,'ax');
  const client=new McpClient(server,{env:{TFLEX_RESEARCH_MODE:'1'}});
  let instance, context, pending;
  const statuses=Object.fromEntries(['model','drawing','diameter','section_linear','end_linear','between','radius','leader','angular','roughness','persistence'].map(k=>[k,{status:'not_attempted'}]));
  async function record(entry) { await journal.appendFile(`${JSON.stringify({at:new Date().toISOString(),...entry})}\n`); await journal.sync(); }
  async function request(name,args={}) {
    const response=await client.request('tools/call',{name,arguments:args}), result=payload(response);
    await record({tool:name,args,result:name==='tflex_connect' && result ? {...result,session_id:undefined}:result,is_error:Boolean(response.isError)});
    return {result,isError:Boolean(response.isError)};
  }
  async function call(name,args={}) { const r=await request(name,args); check(!r.isError && r.result?.status==='succeeded', `${name}: ${r.result?.error_code ?? r.result?.error?.message ?? r.result?.status ?? 'no result'}`); return r.result; }
  async function run(id,args={}) {
    const key=({create_block:'model',hole:'model',fillet_edges:'model',create_flange_drawing:'drawing',add_end_diameter_dimension:'diameter',add_section_linear_dimension:'section_linear',add_end_linear_dimension:'end_linear',add_section_between_dimension:'between',add_end_radial_dimension:'radius',add_roughness_absolute:'roughness'})[id];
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
  function pinned(snapshot) { check(snapshot?.instance_id===instance && snapshot.document?.document_id===context.document.document_id && snapshot.document.revision===context.document.revision,'Pinned document/revision changed'); }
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
    check(target?.instance_id && (!process.env.TFLEX_EXPECTED_INSTANCE_ID || target.instance_id===process.env.TFLEX_EXPECTED_INSTANCE_ID),'Expected CAD lifetime unavailable');
    const connection=await call('tflex_connect',{process_id:pid}); instance=connection.instance_id;
    check(connection.pid===pid && instance===target.instance_id && Array.isArray(connection.documents) && connection.documents.length===0,'CAD lifetime changed or instance is not empty');
    if(process.env.TFLEX_EXPECTED_BRIDGE_SHA256) check(connection.versions?.bridge_sha256?.toLowerCase()===process.env.TFLEX_EXPECTED_BRIDGE_SHA256.toLowerCase(),'Bridge hash mismatch');
    check(connection.drawing_annotations_version>=20 && connection.drawing_end_diameter_candidate,'Bridge drawing support unavailable');
    await run('create_document'); await run('activate_test_document'); check(context.document.active===true,'Owned document is not active');
    const block=await run('create_block',{name:'Учебная плита',x_mm:40,y_mm:40,z_mm:20,center_mm:[0,0,0]});
    const hole=await run('hole',{name:'Сквозное отверстие',target_ref:block.created_ref,diameter_mm:20,axis:'Z',mode:'through',expected:{body_count:1,size_mm:[40,40,20],volume_mm3:32000-Math.PI*100*20}});
    const faces=await call('tflex_list_faces',{target_ref:hole.created_ref,surface_type:'CylinderSurface',bounds:{min_mm:[-10,-10,-10],max_mm:[10,10,10],tolerance_mm:0.001}});
    check(faces.matched_count===1,'Bore wall is not unique');
    const edges=await call('tflex_list_edges',{target_ref:hole.created_ref,bounds:{min_mm:[20,20,-10],max_mm:[20,20,10],tolerance_mm:0.001}});
    check(edges.matched_count===1 && edges.edges?.length===1 && edges.edges[0].ref,'Corner edge is not unique');
    await run('fillet_edges',{edge_refs:[edges.edges[0].ref],radius_mm:2}); statuses.model={status:'created',bore_wall_count:faces.matched_count,edge:edges.edges[0]};
    const created=await run('create_flange_drawing',{section_kind:'simple',view_scale:1,end_position_mm:[300,180],section_position_mm:[100,180],frame_template_path:frame,frame_fields:{designation:'УЧ.004',title:'Плита учебная',scale:'1:1',format:'A3',sheet_number:1,sheet_count:1,suppress_auto_mass:true},end_leader:{diameter_mm:20,center_x_mm:0,center_y_mm:0,text:'Отверстие',angle_deg:35,offset_x_mm:34,offset_y_mm:30}});
    let d=drawing(created.drawing_evidence); statuses.drawing={status:'created'};
    check(contours(d.end,'Circle',0,0,20,20).length===1,'Bore projected circle is not unique');
    const leaders=d.evidence.leaders ?? []; statuses.leader={status:leaders.length===1 && leaders[0].linked_outline_count===1 && leaders[0].page===d.end.source_page?'checked':'unverified',evidence:leaders};
    let r=await run('add_end_diameter_dimension',{end_diameter:{diameter_mm:20,center_x_mm:0,center_y_mm:0,angle_deg:160,offset_mm:30}}); statuses.diameter={status:'checked',evidence:dimension(r,'CircularDimension',20,1,'Diametral')}; d=drawing(r.drawing_evidence);
    if(contours(d.section,'Line',0,20,20,0).length===1) { r=await run('add_section_linear_dimension',{section_linear:{mid_x_mm:0,mid_y_mm:20,length_mm:20,offset_mm:-10}}); statuses.section_linear={status:'checked',evidence:dimension(r,'LinearDimension',20,1)}; d=drawing(r.drawing_evidence); } else statuses.section_linear={status:'unknown_contour'};
    if(contours(d.end,'Line',0,20,40,0).length===1) { r=await run('add_end_linear_dimension',{end_linear:{mid_x_mm:0,mid_y_mm:20,length_mm:40,offset_mm:-40}}); statuses.end_linear={status:'checked',evidence:dimension(r,'LinearDimension',40,1)}; d=drawing(r.drawing_evidence); } else statuses.end_linear={status:'unknown_contour'};
    if(contours(d.section,'Line',0,-20,20,0).length===1 && contours(d.section,'Line',0,20,20,0).length===1) { r=await run('add_section_between_dimension',{section_between:{first:{mid_x_mm:0,mid_y_mm:-20,length_mm:20,end:false},second:{mid_x_mm:0,mid_y_mm:20,length_mm:20,end:false},expected_mm:40,offset_mm:18}}); statuses.between={status:'checked',evidence:dimension(r,'LinearDimension',40,2)}; d=drawing(r.drawing_evidence); } else statuses.between={status:'unknown_contour'};
    const arcs=(d.end.contours ?? []).filter(c=>!c.service && c.arc_in_projection_page_mm && near(c.arc_in_projection_page_mm.radius,2));
    if(arcs.length===1) { const a=arcs[0].arc_in_projection_page_mm; check(a.view_scale===1 && [a.center,a.start,a.end].every(v=>v?.length===2 && v.every(Number.isFinite)),'Arc data incomplete'); r=await run('add_end_radial_dimension',{end_radial:{center_x_mm:a.center[0],center_y_mm:a.center[1],radius_mm:a.radius,start_x_mm:a.start[0],start_y_mm:a.start[1],end_x_mm:a.end[0],end_y_mm:a.end[1],angle_deg:295,offset_mm:10}}); statuses.radius={status:'checked',contour:arcs[0],evidence:dimension(r,'CircularDimension',2,1,'Radial')}; } else statuses.radius={status:'unknown_contour',matches:arcs.length};
    statuses.angular={status:'not_attempted',reason:'Direction and sector of section lines not established by contour bounds'};
    if(connection.roughness_absolute_candidate && connection.technical_annotations_inspection_candidate) {
      const before=await call('tflex_inspect_technical_annotations',{page_name:sheet}); pinned(before); check(before.roughness?.length===0,'Unexpected existing roughness');
      r=await run('add_roughness_absolute',{page_name:sheet,x_mm:200,y_mm:250,ra:'3.2',source:'Owned educational fixture: mixed drawing',test_mode:true});
      const after=await call('tflex_inspect_technical_annotations',{page_name:sheet}); pinned(after);
      const symbol=after.roughness?.[0]; check(r.roughness_evidence?.verified===true && after.roughness.length===1 && symbol?.object_id===r.roughness_evidence.object_id && symbol.height?.parameter_type==='RaNom','Roughness candidate readback mismatch');
      statuses.roughness={status:'candidate_checked',evidence:r.roughness_evidence,readback:symbol,position_and_source_approval:'unverified'};
    } else statuses.roughness={status:'unsupported'};
    const pdf=await exportPdf('mixed.pdf'), file=path.join(directory,'mixed.grb'); await run('save_document',{path:file}); const saved=await artifact(file); await run('close_test_document');
    await run('open_document',{path:file}); await run('activate_test_document'); check(context.document.active===true,'Reopened owned document is not active');
    const reopened=await run('regenerate_flange_drawing'); drawing(reopened.drawing_evidence); const reopenedPdf=await exportPdf('reopened.pdf');
    const copy=path.join(directory,'mixed-reopened.grb'); await run('save_document',{path:copy}); const reopenedCopy=await artifact(copy); await run('close_test_document');
    check((await artifact(file)).sha256===saved.sha256,'Saved GRB changed during reopening'); statuses.persistence={status:'reopened',saved,reopenedCopy,reopenedPdf};
    const summary={status:'completed',runId,instance_id:instance,journalPath,statuses,pdf,visual_review:'pending'}; await record({phase:'finished',...summary}); await writeFile(path.join(directory,'summary.json'),JSON.stringify(summary,null,2)); console.log(JSON.stringify(summary,null,2));
  } catch(error) { const summary={status:'stopped',error:error.message,instance_id:instance,pending_request:pending ?? null,pinned_document:context?.document,statuses,journalPath}; await record({phase:'stopped',...summary}); await writeFile(path.join(directory,'summary.json'),JSON.stringify(summary,null,2)); throw new Error(`${error.message}; journal: ${journalPath}`); }
  finally { try { if(instance && !pending) await call('tflex_disconnect'); } finally { client.close(); await journal.close(); } }
}
main(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1;});
