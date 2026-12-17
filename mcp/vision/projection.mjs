import {contains} from './regions.mjs';

export function measureProjection(record,p){
  const f=record.body.features.find(f=>f.id===p.feature_id);
  if(!f||!['X','Y','Z'].includes(p.axis)||!p.first||!p.second||p.first.view_id===p.second.view_id)
    throw Error('Specify one feature, a common model axis and two distinct saved views');
  function measure(side){
    const view=record.body.passport.views.find(v=>v.id===side.view_id);
    if(!view?.reviewed||!f.view_ids?.includes(view.id)||!['view','section','detail'].includes(view.kind))
      throw Error('Expected reviewed orthographic views linked to '+f.id);
    if(![side.origin,side.target].every(pt=>Array.isArray(pt)&&pt.length===2&&pt.every(Number.isFinite)&&contains(view.box,pt))||
      !['x','y'].includes(side.direction)||!Number.isFinite(side.px_per_mm)||side.px_per_mm<=0)
      throw Error('Check landmarks, direction and scale');
    const i=side.direction==='x'?0:1;
    const delta=side.target[i]-side.origin[i];
    if(Math.abs(delta)<3)throw Error('Landmarks too close');
    return {view_id:view.id,mm:delta*(side.reverse?-1:1)/side.px_per_mm,px_per_mm:side.px_per_mm};
  }
  const a=measure(p.first),b=measure(p.second);
  const residual=Math.abs(a.mm-b.mm),tolerance=2/a.px_per_mm+2/b.px_per_mm;
  return {feature_id:f.id,axis:p.axis,first:a,second:b,residual_mm:residual,tolerance_mm:tolerance,
    status:residual>tolerance?'conflict':tolerance>.15*Math.max(Math.abs(a.mm),Math.abs(b.mm))?'review':'consistent_candidate'};
}
