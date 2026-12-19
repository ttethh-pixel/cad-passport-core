const planes={front:'XZ',back:'XZ',top:'XY',bottom:'XY',left:'YZ',right:'YZ'};
const minCoverage=.85;
const maxAspectError=.05;
const maxUnmatchedRun=11;

function compareSize(expected,observation,documentId,revision){
  const document=observation?.context?.document,m=observation?.measurement;
  if(document?.document_id!==documentId||document.revision!==revision)
    return {status:'insufficient',code:'NATIVE_MEASUREMENT_REVISION_UNAVAILABLE'};
  if(!Array.isArray(expected)||expected.length!==3||!expected.every(v=>Number.isFinite(v)&&v>0))
    return {status:'insufficient',code:'PASSPORT_SIZE_UNAVAILABLE'};
  if(m?.valid!==true||!Array.isArray(m.size_mm)||m.size_mm.length!==3||
     !m.size_mm.every(v=>Number.isFinite(v)&&v>0)||!Number.isInteger(m.body_count))
    return {status:'insufficient',code:'NATIVE_SOLID_MEASUREMENT_UNAVAILABLE'};
  const tolerances=expected.map(v=>Math.max(.02,v*.0001));
  const delta=m.size_mm.map((v,i)=>v-expected[i]);
  const match=m.body_count===1&&delta.every((v,i)=>Math.abs(v)<=tolerances[i]);
  return {status:match?'verified':'inconsistent',...(!match&&{code:'PASSPORT_NATIVE_SIZE_OR_BODY_COUNT'}),
    expected_mm:expected,actual_mm:m.size_mm,delta_mm:delta,tolerance_mm:tolerances,body_count:m.body_count,
    volume_mm3:Number.isFinite(m.volume_mm3)?m.volume_mm3:null};
}

export function reverseProjection({approved,ir,sourceViews,request,comparison,observation}){
  if(!approved)return {status:'insufficient',code:'PASSPORT_REVIEW_REQUIRED'};
  const dimensions=compareSize(ir?.size_mm,observation,comparison.document_id,comparison.expected_revision);
  const usedIds=new Set(),usedPlanes=new Set(),checks=[];
  for(const match of comparison.matches){
    const spec=request?.find(item=>item.view===match.view);
    const id=spec?.view_id??match.candidates?.[0]?.view_id;
    const plane=planes[match.view];
    const source=sourceViews.find(view=>view.id===id&&view.reviewed&&view.kind==='view');
    const frames=(ir?.frames??[]).filter(frame=>frame.view_id===id);
    const axes=frames[0]?.axes?.map(axis=>axis.replace(/^-/,'')).join('');
    const candidate=match.candidates?.[0];
    const row={native_view:match.view,view_id:id,plane};
    if(!source||frames.length!==1||axes!==plane||spec?.box||usedIds.has(id)||usedPlanes.has(plane)||
       match.ambiguous||id!==candidate?.view_id||!candidate.direct){
      checks.push({...row,status:'insufficient',code:'ORTHOGRAPHIC_PAIR_NOT_PROVEN'});
      continue;
    }
    usedIds.add(id);
    usedPlanes.add(plane);
    const {found,coverage,largest_missing_px,largest_extra_px}=candidate.direct;
    const pass=found>=minCoverage&&coverage>=minCoverage&&candidate.ratio_error<=maxAspectError&&
      largest_missing_px<=maxUnmatchedRun&&largest_extra_px<=maxUnmatchedRun;
    checks.push({...row,status:pass?'verified':'inconsistent',...(!pass&&{code:'PROJECTION_CONTOUR_MISMATCH'}),
      missing_fraction:1-coverage,extra_fraction:1-found,largest_missing_px,largest_extra_px,aspect_error:candidate.ratio_error});
  }
  const insufficient=dimensions.status==='insufficient'||!comparison.complete||usedPlanes.size!==3||
    checks.some(check=>check.status==='insufficient');
  return {
    status:dimensions.status==='inconsistent'||checks.some(check=>check.status==='inconsistent')?
      'inconsistent':insufficient?'insufficient':'verified',
    scope:'native_extents_and_visible_contours',dimensions,checks,
    limits:{required_planes:3,min_coverage_each_direction:minCoverage,max_log_aspect_error:maxAspectError,raster_tolerance_px:2,max_unmatched_component_px:maxUnmatchedRun}
  };
}
