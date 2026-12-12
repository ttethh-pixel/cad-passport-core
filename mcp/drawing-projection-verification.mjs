import {arcSweep,turn} from './circular-arc.mjs';

const tolerance = 0.002;
const automaticValueTypes = new Set(['AutoCount', 'FromSourceObjects']);
const near = (a, b) => Math.abs(a - b) <= tolerance;
const point = value => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);

function projectedContourRange(contour,axis,scale) {
  const line = contour.line_in_projection_page_mm;
  if (point(line?.start) && point(line?.end)) return [line.start[axis],line.end[axis]];
  const arc = contour.arc_in_projection_page_mm;
  if (arc) {
    const {center,radius,start,middle,end}=arc;
    if (!point(center) || !Number.isFinite(radius) || radius<=0 ||
        ![start,middle,end].every(sample=>point(sample) &&
          near((Math.hypot(sample[0]-center[0],sample[1]-center[1])-radius)/scale,0))) return null;
    const sweep=arcSweep(arc);
    const middleAngle=Math.atan2(middle[1]-center[1],middle[0]-center[0]);
    const offset=angle=>turn(sweep.forward?angle-sweep.start:sweep.start-angle);
    const interior=offset(middleAngle);
    if (sweep.span<=1e-8 || interior<=1e-8 || interior>=sweep.span-1e-8) return null;
    const extrema=[start[axis],end[axis]];
    for (const sign of [-1,1]) {
      const angle=axis===0?(sign===1?0:Math.PI):sign*Math.PI/2;
      if (offset(angle)<=sweep.span+1e-8) extrema.push(center[axis]+sign*radius);
    }
    return extrema;
  }
  const circle=contour.circle_in_projection_page_mm;
  if (point(circle?.center_mm) && Number.isFinite(circle.diameter_mm) && circle.diameter_mm>0) {
    const center=circle.center_mm[axis],radius=circle.diameter_mm/2;
    return [center-radius,center+radius];
  }
  return null;
}

function pointOnProjectedContour(contour,sample,scale) {
  const line=contour.line_in_projection_page_mm;
  if (point(line?.start) && point(line?.end)) {
    const delta=line.end.map((value,index)=>value-line.start[index]);
    const lengthSquared=delta.reduce((total,value)=>total+value*value,0);
    if (!(lengthSquared>0)) return false;
    const fraction=sample.reduce((total,value,index)=>
      total+(value-line.start[index])*delta[index],0)/lengthSquared;
    const nearest=line.start.map((value,index)=>value+Math.min(1,Math.max(0,fraction))*delta[index]);
    return near(Math.hypot(sample[0]-nearest[0],sample[1]-nearest[1])/scale,0);
  }
  const arc=contour.arc_in_projection_page_mm;
  const circle=contour.circle_in_projection_page_mm;
  const center=arc?.center ?? circle?.center_mm;
  const radius=arc?.radius ?? circle?.diameter_mm/2;
  if (!point(center) || !Number.isFinite(radius) || radius<=0 ||
      !near((Math.hypot(sample[0]-center[0],sample[1]-center[1])-radius)/scale,0)) return false;
  if (!arc) return true;
  const sweep=arcSweep(arc);
  const angle=Math.atan2(sample[1]-center[1],sample[0]-center[0]);
  const offset=turn(sweep.forward?angle-sweep.start:sweep.start-angle);
  return offset<=sweep.span+1e-8 || near((2*Math.PI-offset)*radius/scale,0);
}

export function verifyDrawingProjection(request, model, layout) {
  const {document_id, expected_revision, view_id, dimension_id, model_axis} = request;
  const identity = {document_id, revision:expected_revision, view_id, dimension_id, model_axis};
  const report = (verification, reason, values={}) =>
    ({status:'succeeded', verification, reason, ...identity, ...values});
  const scopedModels=layout.projection_models;
  if (layout.document_id !== document_id || layout.revision_read_start !== expected_revision ||
      layout.revision_read_end !== expected_revision || (!scopedModels &&
      (model?.context?.document?.document_id !== document_id ||
       model.context.document.revision !== expected_revision)))
    throw Error('DRAWING_PROJECTION_REVISION_MISMATCH');
  const view = layout.views?.find(row=>row.object_id === view_id);
  if (!view) return report('incomplete', 'PROJECTION_NOT_FOUND');
  const {scale,projected_world_axes:axes} = view;
  const worldAxis = ['X','Y','Z'].indexOf(model_axis);
  if (!Number.isFinite(scale) || scale <= 0 || worldAxis < 0 ||
      !Array.isArray(axes) || axes.length !== 3 || !axes.every(point))
    return report('incomplete', 'ORTHOGONAL_PROJECTION_WITH_NATIVE_SCALE_REQUIRED');
  // ProjectPoint and projection contours use sheet millimetres. Dimension.Value uses model millimetres.
  const normalizedAxes = axes.map(axis=>axis.map(component=>component/scale));
  const sheetAxis = normalizedAxes[worldAxis].findIndex((value,index)=>
    near(Math.abs(value),1) && near(normalizedAxes[worldAxis][1-index],0));
  if (sheetAxis < 0) return report('incomplete', 'MODEL_AXIS_NOT_VISIBLE_IN_PROJECTION');
  const otherAxes = normalizedAxes.filter((_,index)=>index!==worldAxis);
  if (!otherAxes.every(axis=>near(axis[sheetAxis],0)) ||
      !otherAxes.some(axis=>near(Math.abs(axis[1-sheetAxis]),1)) ||
      !otherAxes.some(axis=>near(axis[1-sheetAxis],0)))
    return report('incomplete','PROJECTION_BASIS_DOES_NOT_MATCH_NATIVE_SCALE');

  const source = scopedModels && Object.hasOwn(scopedModels,view_id) ? scopedModels[view_id] : null;
  if (scopedModels && (!source?.source_document_id || !Number.isInteger(source.source_revision)))
    return report('incomplete', source?.reason || 'PROJECTION_SOURCE_UNCONFIRMED');
  const measurement = scopedModels ? source.measurement : model.measurement;
  const size = measurement?.size_mm;
  if (!measurement?.valid || measurement.body_count !== 1 || !Array.isArray(size) ||
      size.length !== 3 || size.some(value=>!Number.isFinite(value)||value<=0))
    return report('incomplete', 'MODEL_EXTENT_UNAVAILABLE');
  if (source) Object.assign(identity,{source_document_id:source.source_document_id,source_revision:source.source_revision});

  const contours = (view.contours || []).filter(row=>!row.service && row.from_model_operation);
  const ranges = contours.map(contour=>projectedContourRange(contour,sheetAxis,scale));
  if (!ranges.length || ranges.some(range=>!range))
    return report('incomplete','SUPPORTED_PROJECTED_MODEL_CONTOURS_REQUIRED');
  const lines = new Map(contours.map(row=>[row.outline_id,row.line_in_projection_page_mm])
    .filter(([,line])=>point(line?.start) && point(line?.end)));
  const coordinates = ranges.flat();
  const low = coordinates.reduce((result,value)=>Math.min(result,value),Infinity);
  const high = coordinates.reduce((result,value)=>Math.max(result,value),-Infinity);
  const measured = (high-low)/scale;
  if (!Number.isFinite(measured) || measured <= 0)
    return report('incomplete','PROJECTION_SPAN_UNAVAILABLE');
  const facts = {expected_mm:size[worldAxis],measured_mm:measured,sheet_span_mm:high-low,view_scale:scale};

  const dimension = layout.dimensions?.find(row=>row.object_id === dimension_id);
  const supports = dimension?.linked_outline_ids;
  const values = {...facts,nominal_mm:dimension?.value ?? null,supports:supports ?? []};
  if (dimension?.native_type !== 'LinearDimension' || !automaticValueTypes.has(dimension.value_type) ||
      dimension.manual_value_correction !== false ||
      !Array.isArray(supports) || supports.length!==2 || new Set(supports).size!==2 ||
      !Number.isFinite(dimension.value))
    return report('incomplete','AUTOMATIC_LINEAR_DIMENSION_WITH_TWO_SUPPORTS_REQUIRED',values);
  const supportAt = (line,bound)=>line && near((line.start[sheetAxis]-bound)/scale,0) &&
    near((line.end[sheetAxis]-bound)/scale,0);
  const nodes=dimension.linear_node_supports;
  if (Array.isArray(nodes)) {
    const outlines=new Map(contours.map(contour=>[contour.outline_id,contour]));
    const nodeIds=new Set(nodes.map(node=>node?.outline_id));
    if (nodes.length!==2 || nodeIds.size!==2 || !supports.every(id=>nodeIds.has(id)) ||
        nodes.some(node=>!outlines.has(node?.outline_id) || !point(node?.point_model_mm)))
      return report('incomplete','NATIVE_DIMENSION_NODES_UNCONFIRMED',values);
    const points=nodes.map(node=>node.point_model_mm.map(value=>value*scale));
    if (!points.every((sample,index)=>pointOnProjectedContour(outlines.get(nodes[index].outline_id),sample,scale)) ||
        ![low,high].every(bound=>points.some(sample=>near((sample[sheetAxis]-bound)/scale,0))))
      return report('incomplete','DIMENSION_SUPPORTS_DO_NOT_SPAN_PROJECTION',values);
    values.node_supports=nodes;
  } else if (![low,high].every(bound=>supports.some(id=>supportAt(lines.get(id),bound)))) {
    return report('incomplete','DIMENSION_SUPPORTS_DO_NOT_SPAN_PROJECTION',values);
  }
  if (!near(facts.expected_mm,facts.measured_mm)) return report('mismatch','STALE_PROJECTION_SPAN',values);
  if (!near(dimension.value,facts.expected_mm)) return report('mismatch','WRONG_DIMENSION_NOMINAL',values);
  return report('verified','PROJECTION_SPAN_AND_ASSOCIATIVE_SUPPORTS_CONFIRMED',values);
}

export function verifyDrawingAxis(request, model, layout) {
  const observations=[];
  const unavailableSources=new Set();
  const dimensions=(layout.dimensions || []).filter(row=>row.native_type==='LinearDimension'
    && Array.isArray(row.linked_outline_ids) && row.linked_outline_ids.length===2);
  for(const view of layout.views || []){
    const outlines=new Set((view.contours || []).map(contour=>contour.outline_id));
    for(const dimension of dimensions){
      if(!dimension.linked_outline_ids.every(id=>outlines.has(id)))continue;
      const observation=verifyDrawingProjection({
        ...request,view_id:view.object_id,dimension_id:dimension.object_id,
      },model,layout);
      if(observation.verification!=='incomplete')observations.push(observation);
      else if(['OPEN_PROJECTION_SOURCE_REQUIRED','PROJECTION_SOURCE_UNCONFIRMED'].includes(observation.reason))
        unavailableSources.add(observation.reason);
    }
  }
  if(!observations.length){
    const verification=verifyDrawingProjection({...request,view_id:null,dimension_id:null},model,layout);
    const reason=unavailableSources.size===1?[...unavailableSources][0]:'NO_COMPARABLE_PROJECTION_DIMENSION';
    return {...verification,reason,observations};
  }
  const verification=observations.some(row=>row.verification==='mismatch')?'mismatch':'verified';
  return {status:'succeeded',verification,model_axis:request.model_axis,
    document_id:request.document_id,revision:request.expected_revision,observations};
}

export function verifyDrawingAxes(request, model, layout) {
  const axes=['X','Y','Z'].map(model_axis=>verifyDrawingAxis({...request,model_axis},model,layout));
  const verification=axes.some(axis=>axis.verification==='mismatch')?'mismatch':
    axes.every(axis=>axis.verification==='verified')?'verified':'incomplete';
  return {status:'succeeded',verification,model_axis:'ALL',
    document_id:request.document_id,revision:request.expected_revision,axes};
}
