/** Refresh only authenticated input handles after the workflow's own confirmed steps. */
export function captureInputRefs(value,document,found=new Map()) {
 if(Array.isArray(value)){for(const v of value)captureInputRefs(v,document,found);return found;}
 if(!value||typeof value!=='object')return found;
 if('document_id'in value&&'kind'in value&&'id'in value&&'revision'in value){
  if(value.document_id!==document.document_id||value.revision!==document.revision)throw Error('STALE_WORKFLOW_INPUT');
  if(!['operation','profile','node','plane','path','sketch','lcs'].includes(value.kind))throw Error('WORKFLOW_TOPOLOGY_REF_NOT_REFRESHABLE');
  found.set(value.kind+':'+value.id,structuredClone(value));return found;
 }
 for(const v of Object.values(value))captureInputRefs(v,document,found);return found;
}
export function resolveWorkflowRefs(value,context,stepRefs,inputs){
 if(Array.isArray(value))return value.map(v=>resolveWorkflowRefs(v,context,stepRefs,inputs));
 if(!value||typeof value!=='object')return value;
 let ref;
 if('$step'in value){ref=stepRefs[value.$step];if(!ref)throw Error('STEP_OBJECT_MISSING');}
 else if('document_id'in value&&'kind'in value&&'id'in value&&'revision'in value){ref=inputs.get(value.kind+':'+value.id);if(!ref||ref.document_id!==value.document_id||ref.revision!==value.revision)throw Error('UNAUTHORIZED_WORKFLOW_REF');}
 if(ref){
  if(ref.document_id!==context.document.document_id)throw Error('DOCUMENT_MISMATCH');
  const objects=['operations','profiles','nodes','planes','paths','sketches','lcss'].flatMap(k=>context[k]||[]);
  const object=objects.find(o=>o.ref?.id===ref.id&&o.ref?.kind===ref.kind);
  if(!object)throw Error('WORKFLOW_OBJECT_MISSING');return structuredClone(object.ref);
 }
 return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,resolveWorkflowRefs(v,context,stepRefs,inputs)]));
}
