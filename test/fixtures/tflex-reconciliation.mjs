export function savedTflexReconciliation(data){
 const r=data.reconciliation;
 const scope={...data.scope,revision:r.checked_revision};
 const scoped=revision=>({...scope,revision});
 const anchors_px=[r.support.datum_endpoint_px,r.support.centre_endpoint_px],extension_ids=r.support.extensions;
 const original={id:r.original.id,raw:r.original.text,kind:r.original.kind,role:r.original.role,box:r.original.box,view_id:r.view_id,scope:scoped(r.sources.operator.revision)};
 const same={ref:original.id,view_id:r.view_id,box:r.original.box,question_id:r.question_id,axis:'Y',anchors_px,extension_ids};
 // The saved operator and addressed reading receipts were independently
 // checked in the original assisted session. Reuse them as trusted fixtures.
 const operator={...same,scope:scoped(r.sources.operator.revision),actor:'operator',operator_confirmed:r.sources.operator.confirmation==='operator_reported',decision:'observation',value:r.sources.operator.value,unit:r.sources.operator.unit};
 const readback={...same,scope:scoped(r.sources.addressed_readback.revision),actor:'addressed_reader',review_only:r.sources.addressed_readback.review_only,
   raw:r.sources.addressed_readback.text,role:r.sources.addressed_readback.role,kind:r.sources.addressed_readback.kind};
 const support={...same,scope,axis:'Y',scale_px_per_mm:r.support.px_per_mm,scale_sources:r.support.scale_sources};
 return {scope,original,operator,readback,support,question_id:r.question_id,candidate_id:r.candidate.id};
}
