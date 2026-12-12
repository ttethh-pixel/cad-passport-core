import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';

const domains=new Set(['3D','2D','assembly','drawing','document','io','infrastructure','interface','geometry_helper']);
const roles=new Set(['interface_contract','value_set_contract','namespace_group','notification_contract','geometry_helper_contract','interface_support_contract','engineering_parameter_contract','engineering_method_contract','engineering_type_contract','infrastructure_contract']);
const canonical=id=>id.replaceAll('+','.').replace(/\(\)$/,'');
const digest=x=>createHash('sha256').update(x).digest('hex');

// This sidecar accounts for documented symbols. It never admits executable operations.
export function validateDocumentationAccounting(registry, report) {
 const need=(ok,message)=>{if(!ok)throw Error(message);};
 const integer=x=>Number.isSafeInteger(x)&&x>=0;
 need(report?.schema_version===1,'Unsupported documentation union schema');
 const xml=report.xml?.assembly_qualified_symbols,total=report.union?.assembly_qualified_symbols,extra=report.chm?.additional_symbols;
 need([xml,total,extra].every(integer)&&xml===registry.symbols.length&&total===xml+extra,'Documentation union counts do not match classified XML registry');
 const sha=report.provenance?.symbols_sha256;
 need(typeof sha==='string'&&/^[a-f0-9]{64}$/i.test(sha),'Documentation union lacks XML fingerprint');
 need(registry.provenance?.inputs?.some(x=>/(?:^|[\\/])symbols\.jsonl$/.test(x.path||'')&&x.sha256===sha),'Documentation union XML source fingerprint differs');
 need(integer(report.chm.pages)&&integer(report.chm.api_leaf_pages)&&report.chm.api_leaf_pages<=report.chm.pages,'Invalid CHM page accounting');
 need(Array.isArray(report.chm.unresolved_leaf_pages),'Missing unresolved CHM page accounting');
 let attached=0;
 if(registry.documentation_symbols!==undefined||registry.documentation_union!==undefined){
  const additions=registry.documentation_symbols,triage=registry.documentation_union,p=triage?.provenance;
  need(Array.isArray(additions)&&triage?.schema_version===1,'Invalid documentation attachment schema');
  need(additions.length===extra&&triage.additional_symbols_classified===extra&&triage.existing_symbols_preserved===xml&&triage.classified_symbols===total&&triage.union_symbols===total&&triage.classification_ratio===1,'Documentation attachment counts differ');
  need(triage.capability_groups_unchanged===true&&triage.verification_unchanged===true,'Documentation attachment lacks scope boundary');
  need(p?.xml_symbols_sha256===sha,'Documentation attachment XML source differs');
  need(/^[a-f0-9]{64}$/i.test(report.provenance.union_sha256||'')&&p?.union_sha256===report.provenance.union_sha256,'Documentation attachment union source differs');
  need(p?.documentation_symbols_sha256===digest(JSON.stringify(additions)),'Documentation attachment content fingerprint differs');
  need(['classifier_sha256','domain_rules_sha256','canonicalization_rules_sha256'].every(k=>/^[a-f0-9]{64}$/i.test(p?.[k]||'')),'Documentation attachment lacks classification code provenance');
  const seen=new Set(registry.symbols.map(s=>`${s.assembly}|${canonical(s.id)}`));
  const knownTypes=new Set([...registry.symbols,...additions].filter(s=>typeof s.id==='string'&&s.id.startsWith('T:')).map(s=>`${s.assembly}|${canonical(s.id).slice(2)}`));
  for(const s of additions){
   need(typeof s.id==='string'&&typeof s.assembly==='string'&&s.assembly.length>0&&s.key===`${s.assembly}|${canonical(s.id)}`,'Invalid documentation symbol identity');
   need(!seen.has(s.key),'Documentation attachment overlaps XML or duplicates a symbol');seen.add(s.key);
   need(['documented','not_applicable'].includes(s.status)&&typeof s.reason==='string'&&s.reason.trim().length>0&&domains.has(s.domain),'Invalid documentation symbol classification');
   need(s.status!=='not_applicable'||s.kind==='namespace','Non-namespace documentation excluded from classification');
   need(typeof s.defining_type==='string'&&s.defining_type.length>0&&s.defining_type_resolution==='known_type_prefix'&&roles.has(s.role),'Unresolved documentation symbol type or role');
   need(({T:'type',M:'method',P:'property',F:'field',E:'event',N:'namespace'})[s.id[0]]===s.kind&&knownTypes.has(`${s.assembly}|${s.defining_type}`)&&(s.kind==='type'?s.id.slice(2)===s.defining_type:s.id.slice(2).startsWith(s.defining_type+'.')),'Documentation kind or defining type differs from identity');
   need(Array.isArray(s.operation_ids)&&s.operation_ids.length===0&&!s.engineering_capability&&!s.verified,'Documentation attachment promotes execution or verification');
   need(s.installed_member_reconciliation==='pending'&&s.version_reconciliation==='pending'&&s.execution_review==='pending','Documentation member reconciliation boundary differs');
   need(['explicit_public_documentation','explicit_nonpublic_documentation','uncertain'].includes(s.accessibility)&&s.accessibility_uncertain===(s.accessibility==='uncertain'),'Invalid documentation accessibility classification');
   need(Array.isArray(s.documentation_versions)&&Array.isArray(s.documentation_visibilities)&&Array.isArray(s.evidence)&&s.evidence.some(e=>e.kind==='chm_leaf'&&e.assembly===s.assembly&&typeof e.id==='string'&&canonical(e.id)===s.id&&typeof e.page==='string'&&/^[a-f0-9]{64}$/i.test(e.sha256||'')&&typeof e.version==='string'&&typeof e.visibility==='string'),'Documentation symbol lacks source evidence');
  }
  attached=additions.length;
 }
 return {status:'available',scope:'Canonical documentation union; separate from engineering capability and live verification counts.',xml_classified_symbols:xml,union_symbols:total,additional_classified_symbols:attached,classified_union_symbols:xml+attached,pending_union_classification:extra-attached,union_classification_ratio:total?(xml+attached)/total:0,chm_pages:report.chm.pages,chm_api_leaf_pages:report.chm.api_leaf_pages,chm_leaf_versions:report.chm.leaf_versions,unresolved_chm_leaf_pages:report.chm.unresolved_leaf_pages.length,provenance:report.provenance,note:'Additional CHM symbols retain documentation provenance only. Existing capability classifications and verification statuses are unchanged; matching installed member signatures still requires reconciliation.'};
}
export async function readDocumentationAccounting(registry,file=new URL('../docs/documentation-union-summary.json',import.meta.url)) {
 try{return validateDocumentationAccounting(registry,JSON.parse(await readFile(file,'utf8')));}
 catch(error){return {status:error.code==='ENOENT'?'not_generated':'invalid',reason:error.message,scope:'XML-only registry classification remains available; full documentation union completeness is not established.'};}
}
