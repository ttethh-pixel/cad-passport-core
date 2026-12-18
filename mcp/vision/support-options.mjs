import {createHash} from 'node:crypto';
import {checkSupportId} from './passport-core/v1.mjs';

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

export function supportForParameter(options,request){
 return checkSupportId(options,request,{overallPair:true}).support;
}

export function supportLocator(option){
 return `Вид ${option.view_id}. Наружные опоры по оси ${option.axis}. Выносные ${option.extension_ids.join(' и ')}.`;
}

export function validateSupportSelections(evidence,options){
 for(const row of evidence){
  if(!row||!Object.hasOwn(row,'support_id'))continue;
  const axis=/^(?:f\d+\.)?([xyz])$/i.exec(row.parameter??'')?.[1].toUpperCase();
  if(!checkSupportId(options,{support_id:row.support_id,ref:row.ref,view:row.view,axis}).ok)
   throw Error('SUPPORT_SELECTION_MISMATCH: выбери ID для этой надписи и вида в catalogue текущей ревизии. Спорные опоры требуют отдельной сверки.');
 }
}
