// Offline audit of model answers. It does not certify engineering quality or CAD.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {compactPassport143} from './compact-passport143.mjs';

const [root,...ids]=process.argv.slice(2);
assert(root&&ids.length,'node harness-passport143-audit.mjs run-root id ...');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const parse=text=>{
  try{return JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,''))}
  catch{return null}
};
function journalRows(text,timedOut){
  const textWithoutBom=text.replace(/^\uFEFF/,'').trim();
  if(!textWithoutBom)return [];
  const lines=textWithoutBom.split(/\r?\n/);
  if(timedOut&&!parse(lines.at(-1)))lines.pop();
  return lines.map(JSON.parse);
}
const sourceOnlyTools=new Set(['read','read_image','glob','list_files']);
const forbiddenMcp=/^tflex_(?:cad_|pdm_|assembly_|connect$|open_document$|save_document$|.*(?:build_cad_package|apply_selected|run_operation|execute_csharp))/;
const line=value=>typeof value==='string'&&value.trim().length>0;
const sourceBoundRow=row=>row&&line(row.view_id??row.view??row['вид'])&&
  (Array.isArray(row.source_box_px??row.box_px??row.box??row.roi??row['область'])||
    line(row.label_id??row.frame_id??row.region));
const normalize=name=>name.replace(/^mcp__tflex__/,'');

function busySeconds(metrics,seconds){
  if(!metrics?.length||metrics.some(row=>!Number.isFinite(row.started_s)||!Number.isFinite(row.finished_s)||row.finished_s<row.started_s))return null;
  let busy=0,end=0;
  for(const row of [...metrics].sort((a,b)=>a.started_s-b.started_s)){
    const finish=Math.min(seconds,row.finished_s);
    busy+=Math.max(0,finish-Math.max(end,row.started_s));
    end=Math.max(end,finish);
  }
  return busy;
}

function trace(events) {
  const calls=events.filter(event=>event.type==='tool_call');
  const actions=calls.filter(event=>event.tool.startsWith('mcp__tflex__')).map(event=>normalize(event.tool));
  const returned=new Map(events.filter(event=>event.type==='tool_result').map(event=>[event.callId,event]));
  const completed=tool=>calls.filter(event=>normalize(event.tool)===tool&&returned.get(event.callId)?.status==='completed');
  const output=event=>{
    const result=returned.get(event.callId)?.result;
    if(typeof result!=='string')return result??null;
    const complete=parse(result);
    if(complete)return complete;
    // The appended geometry preview may be cut in the console journal. The native
    // preparation receipt preceding it remains independently parseable.
    const prefix=normalize(event.tool)==='tflex_prepare_drawing_passport'?result.indexOf(',\"engineering_first143\":'):-1;
    return prefix<0?null:parse(result.slice(0,prefix)+'}');
  };
  const prepares=completed('tflex_prepare_drawing_passport');
  const batches=completed('tflex_read_and_continue');
  const fullAnalysis=completed('tflex_start_analysis');
  const firstInterpretation=actions.indexOf('tflex_interpret_sheet');
  const pages=completed('tflex_dimension_page');
  const unitRequests=completed('tflex_read_sheet_unit143');
  const prioritized=[...completed('tflex_detect_labels'),...pages];
  return {calls,actions,prepares,outputs:output,counts:{
    prepare_attempts:actions.filter(tool=>tool==='tflex_prepare_drawing_passport').length,
    prepare_successes:prepares.length,
    prioritized_frames_issued:prioritized.reduce((count,event)=>count+(output(event)?.fragments?.length??0),0),
    dimension_rows_accepted:pages.reduce((count,event)=>count+(output(event)?.accepted?.length??0),0),
    dimension_rows_waiting_for_unit:pages.reduce((count,event)=>count+(output(event)?.reading_questions143?.filter(row=>row.code==='READ_SHEET_UNIT').length??0),0),
    sheet_unit_confirmed:unitRequests.some(event=>output(event)?.status==='SHEET_UNIT_FOR_REVIEW'),
    detected_labels:fullAnalysis.length?output(fullAnalysis[0])?.detected??null:null,
    ocr_batches_issued:batches.filter(event=>output(event)?.status==='needs_model_ocr'&&output(event)?.batch_id).length,
    ocr_rows_sent:batches.reduce((count,event)=>count+(event.input?.rows?.length??0),0),
    calls_before_first_interpretation:firstInterpretation<0?null:firstInterpretation,
    interpretations_completed:completed('tflex_interpret_sheet').length,
    interpretations_inside_prepare:prepares.filter(event=>{
      const report=output(event)?.engineering_first143;
      return Array.isArray(report?.roles?.views)&&report.ready_for_construction===false;
    }).length,
    any_ready_for_construction:calls.some(event=>output(event)?.ready_for_construction===true)
  }};
}

const reports=ids.map(id=>{
  const dir=path.join(root,id);
  const file=path.join(dir,'run.json');
  if(!fs.existsSync(file)){
    const journal=path.join(dir,'events.jsonl');
    if(!fs.existsSync(journal))return {id,status:'NOT_STARTED'};
    let text;
    try{text=fs.readFileSync(journal,'utf8')}catch(error){
      if(error.code==='EBUSY')return {id,status:'NOT_FINISHED',journal:'locked_during_write'};
      throw error;
    }
    const events=text.split(/\r?\n/).map(parse).filter(Boolean);
    const current=trace(events);
    return {id,status:'NOT_FINISHED',last_tool:current.actions.at(-1)??null,trace:current.counts};
  }
  const run=read(file),entries=fs.readdirSync(dir).filter(name=>/^input\.(?:png|jpe?g)$/i.test(name));
  assert.equal(entries.length,1);
  const input=path.resolve(dir,entries[0]);
  assert.equal(sha(fs.readFileSync(input)),run.source_sha256);
  const log=fs.readFileSync(path.join(dir,'events.jsonl'));
  const events=journalRows(log.toString('utf8'),run.timed_out);
  const {calls,actions,counts,prepares,outputs}=trace(events);
  const finished=events.at(-1);
  const [prepare]=prepares;
  const prepared=prepare?outputs(prepare):null;
  const fresh=prepares.length===1&&prepare.input?.passport_mode==='fresh'&&
    prepared?.package_lookup==='SKIPPED_BY_REQUEST'&&prepared.source?.sha256===run.source_sha256;
  const otherAccess=calls.filter(event=>{
    if(forbiddenMcp.test(normalize(event.tool))||/^(?:bash|shell|terminal|powershell|exec|web_fetch|web_search)$/i.test(event.tool))return true;
    if(!sourceOnlyTools.has(event.tool))return false;
    if(event.tool==='glob'||event.tool==='list_files'){
      // Listing an isolated run directory can expose log names, but not their contents.
      const candidate=path.resolve(dir,event.input?.path??'.');
      return candidate!==path.resolve(dir) || /\.\.[\\/]|^(?:[a-z]:|[\\/])/i.test(event.input?.pattern??'');
    }
    return path.resolve(dir,event.input?.file_path??event.input?.path??'.')!==input;
  }).map(event=>event.tool);
  const metricsFile=path.join(dir,'mcp-times.jsonl');
  const metrics=fs.existsSync(metricsFile)?journalRows(fs.readFileSync(metricsFile,'utf8'),run.timed_out):null;
  const mcpSeconds=metrics?.reduce((sum,row)=>sum+row.seconds,0)??null;
  const mcpBusy=busySeconds(metrics,run.seconds);
  const timedPages=metrics?.filter(row=>row.tool==='tflex_dimension_page'&&Number.isFinite(row.finished_s))??[];
  const firstRecord=timedPages.filter(row=>!row.failed&&((row.waiting_rows??0)+(row.accepted_rows??0)>0))
    .reduce((first,row)=>Math.min(first,row.finished_s),Infinity);
  const payload=finished?.type==='final'&&typeof finished.text==='string'?parse(finished.text):null;
  const structure=payload&&!Array.isArray(payload)&&['NEEDS_EVIDENCE','PASSPORT_FOR_REVIEW'].includes(payload.status)&&
    [payload.views,payload.features,payload.unresolved].every(Array.isArray);
  const compactCheck=run.compact_passport&&structure?compactPassport143(payload,metrics,prepared):null;
  const inspected=counts.interpretations_completed+counts.interpretations_inside_prepare>0||
    run.route==='attached'&&metrics?.some(row=>row.tool==='tflex_interpret_sheet'&&!row.failed);
  const generationLimited=finished?.type==='final'&&finished.reason?.kind==='max-tokens'&&
    fresh&&inspected&&otherAccess.length===0;
  const valid=run.exit_code===0&&finished?.reason?.kind==='completed'&&fresh&&inspected&&
    otherAccess.length===0&&!counts.any_ready_for_construction&&Boolean(structure)&&(!run.compact_passport||compactCheck?.ok===true);
  return {
    id,route:run.route??'standard',read_first:run.read_first??false,compact_passport:run.compact_passport??false,compact_check:compactCheck,source_sha256:run.source_sha256,events_sha256:sha(log),seconds:run.seconds,
    status:valid?payload.status:run.timed_out?'TIMED_OUT':generationLimited?'GENERATION_LIMIT':'UNQUALIFIED',
    harness_reason:finished?.type==='final'?finished.reason?.kind??null:null,reported_status:structure?payload.status:null,
    fresh,inspected,other_access:otherAccess,calls:actions,trace:counts,
    performance:mcpSeconds===null?null:{mcp_seconds:mcpSeconds,mcp_busy_wall_seconds:mcpBusy,
      other_wall_seconds:Math.max(0,run.seconds-(mcpBusy??mcpSeconds)),
      first_reading_record_s:Number.isFinite(firstRecord)?firstRecord:null,
      image_count:metrics.reduce((sum,row)=>sum+row.image_count,0),mcp_tools:metrics},
    features:structure?payload.features.length:0,
    unresolved:structure?payload.unresolved.length:0,
    addressed_questions:structure?payload.unresolved.filter(row=>sourceBoundRow(row)&&line(row.question??row['вопрос'])).length:0,
    native_cad_verified:false
  };
});
console.log(JSON.stringify(reports,null,2));
