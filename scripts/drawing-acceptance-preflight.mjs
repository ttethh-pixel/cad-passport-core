import {createHash} from 'node:crypto';
import {readFile, realpath, stat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {stockFirstSheetName} from '../mcp/drawing-frame-template.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const usage = 'node scripts/drawing-acceptance-preflight.mjs --frame <A3.grb> --build-pid <pid> --reopen-pid <same-pid> --output-dir <existing-directory> [--side-selector <json>] [--cad-root <directory>] [--build-dll <file>]';
const defaults = {cadRoot: 'D:\\Program Files\\T-FLEX CAD', buildDll: path.join(root, 'bridge/Bin/Release/TflexAssistantBridge.dll')};

// Inspect headers only; never load or execute the candidate DLL.
function managedPeStatus(b) {
  const has=(offset,size)=>Number.isSafeInteger(offset)&&offset>=0&&size>=0&&offset+size<=b.length;
  if(!has(0,64)||b.readUInt16LE(0)!==0x5a4d)return 'INVALID_DOS_HEADER';
  const pe=b.readUInt32LE(0x3c);
  if(!has(pe,24)||b.readUInt32LE(pe)!==0x00004550)return 'INVALID_PE_HEADER';
  const sections=b.readUInt16LE(pe+6), optionalSize=b.readUInt16LE(pe+20), opt=pe+24;
  if(!has(opt,optionalSize)||optionalSize<2)return 'INVALID_OPTIONAL_HEADER';
  const magic=b.readUInt16LE(opt), directoryOffset=magic===0x10b?96:magic===0x20b?112:0;
  const countOffset=magic===0x10b?92:magic===0x20b?108:0;
  if(!directoryOffset||optionalSize<countOffset+4)return 'INVALID_OPTIONAL_HEADER';
  if(b.readUInt32LE(opt+countOffset)<=14||optionalSize<directoryOffset+15*8)return 'MISSING_CLR_DIRECTORY';
  const rva=b.readUInt32LE(opt+directoryOffset+14*8), size=b.readUInt32LE(opt+directoryOffset+14*8+4);
  if(!rva||size<72)return 'MISSING_CLR_DIRECTORY';
  const sectionTable=opt+optionalSize;
  if(!sections||!has(sectionTable,sections*40))return 'INVALID_SECTION_TABLE';
  let clrOffset=null;
  for(let i=0;i<sections;i++) {
    const section=sectionTable+i*40, virtualAddress=b.readUInt32LE(section+12), rawSize=b.readUInt32LE(section+16), rawOffset=b.readUInt32LE(section+20);
    const delta=rva-virtualAddress;
    if(delta>=0&&delta+72<=rawSize&&has(rawOffset+delta,72)){clrOffset=rawOffset+delta;break;}
  }
  if(clrOffset===null||b.readUInt32LE(clrOffset)<72)return 'INVALID_CLR_HEADER';
  return 'MANAGED_PE';
}

export async function preflight(options) {
  const cad = path.resolve(options.cadRoot || defaults.cadRoot);
  const build = path.resolve(options.buildDll || defaults.buildDll);
  const files = {build, program: path.join(cad, 'Program/TflexAssistantBridge.dll'), api: path.join(cad, 'API/TflexAssistantBridge/TflexAssistantBridge.dll')};
  const roots = {program: path.join(cad, 'Program/TflexAssistant.root'), api: path.join(cad, 'API/TflexAssistantBridge/TflexAssistant.root')};
  async function digest(file) { try {const b = await readFile(file); const structure=managedPeStatus(b); return {path:file, sha256:createHash('sha256').update(b).digest('hex'), bytes:b.length, ok:b.length>0, structure_status:structure, managed_pe:structure==='MANAGED_PE'};} catch(e) {return {path:file, ok:false, structure_status:'READ_ERROR', managed_pe:false, error:e.code || 'READ_ERROR'};} }
  const hashes = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k,v])=>[k,await digest(v)])));
  const hashMatch = Object.values(hashes).every(x=>x.ok && x.sha256===hashes.build.sha256);
  async function canonical(p) {const r=await realpath(p); return process.platform==='win32'?r.toLowerCase():r;}
  const registered = Object.fromEntries(await Promise.all(Object.entries(roots).map(async ([k,file])=>{try {const value=(await readFile(file,'utf8')).replace(/^\uFEFF/,'').trim(); return [k,{path:file, value, ok:path.isAbsolute(value) && await canonical(value)===await canonical(root)}];} catch(e){return [k,{path:file,ok:false,error:e.code||'READ_ERROR'}];}})));
  async function fileCheck(p, extension, directory=false) {if(!p)return {ok:false,error:'NOT_SUPPLIED'}; const resolved=path.resolve(p);try {const s=await stat(resolved);return {path:resolved,ok:(directory?s.isDirectory():s.isFile()&&s.size>0&&path.extname(resolved).toLowerCase()===extension)};}catch(e){return {path:resolved,ok:false,error:e.code||'STAT_ERROR'};}}
  const frame=await fileCheck(options.frame,'.grb');
  frame.supported_stock_name=frame.ok&&path.basename(frame.path).toLowerCase()===stockFirstSheetName.toLowerCase();
  const output=await fileCheck(options.outputDir,null,true);
  const buildPid=Number(options.buildPid), reopenPid=Number(options.reopenPid);
  const processes={build_pid:Number.isSafeInteger(buildPid)&&buildPid>0?buildPid:null,reopen_pid:Number.isSafeInteger(reopenPid)&&reopenPid>0?reopenPid:null};
  processes.same_session_pid=!!processes.build_pid&&processes.build_pid===processes.reopen_pid;
  let selector={provided:false,ok:false};
  if(options.sideSelector!==undefined){try {const v=JSON.parse(options.sideSelector);const keys=['mid_x_mm','mid_y_mm','length_mm','offset_mm'];selector={provided:true,ok:!!v&&!Array.isArray(v)&&keys.every(k=>Number.isFinite(v[k]))&&Object.keys(v).every(k=>keys.includes(k))&&Math.abs(v.length_mm-20)<=0.001};}catch{selector={provided:true,ok:false};}}
  const core=hashMatch&&Object.values(hashes).every(x=>x.managed_pe)&&Object.values(registered).every(x=>x.ok)&&frame.supported_stock_name&&output.ok&&processes.same_session_pid;
  return {schema_version:1,kind:'offline_drawing_acceptance_preflight',usage,workspace:root,hashes,hashes_match:hashMatch,registered_roots:registered,frame,output_directory:output,process_inputs:processes,side_selector:selector,
    probes:{cylinder:{diagnostic_ready:core&&(!selector.provided||selector.ok),length_dimension_input_ready:selector.ok},bushing:{diagnostic_ready:core},plate:{diagnostic_ready:core}},
    diagnostic_ready:core&&(!selector.provided||selector.ok), normative_release_ready:false,
    limitations:['PE/.NET header checks do not prove the assembly is loadable, authentic or safe.', 'Offline checks do not establish process ownership, lifetime, open documents, visibility, loaded bridge hash, capabilities or frame suitability.', 'Profile, frame standard conformity, all dimensions and links, PDF print review, live evidence and named engineering review remain unverified.', 'All three full-cycle probes use one CAD lifetime and session for build and reopen. Pass the local SHA-256 via TFLEX_EXPECTED_BRIDGE_SHA256. All three PDF checks require pdfinfo.']};
}

function parse(args){const names={'--frame':'frame','--build-pid':'buildPid','--reopen-pid':'reopenPid','--output-dir':'outputDir','--side-selector':'sideSelector','--cad-root':'cadRoot','--build-dll':'buildDll'};const result={};for(let i=0;i<args.length;i++){const key=names[args[i]];if(!key||result[key]!==undefined||i+1>=args.length||args[i+1].startsWith('--'))throw Error('INVALID_ARGUMENTS');result[key]=args[++i];}return result;}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {const result=await preflight(parse(process.argv.slice(2)));console.log(JSON.stringify(result,null,2));process.exitCode=result.diagnostic_ready?0:1;}
  catch(e){console.log(JSON.stringify({schema_version:1,kind:'offline_drawing_acceptance_preflight',diagnostic_ready:false,normative_release_ready:false,error:e.message,usage}));process.exitCode=2;}
}
