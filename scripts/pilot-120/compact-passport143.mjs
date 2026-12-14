const text=value=>typeof value==='string'&&value.trim().length>0;
const inside=([x,y,w,h],[width,height])=>[x,y,w,h].every(Number.isSafeInteger)&&x>=0&&y>=0&&w>0&&h>0&&x+w<=width&&y+h<=height;

export function compactPassport143(payload,metrics,prepared){
  const matches=row=>row.drawing_id===prepared?.drawing_id&&row.revision===prepared?.revision;
  const rows=(metrics??[]).flatMap(row=>row.compact_evidence??[]).filter(matches);
  const views=new Set(rows.flatMap(row=>row.view_ids??[]));
  const labels=new Set(rows.flatMap(row=>row.label_ids??[]));
  const size=[prepared?.source?.width,prepared?.source?.height];
  const issues=[];
  if(!prepared?.drawing_id||!Number.isSafeInteger(prepared?.revision)||!views.size||
     !Array.isArray(size)||size.length!==2||!size.every(n=>Number.isSafeInteger(n)&&n>0))issues.push('MISSING_RECEIPTS');
  const viewOK=id=>views.has(id);
  const regionOK=box=>Array.isArray(box)&&box.length===4&&Array.isArray(size)&&inside(box,size);
  if(!payload.views.length||payload.views.some(row=>!viewOK(row?.view_id)||!text(row?.role))||
     new Set(payload.views.map(row=>row?.view_id)).size!==payload.views.length)issues.push('UNKNOWN_OR_REPEATED_VIEW');
  const presented=new Set(payload.views.map(row=>row?.view_id));
  let parameters=0;
  for(const feature of payload.features){
    if(!text(feature?.name)||!presented.has(feature?.view_id)||!Array.isArray(feature?.parameters)){
      issues.push('INVALID_FEATURE');
      continue;
    }
    for(const param of feature.parameters){
      parameters++;
      if(!text(param?.name)||!text(param?.literal)||!labels.has(param?.label_id))issues.push('UNBOUND_PARAMETER');
    }
  }
  if(payload.unresolved.some(q=>!presented.has(q?.view_id)||!text(q?.question)||
     !(labels.has(q?.label_id)||regionOK(q?.box_px))))issues.push('UNBOUND_QUESTION');
  if(payload.status==='PASSPORT_FOR_REVIEW'&&(!payload.features.length||!parameters||payload.unresolved.length)||
     payload.status==='NEEDS_EVIDENCE'&&!payload.unresolved.length)issues.push('INCOMPLETE_OUTCOME');
  return {ok:!issues.length,issues:[...new Set(issues)],parameters,issued_labels:labels.size,issued_views:views.size};
}
