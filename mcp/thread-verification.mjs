// Independent sampled oracle; consumes raw native WORLD samples, never aggregate pass flags.
// It does not certify thread fit, flank-surface error or caller-supplied baseline provenance.
import {validateThreadInspectionSpec} from './thread-definitions.mjs';
export function verifyThreadWorld(spec,proof){
 const need=(ok,message)=>{if(!ok)throw Error(message);},finite=Number.isFinite;
 try{
  validateThreadInspectionSpec(spec);
  const D=spec.nominal_diameter_mm,P=spec.pitch_mm,L=spec.length_mm,T=spec.max_sampled_deviation_mm;
  need([D,P,L,T,spec.baseline_volume_mm3].every(x=>finite(x)&&x>0)&&T<=.005,'Explicit finite dimensions/baseline/threshold required');
  need(spec.axis==='Z'&&JSON.stringify(spec.origin_mm)==='[0,0,0]'&&spec.handedness==='right'&&spec.initial_phase_deg===180&&spec.profile_variant==='iso68_basic_flat_root_no_fits','Unsupported frame/profile');
  need(proof?.body_count===1&&finite(proof.volume_mm3)&&proof.volume_mm3>0&&proof.volume_mm3<spec.baseline_volume_mm3,'Native volume/count failed');
  need(Array.isArray(proof.body_check_diagnostics)&&proof.body_check_diagnostics.length===0,'Native Check diagnostics missing/nonempty');
  const capZ=[];for(const cap of proof.native_cap_planes||[]){const n=cap.normal,o=cap.origin_mm;need(Array.isArray(n)&&n.length===3&&n.every(finite)&&Array.isArray(o)&&o.length===3&&o.every(finite),'Invalid native cap plane');need(Math.abs(Math.hypot(...n)-1)<1e-6,'Nonunit native cap normal');if(Math.abs(n[2])>.999999)capZ.push(o[2]);}
  need(capZ.some(z=>Math.abs(z)<=T)&&capZ.some(z=>Math.abs(z-L)<=T)&&capZ.every(z=>z>=-T&&z<=L+T),'Native cap locations differ');
  const radii={nominal_major:D/2,nominal_minor:D/2-5*Math.sqrt(3)*P/16},rows=[],seen=new Set();
  need(Array.isArray(proof.helical_edges)&&proof.helical_edges.length>=2,'Missing actual helical edge traces');
  for(const edge of proof.helical_edges){
   need(Number.isInteger(edge.edge_index)&&!seen.has(edge.edge_index),'Duplicate/invalid edge identity');seen.add(edge.edge_index);
   need(typeof edge.curve_type==='string'&&/parametric|spline/i.test(edge.curve_type),'Missing nonplanar native curve type');
   need(Array.isArray(edge.interval)&&edge.interval.length===2&&edge.interval.every(finite)&&edge.interval[0]<edge.interval[1],'Invalid curve interval');
   need(Array.isArray(edge.samples)&&edge.samples.length>=Math.max(65,Math.ceil(L/P*16)+1),'Insufficient actual native samples');
   let prevParameter=-Infinity;const points=edge.samples.map(row=>{need(finite(row.parameter)&&row.parameter>prevParameter&&row.parameter>=edge.interval[0]&&row.parameter<=edge.interval[1]&&Array.isArray(row.point_mm)&&row.point_mm.length===3&&row.point_mm.every(finite),'Invalid ordered WORLD samples');prevParameter=row.parameter;return row.point_mm;});
   need(Math.abs(edge.samples[0].parameter-edge.interval[0])<=1e-9&&Math.abs(edge.samples.at(-1).parameter-edge.interval[1])<=1e-9,'Missing native interval endpoints');
   const first=points[0],last=points.at(-1),rs=points.map(p=>Math.hypot(p[0],p[1]));
   let theta=Math.atan2(first[1],first[0]),unwrapped=0,maxResidual=0;
   for(let i=1;i<points.length;i++){const p=points[i],angle=Math.atan2(p[1],p[0]);let delta=angle-theta;while(delta>Math.PI)delta-=2*Math.PI;while(delta< -Math.PI)delta+=2*Math.PI;unwrapped+=delta;theta=angle;maxResidual=Math.max(maxResidual,Math.abs(p[2]-first[2]-unwrapped*P/(2*Math.PI)));need(p[2]>=-T&&p[2]<=L+T,'Native edge crosses thread interval');}
   const turns=unwrapped/(2*Math.PI),advance=last[2]-first[2];
   need(turns*advance>0&&maxResidual<=T,'Actual handedness/pitch differs');
   const roles=Object.entries(radii).filter(([,radius])=>rs.every(r=>Math.abs(r-radius)<=T)).map(([role])=>role);
   const full=Math.abs(Math.abs(advance)-L)<=T&&Math.abs(Math.abs(turns)*P-L)<=T;
   rows.push({edge_index:edge.edge_index,turns_signed:turns,axial_advance_mm:advance,pitch_mm:advance/turns,max_pitch_residual_mm:maxResidual,full_length:full,radius_roles:roles});
  }
  for(const role of Object.keys(radii))need(rows.some(row=>row.full_length&&row.radius_roles.includes(role)),'Missing full-length nominal radius helix: '+role);
  return{status:'sampled_verified',rows,threshold_mm:T,global_error_bound_mm:null,unknown_between_samples:true,baseline_is_caller_supplied:true,native_provenance_verified:false,flank_surface_accuracy_verified:false};
 }catch(error){return{status:'unverified',error:error.message};}
}
