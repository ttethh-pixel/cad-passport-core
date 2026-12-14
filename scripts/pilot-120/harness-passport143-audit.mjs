// Offline audit of model answers. It does not certify engineering quality or CAD.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const [root,...ids]=process.argv.slice(2);
assert(root&&ids.length,'node harness-passport143-audit.mjs run-root id ...');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const parse=text=>{
  try{return JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,''))}
  catch{return null}
};
const sourceOnlyTools=new Set(['read','read_image','glob','list_files']);
const forbiddenMcp=/^tflex_(?:cad_|pdm_|assembly_|connect$|open_document$|save_document$|.*(?:build_cad_package|apply_selected|run_operation|execute_csharp))/;
const line=value=>typeof value==='string'&&value.trim().length>0;
const sourceBoundRow=row=>row&&line(row.view_id??row.view??row['вид'])&&
  (Array.isArray(row.source_box_px??row.box_px??row.box??row.roi??row['область'])||
    line(row.label_id??row.frame_id??row.region));
const reports=ids.map(id=>{
  const dir=path.join(root,id);
  const file=path.join(dir,'run.json');
  if(!fs.existsSync(file))return {id,status:'NOT_FINISHED'};
  const run=read(file),entries=fs.readdirSync(dir).filter(name=>/^input\.(?:png|jpe?g)$/i.test(name));
  assert.equal(entries.length,1);
  const input=path.resolve(dir,entries[0]);
  assert.equal(sha(fs.readFileSync(input)),run.source_sha256);
  const log=fs.readFileSync(path.join(dir,'events.jsonl'));
  const events=log.toString('utf8').replace(/^\uFEFF/,'').trim().split(/\r?\n/).map(JSON.parse);
  const calls=events.filter(event=>event.type==='tool_call');
  const finished=events.at(-1);
  const normalize=name=>name.replace(/^mcp__tflex__/,'');
  const actions=calls.filter(event=>event.tool.startsWith('mcp__tflex__')).map(event=>normalize(event.tool));
  const preparation=calls.filter(event=>normalize(event.tool)==='tflex_prepare_drawing_passport');
  const fresh=preparation.length===1&&preparation[0].input?.passport_mode==='fresh'&&
    path.resolve(dir,preparation[0].input.image_path??'.')===input;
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
  const payload=finished?.type==='final'&&typeof finished.text==='string'?parse(finished.text):null;
  const structure=payload&&!Array.isArray(payload)&&['NEEDS_EVIDENCE','PASSPORT_FOR_REVIEW'].includes(payload.status)&&
    [payload.views,payload.features,payload.unresolved].every(Array.isArray);
  const inspected=actions.includes('tflex_interpret_sheet');
  const valid=run.exit_code===0&&finished?.reason?.kind==='completed'&&fresh&&inspected&&
    otherAccess.length===0&&Boolean(structure);
  return {
    id,source_sha256:run.source_sha256,events_sha256:sha(log),seconds:run.seconds,
    status:valid?payload.status:'UNQUALIFIED',reported_status:structure?payload.status:null,
    fresh,inspected,other_access:otherAccess,calls:actions,
    features:structure?payload.features.length:0,
    unresolved:structure?payload.unresolved.length:0,
    addressed_questions:structure?payload.unresolved.filter(row=>sourceBoundRow(row)&&line(row.question??row['вопрос'])).length:0,
    native_cad_verified:false
  };
});
console.log(JSON.stringify(reports,null,2));
