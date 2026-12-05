const tolerance = 0.002;
const automaticValueTypes = new Set(['AutoCount', 'FromSourceObjects']);
const near = (a, b) => Math.abs(a - b) <= tolerance;
const point = value => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);

export function verifyDrawingProjection(request, model, layout) {
  const {document_id, expected_revision, view_id, dimension_id, model_axis} = request;
  const identity = {document_id, revision:expected_revision, view_id, dimension_id, model_axis};
  const report = (verification, reason, values={}) =>
    ({status:'succeeded', verification, reason, ...identity, ...values});
  if (model.context?.document?.document_id !== document_id ||
      model.context.document.revision !== expected_revision ||
      layout.document_id !== document_id || layout.revision_read_start !== expected_revision ||
      layout.revision_read_end !== expected_revision) throw Error('DRAWING_PROJECTION_REVISION_MISMATCH');
  const measurement = model.measurement;
  const size = measurement?.size_mm;
  if (!measurement?.valid || measurement.body_count !== 1 || !Array.isArray(size) ||
      size.length !== 3 || size.some(value=>!Number.isFinite(value)||value<=0))
    return report('incomplete', 'MODEL_EXTENT_UNAVAILABLE');

  const view = layout.views?.find(row=>row.object_id === view_id);
  if (!view) return report('incomplete', 'PROJECTION_NOT_FOUND');
  const axes = view.projected_world_axes;
  const worldAxis = ['X','Y','Z'].indexOf(model_axis);
  if (view.scale !== 1 || worldAxis < 0 || !Array.isArray(axes) || axes.length !== 3 || !axes.every(point))
    return report('incomplete', 'ORTHOGONAL_PROJECTION_AT_UNIT_SCALE_REQUIRED');
  const sheetAxis = axes[worldAxis].findIndex((value,index)=>
    near(Math.abs(value),1) && near(axes[worldAxis][1-index],0));
  if (sheetAxis < 0 || axes.some((axis,index)=>index!==worldAxis&&!near(axis[sheetAxis],0)) ||
      !axes.some((axis,index)=>index!==worldAxis&&near(Math.abs(axis[1-sheetAxis]),1)))
    return report('incomplete', 'MODEL_AXIS_NOT_VISIBLE_IN_PROJECTION');

  const contours = (view.contours || []).filter(row=>!row.service && row.from_model_operation);
  if (!contours.length || contours.some(row=>!point(row.line_in_projection_page_mm?.start) ||
                                        !point(row.line_in_projection_page_mm?.end)))
    return report('incomplete', 'STRAIGHT_MODEL_CONTOURS_REQUIRED');
  const lines = new Map(contours.map(row=>[row.outline_id,row.line_in_projection_page_mm]));
  const coordinates = contours.flatMap(({line_in_projection_page_mm:line})=>[line.start[sheetAxis],line.end[sheetAxis]]);
  const low = coordinates.reduce((result,value)=>Math.min(result,value),Infinity);
  const high = coordinates.reduce((result,value)=>Math.max(result,value),-Infinity);
  const facts = {expected_mm:size[worldAxis], measured_mm:high-low};

  const dimension = layout.dimensions?.find(row=>row.object_id === dimension_id);
  const supports = dimension?.linked_outline_ids;
  const values = {...facts,nominal_mm:dimension?.value ?? null,supports:supports ?? []};
  if (dimension?.native_type !== 'LinearDimension' || !automaticValueTypes.has(dimension.value_type) ||
      dimension.manual_value_correction !== false ||
      !Array.isArray(supports) || supports.length!==2 || new Set(supports).size!==2 ||
      !Number.isFinite(dimension.value))
    return report('incomplete','AUTOMATIC_LINEAR_DIMENSION_WITH_TWO_SUPPORTS_REQUIRED',values);
  const supportAt = (line,bound)=>line && near(line.start[sheetAxis],bound) && near(line.end[sheetAxis],bound);
  if (![low,high].every(bound=>supports.some(id=>supportAt(lines.get(id),bound))))
    return report('incomplete','DIMENSION_SUPPORTS_DO_NOT_SPAN_PROJECTION',values);
  if (!near(facts.expected_mm,facts.measured_mm)) return report('mismatch','STALE_PROJECTION_SPAN',values);
  if (!near(dimension.value,facts.expected_mm)) return report('mismatch','WRONG_DIMENSION_NOMINAL',values);
  return report('verified','PROJECTION_SPAN_AND_ASSOCIATIVE_SUPPORTS_CONFIRMED',values);
}

export function verifyDrawingAxis(request, model, layout) {
  const observations=[];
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
    }
  }
  if(!observations.length){
    const verification=verifyDrawingProjection({...request,view_id:null,dimension_id:null},model,layout);
    return {...verification,reason:'NO_COMPARABLE_PROJECTION_DIMENSION',observations};
  }
  const verification=observations.some(row=>row.verification==='mismatch')?'mismatch':'verified';
  return {status:'succeeded',verification,model_axis:request.model_axis,
    document_id:request.document_id,revision:request.expected_revision,observations};
}
