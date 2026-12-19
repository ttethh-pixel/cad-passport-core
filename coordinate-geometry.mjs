import {checkRevision} from './v1.mjs';
import {isDeepStrictEqual} from 'node:util';

const point=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
const pair=p=>Array.isArray(p)&&p.length===2&&p.every(point);
const ids=a=>Array.isArray(a)&&a.length>0&&a.every(x=>typeof x==='string'&&x.trim().length>0)&&new Set(a).size===a.length;
const near=(a,b)=>Math.abs(a-b)<=5;
const inside=(b,p)=>point(p)&&p[0]>=b[0]&&p[1]>=b[1]&&p[0]<=b[0]+b[2]&&p[1]<=b[1]+b[3];
const contained=(outer,inner)=>inside(outer,inner.slice(0,2))&&inside(outer,[inner[0]+inner[2],inner[1]+inner[3]]);
const failure=reason=>({ok:false,reason});
const distanceToBox=(p,b)=>Math.hypot(Math.max(0,b[0]-p[0],p[0]-b[0]-b[2]),Math.max(0,b[1]-p[1],p[1]-b[1]-b[3]));
function leaderProved(evidence,feature,diameter){
  const group=evidence.groups.find(g=>g.source===diameter.source_ref&&g.feature_ids.includes(feature.id));
  const leader=group?.leader,row=evidence.readings.find(r=>r.id===diameter.source_ref);
  if(!leader||!row||!checkRevision(evidence.scope,leader.scope).ok||leader.view_id!==row.view_id||leader.ref!==row.id||
    !leader.segment_id||!point(leader.tip_px)||!point(leader.end_px)||!validBox(row.box)||
    distanceToBox(leader.end_px,row.box)>14)return false;
  const matches=evidence.contours.filter(c=>c.kind==='circle'&&c.status==='observed'&&c.view_id===leader.view_id&&point(c.center)&&
    Math.hypot(c.center[0]-leader.tip_px[0],c.center[1]-leader.tip_px[1])<=c.radius+5);
  return matches.length===1&&matches[0].id===leader.contour_id&&matches[0].feature_id===feature.id;
}
const validBox=b=>Array.isArray(b)&&b.length===4&&b.every(Number.isFinite)&&b[0]>=0&&b[1]>=0&&b[2]>0&&b[3]>0;
function coversSheet(zones,sheet){
  const xs=[...new Set([0,sheet.width,...zones.flatMap(z=>[z.box[0],z.box[0]+z.box[2]])])].sort((a,b)=>a-b);
  for(let i=1;i<xs.length;i++){
    const intervals=zones.filter(z=>z.box[0]<=xs[i-1]&&z.box[0]+z.box[2]>=xs[i]).map(z=>[z.box[1],z.box[1]+z.box[3]]).sort((a,b)=>a[0]-b[0]);
    let end=0;
    for(const [top,bottom] of intervals){if(top>end)return false;end=Math.max(end,bottom);}
    if(end<sheet.height)return false;
  }
  return true;
}

// All coordinates below are original-sheet pixels. The frame is established
// by the adapter independently of the model's parameter proposal.
export function coordinateFrame(evidence,frameId,parameters){
  const frames=(Array.isArray(evidence.frames)?evidence.frames:[]).filter(f=>f.id===frameId);
  if(frames.length!==1)return failure('COORDINATE_FRAME_UNPROVED');
  const [frame]=frames;
  const {axis,pixel_axis:index,sign,view_id,stock_parameter}=frame;
  const stock=parameters.get(stock_parameter),binding=stock?.binding;
  const view=evidence.views.find(v=>v.id===view_id&&v.reviewed);
  const profile=evidence.contours.find(c=>c.id===frame.profile_id&&c.view_id===view_id&&c.kind==='profile'&&c.status==='observed');
  if(!checkRevision(evidence.scope,frame.scope).ok||!view||!profile||!contained(view.box,profile.box)||
    !['X','Y','Z'].includes(axis)||![0,1].includes(index)||![1,-1].includes(sign)||
    !stock||stock.status!=='confirmed'||stock.unit!=='mm'||stock.value<=0||binding?.view_id!==view_id||binding.axis!==axis||
    !pair(binding.anchors_px)||!binding.anchors_px.every(p=>inside(view.box,p))&&
    !(binding.source_view_proof?.ok&&binding.source_view_proof.view_id===view_id&&
      isDeepStrictEqual(binding.source_view_proof.anchors_px,binding.anchors_px)&&binding.source_view_proof.contacts_px.every(p=>inside(view.box,p))))
    return failure('COORDINATE_FRAME_UNPROVED');
  const [lo,hi]=binding.anchors_px.map(p=>p[index]).sort((a,b)=>a-b);
  if(!near(lo,profile.box[index])||!near(hi,profile.box[index]+profile.box[index+2])||hi<=lo||
    !near(binding.anchors_px[0][1-index],binding.anchors_px[1][1-index]))return failure('COORDINATE_OUTER_SUPPORT_MISMATCH');
  const scale=(hi-lo)/stock.value;
  return {ok:true,frame,view,index,sign,scale,lo,hi,stock};
}

export function coordinateCandidate(evidence,requirement,option,row,parameters){
  const frame=coordinateFrame(evidence,option.frame_id,parameters);
  if(!frame.ok)return frame;
  const {index,sign,lo,hi,scale,view}=frame;
  const feature=requirement.parameter.split('.')[0],field=row.fields.find(f=>f.role==='nominal');
  if(!checkRevision(evidence.scope,option.scope).ok||option.kind!=='coordinate'||option.status!=='candidate'||
    option.view_id!==requirement.view_id||option.axis!==requirement.axis||frame.frame.axis!==option.axis||view.id!==option.view_id||
    !pair(option.anchors_px)||!ids(option.extension_ids)||option.extension_ids.length!==2||
    !['min','max'].includes(option.from)||!ids(option.contour_ids)||!field||field.unit!=='mm'||field.value<=0||
    field.value>=frame.stock.value||row.kind!=='linear'||row.original.role!=='location'||
    !option.anchors_px.every(p=>inside(view.box,p))||!near(option.anchors_px[0][1-index],option.anchors_px[1][1-index]))
    return failure('COORDINATE_SUPPORT_UNPROVED');
  const fromLow=(option.from==='min')===(sign===1);
  const datum=fromLow?lo:hi;
  const direction=fromLow?1:-1;
  const [base,target]=option.anchors_px.map(p=>p[index]);
  const baseIndex=frame.stock.binding.anchors_px.findIndex(p=>near(p[index],datum));
  const profile=evidence.contours.find(c=>c.id===frame.frame.profile_id);
  const contact=option.base_contact_px;
  const physicallySameEdge=option.base_profile_id===profile.id&&point(contact)&&near(contact[index],datum)&&
    near(contact[index],base)&&contact[1-index]>=profile.box[1-index]-5&&contact[1-index]<=profile.box[1-index]+profile.box[3-index]+5;
  if(baseIndex<0||option.extension_ids[0]!==frame.stock.binding.extension_ids[baseIndex]&&!physicallySameEdge)
    return failure('COORDINATE_BASE_EXTENSION_MISMATCH');
  if(!near(base,datum)||!near(target,datum+direction*field.value*scale)||target<=lo||target>=hi)
    return failure('COORDINATE_BASE_OR_SCALE_MISMATCH');
  const members=evidence.contours.filter(c=>c.feature_id===feature&&c.view_id===view.id&&c.kind==='circle'&&c.status==='observed');
  const matching=members.filter(c=>point(c.center)&&near(c.center[index],target)).map(c=>c.id).sort();
  if(!isDeepStrictEqual(matching,[...option.contour_ids].sort()))return failure('COORDINATE_TARGET_MISMATCH');
  return {ok:true,frame_id:option.frame_id,from:option.from,contour_ids:option.contour_ids,stock_parameter:frame.frame.stock_parameter,
    scale_px_per_mm:scale,datum_px:datum,target_px:target,pixel_axis:index,sign,
    base_profile_id:option.base_profile_id,base_contact_px:option.base_contact_px,
    stock_anchors_px:structuredClone(frame.stock.binding.anchors_px),profile_box:structuredClone(profile.box),
    contour_geometry:members.filter(c=>matching.includes(c.id)).map(c=>({id:c.id,center:c.center,radius:c.radius,box:c.box})).sort((a,b)=>a.id.localeCompare(b.id))};
}

// Every listed coordinate, including derived mirror coordinates, is checked
// against a specific observed circle and its independently established frame.
function stockProjectionIssues(feature,profiles,parameters){
  const issues=[];
  for(const profile of profiles){
    const views=(Array.isArray(feature.projections)?feature.projections:[]).filter(v=>v.profile_id===profile.id&&v.view_id===profile.view_id);
    const rows=views.length===1?views[0].dimensions:null;
    if(!Array.isArray(rows)||rows.length!==2||new Set(rows.map(r=>r.pixel_axis)).size!==2||new Set(rows.map(r=>r.parameter)).size!==2){
      issues.push({code:'GEOMETRY_STOCK_PROJECTION_UNPROVED',id:profile.id});continue;
    }
    const scales=[];let localProof=false;
    for(const row of rows){
      const p=parameters.get(row.parameter),i=row.pixel_axis;
      if(!feature.dimensions.includes(row.parameter)||!p||p.status!=='confirmed'||p.value<=0||![0,1].includes(i)||!pair(row.anchors_px)||
        !near(row.anchors_px[0][1-i],row.anchors_px[1][1-i]))continue;
      const [lo,hi]=row.anchors_px.map(a=>a[i]).sort((a,b)=>a-b);
      if(!near(lo,profile.box[i])||!near(hi,profile.box[i+2]+profile.box[i]))continue;
      if(p.binding?.view_id===profile.view_id&&pair(p.binding.anchors_px)){
        const support=p.binding.anchors_px.map(a=>a[i]).sort((a,b)=>a-b);
        if(!near(support[0],lo)||!near(support[1],hi))continue;
        localProof=true;
      }
      scales.push((hi-lo)/p.value);
    }
    if(!localProof||scales.length!==2||Math.abs(scales[0]-scales[1])>.06*Math.max(...scales))
      issues.push({code:'GEOMETRY_STOCK_PROJECTION_CONFLICT',id:profile.id,view_id:profile.view_id});
  }
  return issues;
}

export function geometryCompleteness(evidence,parameters){
  const review=evidence.geometry_review;
  if(!review||!checkRevision(evidence.scope,review.scope).ok||!ids(review.view_ids)||!ids(review.contour_ids)||
    !ids(review.reading_ids)||!Array.isArray(review.features)||!Array.isArray(review.contours))return [{code:'GEOMETRY_REVIEW_REQUIRED'}];
  const issues=[];
  const issue=(code,details={})=>issues.push({code,...details});
  const actual=evidence.contours.map(c=>c.id);
  const geometrySignature=c=>[c.kind,c.status,c.feature_id,c.view_id,c.box,c.center,c.radius,c.form];
  if(!ids(review.contours.map(c=>c?.id))||!isDeepStrictEqual(review.contours.map(c=>c.id).sort(),[...review.contour_ids].sort()))
    issue('GEOMETRY_INVENTORY_INVALID');
  for(const c of evidence.contours){
    const expected=review.contours.find(o=>o?.id===c.id);
    if(!expected||!isDeepStrictEqual(geometrySignature(expected),geometrySignature(c))||(!checkRevision(evidence.scope,c.scope).ok||!checkRevision(evidence.scope,expected.scope).ok))
      issue('GEOMETRY_CONTOUR_CHANGED',{id:c.id,view_id:c.view_id});
  }
  for(const id of review.reading_ids)if(!evidence.readings.some(r=>r.id===id))issue('GEOMETRY_READING_MISSING',{ref:id});
  for(const row of evidence.readings){
    if(!review.reading_ids.includes(row.id))issue('GEOMETRY_READING_UNREVIEWED',{ref:row.id});
    if(!checkRevision(evidence.scope,row.scope).ok)issue('GEOMETRY_READING_SCOPE_MISMATCH',{ref:row.id});
  }
  for(const id of review.contour_ids)if(!actual.includes(id))issue('GEOMETRY_CONTOUR_MISSING',{id});
  for(const id of actual)if(!review.contour_ids.includes(id))issue('GEOMETRY_CONTOUR_UNREVIEWED',{id});
  for(const view of evidence.views)if(!review.view_ids.includes(view.id)||!view.reviewed)issue('GEOMETRY_VIEW_UNREVIEWED',{view_id:view.id});
  for(const id of review.view_ids)if(!evidence.views.some(v=>v.id===id))issue('GEOMETRY_VIEW_MISSING',{view_id:id});
  const zones=review.zones;
  if(!Array.isArray(zones)||!ids(zones.map(z=>z.id))||zones.some(z=>!checkRevision(evidence.scope,z.scope).ok||z.status!=='reviewed'||
    !z.receipt||!validBox(z.box)||!contained([0,0,evidence.sheet.width,evidence.sheet.height],z.box)||!Array.isArray(z.reading_ids)||
    z.reading_ids.some(id=>!review.reading_ids.includes(id))))issue('GEOMETRY_ZONE_REVIEW_UNPROVED');
  else {
    if(!coversSheet(zones,evidence.sheet))issue('GEOMETRY_SHEET_NOT_COVERED');
    for(const id of review.reading_ids)if(!zones.some(z=>z.reading_ids.includes(id)))issue('GEOMETRY_READING_ZONE_MISSING',{ref:id});
    for(const view of evidence.views)if(!zones.some(z=>z.view_id===view.id&&contained(z.box,view.box)))issue('GEOMETRY_VIEW_ZONE_MISSING',{view_id:view.id});
  }
  const featureIds=review.features.map(f=>f?.id);
  if(!ids(featureIds))return [...issues,{code:'GEOMETRY_FEATURE_CATALOGUE_INVALID'}];
  for(const c of evidence.contours){
    if(c.status==='excluded'&&c.exclusion_proof)continue;
    const view=evidence.views.find(v=>v.id===c.view_id&&v.reviewed);
    if(c.status!=='observed'||!view||!contained(view.box,c.box)||!featureIds.includes(c.feature_id))
      issue('GEOMETRY_CONTOUR_UNPROVED',{id:c.id,view_id:c.view_id});
  }
  for(const feature of review.features){
    const own=evidence.contours.filter(c=>c.feature_id===feature.id&&c.status==='observed');
    const known=key=>parameters.get(key);
    if(!ids(feature.contour_ids)||!isDeepStrictEqual(own.map(c=>c.id).sort(),[...feature.contour_ids].sort())||!own.length)
      issue('GEOMETRY_FEATURE_CONTOURS_MISMATCH',{feature_id:feature.id});
    if(feature.kind==='stock'){
      if(own.some(c=>c.kind!=='profile'||c.form!=='rectangle')||!Array.isArray(feature.dimensions)||feature.dimensions.length!==3||
        new Set(feature.dimensions.map(id=>known(id)?.binding?.axis)).size!==3||
        feature.dimensions.some(id=>typeof id!=='string'||!id.startsWith(feature.id+'.')||known(id)?.status!=='confirmed'))
        issue('GEOMETRY_STOCK_UNPROVED',{feature_id:feature.id});
      else issues.push(...stockProjectionIssues(feature,own,parameters));
      continue;
    }
    const diameter=known(feature.diameter_parameter);
    if(feature.kind!=='hole'||!feature.diameter_parameter?.startsWith(feature.id+'.')||
      diameter?.binding?.kind!=='contour_group'||diameter.status!=='confirmed'||diameter.value<=0||own.some(c=>c.kind!=='circle')){
      issue('GEOMETRY_FEATURE_UNSUPPORTED_OR_UNPROVED',{feature_id:feature.id});continue;
    }
    if(!leaderProved(evidence,feature,diameter))issue('GEOMETRY_DIAMETER_LEADER_UNPROVED',{feature_id:feature.id});
    const through=known(feature.through_parameter);
    if(!feature.through_parameter?.startsWith(feature.id+'.')||through?.value!==true||through.status!=='confirmed'||
      through.source_ref!==diameter.source_ref+'.through')issue('HOLE_EXTENT_UNPROVED',{feature_id:feature.id});
    for(const c of own){
      const locations=(Array.isArray(feature.locations)?feature.locations:[]).filter(l=>l.contour_id===c.id);
      const axes=new Set(),pixelAxes=new Set();
      for(const location of locations){
        const p=known(location.parameter),frame=coordinateFrame(evidence,location.frame_id,parameters);
        if(!frame.ok||frame.view.id!==c.view_id||!location.parameter?.startsWith(feature.id+'.')||
          !['min','center'].includes(location.origin)||!p||!['confirmed','derived'].includes(p.status)||p.unit!=='mm'||
          !point(c.center)||!Number.isFinite(c.radius)||c.radius<=0){issue('GEOMETRY_LOCATION_UNPROVED',{id:c.id,parameter:location.parameter});continue;}
        const {index,sign,lo,hi,scale}=frame;
        const origin=location.origin==='center'?(lo+hi)/2:sign===1?lo:hi;
        if(axes.has(frame.frame.axis)||pixelAxes.has(index)||Math.abs(c.center[index]-(origin+sign*p.value*scale))>5||
          Math.abs(c.radius*2-diameter.value*scale)>5||c.center[index]-c.radius<lo-5||c.center[index]+c.radius>hi+5){
          issue('GEOMETRY_LOCATION_OR_DIAMETER_CONFLICT',{id:c.id,parameter:location.parameter});continue;
        }
        axes.add(frame.frame.axis);pixelAxes.add(index);
      }
      if(axes.size!==2)issue('GEOMETRY_LOCATION_INCOMPLETE',{id:c.id});
    }
  }
  for(const id of parameters.keys())if(!featureIds.includes(id.split('.')[0]))issue('GEOMETRY_PARAMETER_FEATURE_UNKNOWN',{parameter:id});
  return issues;
}
