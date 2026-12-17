export function drawingInkConflicts(layout) {
  const overlaps = layout.rendered_annotation_ink?.overlaps ?? [];
  return overlaps.filter(pair => ['nonlinear_overlap', 'straight_contact', 'point_contact'].includes(pair.kind));
}

export function describeDrawingConflicts(layout) {
  return drawingInkConflicts(layout).map(pair => {
    const annotations = (layout.dimensions ?? []).filter(item => pair.object_ids.includes(item.object_id));
    const views = (layout.views ?? []).filter(view => annotations.some(item =>
      item.linked_outline_ids?.some(outline => view.contours?.some(contour => contour.outline_id === outline))));
    return {
      ...pair, page_name: layout.page_name,
      dimensions: annotations.map(item => ({object_id:item.object_id, type:item.native_type, value:item.value})),
      views: views.map(view => ({object_id:view.object_id, name:view.name}))
    };
  });
}

export function drawingInkClearance(layout) {
  return {
    status:drawingInkConflicts(layout).length?'contact_detected':'positive_gap_not_measured',
    pixels_per_mm:layout.rendered_annotation_ink?.pixels_per_mm
  };
}

export function sameNativeDrawingDimensions(before, after) {
  const identity = dimensions => (dimensions ?? []).map(d => [d.object_id, d.native_type,
    Number.isFinite(d.value)?Math.round(d.value*1e6):d.value,
    d.manual_value_correction, [...(d.linked_outline_ids ?? [])].sort()]).sort((a,b)=>a[0].localeCompare(b[0]));
  return JSON.stringify(identity(before.dimensions)) === JSON.stringify(identity(after.dimensions));
}

export async function tryDrawingView(open) {
  try {
    const result = await open();
    if (result.status === 'succeeded') return {...result, displayed:true};
    return {...result, displayed:false};
  } catch (error) {
    return {status:'failed', displayed:false, error:{message:error.message}};
  }
}

export function selectSavedDrawingPage(drawingPages, requested) {
  if (!Array.isArray(drawingPages))
    return {error:'DRAWING_SHEET_INVENTORY_UNAVAILABLE'};
  const pages=[...new Set(drawingPages.filter(page=>typeof page==='string'&&page.trim()))];
  if (requested!==undefined) return pages.includes(requested)
    ?{page_name:requested,pages}:{error:'DRAWING_PAGE_NOT_FOUND',pages};
  if (pages.length===1)return {page_name:pages[0],pages};
  return {error:pages.length?'DRAWING_PAGE_AMBIGUOUS':'DRAWING_PAGE_NOT_FOUND',pages};
}

export async function repairRenderedDrawing(initial, move, offsets=new Map(), viewScale=1) {
  let result=initial;
  const repairs=[];
  const substantial=pair=>pair.kind!=='point_contact';
  const commonInk=(pairs,filter)=>pairs.filter(filter).reduce((total,item)=>total+item.shared_pixels,0);
  const pairKey=pair=>[...pair.object_ids].sort().join();
  const linear=(layout,id)=>layout.dimensions.find(d=>d.object_id===id&&d.native_type==='LinearDimension');
  const originalOffset=target=>offsets.get(target.object_id)??target.linear_offset_mm;
  const geometryClear=(layout,target)=>{
    const placed=linear(layout,target.object_id);
    return layout.rendered_annotation_ink?.status==='checked'&&sameNativeDrawingDimensions(initial,layout)&&
      placed?.frame_placement==='candidate_inside'&&placed.title_block_placement==='candidate_clear'&&target.linked_outline_ids?.length>0;
  };
  const accept=(target,offset)=>{
    repairs.push({object_id:target.object_id,offset_mm:offset});
    offsets.set(target.object_id,offset);
  };
  const attemptedPairs=new Set();
  for(let attempt=0;attempt<6;attempt++){
    const previous=drawingInkConflicts(result);
    const pair=previous.find(current=>!attemptedPairs.has(pairKey(current)));
    if(!pair)break;
    const previousPairs=new Set(previous.filter(substantial).map(pairKey));
    const improvement=layout=>{
      const remaining=drawingInkConflicts(layout);
      if(remaining.filter(substantial).some(item=>!previousPairs.has(pairKey(item))))return false;
      const hardBefore=commonInk(previous,substantial),hardAfter=commonInk(remaining,substantial);
      return hardAfter<hardBefore||hardAfter===hardBefore&&
        commonInk(remaining,pair=>!substantial(pair))<commonInk(previous,pair=>!substantial(pair));
    };
    let pairImproved=false;
    const movable=pair.object_ids.map(id=>linear(result,id)).filter(Boolean).sort((a,b)=>a.value-b.value);
    for(const target of movable){
      const original=originalOffset(target);
      if(!Number.isFinite(original))continue;
      const sign=Math.sign(original)||1;
      const retract=Math.max(0,Math.abs(original)-3);
      const candidates=new Set([...(retract>=4?[-Math.min(6,retract),-retract]:[]),6,12,20,28,36,48]);
      for(const delta of candidates){
        const nextOffset=original+sign*delta;
        if(Math.abs(nextOffset)>200)continue;
        const observed=await move(target,nextOffset);
        if(geometryClear(observed,target)&&improvement(observed)){
          accept(target,nextOffset);
          result=observed;
          pairImproved=true;
          break;
        }
      }
      if(pairImproved)break;
      result=await move(target,original);
      // The opposite side can avoid a leader or a section label.
      const oppositeDistances=[6,12,18];
      while(oppositeDistances.at(-1)*1.5<=100)oppositeDistances.push(oppositeDistances.at(-1)*1.5);
      for(const opposite of oppositeDistances.map(distance=>-sign*distance)){
        let observed=await move(target,opposite);
        if(geometryClear(observed,target)){
          if(improvement(observed)){
            accept(target,opposite);
            result=observed;
            pairImproved=true;
            break;
          }
          const remaining=drawingInkConflicts(observed);
          const introduced=remaining.filter(item=>substantial(item)&&!previousPairs.has(pairKey(item)));
          if(viewScale<1&&introduced.length===1&&commonInk(remaining,substantial)<commonInk(previous,substantial)&&
            introduced[0].object_ids.includes(target.object_id)){
            const neighbour=linear(observed,introduced[0].object_ids.find(id=>id!==target.object_id));
            const neighbourOffset=neighbour&&originalOffset(neighbour);
            if(Number.isFinite(neighbourOffset)){
              for(const delta of [3,6,12]){
                const nextOffset=neighbourOffset+(Math.sign(neighbourOffset)||1)*delta;
                if(Math.abs(nextOffset)>200)continue;
                observed=await move(neighbour,nextOffset);
                if(geometryClear(observed,target)&&geometryClear(observed,neighbour)&&improvement(observed)){
                  accept(target,opposite);
                  accept(neighbour,nextOffset);
                  result=observed;
                  pairImproved=true;
                  break;
                }
              }
              if(!pairImproved)await move(neighbour,neighbourOffset);
            }
          }
        }
        if(pairImproved)break;
        result=await move(target,original);
      }
      if(pairImproved)break;
    }
    if(!pairImproved)attemptedPairs.add(pairKey(pair));
  }
  return {layout:result,repairs};
}
