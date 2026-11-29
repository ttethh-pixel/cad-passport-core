import {createHash, randomUUID} from 'node:crypto';
import {mkdir, open, readFile, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {McpClient, payload} from '../tests/mcp-client.mjs';

const usage = 'Usage: node scripts/probe-stepped-drawing.mjs <dedicated-empty-cad-pid> <output-directory> <A3-frame.grb> [--resume-empty-document <document-uuid>] [--no-model-copy]';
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
function sameCircle(actual, expected) {
  return Array.isArray(actual?.center_mm) && actual.center_mm.length===2 &&
    actual.center_mm.every((value,i)=>near(value,expected.center_mm[i])) && near(actual.diameter_mm,expected.diameter_mm);
}
function leaderEvidence(evidence,id,text,page,circle) {
  if(!id) return null;
  const matches=(evidence?.leaders??[]).filter(note=>note.object_id===id && note.text===text && note.page===page &&
    note.linked_outline_count===1 && Array.isArray(note.linked_end_circles) && note.linked_end_circles.length===1 &&
    sameCircle(note.linked_end_circles[0],circle));
  return matches.length===1?matches[0]:null;
}

async function main(args) {
  if (args.length===1 && args[0]==='--help') { console.log(usage); return; }
  const [pidText, output, frameArg, ...options]=args, pid=Number(pidText);
  let resumeId, modelCopy = true;
  while(options.length){
    const option=options.shift();
    if(option==='--no-model-copy' && modelCopy) modelCopy=false;
    else if(option==='--resume-empty-document' && !resumeId) {
      resumeId=options.shift();
      check(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(resumeId ?? ''),usage);
    } else throw Error(usage);
  }
  check(Number.isSafeInteger(pid) && pid>0 && output && frameArg,usage);
  check(process.env.TFLEX_EXPECTED_INSTANCE_ID && /^[0-9a-f]{64}$/i.test(process.env.TFLEX_EXPECTED_BRIDGE_SHA256 ?? ''),'Set TFLEX_EXPECTED_INSTANCE_ID and TFLEX_EXPECTED_BRIDGE_SHA256 before running');
  const frame=path.resolve(frameArg);
  check(path.extname(frame).toLowerCase()==='.grb' && (await stat(frame)).isFile(), 'Expected an installed A3 GRB frame');
  const runId=randomUUID(), directory=path.resolve(output,`stepped-drawing-${runId}`);
  await mkdir(directory,{recursive:true});
  const journalPath=path.join(directory,'journal.jsonl'), journal=await open(journalPath,'ax');
  const client=new McpClient(server,{env:{TFLEX_RESEARCH_MODE:'1'}});
  let instance, context, pending;
  const statuses=Object.fromEntries(['model','drawing','diameter','counterbore','outer','depth','remaining','length','leader','hatch','persistence','resize'].map(k=>[k,{status:'not_attempted'}]));
  async function record(entry) { await journal.appendFile(`${JSON.stringify({at:new Date().toISOString(),...entry})}\n`); await journal.sync(); }
  async function request(name,args={}) {
    const response=await client.request('tools/call',{name,arguments:args}), result=payload(response);
    await record({tool:name,args,result:name==='tflex_connect' && result ? {...result,session_id:undefined}:result,is_error:Boolean(response.isError)});
    return {result,isError:Boolean(response.isError)};
  }
  async function call(name,args={}) { const r=await request(name,args); check(!r.isError && r.result?.status==='succeeded', `${name}: ${r.result?.error_code ?? r.result?.error?.message ?? r.result?.status ?? 'no result'}`); return r.result; }
  async function run(id,args={}) {
    const key=({create_block:'model',create_cylinder:'model',boolean:'model',chamfer_edges:'model',fillet_edges:'model',create_flange_drawing:'drawing',add_end_linear_dimension:'end_linear',add_section_between_dimension:'between',add_end_radial_dimension:'radius',add_roughness_absolute:'roughness'})[id];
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
    check(connection.drawing_annotations_version>=(modelCopy?27:26) && connection.drawing_end_diameter_candidate,'Bridge drawing support requires annotations version 26 or newer');
    if(resumeId) {
      context=await call('tflex_bind_document',{document_id:resumeId});
      check(context.instance_id===instance && context.document?.document_id===resumeId && Array.isArray(context.operations) && context.operations.length===0 && Array.isArray(context.profiles) && context.profiles.length===0,'Resume document is not empty or pin changed');
      pinned(await call('tflex_get_context'));
      const measured=await call('tflex_measure'); check(measured.measurement?.body_count===0,'Resume document contains bodies or measurement is unavailable'); pinned(await call('tflex_get_context'));
    } else await run('create_document', connection.drawing_annotations_version>=28?{prototype:'stock_3d_part'}:{});
    await activateOwned();
    // Documented Cylinder, hole and BooleanOperation route from live-build-routes.mjs.
    const base=await run('create_cylinder',{name:'Заготовка Ø40',diameter_mm:40,height_mm:20,center_mm:[0,0,10],axis:'Z'});
    await run('hole',{name:'Проход Ø10',target_ref:base.created_ref,diameter_mm:10,axis:'Z',mode:'through'});
    const ref=name=>{const matches=(context.operations??[]).filter(o=>o.name===name);check(matches.length===1 && matches[0].ref,`Missing fresh operation ${name}`);return matches[0].ref;};
    await run('create_cylinder',{name:'Резец ступени Ø20',diameter_mm:20,height_mm:7,center_mm:[0,0,17.5],axis:'Z'});
    const final=await run('boolean',{name:'Ступенчатое отверстие',target_ref:ref('Проход Ø10'),tool_ref:ref('Резец ступени Ø20'),type:'Subtract',expected:{body_count:1,size_mm:[40,40,20],volume_mm3:7050*Math.PI}});
    async function verifyModel(target) {
      pinned(await call('tflex_get_context'));
      const m=await call('tflex_measure',{target_ref:target});
      const model=await call('tflex_measure');
      check(m.measurement?.valid===true && model.measurement?.body_count===1 && near(m.measurement.volume_mm3,7050*Math.PI,0.1) && [-20,-20,0].every((v,i)=>near(m.measurement.min_mm?.[i],v)) && [20,20,20].every((v,i)=>near(m.measurement.max_mm?.[i],v)),'Stepped body measurement mismatch');
      const faces=[];
      for(const [surface_type,min_mm,max_mm] of [['CylinderSurface',[-5,-5,0],[5,5,14]],['CylinderSurface',[-10,-10,14],[10,10,20]],['PlaneSurface',[-10,-10,14],[10,10,14]]]) {
        const f=await call('tflex_list_faces',{target_ref:target,surface_type,bounds:{min_mm,max_mm,tolerance_mm:0.002}});
        check(f.matched_count===1,`Missing or ambiguous ${surface_type}: ${JSON.stringify(min_mm)}`); faces.push(f);
      }
      pinned(await call('tflex_get_context')); return {measurement:m.measurement,faces};
    }
    statuses.model={status:'checked',initial:await verifyModel(final.created_ref)};
    // Preserve a model copy without changing the working document.
    let fixture;
    if (modelCopy) {
      const fixtureFile = path.join(directory, 'stepped-fixture.grb');
      const fixtureSave = await run('save_test_document_copy', {path: fixtureFile});
      fixture = await artifact(fixtureFile);
      const checkpoint = fixtureSave.saved_copy_evidence;
      check(checkpoint?.verified === true && checkpoint.working_file_unchanged === true && checkpoint.ownership_transferred === false &&
        checkpoint.path.toLowerCase() === fixtureFile.toLowerCase() && checkpoint.sha256.toLowerCase() === fixture.sha256 && checkpoint.bytes === fixture.bytes,
      'Saved native copy could not be verified');
      statuses.model.fixture = fixture;
      await record({phase: 'fixture_checkpoint', document_id: context.document.document_id, revision: context.document.revision, fixture});
    } else await record({phase:'fixture_checkpoint_skipped',reason:'Installed annotation version 26 has no SaveCopy candidate'});
    statuses.resize={status:'blocked',reason:'test_resize_through_bore requires a single Boolean on eligible stock; nested Boolean is excluded. No supported safe edit route established; associative rebuild unverified.'};
    const endView=connection.drawing_annotations_version>=28?{end_view:'top'}:{};
    const created=await run('create_flange_drawing',{section_kind:'simple',...endView,view_scale:1,end_position_mm:[300,180],section_position_mm:[100,180],frame_template_path:frame,frame_fields:{designation:'УЧ.006',title:'Ступенчатое отверстие',scale:'1:1',format:'A3',sheet_number:1,sheet_count:1,suppress_auto_mass:true},section_label:{text:'А–А',x_mm:-5,y_mm:76}});
    const view=await call('tflex_open_drawing_view',{page_name:sheet}); pinned(view.context); check(view.page_name===sheet && view.context.document.active===true,'Drawing sheet is not active'); pinned(await call('tflex_get_context'));
    let d=drawing(created.drawing_evidence); statuses.drawing={status:'created'};
    statuses.hatch={status:'requires_independent_geometric_and_pdf_review',area_geometry_candidate:d.section.area_geometry_candidate,areas:d.section.areas};
    // At scale 1 the selector uses circle geometry on the projection page.
    const circleMatches=(view,diameter)=>(view?.contours??[]).filter(c=>!c.service && c.geometry_type==='Circle' && sameCircle(c.circle_in_projection_page_mm,{center_mm:[0,0],diameter_mm:diameter}));
    const leaderSpecs=[[10,'Отверстие Ø10',315,-72,26],[20,'Ступень Ø20',50,43,18]];
    statuses.leader={status:'in_progress',targets:{}};
    for(const [diameter,text,angle_deg,offset_x_mm,offset_y_mm] of leaderSpecs) {
      const matches=circleMatches(d.end,diameter), key=String(diameter);
      if(matches.length!==1) {
        statuses.leader.targets[key]={status:'unverified',reason:'Projected circle absent or ambiguous',matches:matches.length};
        continue;
      }
      const circle=matches[0].circle_in_projection_page_mm;
      const r=await run('add_end_leader',{end_leader:{diameter_mm:circle.diameter_mm,center_x_mm:circle.center_mm[0],center_y_mm:circle.center_mm[1],text,angle_deg,offset_x_mm,offset_y_mm,arrow_type:3}});
      const evidence=r.end_leader_evidence, observed=leaderEvidence(r.drawing_evidence,evidence?.object_id,text,d.end.source_page,circle);
      statuses.leader.targets[key]={status:evidence?.verified===true && evidence.source_page===d.end.source_page && sameCircle(evidence.circle,circle) && observed?'checked':'unverified',circle,evidence,observed};
      d=drawing(r.drawing_evidence);
    }
    statuses.leader.status=Object.values(statuses.leader.targets).every(target=>target.status==='checked')?'checked':'unverified';
    for(const [key,diameter,angle,offset_mm] of [['diameter',10,210,30],['counterbore',20,320,32],['outer',40,120,40]]) {
      if(contours(d.end,'Circle',0,0,diameter,diameter).length!==1) { statuses[key]={status:'skipped',reason:'Projected circle absent or ambiguous'}; continue; }
      const r=await run('add_end_diameter_dimension',{end_diameter:{diameter_mm:diameter,center_x_mm:0,center_y_mm:0,angle_deg:angle,offset_mm}});
      statuses[key]={status:'checked',evidence:dimension(r,'CircularDimension',diameter,1,'Diametral')}; d=drawing(r.drawing_evidence);
    }
    // Independent Y/Z targets for depth 6, remaining 14, and overall length 20.
    for(const [key,length,targetX,targetY,offset_mm] of [['depth',6,7,10,-22],['remaining',14,-3,5,-41],['length',20,0,20,-42]]) {
      const lines=(d.section.contours ?? []).filter(c=>!c.service).map(c=>c.line_in_projection_page_mm)
        .filter(line=>line?.view_scale===1 && line.start?.length===2 && line.end?.length===2)
        .map(({start,end})=>({mid_x_mm:(start[0]+end[0])/2,mid_y_mm:(start[1]+end[1])/2,
          length_mm:Math.hypot(end[0]-start[0],end[1]-start[1]),horizontal:Math.abs(end[1]-start[1])<0.001}));
      const exact=(x,y,n)=>lines.filter(line=>Math.abs(line.mid_x_mm-x)<0.001&&Math.abs(line.mid_y_mm-y)<0.001&&Math.abs(line.length_mm-n)<0.001);
      const candidates=lines.filter(line=>line.horizontal&&Math.abs(Math.abs(line.mid_x_mm)-Math.abs(targetX))<0.001&&
        Math.abs(line.mid_y_mm-targetY)<0.001&&Math.abs(line.length_mm-length)<0.001);
      if(candidates.length!==1 || exact(candidates[0]?.mid_x_mm,candidates[0]?.mid_y_mm,length).length!==1) {
        statuses[key]={status:'skipped',reason:'Analytic section line absent or ambiguous',matches:candidates.length}; continue;
      }
      const {mid_x_mm,mid_y_mm,length_mm}=candidates[0];
      const selector={mid_x_mm,mid_y_mm,length_mm,offset_mm};
      const r=await run('add_section_linear_dimension',{section_linear:selector});
      statuses[key]={status:'checked',selector,evidence:dimension(r,'LinearDimension',length,1)}; d=drawing(r.drawing_evidence);
    }
    const pdf=await exportPdf('stepped.pdf'), file=path.join(directory,'stepped.grb'); await run('save_document',{path:file}); const saved=await artifact(file); await run('close_test_document');
    check((await call('tflex_list_documents')).documents?.length === 0, 'Owned CAD is no longer empty before reopening');
    await run('open_document',{path:file}); await activateOwned();
    const reopenedView=await call('tflex_open_drawing_view',{page_name:sheet}); pinned(reopenedView.context); check(reopenedView.page_name===sheet && reopenedView.context.document.active===true,'Reopened drawing sheet is not active'); pinned(await call('tflex_get_context'));
    const reopened=await run('regenerate_flange_drawing'); const reopenedDrawing=drawing(reopened.drawing_evidence);
    const reopenedTarget=(context.operations??[]).filter(o=>o.name==='Ступенчатое отверстие');
    check(reopenedTarget.length===1 && reopenedTarget[0].ref,'Reopened target not unique');
    statuses.model.reopened=await verifyModel(reopenedTarget[0].ref);
    for(const [key,type,value,links,kind] of [['diameter','CircularDimension',10,1,'Diametral'],['counterbore','CircularDimension',20,1,'Diametral'],['outer','CircularDimension',40,1,'Diametral'],['depth','LinearDimension',6,1],['remaining','LinearDimension',14,1],['length','LinearDimension',20,1]]) if(statuses[key]?.status==='checked') statuses[key].reopened_evidence=dimension(reopened,type,value,links,kind);

    for(const [diameter,text] of leaderSpecs) {
      const target=statuses.leader.targets[String(diameter)];
      if(target.status!=='checked') continue;
      target.reopened_evidence=leaderEvidence(reopened.drawing_evidence,target.evidence.object_id,text,target.evidence.source_page,target.circle);
      if(!target.reopened_evidence) { target.status='unverified'; target.reason='Leader identity or linked circle not confirmed after reopening'; }
    }
    statuses.leader.status=Object.values(statuses.leader.targets).every(target=>target.status==='checked')?'checked':'unverified';
    statuses.hatch.reopened={areas:reopenedDrawing.section.areas,area_geometry_candidate:reopenedDrawing.section.area_geometry_candidate};
    const reopenedPdf=await exportPdf('reopened.pdf');
    const copy=path.join(directory,'stepped-reopened.grb'); await run('save_document',{path:copy}); const reopenedCopy=await artifact(copy); await run('close_test_document');
    check((await artifact(file)).sha256===saved.sha256,'Saved GRB changed during reopening'); statuses.persistence={status:'reopened',saved,reopenedCopy,reopenedPdf};
    if(fixture) check((await artifact(fixture.file)).sha256 === fixture.sha256, 'Saved 3D fixture changed');
    check((await call('tflex_list_documents')).documents?.length === 0, 'Owned CAD is no longer empty after close');
    const summary={status:'diagnostic_run_completed',batch_acceptance:'incomplete',runId,instance_id:instance,journalPath,statuses,pdf,visual_review:'pending'}; await record({phase:'finished',...summary}); await writeFile(path.join(directory,'summary.json'),JSON.stringify(summary,null,2)); console.log(JSON.stringify(summary,null,2));
  } catch(error) { const summary={status:'stopped',error:error.message,instance_id:instance,pending_request:pending ?? null,pinned_document:context?.document,statuses,journalPath}; await record({phase:'stopped',...summary}); await writeFile(path.join(directory,'summary.json'),JSON.stringify(summary,null,2)); throw new Error(`${error.message}; journal: ${journalPath}`); }
  finally { try { if(instance && !pending) await call('tflex_disconnect'); } finally { client.close(); await journal.close(); } }
}
main(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1;});
