// Geometry-only candidate check in one caller-supplied end-view coordinate system (mm).
// No CAD readback, section projection, hatch, PDF, or drawing-source approval is implied.
const finitePoint = p => Array.isArray(p) && p.length === 2 && Array.from(p).every(Number.isFinite);
const angleDifference = (a,b) => Math.abs(((a-b+540)%360)-180);
const bearing = (point,center) => (Math.atan2(point[1]-center[1],point[0]-center[0])*180/Math.PI+360)%360;
const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
function pointSegmentDistance(p,a,b){
  const dx=b[0]-a[0],dy=b[1]-a[1],length2=dx*dx+dy*dy;
  const t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/length2));
  return distance(p,[a[0]+t*dx,a[1]+t*dy]);
}

function checkPattern(centers,center,pattern){
  if(pattern===undefined)return {status:'unverified',reason:'Independent angular positions were not supplied'};
  const {angles_deg:angles,reference,tolerance_deg:tolerance=0.1}=pattern??{};
  if(typeof reference!=='string'||!reference.trim()||!Array.isArray(angles)||angles.length!==centers.length||
    !Array.from(angles).every(a=>Number.isFinite(a)&&a>=0&&a<360)||new Set(angles).size!==angles.length||
    !Number.isFinite(tolerance)||tolerance<=0||tolerance>1)
    throw Error('Expected a source, distinct angles in [0,360) and angular tolerance > 0 and <= 1 degree');
  const expected=[...angles].sort((a,b)=>a-b);
  const actual=centers.map(point=>bearing(point,center)).sort((a,b)=>a-b);
  // A cyclic shift handles an angle near 0° moving across the scale origin.
  const match=actual.some((_,offset)=>expected.every((a,i)=>angleDifference(a,actual[(i+offset)%actual.length])<=tolerance));
  return {status:match?'candidate_match':'candidate_mismatch',expected_deg:expected,actual_deg:actual,
    tolerance_deg:tolerance,reference};
}

/** Check a proposed broken trace against both supplied hole-centre groups. */
export function checkFlangeSectionTrace({center_mm,trace_mm,outer_centers_mm,inner_centers_mm,expected_patterns,tolerance_mm=0.05}={}){
  if(!finitePoint(center_mm)||!Array.isArray(trace_mm)||trace_mm.length!==3||!Array.from(trace_mm).every(finitePoint))throw Error('center_mm and trace_mm require finite 2D points; trace has three vertices');
  if(!Number.isFinite(tolerance_mm)||tolerance_mm<=0||tolerance_mm>1)throw Error('tolerance_mm must be > 0 and <= 1 mm');
  if(distance(trace_mm[0],trace_mm[1])<=tolerance_mm||distance(trace_mm[1],trace_mm[2])<=tolerance_mm)throw Error('Trace segments must have positive length');
  if(expected_patterns!==undefined&&(!expected_patterns||typeof expected_patterns!=='object'||Array.isArray(expected_patterns)||
    Object.keys(expected_patterns).some(key=>!['outer','inner'].includes(key))))throw Error('Invalid expected_patterns');
  const problems=[];
  if(distance(trace_mm[1],center_mm)>tolerance_mm)problems.push({code:'TRACE_BEND_OFF_CENTER'});
  const angles=[trace_mm[0],trace_mm[2]].map(point=>bearing(point,center_mm));
  if(!([90,225].every(expected=>angles.some(actual=>angleDifference(actual,expected)<=0.1))))
    problems.push({code:'TRACE_DIRECTIONS_MISMATCH',actual_deg:angles,expected_deg:[90,225],tolerance_deg:0.1});
  const groups=[['outer',outer_centers_mm,6,50.8],['inner',inner_centers_mm,4,34.5]];
  const results=groups.map(([name,centers,count,radius])=>{
    if(!Array.isArray(centers)||centers.length!==count||!Array.from(centers).every(finitePoint))return {group:name,status:'unverified',reason:`Expected ${count} finite centers`};
    let duplicates=false;
    for(let i=0;i<centers.length;i++)for(let j=i+1;j<centers.length;j++)if(distance(centers[i],centers[j])<=tolerance_mm)duplicates=true;
    const offCircle=centers.flatMap((p,i)=>Math.abs(distance(p,center_mm)-radius)>tolerance_mm?[i]:[]);
    const hits=centers.flatMap((p,i)=>[0,1].flatMap(segment=>pointSegmentDistance(p,trace_mm[segment],trace_mm[segment+1])<=tolerance_mm?[{center_index:i,segment_index:segment}]:[]));
    const expectedDirection=name==='outer'?90:225;
    const expectedHits=hits.filter(hit=>angleDifference(angles[hit.segment_index],expectedDirection)<=0.1);
    if(duplicates)problems.push({code:'DUPLICATE_CENTERS',group:name});
    if(offCircle.length)problems.push({code:'PITCH_RADIUS_MISMATCH',group:name,center_indices:offCircle});
    if(!hits.length)problems.push({code:'TRACE_MISSES_GROUP_AXES',group:name});
    else if(!expectedHits.length)problems.push({code:'GROUP_ON_WRONG_TRACE_RAY',group:name,expected_direction_deg:expectedDirection});
    const angular_pattern=checkPattern(centers,center_mm,expected_patterns?.[name]);
    if(angular_pattern.status==='candidate_mismatch')problems.push({code:'ANGULAR_PATTERN_MISMATCH',group:name});
    const mismatch=duplicates||offCircle.length||!expectedHits.length||angular_pattern.status==='candidate_mismatch';
    return {group:name,status:mismatch?'candidate_mismatch':'candidate_match',expected_count:count,expected_pitch_radius_mm:radius,hits,angular_pattern};
  });
  // Geometry coincidence alone cannot prove which centers correspond to the drawing's holes.
  return {status:'unverified',trace_candidate:problems.length?'candidate_mismatch':results.every(r=>r.status==='candidate_match')?'candidate_match':'unverified',groups:results,problems,unverified:['approved_source_and_coordinate_transform','section_planes_and_view_direction','actual_cut_projection_and_hole_geometry','hatch_material_and_empty_holes','model_update_and_reopen','print_pdf_and_engineer_review']};
}
