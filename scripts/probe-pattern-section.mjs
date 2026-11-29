import {createHash, randomUUID} from 'node:crypto';
import {mkdir, open, readFile, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {McpClient, payload} from '../tests/mcp-client.mjs';

const usage = 'Usage: node scripts/probe-pattern-section.mjs <dedicated-empty-cad-pid> <output-directory> <A3-frame.grb> [--resume-empty-document <document-uuid>]';
const sheet = 'ПС 28.00.009 — Торцевой вид и разрез';
const server = fileURLToPath(new URL('../mcp/engineer-server.mjs', import.meta.url));
const near = (a,b,t=0.001) => Number.isFinite(a) && Math.abs(a-b)<=t;
function check(ok, message) { if (!ok) throw new Error(message); }
async function artifact(file) { const data=await readFile(file); check(data.length>0, `Empty ${file}`); return {file, bytes:data.length, sha256:createHash('sha256').update(data).digest('hex')}; }

async function main(args) {
  if (args.length===1 && args[0]==='--help') { console.log(usage); return; }
  const [pidText, output, frameArg, option, resumeId]=args, pid=Number(pidText);
  check((args.length===3 || (args.length===5 && option==='--resume-empty-document' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(resumeId))) && Number.isSafeInteger(pid) && pid>0 && output && frameArg, usage);
  check(process.env.TFLEX_EXPECTED_INSTANCE_ID && /^[0-9a-f]{64}$/i.test(process.env.TFLEX_EXPECTED_BRIDGE_SHA256??''),'Set TFLEX_EXPECTED_INSTANCE_ID and TFLEX_EXPECTED_BRIDGE_SHA256 before the run');
  const frame=path.resolve(frameArg);
  check(path.extname(frame).toLowerCase()==='.grb' && (await stat(frame)).isFile(), 'Expected an installed A3 GRB frame');
  const runId=randomUUID(), directory=path.resolve(output,`pattern-section-${runId}`);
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
    const key=({create_block:'model',create_cylinder:'model',boolean:'model',chamfer_edges:'model',fillet_edges:'model',create_flange_drawing:'drawing',add_section_linear_dimension:'section_linear',add_end_linear_dimension:'end_linear',add_section_between_dimension:'between',add_end_radial_dimension:'radius',add_roughness_absolute:'roughness'})[id];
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
  function diameterEvidence(evidence, value) {
    const matches=(evidence.dimensions ?? []).filter(d=>d.native_type==='CircularDimension' &&
      d.circular_type==='Diametral' && near(d.value,value) && d.linked_outline_count===1);
    check(matches.length===1, 'Expected one linked diameter '+value);
    return matches[0];
  }
  try {
    await record({phase:'start',runId,pid,frame,statuses}); await client.initialize();
    const {instances}=await call('tflex_discover_instances'), target=instances?.find(i=>i.pid===pid && i.reachable);
    check(target?.instance_id && target.instance_id===process.env.TFLEX_EXPECTED_INSTANCE_ID,'Expected CAD lifetime unavailable');
    const connection=await call('tflex_connect',{process_id:pid}); instance=connection.instance_id;
    check(connection.pid===pid && instance===target.instance_id && Array.isArray(connection.documents),'CAD lifetime changed or document list unavailable');
    check(resumeId ? connection.documents.length===1 && connection.documents[0].document_id===resumeId : connection.documents.length===0,'Expected exactly the specified document, or an empty instance');
    check(connection.versions?.bridge_sha256?.toLowerCase()===process.env.TFLEX_EXPECTED_BRIDGE_SHA256.toLowerCase(),'Bridge hash mismatch');
    check(connection.drawing_annotations_version>=27 && connection.drawing_end_diameter_candidate,'Bridge drawing support unavailable');
    if(resumeId) {
      context=await call('tflex_bind_document',{document_id:resumeId});
      check(context.instance_id===instance && context.document?.document_id===resumeId && Array.isArray(context.operations) && context.operations.length===0 && Array.isArray(context.profiles) && context.profiles.length===0,'Resume document is not empty or pin changed');
      pinned(await call('tflex_get_context'));
      const measured=await call('tflex_measure'); check(measured.measurement?.body_count===0,'Resume document contains bodies or measurement is unavailable'); pinned(await call('tflex_get_context'));
    } else await run('create_document', connection.drawing_annotations_version>=28?{prototype:'stock_3d_part'}:{});
    await activateOwned();
    // Independent educational fixture; not a reconstruction of PS 28.00.009.
    const pt=(r,a)=>[r*Math.cos(a*Math.PI/180),r*Math.sin(a*Math.PI/180)];
    const groups=[{name:'outer',radius:50.8,diameter:8.5,angles:[30,90,150,210,270,330]},{name:'inner',radius:34.5,diameter:9,angles:[45,135,225,315]}];
    await record({phase:'fixture_specification',groups,designation:'educational experiment'});
    await run('create_cylinder',{name:'Учебный диск',diameter_mm:122,height_mm:20,center_mm:[0,0,0],axis:'Z',expected:{body_count:1,size_mm:[122,122,20],volume_mm3:Math.PI*61**2*20}});
    const ref=name=>{const m=(context.operations??[]).filter(o=>o.name===name);check(m.length===1 && m[0].ref,`Missing or ambiguous fresh operation ${name}`);return m[0].ref;};
    let previous='Учебный диск',removed=0;
    for(const group of groups) for(const [i,angle] of group.angles.entries()) {
      const [x,y]=pt(group.radius,angle), tool=`Резец ${group.name} ${i}`, result=`Отверстие ${group.name} ${i}`;
      await run('create_cylinder',{name:tool,diameter_mm:group.diameter,height_mm:22,center_mm:[x,y,0],axis:'Z'});
      removed+=Math.PI*(group.diameter/2)**2*20;
      await run('boolean',{name:result,target_ref:ref(previous),tool_ref:ref(tool),type:'Subtract',expected:{body_count:1,size_mm:[122,122,20],volume_mm3:Math.PI*61**2*20-removed,tolerance_mm3:0.1}}); previous=result;
    }
    const walls={};
    for(const group of groups) { walls[group.name]=[]; for(const angle of group.angles) {
      const [x,y]=pt(group.radius,angle),r=group.diameter/2;
      const found=await call('tflex_list_faces',{target_ref:ref(previous),surface_type:'CylinderSurface',bounds:{min_mm:[x-r,y-r,-10],max_mm:[x+r,y+r,10],tolerance_mm:0.001}});
      check(found.matched_count===1,`${group.name}: bore wall ${angle} is ambiguous or absent`); walls[group.name].push({angle,center_mm:[x,y],face:found.faces?.[0]});
    }}
    statuses.model={status:'checked',walls};
    // Preserve the measured model before entering the native 2D transaction.
    const fixtureFile = path.join(directory, 'pattern-fixture.grb');
    const fixtureSave = await run('save_test_document_copy', {path: fixtureFile});
    const fixture = await artifact(fixtureFile);
    const checkpoint = fixtureSave.saved_copy_evidence;
    check(checkpoint?.verified === true && checkpoint.working_file_unchanged === true && checkpoint.ownership_transferred === false &&
      checkpoint.path.toLowerCase() === fixtureFile.toLowerCase() && checkpoint.sha256.toLowerCase() === fixture.sha256 && checkpoint.bytes === fixture.bytes,
    'Saved native copy could not be verified');
    statuses.model.fixture = fixture;
    await record({phase: 'fixture_checkpoint', document_id: context.document.document_id, revision: context.document.revision, fixture});
    const viewScale = 0.5;
    const created=await run('create_flange_drawing',{section_kind:'aligned',view_scale:viewScale,end_position_mm:[305,160],section_position_mm:[130,160],frame_template_path:frame,frame_fields:{designation:'УЧ.C',title:'Учебный фланец',scale:'1:2',format:'A3',sheet_number:1,sheet_count:1,suppress_auto_mass:true}});
    const view=await call('tflex_open_drawing_view',{page_name:sheet}); pinned(view.context); check(view.page_name===sheet && view.context.document.active===true,'Drawing sheet is not active'); pinned(await call('tflex_get_context'));
    function inspect(evidence,phase) {
      const d=drawing(evidence),centers={};
      for(const g of groups) {
        const circles=(d.end.contours ?? []).filter(c=>!c.service).map(c=>c.circle_in_projection_page_mm)
          .filter(circle=>circle?.center_mm?.length===2 && circle.center_mm.every(Number.isFinite) && near(circle.diameter_mm,g.diameter*viewScale));
        centers[g.name]=circles.map(circle=>circle.center_mm.map(v=>v/viewScale)).filter(([x,y])=>near(Math.hypot(x,y),g.radius,0.01));
        check(centers[g.name].length===g.angles.length && centers[g.name].every(([x,y])=>near(Math.hypot(x,y),g.radius,0.01)),`${phase}: ${g.name} count or pitch radius mismatch`);
      }
      return {centers,section:d.section,endPage:d.end.source_page};
    }
    async function trace(inspection) {const response=await request('tflex_check_flange_section_trace',{center_mm:[0,0],trace_mm:[[0,65],[0,0],[-65/Math.sqrt(2),-65/Math.sqrt(2)]],outer_centers_mm:inspection.centers.outer,inner_centers_mm:inspection.centers.inner,expected_patterns:{outer:{angles_deg:groups[0].angles,reference:'Independent educational fixture'},inner:{angles_deg:groups[1].angles,reference:'Independent educational fixture'}}}); check(!response.isError && response.result?.trace_candidate==='candidate_match','Measured centers or trace do not match the educational fixture'); return response.result;}
    const before=inspect(created.drawing_evidence,'created'), traceBefore=await trace(before);
    statuses.drawing={status:'candidate_checked',trace:traceBefore,actual_planes_arrows_hatch_and_hole_voids:'unverified'};
    const leaderTargets = [
      {group:'outer', nominal:[0,50.8], diameter_mm:8.5, text:'Наружная группа', arrow_type:3, angle_deg:35, offset_x_mm:23, offset_y_mm:20},
      {group:'inner', nominal:[-34.5/Math.sqrt(2),-34.5/Math.sqrt(2)], diameter_mm:9, text:'Внутренняя группа', arrow_type:3, angle_deg:215, offset_x_mm:-21, offset_y_mm:-15}
    ];
    statuses.leader={status:'in_progress',targets:[]};
    statuses.diameter={status:'in_progress',items:[]};
    for (const {group,nominal,...style} of leaderTargets) {
      const candidates = before.centers[group].filter(p=>p.every((v,i)=>near(v,nominal[i],0.002)));
      check(candidates.length===1, 'Projected leader target must match exactly one measured center for '+group);
      const [center_x_mm,center_y_mm]=candidates[0];
      const added=await run('add_end_leader',{end_leader:{...style,center_x_mm,center_y_mm}});
      const proof=added.end_leader_evidence, expectedCenter=[center_x_mm*viewScale,center_y_mm*viewScale];
      check(proof?.verified===true && typeof proof.object_id==='string' && proof.source_page===before.endPage &&
        proof.circle?.center_mm?.length===2 && proof.circle.center_mm.every((v,i)=>near(v,expectedCenter[i])) &&
        near(proof.circle.diameter_mm,style.diameter_mm*viewScale), 'Native leader target mismatch for '+group);
      statuses.leader.targets.push({group,object_id:proof.object_id,text:style.text,center_mm:expectedCenter,diameter_mm:style.diameter_mm*viewScale});
      const sized=await run('add_end_diameter_dimension',{end_diameter:{diameter_mm:style.diameter_mm,center_x_mm,center_y_mm,angle_deg:group==='outer'?150:300,offset_mm:17}});
      statuses.diameter.items.push({value:style.diameter_mm,evidence:diameterEvidence(sized.drawing_evidence,style.diameter_mm)});
    }
    statuses.leader.status='two_checked';
    statuses.diameter.status='two_checked';
    await record({phase:'before_reopen',inspection:before,trace:traceBefore,leaders:statuses.leader.targets});
    const pdf=await exportPdf('pattern-section.pdf'), file=path.join(directory,'pattern-section.grb'); await run('save_document',{path:file}); const saved=await artifact(file); await run('close_test_document');
    check((await call('tflex_list_documents')).documents?.length === 0, 'Owned CAD is no longer empty before reopening');
    await run('open_document',{path:file}); await activateOwned();
    const reopenedView=await call('tflex_open_drawing_view',{page_name:sheet}); pinned(reopenedView.context); check(reopenedView.page_name===sheet && reopenedView.context.document.active===true,'Reopened drawing sheet is not active'); pinned(await call('tflex_get_context'));
    const reopened=await run('regenerate_flange_drawing'), after=inspect(reopened.drawing_evidence,'reopened'), traceAfter=await trace(after);
    const reopenedLeaders = statuses.leader.targets.map(target=>{
      const matches = (reopened.drawing_evidence.leaders ?? []).filter(note=>note.object_id===target.object_id);
      check(matches.length===1, 'Reopened leader identity mismatch for '+target.group);
      const note=matches[0], circle=note.linked_end_circles?.[0];
      check(note.text===target.text && note.page===after.endPage && note.linked_outline_count===1 &&
        note.linked_end_circles.length===1 && circle?.center_mm?.length===2 &&
        circle.center_mm.every((v,i)=>near(v,target.center_mm[i])) && near(circle.diameter_mm,target.diameter_mm),
      'Reopened leader target mismatch for '+target.group);
      return note;
    });
    await record({phase:'after_reopen',inspection:after,trace:traceAfter,leaders:reopenedLeaders});
    statuses.drawing.reopened_trace=traceAfter; statuses.leader.reopened=reopenedLeaders;
    for(const item of statuses.diameter.items) item.reopened=diameterEvidence(reopened.drawing_evidence,item.value);
    const reopenedPdf=await exportPdf('reopened.pdf');
    const copy=path.join(directory,'pattern-section-reopened.grb'); await run('save_document',{path:copy}); const reopenedCopy=await artifact(copy); await run('close_test_document');
    check((await artifact(file)).sha256===saved.sha256,'Saved GRB changed during reopening'); statuses.persistence={status:'reopened',saved,reopenedCopy,reopenedPdf};
    check((await artifact(fixtureFile)).sha256 === fixture.sha256, 'Saved 3D fixture changed');
    check((await call('tflex_list_documents')).documents?.length === 0, 'Owned CAD is no longer empty after close');
    const summary={status:'diagnostic_run_completed',batch_acceptance:'incomplete',runId,instance_id:instance,journalPath,statuses,pdf,visual_review:'pending: inspect both PDFs, arrows, hatch and hole voids; not an exact reconstruction'}; await record({phase:'finished',...summary}); await writeFile(path.join(directory,'summary.json'),JSON.stringify(summary,null,2)); console.log(JSON.stringify(summary,null,2));
  } catch(error) { const summary={status:'stopped',error:error.message,instance_id:instance,pending_request:pending ?? null,pinned_document:context?.document,statuses,journalPath}; await record({phase:'stopped',...summary}); await writeFile(path.join(directory,'summary.json'),JSON.stringify(summary,null,2)); throw new Error(`${error.message}; journal: ${journalPath}`); }
  finally { try { if(instance && !pending) await call('tflex_disconnect'); } finally { client.close(); await journal.close(); } }
}
main(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1;});
