// Post-Boolean inspection only. No constructors, changes, save, retry or document activation.
// Primary installed TFlexAPI3D.xml members:
// Operation.GeometryData.Solid; BaseBody.Check; BaseBody.EvalMassProperty;
// BaseBody.Edges/Faces; BaseEdge.Curve/Interval; BaseCurve.Eval;
// BasePlaneSurface.Plane; BasePlane.Origin/Normal. Geometry lengths are metres.
// Nominal profile: ISO68-1 basic flat root, not external rounded-root design or a fit class.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using TFlex.Model.Model3D;
using TFlex.Model.Model3D.Geometry;

namespace TflexCodexBridge {
 internal static class ThreadGeometry {
  static Dictionary<string,object> D(params object[] fields) {var row=new Dictionary<string,object>();for(int i=0;i<fields.Length;i+=2)row[(string)fields[i]]=fields[i+1];return row;}
  static double N(Dictionary<string,object> spec,string key) {object x;if(!spec.TryGetValue(key,out x)||x==null||x is string||x is bool)throw new ArgumentException("Numeric field required: "+key);double v=Convert.ToDouble(x);if(Double.IsNaN(v)||Double.IsInfinity(v))throw new ArgumentException("Finite field required: "+key);return v;}
  static string S(Dictionary<string,object> spec,string key) {object x;return spec.TryGetValue(key,out x)?x as string:null;}
  static double[] V(Dictionary<string,object> spec,string key) {object raw;if(!spec.TryGetValue(key,out raw)||raw is string||!(raw is IEnumerable))throw new ArgumentException("Vector required: "+key);var a=((IEnumerable)raw).Cast<object>().Select(x=>{if(x==null||x is string||x is bool)throw new ArgumentException("Numeric vector required");return Convert.ToDouble(x);}).ToArray();if(a.Length!=3||a.Any(x=>Double.IsNaN(x)||Double.IsInfinity(x)))throw new ArgumentException("Three finite coordinates required");return a;}
  static double[] Point(BasePoint3D p) {return new[]{p.X*1000,p.Y*1000,p.Z*1000};}

  // Caller supplies a previously recorded native baseline from the same target chain.
  // It is DECLARED provenance, not independently recoverable from the final Boolean BRep.
  // A nominal annulus formula is never accepted as a measured baseline.
  internal static Dictionary<string,object> Inspect(Operation operation,Dictionary<string,object> spec) {
   var result=D("sampled_verified",false,"verification_scope","canonical_basic_thread_post_boolean_native_samples","global_error_bound_mm",null,"unknown_between_samples",true,"fit_class_verified",false,"rounded_external_root_verified",false,"full_surface_accuracy_verified",false);
   var failures=new List<string>();result["failures"]=failures;
   try {
    if(spec==null)throw new ArgumentException("Thread specification required");
    string side=S(spec,"side");double diameter=N(spec,"nominal_diameter_mm"),pitch=N(spec,"pitch_mm"),length=N(spec,"length_mm"),threshold=N(spec,"max_sampled_deviation_mm"),baseline=N(spec,"baseline_volume_mm3");
    if(side!="external"&&side!="internal")throw new ArgumentException("Only external/internal sides supported");
    if(S(spec,"profile_variant")!="iso68_basic_flat_root_no_fits")throw new ArgumentException("Unsupported thread profile; no rounded-root or fit assertion");
    if(S(spec,"axis")!="Z"||V(spec,"origin_mm").Any(x=>x!=0)||S(spec,"handedness")!="right"||N(spec,"initial_phase_deg")!=180)throw new ArgumentException("Only right-handed canonical +Z at world origin, phase180 has native thread evidence");
    if(diameter<=0||pitch<=0||length<=0||threshold<=0||threshold>.005||baseline<=0)throw new ArgumentException("Positive dimensions/baseline and explicit sampled threshold <=0.005mm required");
    string baselineKind=S(spec,"baseline_kind");if(S(spec,"baseline_volume_source")!="native_target_measurement"||(baselineKind!="solid_stock"&&baselineKind!="prebored_body"))throw new ArgumentException("Native target baseline provenance required; nominal annulus oracle is not a measurement");
    double major=diameter/2,minor=major-5*Math.Sqrt(3)*pitch/16;if(minor<=0)throw new ArgumentException("Nonpositive basic minor radius");
    result["specification"]=spec;result["sampled_threshold_mm"]=threshold;result["nominal_major_radius_mm"]=major;result["nominal_minor_radius_mm"]=minor;
    result["baseline_is_caller_supplied"]=true;result["native_provenance_verified"]=false;
    result["declared_native_baseline"]=D("volume_mm3",baseline,"kind",baselineKind,"source",S(spec,"baseline_volume_source"),"verified_by_this_inspector",false);
    if(operation==null)throw new ArgumentException("Native final operation required");
    result["actual_operation_type"]=operation.GetType().FullName;result["actual_operation_id"]=operation.ID;result["top_level"]=operation.TopLevel;
    var bodies=operation.Geometry.Solid.Cast<BaseBody>().ToList();result["body_count"]=bodies.Count;if(bodies.Count!=1)throw new InvalidOperationException("Exactly one actual solid required");
    var body=bodies[0];var check=body.Check();var diagnostics=new List<object>();if(check!=null)foreach(var row in check)diagnostics.Add(D("state",row.State.ToString(),"caption",row.StateCaption,"description",row.StateDescription));result["body_check_diagnostics"]=diagnostics;if(diagnostics.Count>0)failures.Add("Native body Check has diagnostics");
    double volume=BaseBody.EvalMassProperty(bodies,null).Volume*1e9;result["volume_mm3"]=volume;result["volume_delta_from_declared_native_baseline_mm3"]=volume-baseline;
    bool reduced=!Double.IsNaN(volume)&&!Double.IsInfinity(volume)&&volume>0&&volume<baseline;result["volume_comparison_to_caller_baseline_passed"]=reduced;if(!reduced)failures.Add("Native final volume is not positive and smaller than caller-declared target baseline");
    var box=body.FindBoundBox();result["conservative_bbox_mm"]=D("min_mm",Point(box.Minimum),"max_mm",Point(box.Maximum),"used_as_exact_clipping_oracle",false);
    var caps=new List<object>();var capPositions=new List<double>();var faceTypes=new Dictionary<string,int>();
    foreach(BaseFace face in body.Faces){string type=face.Surface.GetType().FullName;faceTypes[type]=faceTypes.ContainsKey(type)?faceTypes[type]+1:1;var surface=face.Surface as BasePlaneSurface;if(surface==null)continue;var plane=surface.Plane;var normal=new[]{plane.Normal.X,plane.Normal.Y,plane.Normal.Z};var origin=Point(plane.Origin);caps.Add(D("surface_type",type,"origin_mm",origin,"normal",normal));if(Math.Abs(normal[2])>.999999)capPositions.Add(origin[2]);}
    result["native_cap_planes"]=caps;result["surface_type_counts"]=faceTypes;
    bool capOrigins=capPositions.Any(z=>Math.Abs(z)<=threshold)&&capPositions.Any(z=>Math.Abs(z-length)<=threshold);result["native_axial_caps_verified"]=capOrigins;if(!capOrigins)failures.Add("Native axial cap plane origins do not match nominal thread interval");
    var edges=new List<Dictionary<string,object>>();int index=0;double minZ=Double.PositiveInfinity,maxZ=Double.NegativeInfinity;
    foreach(BaseEdge edge in body.Edges){int edgeIndex=index++;var curve=edge.Curve;double lo=edge.Interval.Start,hi=edge.Interval.End;var first=curve.Eval(lo);var last=curve.Eval(hi);double previousTheta=Math.Atan2(first.Y,first.X),unwrapped=0,maxPitch=0,rmin=Double.PositiveInfinity,rmax=0;bool rightProgression=true;double previousZ=first.Z;var raw=new List<object>();
     // At least128 parameter samples per nominal turn; capped16384 for bounded diagnostics.
     int intervals=Math.Max(1600,checked((int)Math.Ceiling(length/pitch*128)));if(intervals>16384)throw new ArgumentException("Thread verification sampling resource limit exceeded");
     int stride=Math.Max(1,(int)Math.Ceiling(intervals/1024.0));
     for(int k=0;k<=intervals;k++){double parameter=lo+(hi-lo)*k/intervals;var p=curve.Eval(parameter);double theta=Math.Atan2(p.Y,p.X),delta=theta-previousTheta;while(delta>Math.PI)delta-=2*Math.PI;while(delta< -Math.PI)delta+=2*Math.PI;double dz=(p.Z-previousZ)*1000;
      if(delta*dz<0&&Math.Abs(dz)>threshold)rightProgression=false;unwrapped+=delta;previousTheta=theta;previousZ=p.Z;
      double radius=Math.Sqrt(p.X*p.X+p.Y*p.Y)*1000;rmin=Math.Min(rmin,radius);rmax=Math.Max(rmax,radius);minZ=Math.Min(minZ,p.Z*1000);maxZ=Math.Max(maxZ,p.Z*1000);maxPitch=Math.Max(maxPitch,Math.Abs((p.Z-first.Z)*1000-unwrapped*pitch/(2*Math.PI)));
      if(k%stride==0||k==intervals)raw.Add(D("parameter",parameter,"point_mm",Point(p)));
     }
     double turns=unwrapped/(2*Math.PI),advance=(last.Z-first.Z)*1000;if(Math.Abs(turns)<.25||Math.Abs(advance)<pitch/2)continue;
     double meanRadius=(rmin+rmax)/2;string role=Math.Abs(meanRadius-major)<=threshold?"nominal_major":Math.Abs(meanRadius-minor)<=threshold?"nominal_minor":"other_boundary";
     bool constant=rmax-rmin<=2*threshold;bool right=turns*advance>0&&rightProgression;
     bool fullLength=Math.Abs(Math.Abs(advance)-length)<=threshold&&Math.Abs(Math.Abs(turns)*pitch-length)<=threshold;
     edges.Add(D("edge_index",edgeIndex,"curve_type",curve.GetType().FullName,"interval",new[]{lo,hi},"samples",raw,"native_sample_count",intervals+1,"turns_signed",turns,"axial_advance_mm",advance,"pitch_measured_mm",advance/turns,"max_pitch_residual_mm",maxPitch,"min_radius_mm",rmin,"max_radius_mm",rmax,"constant_radius_sampled",constant,"spans_nominal_length_sampled",fullLength,"nominal_radius_role",role,"right_handed_sampled",right));
    }
    result["helical_edges"]=edges;result["sampled_edge_z_mm"]=new[]{minZ,maxZ};
    bool clipped=Math.Abs(minZ)<=threshold&&Math.Abs(maxZ-length)<=threshold;result["sampled_axial_clipping_verified"]=clipped;if(!clipped)failures.Add("Actual sampled edge Z exceeds requested axial interval");
    var majorEdges=edges.Where(e=>(string)e["nominal_radius_role"]=="nominal_major"&&(bool)e["constant_radius_sampled"]&&(bool)e["spans_nominal_length_sampled"]).ToList();var minorEdges=edges.Where(e=>(string)e["nominal_radius_role"]=="nominal_minor"&&(bool)e["constant_radius_sampled"]&&(bool)e["spans_nominal_length_sampled"]).ToList();
    result["nominal_major_helical_edge_count"]=majorEdges.Count;result["nominal_minor_helical_edge_count"]=minorEdges.Count;
    if(majorEdges.Count==0||minorEdges.Count==0)failures.Add("Missing actual full-length constant-radius helical major/minor boundary; split topology requires separate verifier");
    if(edges.Count<2||edges.Any(e=>!(bool)e["right_handed_sampled"]||(double)e["max_pitch_residual_mm"]>threshold))failures.Add("Continuous native edge samples do not verify requested right-handed pitch");
    result["sampled_verified"]=failures.Count==0;return result;
   }catch(Exception error){failures.Add(error.GetType().Name+": "+error.Message);return result;}
  }
 }
}
