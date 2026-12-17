import {createHash} from 'node:crypto';

function sameRegion([x,y,w,h],[a,b,c,d]){
 const overlap=Math.max(0,Math.min(x+w,a+c)-Math.max(x,a))*Math.max(0,Math.min(y+h,b+d)-Math.max(y,b));
 return overlap>=.8*Math.min(w*h,c*d)&&overlap>=.5*(w*h+c*d-overlap);
}

export function supportViews(projections,geometricViews){
 const matches=new Map(projections.map(view=>[view.id,geometricViews.filter(other=>sameRegion(view.box,other.box))]));
 return new Map([...matches].flatMap(([id,options])=>{
  if(options.length!==1)return [];
  const [view]=options;
  const competitors=[...matches.values()].filter(rows=>rows.some(other=>other.id===view.id));
  return competitors.length===1?[[id,view.id]]:[];
 }));
}

// The existing sheet analysis owns the geometric tests. IDs identify its
// observations in this source revision and confer no admission by themselves.
export function supportOptions(record,analysis,views){
 const ambiguous=new Set(analysis.dimensions.ambiguous);
 return analysis.dimensions.links.filter(link=>link.ref&&views.has(link.view_id)).slice(0,48).map(link=>{
  const option={ref:link.ref,view_id:views.get(link.view_id),projection_view_id:link.view_id,axis:link.axis,kind:link.kind,
   anchors_px:link.anchors,supports:link.supports,extension_ids:link.extensions,
   ...(link.outer_support&&{outer_support:link.outer_support,shaft_segments:link.shaft_segments}),
   status:!ambiguous.has(link.label_id)&&link.status==='candidate'?'candidate':'review'};
  const id=createHash('sha256').update(JSON.stringify([record.drawing_id,record.source?.sha256,record.revision,option])).digest('hex').slice(0,16);
  return {id,...option};
 });
}

export function supportForParameter(options,{support_id,ref,view,axis}){
 const eligible=options.filter(row=>row.ref===ref&&row.status==='candidate'&&row.kind==='overall'&&row.axis===axis);
 const found=eligible.length===1?eligible[0]:undefined;
 if(found?.id!==support_id||found?.view_id!==view||found?.anchors_px?.length!==2||
   found?.extension_ids?.length!==2||new Set(found.extension_ids).size!==2||found.extension_ids.some(id=>!id))return;
 return found;
}

export function supportLocator(option){
 return `Вид ${option.view_id}. Наружные опоры по оси ${option.axis}. Выносные ${option.extension_ids.join(' и ')}.`;
}

export function validateSupportSelections(evidence,options){
 for(const row of evidence){
  if(!row||!Object.hasOwn(row,'support_id'))continue;
  const option=options.find(option=>option.id===row.support_id);
  const envelopeAxis=/^(?:f\d+\.)?([xyz])$/i.exec(row.parameter??'')?.[1].toUpperCase();
  const wrongEnvelope=envelopeAxis&&option&&(option.axis!==envelopeAxis||option.kind!=='overall');
  if(!option||option.status!=='candidate'||option.ref!==row.ref||option.view_id!==row.view||wrongEnvelope)
   throw Error('SUPPORT_SELECTION_MISMATCH: выбери ID для этой надписи и вида в catalogue текущей ревизии. Спорные опоры требуют отдельной сверки.');
 }
}
