import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdir, readFile, realpath, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {preflight} from './drawing-acceptance-preflight.mjs';
import {compareSimpleDrawingProbe} from './simple-drawing-oracle.mjs';
import {verifySimpleDrawingArtifacts} from './simple-drawing-artifacts.mjs';
import {McpClient} from '../tests/mcp-client.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const usage = 'node scripts/task10-drawing-acceptance.mjs --run --pid <owned-visible-empty-pid> --frame <stock-A3.grb> --side-selector <json> --output-dir <existing-directory> [--cad-root <directory>] [--build-dll <file>]';
const limitations = ['Draft diagnostic evidence only; visual, print-scale, normative and named engineering review remain pending.', 'Ownership and visibility are operator declarations, not independently established by this script.', 'Unknown outcomes require journal reconciliation; no automatic retry.'];

function parse(args) {
  if (args.length === 1 && ['--help', '--plan'].includes(args[0])) return {mode: args[0]};
  const names = {'--pid':'pid','--frame':'frame','--side-selector':'sideSelector','--output-dir':'outputDir','--cad-root':'cadRoot','--build-dll':'buildDll'};
  const options = {}; let run = false;
  for (let i=0;i<args.length;i++) {
    if (args[i] === '--run' && !run) {run=true; continue;}
    const key=names[args[i]];
    if (!key || options[key] !== undefined || !args[i+1] || args[i+1].startsWith('--')) throw Error('INVALID_ARGUMENTS');
    options[key]=args[++i];
  }
  if (!run || !/^[1-9][0-9]*$/.test(options.pid || '') || !Number.isSafeInteger(Number(options.pid)) || !options.frame || !options.sideSelector || !options.outputDir) throw Error('INVALID_ARGUMENTS');
  return options;
}

async function checkCad(pid, expectedHash, expectedInstance) {
  const client = new McpClient(path.join(root,'mcp/engineer-server.mjs'), {env:{TFLEX_RESEARCH_MODE:'1'}});
  let connected=false;
  try {
    await client.initialize();
    const found=await client.tool('tflex_discover_instances');
    const item=found.instances?.find(x=>x.pid===pid && x.reachable && x.instance_id);
    if (!item || (expectedInstance && item.instance_id!==expectedInstance)) throw Error('CAD_LIFETIME_MISMATCH');
    const c=await client.tool('tflex_connect',{process_id:pid}); connected=true;
    if (c.status!=='succeeded' || c.pid!==pid || c.instance_id!==item.instance_id || !Array.isArray(c.documents) || c.documents.length!==0 || c.versions?.bridge_sha256?.toLowerCase()!==expectedHash) throw Error('CAD_CONNECTION_CHECK_FAILED');
    return {pid,instance_id:c.instance_id,bridge_sha256:c.versions.bridge_sha256,documents:[]};
  } finally {if (connected) {try {await client.tool('tflex_disconnect');} catch {}} client.close();}
}

function runChild(script, args, env) {
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[path.join(root,'scripts',script),...args],{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
    let stdout='',stderr='';
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data',s=>stdout+=s); child.stderr.on('data',s=>stderr+=s);
    child.on('error',reject); child.on('close',(code,signal)=>resolve({code,signal,stdout,stderr}));
  });
}

async function inspectEvidence(name,output,directory,instanceId){
  if(typeof output.journal!=='string'||!output.journal)throw Error('Missing probe journal');
  const root=await realpath(directory);
  const journalPath=await realpath(path.resolve(root,output.journal));
  const relative=path.relative(root,journalPath);
  if(!relative||path.isAbsolute(relative)||relative==='..'||relative.startsWith('..'+path.sep))
    throw Error('Probe journal is outside its run directory');
  const contents=await readFile(journalPath,'utf8');
  const rows=name==='shaft'?JSON.parse(contents):contents.trim().split(/\r?\n/).map(line=>JSON.parse(line));
  if(!Array.isArray(rows)||rows.some(row=>row.phase==='stopped'||row.status==='stopped'||row.unresolved_request||
      (row.result?.status&&row.result.status!=='succeeded')))throw Error('Probe journal contains a stopped or unresolved operation');

  const intents=rows.filter(row=>name==='shaft'?row.request:row.phase==='intent').map(row=>row.request?.operation_id);
  const results=rows.filter(row=>name==='shaft'?row.result:row.phase==='result').map(row=>row.result?.operation_id);
  if(!intents.length||intents.length!==results.length||new Set(intents).size!==intents.length||
    intents.some((id,index)=>typeof id!=='string'||!id||id!==results[index]))
    throw Error('Probe journal does not pair every mutation intent and result');

  let evidence=rows;
  if(name==='shaft'){
    if(!rows.some(row=>row.connection?.instance_id===instanceId))throw Error('SHAFT_LIFETIME_UNCONFIRMED');
  }else{
    const summaries=rows.filter(row=>row.phase==='summary');
    if(summaries.length!==1||summaries[0].status!=='native_checks_passed')throw Error('Missing unique successful probe summary');
    evidence=summaries[0];
    if(name==='bushing'?(evidence.buildInstanceId!==instanceId||evidence.reopenedInstanceId!==instanceId):
        (evidence.build?.instance_id!==instanceId||evidence.reopen?.instance_id!==instanceId))
      throw Error('Probe summary CAD lifetime mismatch');
  }
  const scenario={shaft:'cylinder',bushing:'bushing',plate:'plate_with_hole'}[name];
  const numerical=compareSimpleDrawingProbe(scenario,evidence);
  const integrity=await verifySimpleDrawingArtifacts(scenario,evidence,{baseDir:root});
  return {numerical,integrity,complete:numerical.status==='draft'&&numerical.checks.length>0&&
    numerical.checks.every(check=>check.status==='matched')&&integrity.status==='verified'};
}

export async function execute(options, dependencies={}) {
  const hash=(dependencies.env || process.env).TFLEX_EXPECTED_BRIDGE_SHA256?.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(hash || '')) throw Error('TFLEX_EXPECTED_BRIDGE_SHA256_REQUIRED');
  const pid=Number(options.pid), frame=path.resolve(options.frame), base=path.resolve(options.outputDir);
  const report={schema_version:1,kind:'task10_drawing_acceptance',status:'draft',outcome:'running',pid,expected_bridge_sha256:hash,frame,started:new Date().toISOString(),limitations,steps:[]};
  const directory=path.join(base,`task10-${randomUUID()}`); report.directory=directory; report.report_file=path.join(directory,'report.json');
  await mkdir(directory); const save=()=>writeFile(report.report_file,JSON.stringify(report,null,2)+'\n'); await save();
  const check=dependencies.checkCad || checkCad, run=dependencies.runChild || runChild, offline=dependencies.preflight || preflight;
  const inspect=dependencies.inspectEvidence||inspectEvidence;
  try {
    const pre=await offline({frame,outputDir:base,buildPid:pid,reopenPid:pid,sideSelector:options.sideSelector,cadRoot:options.cadRoot,buildDll:options.buildDll});
    report.preflight=pre; await save();
    if (!pre.diagnostic_ready || !pre.side_selector?.ok || pre.hashes?.build?.sha256?.toLowerCase()!==hash) throw Error('PREFLIGHT_FAILED');
    const env={...(dependencies.env || process.env),TFLEX_EXPECTED_BRIDGE_SHA256:hash,TFLEX_TEST_FRAME_PATH:frame,TFLEX_TEST_SHEET_FORMAT:'A3',TFLEX_TEST_SCALE:'1',TFLEX_TEST_DIAMETER_OFFSET:'10'};
    const identity=await check(pid,hash); if (!identity?.instance_id) throw Error('CAD_LIFETIME_UNCONFIRMED');
    env.TFLEX_EXPECTED_INSTANCE_ID=identity.instance_id; report.instance_id=identity.instance_id; report.initial_connection=identity; await save();
    const specs=[['shaft','probe-shaft-views.mjs',d=>[String(pid),d,options.sideSelector,String(pid)]],['bushing','probe-bushing-bore-update.mjs',d=>[String(pid),String(pid),d]],['plate','probe-square-plate-section.mjs',d=>[String(pid),String(pid),d,frame,'--try-width','--try-end-width','--resize-bore']]];
    for (const [name,script,args] of specs) {
      const dir=path.join(directory,name); await mkdir(dir);
      const step={name,script,directory:dir,status:'checking'}; report.steps.push(step); await save();
      step.before=await check(pid,hash,identity.instance_id); step.status='running'; await save();
      const result=await run(script,args(dir),env); Object.assign(step,{exit_code:result.code,signal:result.signal,stdout:result.stdout,stderr:result.stderr});
      if (result.code!==0 || result.signal) throw Error(`${name.toUpperCase()}_STOPPED_OR_UNKNOWN`);
      let output; try {output=JSON.parse(result.stdout);} catch {throw Error(`${name.toUpperCase()}_INVALID_OUTPUT`);}
      step.output=output;
      if (name==='shaft') {
        if (output.status!=='diagnostic_only' || output.reopened!==true || !output.journal) throw Error('SHAFT_UNCONFIRMED');
        if(output.sheet_layout_confirmed!==true)throw Error('SHAFT_SHEET_LAYOUT_UNCONFIRMED');
      } else if (output.status!=='native_checks_passed' || (name==='bushing' ? output.buildInstanceId!==identity.instance_id || output.reopenedInstanceId!==identity.instance_id : output.build?.instance_id!==identity.instance_id || output.reopen?.instance_id!==identity.instance_id)) throw Error(`${name.toUpperCase()}_UNCONFIRMED`);
      if(name==='plate'&&(output.width?.status!=='created'||output.end_width?.status!=='created'))
        throw Error('PLATE_WIDTH_DIMENSIONS_UNCONFIRMED');
      step.after=await check(pid,hash,identity.instance_id);
      step.evidence=await inspect(name,output,dir,identity.instance_id);
      if(!step.evidence.complete)throw Error(`${name.toUpperCase()}_EVIDENCE_INCOMPLETE`);
      step.status='completed'; await save();
    }
    report.outcome='diagnostic_checks_passed';
  } catch (error) {report.outcome='stopped';report.error=String(error?.message || error);}
  report.finished=new Date().toISOString(); await save(); return report;
}

if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    const options=parse(process.argv.slice(2));
    if (options.mode) console.log(JSON.stringify({usage,mode:options.mode,steps:['offline preflight','check empty CAD and loaded bridge','shaft','bushing','plate'],limitations},null,2));
    else {const result=await execute(options); console.log(JSON.stringify(result,null,2)); if(result.outcome!=='diagnostic_checks_passed') process.exitCode=1;}
  } catch(error) {console.log(JSON.stringify({status:'draft',outcome:'stopped',error:error.message,usage}));process.exitCode=2;}
}
