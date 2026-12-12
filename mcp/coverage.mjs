import {readFile} from 'node:fs/promises';
import {readDocumentationAccounting} from './documentation-accounting.mjs';

export const coverageStatuses = ['documented','candidate','implemented_unverified','partially_verified','verified','blocked','unavailable','deprecated','not_applicable'];
export const coverageDomains = ['3D','2D','assembly','drawing','document','io','infrastructure','interface','geometry_helper'];
export function coverageSummary(records) {
  const by_status=Object.fromEntries(coverageStatuses.map(x=>[x,0]));
  const by_domain=Object.fromEntries(coverageDomains.map(x=>[x,0]));
  for(const r of records){by_status[r.status]=(by_status[r.status]||0)+1;by_domain[r.domain]=(by_domain[r.domain]||0)+1;}
  const classified=records.filter(r=>coverageStatuses.includes(r.status)&&coverageDomains.includes(r.domain)&&r.reason).length;
  return {total_symbols:records.length,by_status,by_domain,classification_completeness:{classified,total:records.length,ratio:records.length?classified/records.length:0},symbol_verification:{verified:by_status.verified,total:records.length,ratio:records.length?by_status.verified/records.length:0},note:'Classification is documentation triage, not executable API coverage. Partial evidence never counts as verified.'};
}
export function capabilityCoverage(groups){const eligible=groups.filter(g=>g.role==='engineering_operation');const verified=eligible.filter(g=>g.status==='verified').length;return {metric:'historical_primary_operation_types',scope:'Historical narrow scope: public constructible Operation/Construction/Entity descendants. Retained for comparison; not full engineering coverage.',verified,total:eligible.length,ratio:eligible.length?verified/eligible.length:0};}
export function isEngineeringCapability(group){return group.engineering_capability===true||group.role==='engineering_operation';}
export function fullEngineeringCapabilityCoverage(groups){
 const eligible=groups.filter(isEngineeringCapability),verified=eligible.filter(g=>g.status==='verified').length;
 const by_kind={},by_domain={};for(const g of eligible){const kind=g.capability_kind||'model_object';by_kind[kind]=(by_kind[kind]||0)+1;by_domain[g.domain]=(by_domain[g.domain]||0)+1;}
 return {metric:'full_engineering_capability_coverage',scope:'Concrete document-owned ModelObject types with public Document constructor; concrete document import/export adapters with inherited action evidence; explicitly grouped document and measurement actions. Types, overloads and properties are not counted indiscriminately.',verified,total:eligible.length,ratio:eligible.length?verified/eligible.length:0,by_kind,by_domain,exclusions:['Application UI helpers, enums, interfaces and abstract or nonconstructible base types.','Low-level geometry values/builders and infrastructure remain in the symbol inventory; this denominator is not every callable API method.'],verification_policy:'No capability becomes verified from constructor availability, catalogue mappings or partial member evidence.'};
}
export async function getCoverage({summary=false,domain,status,limit=20}={}, options={}) {
  if(domain&&!coverageDomains.includes(domain))throw new Error(`Unknown coverage domain: ${domain}`);
  if(status&&!coverageStatuses.includes(status))throw new Error(`Unknown coverage status: ${status}`);
  const file=options.file||new URL('./coverage-registry.json',import.meta.url);
  let registry;
  try{registry=JSON.parse(await readFile(file,'utf8'));}catch(error){throw new Error(`Coverage registry unavailable or invalid. Run node scripts/build-coverage.mjs <local-api-docs-root> to generate it. ${error.message}`);}
  if(registry.schema_version!==1||!Array.isArray(registry.symbols)||!Array.isArray(registry.capability_groups))throw new Error('Invalid coverage registry schema. Rebuild with scripts/build-coverage.mjs.');
  const documentation_accounting=await readDocumentationAccounting(registry,options.documentationSummaryFile);
  const documentationSymbols=documentation_accounting.status==='available'&&documentation_accounting.additional_classified_symbols>0?registry.documentation_symbols:[];
  const allSymbols=[...registry.symbols,...documentationSymbols];
  const xmlSelected=registry.symbols.filter(r=>(!domain||r.domain===domain)&&(!status||r.status===status));
  const selected=allSymbols.filter(r=>(!domain||r.domain===domain)&&(!status||r.status===status));
  const groups=registry.capability_groups.filter(g=>isEngineeringCapability(g)&&(!domain||g.domain===domain)&&(!status||g.status===status));
  const take=Math.max(1,Math.min(100,Number.isFinite(Number(limit))?Math.floor(Number(limit)):20));
  const queue=groups.filter(g=>['candidate','blocked','implemented_unverified','partially_verified'].includes(g.status));
  return {status:'succeeded',documentation_accounting,xml_summary:coverageSummary(xmlSelected),summary:{...coverageSummary(selected),verified_coverage:capabilityCoverage(groups),full_engineering_capability_coverage:fullEngineeringCapabilityCoverage(groups)},global_summary:registry.summary,filters:{domain:domain||null,status:status||null},matched:selected.length,queue_counts:coverageSummary(queue).by_status,queue:summary?[]:queue.slice(0,take).map(g=>({key:g.key,type:g.type,domain:g.domain,status:g.status,reason:g.reason,capability_kind:g.capability_kind||'model_object'})),results:summary?[]:selected.slice(0,take),capability_group_count:groups.length,historical_primary_group_count:capabilityCoverage(groups).total,provenance:registry.provenance};
}
export const coverageToolDefinition={name:'tflex_get_coverage',description:'Inspect API classification, implementation evidence and remaining work. Classification completeness is separate from verified coverage.',inputSchema:{type:'object',additionalProperties:false,properties:{summary:{type:'boolean'},domain:{type:'string',enum:coverageDomains},status:{type:'string',enum:coverageStatuses},limit:{type:'integer',minimum:1,maximum:100}}}};
