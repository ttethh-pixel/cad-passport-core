/** Independent sampled WORLD-BRep oracle. No CAD calls or mutations; never a global error bound. */
const need=(condition,message)=>{if(!condition)throw Error(message);};
const finite=Number.isFinite;
const vector=v=>Array.isArray(v)&&v.length===3&&v.every(finite);
const distance=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
const dot=(a,b)=>a.reduce((sum,x,i)=>sum+x*b[i],0);
const basisByAxis={Z:[[1,0,0],[0,1,0],[0,0,1]],X:[[0,0,-1],[0,1,0],[1,0,0]],Y:[[1,0,0],[0,0,-1],[0,1,0]]};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

/** Raw WORLD BRep samples are recomputed locally; aggregate sampled_verified is insufficient.
 * threshold is an explicitly supplied sampled acceptance threshold, never a global bound.
 * Native volume is only required positive and reported; no invented interpolation volume tolerance.
 */
export function nominalHelixVolumeMm3(spec){
 need(spec&&finite(spec.radius_mm)&&spec.radius_mm>0&&finite(spec.turns)&&spec.turns>0&&Array.isArray(spec.points_mm)&&spec.points_mm.length>=3,'Explicit profile and turns required');
 const pts=spec.points_mm.map(([r,z])=>[spec.radius_mm+r,z]);let twiceArea=0,radialMoment=0;
 for(let i=0;i<pts.length;i++){const p=pts[i],q=pts[(i+1)%pts.length];const cross=p[0]*q[1]-q[0]*p[1];twiceArea+=cross;radialMoment+=(p[0]+q[0])*cross;}
 need(finite(twiceArea)&&Math.abs(twiceArea)>1e-12,'Nonzero profile area required');
 const area=Math.abs(twiceArea)/2,centroidRadius=radialMoment/(3*twiceArea);
 need(finite(centroidRadius)&&centroidRadius>0,'Positive radial centroid required');
 return area*centroidRadius*2*Math.PI*spec.turns;
}
export function verifyPhysicalHelix(spec,diagnostics){
 try{
  need(spec&&finite(spec.radius_mm)&&spec.radius_mm>0&&finite(spec.pitch_mm)&&spec.pitch_mm>0&&finite(spec.turns)&&spec.turns>0,'Explicit finite positive helical parameters required');
  need(vector(spec.origin_mm)&&basisByAxis[spec.axis]&&spec.initial_phase_deg===180&&['right','left'].includes(spec.handedness),'Explicit canonical phase/placed frame required');
  need(finite(spec.max_sampled_deviation_mm)&&spec.max_sampled_deviation_mm>0,'Explicit sampled acceptance threshold required; no default accuracy');
  need(Array.isArray(spec.points_mm)&&spec.points_mm.length>=3&&spec.points_mm.every(p=>Array.isArray(p)&&p.length===2&&p.every(finite)&&spec.radius_mm+p[0]>0),'Profile radial/axial vertices required');
  need(diagnostics?.solid_count===1&&finite(diagnostics.volume_mm3)&&diagnostics.volume_mm3>0,'One positive-volume native solid required');
  need(Array.isArray(diagnostics.body_check_diagnostics)&&diagnostics.body_check_diagnostics.length===0,'Native body diagnostics need review');
  const evidence=diagnostics.helix_evidence;
  need(evidence?.version===1&&evidence.unknown_between_samples===true&&evidence.global_error_bound_mm===null,'Raw sample contract must explicitly disclaim global bounds');
  const frame=evidence.frame;const basis=basisByAxis[spec.axis];
  need(frame&&same(frame.origin_mm,spec.origin_mm)&&frame.axis===spec.axis&&frame.initial_phase_deg===180&&same(frame.basis_x,basis[0])&&same(frame.basis_y,basis[1])&&same(frame.basis_z,basis[2]),'Reported physical frame differs from requested positive world axis');
  const local=world=>basis.map(axis=>dot(world.map((x,i)=>x-spec.origin_mm[i]),axis));
  const threshold=spec.max_sampled_deviation_mm,sign=spec.handedness==='right'?1:-1,advance=spec.pitch_mm*spec.turns;
  const vertices=spec.points_mm.map(([offset,z])=>[spec.radius_mm+offset,z]);
  const cap=(vertex,end)=>{const theta=sign*end*spec.turns*2*Math.PI;return[-vertex[0]*Math.cos(theta),-vertex[0]*Math.sin(theta),vertex[1]+end*advance];};
  const matches=new Set(),edgeIds=new Set(),rows=[];let maxRadial=0,maxPitch=0,maxEndpoint=0,maxTurnsAxial=0;
  need(Array.isArray(evidence.edge_samples)&&evidence.edge_samples.length>=vertices.length,'Continuous vertex-edge BRep traces required');
  for(const edge of evidence.edge_samples){
   need(Number.isInteger(edge.edge_index)&&!edgeIds.has(edge.edge_index)&&typeof edge.curve_type==='string'&&edge.curve_type.trim(),'Distinct native curve identities/types required');edgeIds.add(edge.edge_index);
   need(Array.isArray(edge.interval)&&edge.interval.length===2&&edge.interval.every(finite)&&edge.interval[1]>edge.interval[0],'Native curve parameter interval required');
   need(Array.isArray(edge.samples)&&edge.samples.length>=Math.ceil(spec.turns*8)+1,'Insufficient trace density for independent angular unwrapping');
   need(edge.samples[0].parameter===edge.interval[0]&&edge.samples.at(-1).parameter===edge.interval[1],'Trace must include both actual native endpoints');
   let previousParameter=-Infinity;
   const points=edge.samples.map(sample=>{need(finite(sample.parameter)&&sample.parameter>previousParameter&&sample.parameter>=edge.interval[0]&&sample.parameter<=edge.interval[1]&&vector(sample.point_mm),'Ordered finite WORLD native samples required');previousParameter=sample.parameter;return local(sample.point_mm);});
   const first=points[0],last=points.at(-1),direction=last[2]>first[2]?1:-1;
   const candidates=vertices.map((vertex,index)=>({index,error:Math.max(distance(first,cap(vertex,direction===1?0:1)),distance(last,cap(vertex,direction===1?1:0)))})).sort((a,b)=>a.error-b.error);
   const chosen=candidates[0];need(chosen.error<=threshold&&!matches.has(chosen.index),'Edge endpoints do not identify a distinct full-length profile vertex');matches.add(chosen.index);maxEndpoint=Math.max(maxEndpoint,chosen.error);
   const radius=vertices[chosen.index][0];let previousTheta=Math.atan2(first[1],first[0]),unwrapped=0,previousZ=first[2];
   for(const p of points){const theta=Math.atan2(p[1],p[0]);let delta=theta-previousTheta;while(delta>Math.PI)delta-=2*Math.PI;while(delta< -Math.PI)delta+=2*Math.PI;need(Math.abs(delta)<Math.PI,'Aliased trace angle requires denser samples');
    need(sign*delta*(p[2]-previousZ)>=0,'Measured local pitch changes handedness');unwrapped+=delta;previousTheta=theta;previousZ=p[2];
    maxRadial=Math.max(maxRadial,Math.abs(Math.hypot(p[0],p[1])-radius));maxPitch=Math.max(maxPitch,Math.abs((p[2]-first[2])-sign*unwrapped*spec.pitch_mm/(2*Math.PI)));
   }
   const signedTurns=unwrapped/(2*Math.PI),axialAdvance=last[2]-first[2];need(sign*signedTurns*axialAdvance>0,'Actual angular rise has wrong handedness or is a ring');
   maxTurnsAxial=Math.max(maxTurnsAxial,Math.abs(signedTurns-direction*sign*spec.turns)*spec.pitch_mm);
   rows.push({edge_index:edge.edge_index,curve_type:edge.curve_type,vertex_index:chosen.index,samples:points.length,turns_signed:signedTurns,axial_advance_mm:axialAdvance,pitch_measured_mm:axialAdvance/signedTurns,handedness:sign===1?'right':'left'});
  }
  need(matches.size===vertices.length,'Not all independent profile vertices have physical continuous helices');
  need(maxRadial<=threshold&&maxPitch<=threshold&&maxTurnsAxial<=threshold,'Measured BRep radial/pitch/turn residual exceeds explicit sampled threshold');
  need(evidence.face_type_counts&&Object.entries(evidence.face_type_counts).some(([type,count])=>typeof type==='string'&&!/plane/i.test(type)&&Number.isInteger(count)&&count>0),'Nonplanar native side-surface types required');
  return{status:'sampled_verified',scope:'continuous_vertex_edge_samples_only',global_error_bound_mm:null,unknown_between_samples:true,metric_thread_verified:false,full_surface_accuracy_verified:false,body_count:1,actual_volume_mm3:diagnostics.volume_mm3,threshold_mm:threshold,max_radial_deviation_mm:maxRadial,max_pitch_residual_mm:maxPitch,max_turns_error_axial_mm:maxTurnsAxial,max_nominal_cap_endpoint_deviation_mm:maxEndpoint,helical_edges:rows,surface_projection_scope:'not independently recomputed without raw projection samples'};
 }catch(error){return{status:'unverified',global_error_bound_mm:null,unknown_between_samples:true,error:error.message};}
}

