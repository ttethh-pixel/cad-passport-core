import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {operations} from '../mcp/catalog.mjs';
import {coverageSummary,capabilityCoverage,fullEngineeringCapabilityCoverage} from '../mcp/coverage.mjs';
import {writeEngineeringQueue} from './generate-engineering-queue.mjs';

const project=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const hash=b=>createHash('sha256').update(b).digest('hex');
export function classifyDomain(type,assembly='') {
  const t=type||'';
  if(/^TFlex\.Model\.(?:Variable|Layer|Weld|WeldType|(?:DOCsReference|Internal|Reference)?Database)$/.test(t))return 'document';
  if(/Fragment|Assembly|Mate|Connector/.test(t))return 'assembly';
  if(/Drawing|Projection|SectionView|Page|Dimension|Hatch|Text|Leader|Roughness|Tolerance/.test(t))return 'drawing';
  if(/Translation|Export|Import|Format|File/.test(t+assembly))return 'io';
  if(/Model3D/.test(t))return '3D';
  if(/Model2D|Constraints2D|Sketch/.test(t))return '2D';
  if(/Geometry|Vector|Matrix|Point|Quaternion|Math/.test(t))return 'geometry_helper';
  if(/Document|Application/.test(t))return 'document';
  if(/UI|Window|Dialog|Command|Control|Menu|View/.test(t+assembly))return 'interface';
  return 'infrastructure';
}
// Extract declarations only: no vendor prose is included in the generated artifacts.
export function extractHierarchy(pages) {
  const types=new Map();
  for(const p of pages){
    const text=p.content||'';
    const declaration=text.match(/public\s+(?:(?:abstract|sealed|static|partial)\s+)*(class|struct|interface|enum)\s+(\w+)(?:\s*:\s*([^\n\r]+))?/);
    const ns=text.match(/Пространство им[её]н:\s*([^\n\r]+)/);
    const assembly=text.match(/Сборка:\s*([^\s(]+)/);
    if(!declaration||!ns||!assembly)continue;
    const fullname=`${ns[1].trim()}.${declaration[2]}`;
    types.set(`${assembly[1]}|${fullname}`,{type:fullname,assembly:assembly[1],declaration_kind:declaration[1],abstract:/public\s+abstract\s+class/.test(declaration[0]),base_names:(declaration[3]||'').split(',').map(x=>x.trim()).filter(Boolean),source:{kind:'chm_declaration',page:p.source_chm_path,page_id:p.id}});
  }
  return types;
}
const memberName=id=>id.replace(/^[A-Z]:/,'').replace(/\(.*/, '').replace(/~.*/, '');
const normalizedMember=id=>id.replace(/^[A-Z]:/,'').replace(/\bSystem\./g,'').replace(/\s/g,'');
const hasDocumentConstructor=constructors=>(constructors||[]).some(c=>/(?:\(|,)\s*(?:TFlex\.Model\.)?Document\s*(?:,|\))/.test(c));
const modelObjectAncestry=bases=>bases.some(x=>/(?:^|\.)(?:ModelObject|Object2D|Object3D)$/.test(x));
// Deliberate action families, not one denominator entry per overload/property/UI constructor.
// Every included family must have actual public method or XML method evidence below.
const serviceFamilies=[
 ['document.new','TFlex.Application','document',['NewDocument'],'Создание документа'],
 ['document.open','TFlex.Application','document',['OpenDocument','OpenAsDocument','OpenFragmentDocument'],'Открытие документа'],
 ['document.save','TFlex.Model.Document','document',['Save','SaveAs','SaveCopy','SaveModified'],'Сохранение документа'],
 ['document.close','TFlex.Model.Document','document',['Close'],'Закрытие документа'],
 ['document.regenerate','TFlex.Model.Document','document',['Regenerate','Regenerate3D'],'Пересчёт документа'],
 ['document.transactions','TFlex.Model.Document','document',['BeginChanges','ApplyChanges','EndChanges','CancelChanges'],'Блоки изменения документа'],
 ['document.query','TFlex.Model.Document','document',['GetObjects'],'Чтение объектов документа'],
 ['document.print','TFlex.Model.Document','drawing',['Print'],'Печать документа'],
 ['geometry.mass','TFlex.Model.Model3D.Geometry.BaseBody','3D',['EvalMassProperty'],'Измерение массовых характеристик'],
 ['geometry.bounds','TFlex.Model.Model3D.Geometry.BaseBody','3D',['FindBoundBox'],'Измерение границ тела'],
 ['geometry.validation','TFlex.Model.Model3D.Geometry.BaseBody','3D',['Check','CheckBodies','CheckAllBodies'],'Проверка геометрии тел']
];
function serviceGroups(registry,actual=null,assemblies=null){
 return serviceFamilies.flatMap(([id,type,domain,names,title])=>{
  const symbols=registry.symbols.filter(s=>s.defining_type===type&&s.kind==='method'&&names.some(n=>s.id.startsWith(`M:${type}.${n}(`)||s.id===`M:${type}.${n}`));
  const installed=actual?[...actual.values()].filter(t=>t.name.replaceAll('+','.')===type):[];
  const members=installed.flatMap(t=>(t.members||[]).filter(m=>m.kind==='Method'&&names.includes(m.name)).map(m=>({...m,assembly:t.assembly})));
  const unresolved=actual&&!members.length&&symbols.length&&assemblies?.get(symbols[0].assembly)?.complete!==true;
  if(actual?!members.length&&!unresolved:!symbols.length)return [];
  const assembly=members[0]?.assembly||symbols[0].assembly,key=`${assembly}|@service:${id}`;
  return [{key,type,assembly,domain,role:'engineering_service',engineering_capability:true,capability_kind:'service_action_group',service_id:id,title,action_names:names,action_members:members,source_symbol_keys:symbols.map(s=>s.key),symbol_count:symbols.length,constructors:[],ancestry:[],status:'candidate',reason:unresolved?'Documented action family; incomplete installed metadata cannot establish its absence or confirm availability.':'Explicit document/measurement action family with public method evidence; overloads are grouped, not individually counted or verified.',source:{kind:members.length?'installed_public_method_group':'documented_method_group',type,members:names},...(actual?{installed_public:unresolved?null:true,metadata_complete:unresolved?false:installed.every(t=>t.complete)}:{})}];
 });
}
function refreshCapabilitySummary(registry){registry.summary={...registry.summary,capability_groups:registry.capability_groups.length,verified_coverage:capabilityCoverage(registry.capability_groups),full_engineering_capability_coverage:fullEngineeringCapabilityCoverage(registry.capability_groups)};}
export function buildRegistry(symbols,pages,catalog=operations) {
  const hierarchy=extractHierarchy(pages), records=new Map();
  const constructible=new Set(symbols.filter(s=>/^M:.*\.#ctor/.test(s.id)).map(s=>`${s.assembly}|${s.id.slice(2).split('.#ctor')[0]}`));
  for(const [index,s] of symbols.entries()){
    const key=`${s.assembly}|${s.id}`;
    if(records.has(key)){records.get(key).evidence.push({kind:'xml_record',file:s.source_file,line:index+1});continue;}
    const type=s.kind==='type'?memberName(s.id):(s.type||'');
    const declaration=hierarchy.get(`${s.assembly}|${type}`);
    const domain=classifyDomain(type,s.assembly);
    const matches=catalog.filter(op=>(op.sources||[]).some(src=>src.member&&normalizedMember(s.id)===normalizedMember(src.member)));
    let status='documented', reason='Documented symbol; no executable catalogue mapping or reviewed live coverage.';
    if(s.kind==='namespace'){status='not_applicable';reason='Namespace groups API symbols; it is not an executable operation.';}
    else if(declaration?.declaration_kind==='interface'){reason='Public interface contract; implementation requires a concrete implementing type.';}
    else if(declaration?.declaration_kind==='class'&&constructible.has(`${s.assembly}|${type}`)){status='candidate';reason='CHM public class declaration and XML constructor found; suitable for engineering review, not execution.';}
    if(matches.length){status='implemented_unverified';reason='Exact catalogue source member/name mapping; overload and parameter coverage are not established.';}
    if(/(?:^|\.)Spiral(?:\.|$|\()/.test(memberName(s.id))){status='blocked';reason='Spiral construction remains blocked by the recorded in-process diagnostic; no verified construction path.';}
    records.set(key,{key,id:s.id,assembly:s.assembly,kind:s.kind,defining_type:type,domain,status,reason,operation_ids:matches.map(o=>o.id),evidence:[{kind:'xml_record',file:s.source_file,line:index+1},...(declaration?[declaration.source]:[]),...matches.map(o=>({kind:'catalogue_source_mapping',operation_id:o.id,file:'mcp/catalog.mjs',claimed_status:o.status,verification:o.verification||null})),...(status==='blocked'?[{kind:'local_diagnostic',file:'docs/SPIRAL-INPROCESS-DIAGNOSTIC.json'}]:[])]});
  }
  const list=[...records.values()];
  function ancestors(t,seen=new Set()) {if(seen.has(t.type))return [];seen.add(t.type);return t.base_names.flatMap(base=>{const parent=[...hierarchy.values()].find(x=>x.type===base||x.type===t.type.slice(0,t.type.lastIndexOf('.')+1)+base)||[...hierarchy.values()].find(x=>x.type.endsWith('.'+base));return [parent?.type||base,...(parent?ancestors(parent,seen):[])];});}
  const capability_groups=[...hierarchy.values()].map(t=>{
    const members=list.filter(s=>s.assembly===t.assembly&&s.defining_type===t.type);
    const constructors=members.filter(s=>s.id.startsWith(`M:${t.type}.#ctor`)).map(s=>s.key);
    const ancestry=ancestors(t),domain=classifyDomain(t.type,t.assembly);
    const engineering=t.declaration_kind==='class'&&!t.abstract&&constructors.length&&['3D','2D','drawing','assembly'].includes(domain)&&ancestry.some(x=>/(?:^|\.)(?:Operation|Construction|Entity)(?:2D|3D)?$/.test(x));
    const modelObject=t.declaration_kind==='class'&&!t.abstract&&hasDocumentConstructor(constructors)&&modelObjectAncestry(ancestry);
    const eligible=Boolean(engineering||modelObject),blocked=/\.Spiral$/.test(t.type);
    return {...t,key:`${t.assembly}|${t.type}`,domain,ancestry,constructors,symbol_count:members.length,role:engineering?'engineering_operation':modelObject?'engineering_model_object':t.declaration_kind==='class'&&constructors.length?'constructible_support':t.declaration_kind==='interface'?'interface_contract':t.declaration_kind==='enum'?'value_set':'supporting_type',engineering_capability:eligible,capability_kind:eligible?'model_object':null,status:blocked?'blocked':eligible?'candidate':'documented',reason:blocked?'Recorded Spiral construction blocker.':eligible?'Documented constructible engineering/document-owned model type; installed public metadata must reconcile constructor visibility. No group-wide verification.':'Supporting API type; not counted in the engineering capability denominator.'};
  });
  const registry={schema_version:1,symbols:list,capability_groups,summary:{...coverageSummary(list),source_records:symbols.length,duplicate_records:symbols.length-list.length}};
  registry.capability_groups.push(...serviceGroups(registry));refreshCapabilitySummary(registry);return registry;
}
export function reconcileMetadata(registry,metadata) {
  if(!Array.isArray(metadata.assemblies)||!metadata.assemblies.length)throw new Error('No installed API assemblies were inspected; metadata reconciliation cannot establish coverage.');
  const assemblies=new Map((metadata.assemblies||[]).map(a=>[a.name,a]));
  const canonical=name=>(name||'').replaceAll('+','.');
  const actual=new Map();
  for(const a of assemblies.values())for(const t of a.types||[])actual.set(`${a.name}|${canonical(t.name)}`,{...t,assembly:a.name});
  const documented=new Set([...registry.symbols.filter(s=>s.kind==='type').map(s=>`${s.assembly}|${canonical(memberName(s.id))}`),...registry.capability_groups.map(g=>`${g.assembly}|${canonical(g.type)}`)]);
  const metadata_not_documented=[...actual.keys()].filter(k=>!documented.has(k));
  const doc_not_installed=[],unresolved_documented=[];
  for(const key of documented){const a=assemblies.get(key.split('|')[0]);if(!actual.has(key)){if(a?.complete)doc_not_installed.push(key);else unresolved_documented.push(key);}}
  function ancestry(t,seen=new Set()){if(!t?.base_type||seen.has(t.name))return [];seen.add(t.name);const parent=[...actual.values()].find(p=>p.name===t.base_type);return [t.base_type,...ancestry(parent,seen)];}
  const groups=new Map(registry.capability_groups.filter(g=>g.capability_kind!=='service_action_group').map(g=>[`${g.assembly}|${canonical(g.type)}`,g]));
  function inheritedActions(t,seen=new Set()) {if(!t||seen.has(t.name))return [];seen.add(t.name);return [...(t.members||[]),...inheritedActions([...actual.values()].find(p=>p.name===t.base_type),seen)];}
  for(const [key,t] of actual){const g=groups.get(key)||{key,type:t.name,assembly:t.assembly,domain:classifyDomain(t.name,t.assembly),symbol_count:0,constructors:[],source:{kind:'installed_public_metadata'}};
    const bases=ancestry(t),engineering=!t.is_abstract&&!t.is_interface&&t.complete&&t.constructors.length&&['3D','2D','drawing','assembly'].includes(g.domain)&&bases.some(x=>/(?:^|\.)(?:Operation|Construction|Entity)(?:2D|3D)?$/.test(x));
    const concrete=t.complete&&!t.is_abstract&&!t.is_interface&&!t.is_enum;
    const modelObject=concrete&&hasDocumentConstructor(t.constructors)&&modelObjectAncestry(bases);
    const io=concrete&&hasDocumentConstructor(t.constructors)&&/^TFlex\.Model\.(?:ImportFrom|ImportVariables$|ExportTo|ExportVariables$)/.test(t.name)&&inheritedActions(t).some(m=>m.kind==='Method'&&['Import','Export'].includes(m.name));
    const eligible=Boolean(engineering||modelObject||io);
    Object.assign(g,{installed_public:true,metadata_complete:t.complete,metadata_is_abstract:t.is_abstract,metadata_is_interface:t.is_interface,metadata_is_enum:t.is_enum,metadata_base_type:t.base_type,metadata_interfaces:t.interfaces,metadata_constructors:t.constructors,metadata_public_member_count:t.members.length,ancestry:bases,role:engineering?'engineering_operation':modelObject?'engineering_model_object':io?'engineering_io_adapter':t.is_interface?'interface_contract':t.is_enum?'value_set':'supporting_type',engineering_capability:eligible,capability_kind:io?'io_adapter':eligible?'model_object':null,status:/\.Spiral$/.test(canonical(t.name))?'blocked':eligible?'candidate':'documented',reason:io?'Concrete public Document-owned importer/exporter with inherited Import/Export method evidence; no format or round-trip verification.':modelObject?'Concrete public ModelObject descendant with public Document constructor; includes document geometry, annotation, parameters and saved model controls, not application UI helpers. No whole-capability verification.':engineering?'Historical public engineering constructor/ancestry criterion; no whole-capability verification.':'Supporting public API type: no qualifying concrete document-object construction or grouped engineering action.'});
    if(io)g.action_members=inheritedActions(t).filter(m=>m.kind==='Method'&&['Import','Export'].includes(m.name));
    if(g.status==='blocked')g.reason='Recorded Spiral construction blocker; public metadata availability is not construction verification.';
    groups.set(key,g);
  }
  for(const [key,g] of groups)if(!actual.has(key)){g.installed_public=null;if(doc_not_installed.includes(key)){g.installed_public=false;g.role='documentation_only';g.engineering_capability=false;g.capability_kind=null;g.reason='Documented type absent from complete public metadata for this installed assembly.';}}
  for(const s of registry.symbols){const key=`${s.assembly}|${canonical(s.defining_type)}`;s.installed_type_presence=actual.has(key)?'public':assemblies.get(s.assembly)?.complete?'not_public_or_absent':'unresolved';}
  registry.capability_groups=[...groups.values(),...serviceGroups(registry,actual,assemblies)];
  refreshCapabilitySummary(registry);
  return {mode:metadata.mode,assembly_results:[...assemblies.values()].map(a=>({name:a.name,version:a.version,complete:a.complete,public_type_count:a.types.length,diagnostics:a.diagnostics})),metadata_not_documented,doc_not_installed,unresolved_documented,counts:{metadata_public_types:actual.size,documented_types:documented.size,metadata_not_documented:metadata_not_documented.length,doc_not_installed:doc_not_installed.length,unresolved_documented:unresolved_documented.length},note:'Absent public type names are installation/documentation discrepancies, not proof of unavailable CAD functionality. Incomplete loads never establish absence; public member signatures are retained only in the local metadata dump.'};
}
export async function attachDocumentationUnion(registry,records,{union_sha256,xml_symbols_sha256}={}) {
 const {classifyDocumentationUnion}=await import('./classify-documentation-union.mjs');
 const result=classifyDocumentationUnion(records,registry);
 registry.documentation_symbols=result.additions;
 registry.documentation_union={...result.summary,provenance:{union_sha256,xml_symbols_sha256,documentation_symbols_sha256:hash(JSON.stringify(result.additions)),classifier_sha256:hash(await readFile(new URL('./classify-documentation-union.mjs',import.meta.url))),domain_rules_sha256:hash(await readFile(fileURLToPath(import.meta.url))),canonicalization_rules_sha256:hash(await readFile(new URL('./documentation-union.mjs',import.meta.url)))}};
 return registry;
}
export async function buildCoverage({api=process.env.TFLEX_API_DOCS_DIR||'D:/progs/API TFLEX/tflex_api',dllDir=process.env.TFLEX_PROGRAM_DIR||'D:/Program Files/T-FLEX CAD/Program',output=project,documentationUnionIndex=process.env.TFLEX_DOCUMENTATION_UNION_INDEX}={}) {
  const inputs=[];
  async function read(file){const b=await readFile(file);inputs.push({path:file,sha256:hash(b),bytes:b.length});return b.toString('utf8').replace(/^\uFEFF/,'');}
  const jsonl=s=>s.split(/\r?\n/).filter(Boolean).map((line,i)=>{try{return JSON.parse(line);}catch{throw new Error(`Invalid JSONL at line ${i+1}`);}});
  const symbols=jsonl(await read(path.join(api,'llm','symbols.jsonl')));
  const pages=jsonl(await read(path.join(api,'llm','chm_pages.jsonl')));
  if(!symbols.length)throw new Error('No symbols found; refusing to generate an empty coverage registry.');
  const registry=buildRegistry(symbols,pages);
  for(const f of ['mcp/catalog.mjs','mcp/coverage.mjs','scripts/build-coverage.mjs','scripts/generate-engineering-queue.mjs','scripts/inspect-api-metadata.ps1','docs/SPIRAL-INPROCESS-DIAGNOSTIC.json']){try{await read(path.join(project,f));}catch(error){if(f.startsWith('docs/'))continue;throw error;}}
  let reconciliation;
  try {
    if(process.platform!=='win32')throw new Error('Passive .NET Framework reflection-only metadata inspection requires Windows.');
    await mkdir(path.join(output,'mcp'),{recursive:true});
    const metadataFile=path.join(output,'mcp','api-metadata.local.json');
    execFileSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(project,'scripts','inspect-api-metadata.ps1'),'-ProgramDirectory',dllDir,'-OutputPath',metadataFile],{encoding:'utf8',timeout:45000});
    reconciliation=reconcileMetadata(registry,JSON.parse(await read(metadataFile)));
  }catch(error){reconciliation={mode:'blocked',reason:error.message,counts:null,note:'Metadata inspection failed; documentation types are unresolved, never automatically unavailable.'};}
  const binaries=[];
  try{for(const name of (await readdir(dllDir)).filter(n=>/^TFlex.*API.*\.dll$/i.test(n))){const full=path.join(dllDir,name),b=await readFile(full);let file_version=null;try{if(process.platform==='win32')file_version=execFileSync('powershell.exe',['-NoProfile','-Command',`(Get-Item -LiteralPath '${full.replaceAll("'","''")}').VersionInfo.FileVersion`],{encoding:'utf8'}).trim();}catch{}binaries.push({name,sha256:hash(b),bytes:b.length,file_version});}}catch(error){binaries.push({unavailable:true,reason:error.code||error.message});}
  registry.metadata_reconciliation=reconciliation;
  registry.provenance={generated_utc:new Date().toISOString(),inputs,binaries,hierarchy_source:'CHM public C# declarations reconciled against installed DLL reflection-only public types, bases, interfaces, constructors and declared public member signatures. No CAD execution.',metadata_reconciliation:{mode:reconciliation.mode,counts:reconciliation.counts,assembly_results:reconciliation.assembly_results,...(reconciliation.reason?{reason:reconciliation.reason}:{})},verification_policy:'No symbol is verified automatically. Catalogue mappings preserve claims only; member mappings do not verify an entire type or overload family.'};
  if(documentationUnionIndex){const raw=await read(documentationUnionIndex);await attachDocumentationUnion(registry,jsonl(raw),{union_sha256:inputs.at(-1).sha256,xml_symbols_sha256:inputs.find(x=>/[\\/]symbols\.jsonl$/.test(x.path))?.sha256});}
  await mkdir(path.join(output,'mcp'),{recursive:true});await mkdir(path.join(output,'docs'),{recursive:true});
  await writeFile(path.join(output,'mcp','coverage-registry.json'),JSON.stringify(registry));
  const publicManifest={schema_version:1,summary:registry.summary,provenance:registry.provenance,domains:registry.summary.by_domain,statuses:registry.summary.by_status,capability_group_roles:capability_groupsCounts(registry.capability_groups),policy:registry.provenance.verification_policy};
  await writeFile(path.join(output,'docs','coverage-summary.json'),JSON.stringify(publicManifest,null,2));
  await writeEngineeringQueue(registry,path.join(output,'docs','engineering-queue.json'));
  return registry.summary;
}
function capability_groupsCounts(groups){const counts={};for(const g of groups)counts[g.role]=(counts[g.role]||0)+1;return counts;}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  buildCoverage({api:process.argv[2]||undefined,dllDir:process.argv[3]||undefined,output:process.argv[4]||undefined,documentationUnionIndex:process.argv[5]||undefined}).then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(`Coverage build failed: ${e.message}`);process.exitCode=1;});
}
