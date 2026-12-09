import {mkdir,readFile,writeFile,readdir,rename} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';

import {passportRecipes} from './passport-recipe-definitions.mjs';
import {isFacetedPassportWorkflow} from './faceted-passport-candidate.mjs';

const passportModules=new Set([
  'catalog.mjs','engineer-server.mjs','workflows.mjs','workflow-refs.mjs',
  'passport-recipe-definitions.mjs','passport-recipe.mjs'
]);
export const bracketPassportModules=Object.freeze([...passportModules,'bracket-passport.mjs','bracket-plan.mjs',
  'passport-geometry.mjs','model-verification.mjs']);
export const hexSupportPassportModules=Object.freeze([...passportModules,'hex-support-passport.mjs',
  'hex-support-plan.mjs','passport-geometry.mjs','model-verification.mjs','drawing-passport.mjs',
  'operation-output.mjs','recipes.mjs']);
export const facetedPassportModules=Object.freeze([...passportModules,
  'faceted-passport-candidate.mjs','faceted-passport-checks.mjs','lobed-stock-top.mjs','lobed-top-checks.mjs',
  'tangent-lobed-base.mjs','double-counterbore.mjs','underside-relief.mjs','mounting-bore-passport.mjs',
  'passport-geometry.mjs','drawing-passport.mjs','model-verification.mjs','operation-output.mjs','recipes.mjs']);
const passportModuleScopes=new Map([
  [passportRecipes.bracket.name,new Set(bracketPassportModules)],
  [passportRecipes.hexSupport.name,new Set(hexSupportPassportModules)],
]);
const moduleDirectory=path.dirname(fileURLToPath(import.meta.url));
const releasedPlate='plate_two_bores_blind_pocket';
const releasedPlateSource='c9cdc4d4abfd3444f3667a81143de6f0756597f7b567f0b581aa664ab738187a';
const releasedPlateDependencies='3a3ecc3e59efddf91226f774d9b4f7c3c40b16bc4a02cc92ce5fcb2c7cef0497';
const startupModuleHashes=new Map([...new Set([...bracketPassportModules,...hexSupportPassportModules,...facetedPassportModules])].map(name=>{
  try{return [name,createHash('sha256').update(readFileSync(path.join(moduleDirectory,name))).digest('hex')];}
  catch{return [name,null];}
}));
const sha = content => createHash('sha256').update(content).digest('hex');
const defaultRoot = () => path.join(process.env.LOCALAPPDATA||os.tmpdir(),'TflexAssistant','recipes');
function safeName(name){if(!/^[a-z][a-z0-9_-]{0,63}$/.test(name||''))throw new Error('Recipe name must be a safe lowercase identifier');return name;}
async function atomic(file,value){await mkdir(path.dirname(file),{recursive:true});const tmp=file+'.'+randomUUID()+'.tmp';await writeFile(tmp,JSON.stringify(value,null,2),'utf8');await rename(tmp,file);}
async function dependenciesMatch(dependencies=[]) {
  for(const d of dependencies){try{if(sha(await readFile(d.path))!==d.sha256)return false;}catch{return false;}}
  return true;
}
// Qualification records bind the original path strings (including their separators) in the digest.
// Resolve only known passport roles, leaving the reviewed manifest intact.
async function passportDependencyIssue(meta,runtime) {
  const dependencies=meta.dependencies;
  const modules=isFacetedPassportWorkflow(meta.name)?new Set(facetedPassportModules):
    passportModuleScopes.get(meta.name)??passportModules;
  if(!Array.isArray(dependencies)||dependencies.length!==modules.size+1||
     sha(JSON.stringify(dependencies))!==meta.dependency_digest)return {code:'dependency_manifest_changed'};
  const seen=new Set();
  let bridge=false,originalModuleDirectory;
  for(const dep of dependencies){
    if(typeof dep?.path!=='string'||!path.isAbsolute(dep.path)||!/^[a-f0-9]{64}$/.test(dep.sha256))
      return {code:'dependency_manifest_changed'};
    const directory=path.dirname(dep.path),name=path.basename(dep.path);
    let actualPath,role;
    if(modules.has(name)&&path.basename(directory)==='mcp'){
      if(seen.has(name)||(originalModuleDirectory&&directory!==originalModuleDirectory))
        return {code:'dependency_manifest_changed'};
      if(startupModuleHashes.get(name)!==dep.sha256)return {code:'module_changed',file:name};
      seen.add(name);originalModuleDirectory=directory;
      actualPath=path.join(moduleDirectory,name);role=name;
    }else if(/\/(?:Program|bridge\/Bin\/Release)\/TflexAssistantBridge\.dll$/i.test(dep.path.replaceAll('\\','/'))){
      if(bridge)return {code:'dependency_manifest_changed'};
      if(runtime===undefined)actualPath=dep.path;
      else{
        if(typeof runtime.bridgeLoadedPath!=='string'||!path.isAbsolute(runtime.bridgeLoadedPath)||
           typeof runtime.bridgeSha256!=='string')return {code:'cad_instance_required'};
        if(runtime.bridgeSha256.toLowerCase()!==dep.sha256)return {code:'loaded_bridge_changed'};
        actualPath=runtime.bridgeLoadedPath;
      }
      bridge=true;role='TflexAssistantBridge.dll';
    }else return {code:'dependency_manifest_changed'};
    try {
      if(sha(await readFile(actualPath))!==dep.sha256)return {code:'dependency_file_changed',file:role};
    } catch {
      return {code:'dependency_file_unavailable',file:role};
    }
  }
  return bridge&&seen.size===modules.size?null:{code:'dependency_manifest_changed'};
}
async function recordDependencyIssue(meta,runtime){
  const definition=Object.values(passportRecipes).find(recipe=>recipe.name===meta.name);
  const hexSupport=definition===passportRecipes.hexSupport;
  const faceted=isFacetedPassportWorkflow(meta.name);
  if(!faceted&&(!definition||(runtime===undefined&&!hexSupport)))
    return await dependenciesMatch(meta.dependencies)?null:{code:'local_dependency_changed'};
  const offlineCandidate=runtime===undefined&&meta.status==='candidate';
  if(!runtime&&!offlineCandidate)return {code:'cad_instance_required'};
  if(meta.metadata?.kind!=='workflow'||(definition&&definition.source_sha256!==meta.source_sha256))
    return {code:'workflow_definition_changed'};
  if(meta.status==='verified'&&typeof runtime.tflexVersion!=='string')
    return {code:'cad_instance_required'};
  if(meta.status==='verified'&&runtime.tflexVersion!==meta.review?.tflex_version)
    return {code:'cad_version_changed'};
  return passportDependencyIssue(meta,runtime);
}
export async function saveCandidate({name,code,metadata={},evidence=[]},root=defaultRoot()) {
  safeName(name);if(typeof code!=='string'||!code.trim()||code.length>1024*1024)throw new Error('Visible source code required (max 1 MiB)');
  const helperPaths=metadata.helper_paths||[];if(!Array.isArray(helperPaths)||helperPaths.some(p=>typeof p!=='string'||!path.isAbsolute(p)))throw new Error('metadata.helper_paths must contain absolute source paths');
  const dependencies=await Promise.all(helperPaths.map(async p=>({path:p,sha256:sha(await readFile(p))})));
  const folder=path.join(root,'candidates',name);await mkdir(folder,{recursive:true});
  // Do not overwrite candidates: each source change needs a distinct reviewed candidate.
  await writeFile(path.join(folder,'source.cs'),code,{encoding:'utf8',flag:'wx'});
  const record={name,status:'candidate',source_sha256:sha(code),dependencies,dependency_digest:sha(JSON.stringify(dependencies)),created_utc:new Date().toISOString(),metadata,evidence,promotable:false};
  await atomic(path.join(folder,'recipe.json'),record);return record;
}
async function bundledPlate(runtime) {
  const folder=path.join(moduleDirectory,'release-recipes',releasedPlate);
  const manifest=path.join(folder,'recipe.json');
  const unavailable=(qualification_reason)=>({name:releasedPlate,status:'stale',
    metadata:{kind:'workflow'},qualification_reason});
  try {
    const meta=JSON.parse(await readFile(manifest,'utf8'));
    if (meta.name!==releasedPlate||meta.status!=='verified'||meta.metadata?.kind!=='workflow'||
        meta.review?.reviewer!=='ttethh-pixel'||meta.source_sha256!==releasedPlateSource||
        meta.dependency_digest!==releasedPlateDependencies||
        sha(JSON.stringify(meta.dependencies))!==releasedPlateDependencies) return unavailable('WORKFLOW_MANIFEST_CHANGED');
    const actual=sha(await readFile(path.join(folder,'source.cs')));
    if (actual!==releasedPlateSource||sha(await readFile(path.join(folder,'evidence.json')))!==meta.review.evidence_sha256)
      return unavailable('WORKFLOW_EVIDENCE_CHANGED');
    if (!runtime?.tflexVersion||typeof runtime.bridgeLoadedPath!=='string'||
        !path.isAbsolute(runtime.bridgeLoadedPath)) return unavailable('WORKFLOW_CAD_INSTANCE_REQUIRED');
    if(runtime.tflexVersion!==meta.review.tflex_version) return unavailable('WORKFLOW_CAD_VERSION_CHANGED');
    for (const dependency of meta.dependencies) {
      // The ef1f8ce registry was the qualification baseline. This loader adds the bundled location.
      if (dependency.path==='recipes.mjs') continue;
      const bridge=dependency.path==='TflexAssistantBridge.dll';
      if (bridge&&runtime.bridgeSha256?.toLowerCase()!==dependency.sha256) return unavailable('WORKFLOW_BRIDGE_CHANGED');
      const file=bridge?runtime.bridgeLoadedPath:path.join(moduleDirectory,dependency.path);
      if (sha(await readFile(file))!==dependency.sha256)
        return unavailable(bridge?'WORKFLOW_BRIDGE_CHANGED':'WORKFLOW_DEPENDENCIES_CHANGED');
    }
    return {...meta,source_sha256_actual:actual,dependencies_current:true,folder};
  } catch {
    return unavailable('WORKFLOW_FILES_UNAVAILABLE');
  }
}
export async function listCandidates(root=defaultRoot(),runtime) {
  const result=[];
  for(const stage of ['candidates','verified']) {
    const base=path.join(root,stage);let entries;try{entries=await readdir(base,{withFileTypes:true});}catch(e){if(e.code==='ENOENT')continue;throw e;}
    for(const entry of entries.filter(e=>e.isDirectory())){
      try {
        const folder=path.join(base,entry.name);
        const meta=JSON.parse(await readFile(path.join(folder,'recipe.json'),'utf8'));
        const actual=sha(await readFile(path.join(folder,'source.cs')));
        const dependency_issue=await recordDependencyIssue(meta,runtime);
        const dependencies_current=dependency_issue===null;
        const current=actual===meta.source_sha256&&dependencies_current&&
          meta.status===(stage==='verified'?'verified':'candidate');
        result.push({...meta,status:current?meta.status:'stale',source_sha256_actual:actual,
          dependencies_current,dependency_issue,folder});
      }
      catch(e){result.push({name:entry.name,status:'invalid',error:e.message});}
    }
  }
  // Explicit registries are used by qualification tools and must stay isolated.
  const bundled=root===defaultRoot()&&await bundledPlate(runtime);
  if (bundled) result.unshift(bundled);
  return {status:'succeeded',recipes:result};
}
/** Deliberately CLI-only: a model cannot approve its own generated code. */
export async function promoteCandidate(name,{reviewer,evidencePath}={},root=defaultRoot()) {
  safeName(name);if(typeof reviewer!=='string'||!reviewer.trim())throw new Error('Named reviewer required');
  if(!evidencePath)throw new Error('Live test evidence JSON required');
  const folder=path.join(root,'candidates',name);const meta=JSON.parse(await readFile(path.join(folder,'recipe.json'),'utf8'));
  const code=await readFile(path.join(folder,'source.cs'));if(sha(code)!==meta.source_sha256)throw new Error('Source changed since candidate creation');
  if(!await dependenciesMatch(meta.dependencies))throw new Error('Helper dependencies changed since candidate creation');
  if(name===passportRecipes.hexSupport.name){
    if(meta.name!==name||meta.status!=='candidate')throw Error('HEX_SUPPORT_WORKFLOW_CANDIDATE_INVALID');
    const issue=await recordDependencyIssue(meta);
    if(issue)throw Error('HEX_SUPPORT_WORKFLOW_DEPENDENCIES_INVALID: '+issue.code);
  }
  const evidenceBytes=await readFile(evidencePath);const evidence=JSON.parse(evidenceBytes);
  if(evidence.status!=='passed'||evidence.source_sha256!==meta.source_sha256||!Array.isArray(evidence.checks)||evidence.checks.length===0||evidence.checks.some(c=>c.passed!==true)||!evidence.tflex_version||!evidence.run_id)throw new Error('Evidence must contain matching source hash, T-FLEX version, run id and passed checks');
  if(meta.dependencies?.length&&evidence.dependency_digest!==meta.dependency_digest)throw new Error('Evidence must match helper dependency digest');
  meta.status='verified';meta.review={reviewer:reviewer.trim(),reviewed_utc:new Date().toISOString(),evidence_sha256:sha(evidenceBytes),tflex_version:evidence.tflex_version,run_id:evidence.run_id};meta.promotable=true;
  const target=path.join(root,'verified',name);await mkdir(path.dirname(target),{recursive:true});
  // A verified recipe is an immutable version. Replacements require a new identifier.
  await mkdir(target);await writeFile(path.join(target,'source.cs'),code);await writeFile(path.join(target,'evidence.json'),evidenceBytes);await atomic(path.join(target,'recipe.json'),meta);
  return meta;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const [action,name,evidencePath,reviewer]=process.argv.slice(2);
  try{const result=action==='list'?await listCandidates():action==='promote'?await promoteCandidate(name,{evidencePath,reviewer}):(()=>{throw new Error('Usage: node recipes.mjs list | promote <name> <evidence.json> <reviewer>');})();console.log(JSON.stringify(result,null,2));}
  catch(e){console.error(e.message);process.exitCode=1;}
}
