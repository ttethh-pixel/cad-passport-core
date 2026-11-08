import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {canonicalDocumentationId} from './documentation-union.mjs';
import {classifyDomain} from './build-coverage.mjs';

const canonicalKey=(assembly,id)=>`${assembly}|${canonicalDocumentationId(id)}`;
const kinds={T:'type',M:'method',P:'property',F:'field',E:'event',N:'namespace'};
const countBy=(xs,key)=>Object.fromEntries([...xs.reduce((m,x)=>m.set(x[key]??'unresolved',(m.get(x[key]??'unresolved')||0)+1),new Map())].sort(([a],[b])=>a.localeCompare(b)));
function roleFor(kind,domain,typeMetadata){
 if(typeMetadata?.metadata_is_interface||typeMetadata?.declaration_kind==='interface')return ['interface_contract','Existing passive type metadata identifies an interface; the member is a contract, not a concrete operation.'];
 if(kind==='type'&&(typeMetadata?.metadata_is_enum||typeMetadata?.declaration_kind==='enum'))return ['value_set_contract','Existing passive type metadata identifies an enum; values do not establish executable capabilities.'];
 if(kind==='namespace')return ['namespace_group','Namespace groups documentation; no executable action.'];
 if(kind==='event')return ['notification_contract','Event documentation identifies a notification contract; subscription and lifecycle require separate review.'];
 if(domain==='geometry_helper')return ['geometry_helper_contract','Existing domain rules place this type in geometry/math helpers; no CAD construction is inferred.'];
 if(domain==='interface')return ['interface_support_contract','Existing domain rules place this type in application UI/command support; this is not an engineering-operation claim.'];
 if(['3D','2D','drawing','assembly','document','io'].includes(domain)){
  if(kind==='property'||kind==='field')return ['engineering_parameter_contract','Document/model domain and property/field kind identify a parameter or data contract; writability, units and effects remain unreviewed.'];
  if(kind==='method')return ['engineering_method_contract','Document/model domain and method kind identify an engineering-facing contract; construction, overload behavior and execution remain unreviewed.'];
  return ['engineering_type_contract','Document/model domain identifies an engineering-facing type contract; constructibility and capability membership are not inferred.'];
 }
 return ['infrastructure_contract','Existing domain rules classify this as supporting infrastructure; no engineering action is inferred.'];
}
export function classifyDocumentationUnion(records,existingRegistry){
 if(!Array.isArray(records)||!Array.isArray(existingRegistry?.symbols))throw new Error('Union records and registry symbols are required');
 const oldByCanonical=new Map(),knownTypes=new Set(),seen=new Set();
 for(const s of existingRegistry.symbols){
  const k=canonicalKey(s.assembly,s.id);if(oldByCanonical.has(k))throw new Error(`Existing canonical key collision: ${k}`);oldByCanonical.set(k,s);
  if(s.id.startsWith('T:'))knownTypes.add(canonicalKey(s.assembly,s.id).replace('|T:','|'));
 }
 for(const r of records){
  if(!r.assembly||!r.id||r.key!==canonicalKey(r.assembly,r.id))throw new Error('Union record has invalid canonical identity');
  if(seen.has(r.key))throw new Error(`Duplicate union key: ${r.key}`);seen.add(r.key);
  if(r.id.startsWith('T:'))knownTypes.add(`${r.assembly}|${r.id.slice(2)}`);
 }
 for(const k of oldByCanonical.keys())if(!seen.has(k))throw new Error(`Union omits existing symbol: ${k}`);
 const groups=new Map((existingRegistry.capability_groups||[]).filter(g=>g.assembly&&typeof g.type==='string').map(g=>[`${g.assembly}|${g.type.replaceAll('+','.')}`,g]));
 const additions=[];
 for(const r of records){
  if(oldByCanonical.has(r.key))continue;
  const kind=kinds[r.id[0]]||'member',body=r.id.slice(2).split('(')[0].split('~')[0];
  let definingType=kind==='type'?body:body.slice(0,body.lastIndexOf('.'));
  if(kind!=='type')while(definingType&&!knownTypes.has(`${r.assembly}|${definingType}`)){const i=definingType.lastIndexOf('.');definingType=i<0?'':definingType.slice(0,i);}
  const resolution=definingType?'known_type_prefix':'unresolved';
  const domain=definingType?classifyDomain(definingType,r.assembly):'unresolved';
  const typeMetadata=groups.get(`${r.assembly}|${definingType}`),[role,roleReason]=roleFor(kind,domain,typeMetadata);
  const evidence=structuredClone(r.provenance||[]),chm=evidence.filter(e=>e.kind==='chm_leaf');
  const versions=[...new Set(chm.map(e=>e.version).filter(Boolean))].sort(),visibilities=[...new Set(chm.map(e=>e.visibility||'unspecified'))].sort();
  const accessibility=visibilities.length===1&&visibilities[0]==='public'?'explicit_public_documentation':visibilities.length===1&&['protected','protected internal','private protected','private','internal'].includes(visibilities[0])?'explicit_nonpublic_documentation':'uncertain';
  additions.push({key:r.key,id:r.id,assembly:r.assembly,kind,defining_type:definingType||null,defining_type_resolution:resolution,domain,role,status:kind==='namespace'?'not_applicable':'documented',reason:`${roleReason} Documentation-only union triage; no installed-member availability, constructibility or live-verification claim.`,operation_ids:[],evidence,documentation_versions:versions,documentation_visibilities:visibilities,accessibility,accessibility_uncertain:accessibility==='uncertain',installed_member_reconciliation:'pending',version_reconciliation:'pending',execution_review:'pending'});
 }
 const symbols=[...existingRegistry.symbols,...additions];
 return {symbols,additions,summary:{schema_version:1,policy:'Documentation triage only; existing XML records are preserved exactly. Engineering capability groups and verification are unchanged.',union_symbols:records.length,classified_symbols:symbols.length,existing_symbols_preserved:existingRegistry.symbols.length,additional_symbols_classified:additions.length,classification_ratio:records.length?symbols.length/records.length:0,additional_by_kind:countBy(additions,'kind'),additional_by_domain:countBy(additions,'domain'),additional_by_role:countBy(additions,'role'),additional_by_status:countBy(additions,'status'),additional_by_accessibility:countBy(additions,'accessibility'),unresolved_defining_type:additions.filter(s=>s.defining_type_resolution==='unresolved').length,pending_installed_member_reconciliation:additions.length,pending_version_reconciliation:additions.length,capability_groups_unchanged:true,verification_unchanged:true}};
}
export async function generateDocumentationTriage({unionFile,registryFile,summaryFile,localIndexFile}={}){
 if(!unionFile||!registryFile||!summaryFile||!localIndexFile)throw new Error('unionFile, registryFile, summaryFile and localIndexFile are required');
 const unionBytes=await readFile(unionFile),registryBytes=await readFile(registryFile);
 const records=unionBytes.toString('utf8').replace(/^\uFEFF/,'').split(/\r?\n/).filter(Boolean).map(JSON.parse),registry=JSON.parse(registryBytes.toString('utf8').replace(/^\uFEFF/,''));
 const result=classifyDocumentationUnion(records,registry),hash=b=>createHash('sha256').update(b).digest('hex');
 result.summary.provenance={union_sha256:hash(unionBytes),registry_sha256:hash(registryBytes),classifier_sha256:hash(await readFile(fileURLToPath(import.meta.url))),domain_rules_sha256:hash(await readFile(new URL('./build-coverage.mjs',import.meta.url))),canonicalization_rules_sha256:hash(await readFile(new URL('./documentation-union.mjs',import.meta.url)))};
 await mkdir(path.dirname(summaryFile),{recursive:true});await mkdir(path.dirname(localIndexFile),{recursive:true});
 await writeFile(summaryFile,JSON.stringify(result.summary,null,2)+'\n');await writeFile(localIndexFile,result.symbols.map(s=>JSON.stringify(s)).join('\n')+'\n');
 return result.summary;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [unionFile,registryFile,summaryFile,localIndexFile]=process.argv.slice(2);
 generateDocumentationTriage({unionFile,registryFile,summaryFile,localIndexFile}).then(s=>console.log(JSON.stringify(s))).catch(e=>{console.error(JSON.stringify({status:'failed',operation:'documentation_union_triage',reason:e.message}));process.exitCode=1;});
}
