// Typed helical BRep candidate; no dispatch until Engineering integrates it.
// Public contracts: TFlexAPI3D.xml ParametricSweep, VariableParametric, Parametric,
// Sweep.Profile, Profile.GeometryData.SheetContour, BaseEdge.Curve/Interval, BaseCurve.Eval,
// BaseSurface.Parameterize2/Eval, BaseBody.Check/EvalMassProperty, Object3D.Transformations.
// TFlexAPI.xml: Variable constructors and Document.ApplyChanges.
// Public API sources and native evidence: docs/SPIRAL-RESEARCH-NOTES.md.
// ParametricSweep managed wrapper migrates to Swept on save/reopen. Bind by object ID.
// Caller owns dispatcher, pinned document/revision, BeginChanges/EndChanges and journal.
// No implicit document creation/save/close, Boolean, rollback or retry. Placement is explicit.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using TFlex.Model;
using TFlex.Model.Model2D;
using TFlex.Model.Model3D;
using TFlex.Model.Model3D.Geometry;

namespace TflexCodexBridge {
internal static class HelicalGeometry {
 internal static Prepared PrepareArguments(Dictionary<string,object> args){
  var fields=new[]{"name","points_mm","radius_mm","pitch_mm","turns","sections_per_turn","handedness","origin_mm","axis","initial_phase_deg","max_sampled_deviation_mm"};
  if(args==null||args.Keys.Any(k=>!fields.Contains(k))||fields.Any(k=>!args.ContainsKey(k)))throw new ArgumentException("Missing/unknown helical arguments");
  var hand=args["handedness"] as string;var axis=args["axis"] as string;if(hand!="right"&&hand!="left")throw new ArgumentException("handedness must be right/left");
  double density=Number(args["sections_per_turn"],"sections_per_turn");if(density!=24&&density!=48&&density!=96)throw new ArgumentException("sections_per_turn must be24/48/96");
  if(Number(args["initial_phase_deg"],"initial_phase_deg")!=180)throw new ArgumentException("Only initial phase180 supported");
  var rows=args["points_mm"] as IEnumerable;if(rows==null||rows is string)throw new ArgumentException("points_mm requires array");
  return Prepare(new Spec{Name=args["name"] as string,RadiusMm=Number(args["radius_mm"],"radius_mm"),PitchMm=Number(args["pitch_mm"],"pitch_mm"),Turns=Number(args["turns"],"turns"),SectionsPerTurn=(int)density,RightHanded=hand=="right",Axis=axis,OriginMm=Numbers(args["origin_mm"],3,"origin_mm"),Points=rows.Cast<object>().Select(row=>Numbers(row,2,"profile point")).ToArray(),MaxSampledDeviationMm=Number(args["max_sampled_deviation_mm"],"max_sampled_deviation_mm")});
 }
 static double Number(object value,string name){if(value==null||value is string||value is bool||!(value is IConvertible))throw new ArgumentException(name+" requires number");return Finite(Convert.ToDouble(value,CultureInfo.InvariantCulture),name);}
 static double[] Numbers(object value,int size,string name){var seq=value as IEnumerable;if(seq==null||seq is string)throw new ArgumentException(name+" requires array");var a=seq.Cast<object>().Select(x=>Number(x,name)).ToArray();if(a.Length!=size)throw new ArgumentException(name+" invalid size");return a;}
 internal sealed class Spec {
  internal string Name, Axis;
  internal double[] OriginMm;
  internal double RadiusMm, PitchMm, Turns, MaxSampledDeviationMm;
  internal int SectionsPerTurn;
  internal bool RightHanded;
  // Each point [radial offset from RadiusMm, axial Z], mm; do not repeat closure.
  internal double[][] Points;
 }
 internal sealed class Prepared {
  internal Spec Input; internal double[][] RZ;
  internal int Sections; internal double AreaMm2, CentroidRadiusMm, NominalVolumeMm3;
 }
 static double Finite(double x,string name){if(double.IsNaN(x)||double.IsInfinity(x))throw new ArgumentException(name+" must be finite");return x;}
 static void Positive(double x,string name,double max){Finite(x,name);if(x<=0||x>max)throw new ArgumentException(name+" out of range");}
 static double Cross(double[] a,double[] b,double[] c){return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);}
 static bool On(double[] a,double[] b,double[] p){const double e=1e-10;return Math.Abs(Cross(a,b,p))<=e&&p[0]>=Math.Min(a[0],b[0])-e&&p[0]<=Math.Max(a[0],b[0])+e&&p[1]>=Math.Min(a[1],b[1])-e&&p[1]<=Math.Max(a[1],b[1])+e;}
 static bool Intersects(double[] a,double[] b,double[] c,double[] d){return Cross(a,b,c)*Cross(a,b,d)<0&&Cross(c,d,a)*Cross(c,d,b)<0||On(a,b,c)||On(a,b,d)||On(c,d,a)||On(c,d,b);}
 internal static Prepared Prepare(Spec a){
  if(a==null||String.IsNullOrWhiteSpace(a.Name))throw new ArgumentException("Spec/name required");
  if(a.Axis!="X"&&a.Axis!="Y"&&a.Axis!="Z")throw new ArgumentException("axis must be X/Y/Z");
  if(a.OriginMm==null||a.OriginMm.Length!=3||a.OriginMm.Any(x=>Double.IsNaN(x)||Double.IsInfinity(x)||Math.Abs(x)>1000000))throw new ArgumentException("origin_mm requires three finite coordinates within +/-1000000mm");
  Positive(a.RadiusMm,"radius",1000);Positive(a.PitchMm,"pitch",1000);Positive(a.Turns,"turns",40);Positive(a.MaxSampledDeviationMm,"sampled acceptance threshold",1000);
  if(a.SectionsPerTurn!=24&&a.SectionsPerTurn!=48&&a.SectionsPerTurn!=96)throw new ArgumentException("Density must be24/48/96");
  int count=checked((int)Math.Ceiling(a.Turns*a.SectionsPerTurn)+1);if(count>1025)throw new ArgumentException("Hard cap1025sections");
  if(a.Points==null||a.Points.Length<3||a.Points.Length>16)throw new ArgumentException("3..16vertices required");
  var p=a.Points.Select(v=>{if(v==null||v.Length!=2)throw new ArgumentException("Point requires2coordinates");double r=a.RadiusMm+Finite(v[0],"radial offset"),z=Finite(v[1],"axial coordinate");Positive(r,"resulting radius",1000);if(Math.Abs(z)>1000)throw new ArgumentException("axial coordinate cap");return new[]{r,z};}).ToArray();
  double crossSum=0,moment=0;for(int i=0;i<p.Length;i++){var x=p[i];var y=p[(i+1)%p.Length];if(Math.Abs(x[0]-y[0])+Math.Abs(x[1]-y[1])<1e-9)throw new ArgumentException("Duplicate adjacent/closing vertex");double c=x[0]*y[1]-y[0]*x[1];crossSum+=c;moment+=(x[0]+y[0])*c;for(int j=i+1;j<p.Length;j++){if(j==i+1||(i==0&&j==p.Length-1))continue;if(Intersects(x,y,p[j],p[(j+1)%p.Length]))throw new ArgumentException("Non-simple polygon");}}
  if(Math.Abs(crossSum)<1e-12)throw new ArgumentException("Degenerate profile");
  if(p.Max(v=>v[1])-p.Min(v=>v[1])>=a.PitchMm)throw new ArgumentException("Profile axial span must be less than pitch");
  double area=Math.Abs(crossSum)/2,rc=moment/(3*crossSum);
  return new Prepared{Input=a,RZ=p,Sections=count,AreaMm2=area,CentroidRadiusMm=rc,NominalVolumeMm3=area*rc*2*Math.PI*a.Turns};
 }
 // Call only after Prepare, inside the caller's explicit change block. This ApplyChanges
 // calculates the input SheetContour; caller still owns final EndChanges and failure journal.
 internal static Operation BuildCanonical(Document d,Prepared p){
  var a=p.Input;var area=new Area(d);var vertices=p.RZ.Select(v=>new TFlex.Drawing.Point(v[0],v[1])).ToList();vertices.Add(vertices[0]);
  var outline=new PolylineOutline(d,new PolylineGeometry(vertices));outline.IsService=true;
  var segment=new OutlineContourSegment(area.AppendContour());segment.Outline=outline;segment.Direction=true;
  var profile=new AreaProfile(d);profile.Name=a.Name+"_profile";profile.Area=area;profile.Thickness.ThinWalled=false;profile.WorkSurface=new StandardWorkplane(d,StandardWorkplane.StandardType.Front);
  // Verified Front mapping: positive profile radius starts at world -X, axial coordinate at +Z.
  string prefix="hx"+Guid.NewGuid().ToString("N").Substring(0,12);
  var n=new Variable(d,prefix+"n",1.0);
  string turnStep=(a.Turns/(p.Sections-1)).ToString("R",CultureInfo.InvariantCulture);
  string sign=a.RightHanded?"":"-";
  string angle=sign+"("+n.Name+"-1)*360*"+turnStep;
  var cos=new Variable(d,prefix+"c","cos("+angle+")");
  var sin=new Variable(d,prefix+"s","sin("+angle+")");
  var negsin=new Variable(d,prefix+"q","-sin("+angle+")");
  var z=new Variable(d,prefix+"z","("+n.Name+"-1)*"+(a.PitchMm*a.Turns/(p.Sections-1)).ToString("R",CultureInfo.InvariantCulture));
  var inputResult=d.ApplyChanges(true);if(inputResult.ToString()!="OK")throw new InvalidOperationException("Input calculation failed: "+inputResult);
  var op=new ParametricSweep(d);op.Name=a.Name;op.Profile.Add(profile.Geometry.SheetContour);op.ParamType=ParametricSweep.ParametricType.VariableParam;
  var param=(VariableParametric)op.Parametric;param.Number=n;param.Quantity=(double)p.Sections;
  param.Origin.X=0.0;param.Origin.Y=0.0;param.Origin.Z=new Parameter(z);
  param.AxisX.X=new Parameter(cos);param.AxisX.Y=new Parameter(sin);param.AxisX.Z=0.0;
  param.AxisY.X=new Parameter(negsin);param.AxisY.Y=new Parameter(cos);param.AxisY.Z=0.0;
  param.AxisZ.X=0.0;param.AxisZ.Y=0.0;param.AxisZ.Z=1.0;
  // No Accuracy setting: Swept.Accuracy units/range/meaning remain unverified.
  ApplyPlacement(op,p);
  return op;
 }
 // Inspect only after caller EndChanges. Failure does not imply rollback. Never promote
 // merely from positive volume; continuous vertex helices and signed advance are required.
 internal static Dictionary<string,object> Inspect(Operation op,Prepared p){
  var bodies=op.Geometry.Solid.Cast<BaseBody>().ToList();if(bodies.Count!=1)throw new InvalidOperationException("Expected exactly one physical solid");
  var body=bodies[0];double volume=BaseBody.EvalMassProperty(bodies,null).Volume*1e9;
  if(Double.IsNaN(volume)||Double.IsInfinity(volume)||volume<=0)throw new InvalidOperationException("Nonpositive/nonfinite volume");
  // CAD17 returns null when Check has no diagnostics, as with the bridge's other body checks.
  var checks=new List<object>();foreach(var check in body.Check()??new List<BaseBody.CheckResult>())checks.Add(new {state=check.State.ToString(),caption=check.StateCaption,description=check.StateDescription});
  int samples=Math.Min(8193,Math.Max(257,(int)Math.Ceiling(p.Input.Turns*128)+1));
  int stride=Math.Max(1,(int)Math.Ceiling((samples-1)/1024.0));
  double advance=p.Input.PitchMm*p.Input.Turns,sign=p.Input.RightHanded?1:-1;
  double maxRadius=0,maxPitch=0,maxTurns=0,maxEndpoint=0;bool correctHand=true;
  var rawEdges=new List<object>();var metrics=new List<object>();var covered=new HashSet<int>();int edgeIndex=0;
  foreach(BaseEdge edge in body.Edges){int index=edgeIndex++;var curve=edge.Curve;double lo=edge.Interval.Start,hi=edge.Interval.End;
   var firstWorld=curve.Eval(lo);var lastWorld=curve.Eval(hi);var first=ToLocal(firstWorld,p.Input);var last=ToLocal(lastWorld,p.Input);
   if(Math.Abs(Math.Abs(last.Z-first.Z)*1000-advance)>1e-5)continue;
   double startDistance,endDistance;int vertex=MatchEndpoint(first,p,out startDistance),endVertex=MatchEndpoint(last,p,out endDistance);if(vertex!=endVertex)continue;
   maxEndpoint=Math.Max(maxEndpoint,Math.Max(startDistance,endDistance));
   double previous=Math.Atan2(first.Y,first.X),unwrapped=0,edgeRadius=0,edgePitch=0;var trace=new List<object>();
   for(int k=0;k<samples;k++){double parameter=lo+(hi-lo)*k/(samples-1);var world=curve.Eval(parameter);var point=ToLocal(world,p.Input);
    double theta=Math.Atan2(point.Y,point.X),da=theta-previous;while(da>Math.PI)da-=2*Math.PI;while(da< -Math.PI)da+=2*Math.PI;unwrapped+=da;previous=theta;
    edgeRadius=Math.Max(edgeRadius,Math.Abs(1000*Math.Sqrt(point.X*point.X+point.Y*point.Y)-p.RZ[vertex][0]));
    edgePitch=Math.Max(edgePitch,Math.Abs((point.Z-first.Z)*1000-sign*unwrapped*p.Input.PitchMm/(2*Math.PI)));
    if(k%stride==0||k==samples-1)trace.Add(new {parameter=parameter,point_mm=Mm(world),point_local_mm=Mm(point)});
   }
   double dz=(last.Z-first.Z)*1000,turns=unwrapped/(2*Math.PI);bool hand=dz*turns*sign>0;
   correctHand=correctHand&&hand;maxTurns=Math.Max(maxTurns,Math.Abs(Math.Abs(turns)-p.Input.Turns));
   maxRadius=Math.Max(maxRadius,edgeRadius);maxPitch=Math.Max(maxPitch,edgePitch);covered.Add(vertex);
   rawEdges.Add(new {edge_index=index,curve_type=curve.GetType().Name,interval=new[]{lo,hi},samples=trace});
   metrics.Add(new {edge_index=index,profile_vertex=vertex,turns_signed=turns,axial_advance_mm=dz,pitch_measured_mm=turns==0?(double?)null:dz/turns,handedness=dz*turns>0?"right":"left",handedness_matches=hand,max_radial_deviation_mm=edgeRadius,max_pitch_residual_mm=edgePitch});
  }
  if(covered.Count!=p.RZ.Length)throw new InvalidOperationException("Missing continuous helical edge for a profile vertex; rings, cylinders and unsupported split topology cannot pass");
  var allFaces=body.Faces.Cast<BaseFace>().ToList();var faceTypes=allFaces.GroupBy(f=>f.Surface.GetType().Name).ToDictionary(g=>g.Key,g=>g.Count());
  var sideFaces=allFaces.Where(f=>!(f.Surface is BasePlaneSurface)).ToList();if(sideFaces.Count==0)throw new InvalidOperationException("Missing helical side surfaces");
  int stations=Math.Min(Math.Max(24,(int)Math.Ceiling(p.Input.Turns*96)),12000/(p.RZ.Length*3));double maxProjection=0;int pointCount=0;object worstProjection=null;
  for(int k=0;k<stations;k++){double turn=(k+.371)*p.Input.Turns/stations,theta=sign*turn*2*Math.PI;
   for(int i=0;i<p.RZ.Length;i++){var a=p.RZ[i];var b=p.RZ[(i+1)%p.RZ.Length];for(int j=0;j<3;j++){
    double weight=(j+.31)/3,rad=a[0]+weight*(b[0]-a[0]),offset=a[1]+weight*(b[1]-a[1]);
    var local=new Point3D(-rad*Math.Cos(theta)/1000,-rad*Math.Sin(theta)/1000,(p.Input.PitchMm*turn+offset)/1000);
    var point=ToWorld(local,p.Input);double best=Double.PositiveInfinity;BasePoint3D projection=null;
    foreach(var face in sideFaces){var surface=face.Surface;var q=surface.Eval(surface.Parameterize2(point));double dx=q.X-point.X,dy=q.Y-point.Y,dz=q.Z-point.Z;double distance=Math.Sqrt(dx*dx+dy*dy+dz*dz)*1000;if(distance<best){best=distance;projection=q;}}
    if(Double.IsNaN(best)||Double.IsInfinity(best)||projection==null)throw new InvalidOperationException("Nonfinite surface measurement");
    if(worstProjection==null||best>maxProjection)worstProjection=new {nominal_mm=Mm(point),projected_mm=Mm(projection),distance_mm=best,projection_scope="supporting_surface",profile_edge=i,turn=turn};
    maxProjection=Math.Max(maxProjection,best);pointCount++;
   }}
  }
  double observed=Math.Max(maxEndpoint,Math.Max(maxRadius,Math.Max(maxPitch,maxProjection))),turnsTolerance=Math.Min(1e-5,p.Input.Turns*1e-4);
  bool verified=correctHand&&checks.Count==0&&maxTurns<turnsTolerance&&observed<=p.Input.MaxSampledDeviationMm;
  var evidence=new Dictionary<string,object>{{"version",1},{"frame",Frame(p.Input)},{"edge_samples",rawEdges},{"face_type_counts",faceTypes},{"worst_surface_projection",worstProjection},{"surface_projection_count",pointCount},{"unknown_between_samples",true},{"global_error_bound_mm",null},{"body_check_diagnostics",checks},{"scope","Sampled BRep only; supporting-surface projections are not trimmed-face intersections or certified nearest distances."}};
  return new Dictionary<string,object>{{"solid_count",1},{"volume_mm3",volume},{"nominal_volume_mm3",p.NominalVolumeMm3},{"volume_relative_error",Math.Abs(volume-p.NominalVolumeMm3)/p.NominalVolumeMm3},{"faces",body.Faces.Length},{"edges",body.Edges.Length},{"matched_vertex_helices",rawEdges.Count},{"covered_profile_vertices",covered.Count},{"samples_per_edge",samples},{"offgrid_points",pointCount},{"max_radial_deviation_mm",maxRadius},{"max_pitch_residual_mm",maxPitch},{"max_turns_error",maxTurns},{"max_nominal_cap_endpoint_deviation_mm",maxEndpoint},{"max_supporting_surface_projection_mm",maxProjection},{"sampled_verified",verified},{"handedness_verified",correctHand},{"body_check_no_diagnostics",checks.Count==0},{"body_check_diagnostics",checks},{"global_error_bound_mm",null},{"unknown_between_samples",true},{"placement_verified_by_cap_samples",maxEndpoint<=p.Input.MaxSampledDeviationMm},{"metric_profile_verified",false},{"actual_runtime_type",op.GetType().FullName},{"helical_edges",metrics},{"helix_evidence",evidence}};
 }
 static double[] Mm(BasePoint3D p){return new[]{p.X*1000,p.Y*1000,p.Z*1000};}
 static Point3D ToLocal(BasePoint3D p,Spec s){double x=p.X-s.OriginMm[0]/1000,y=p.Y-s.OriginMm[1]/1000,z=p.Z-s.OriginMm[2]/1000;return s.Axis=="X"?new Point3D(-z,y,x):s.Axis=="Y"?new Point3D(x,-z,y):new Point3D(x,y,z);}
 static Point3D ToWorld(BasePoint3D p,Spec s){double x=p.X,y=p.Y,z=p.Z;return new Point3D((s.Axis=="X"?z:x)+s.OriginMm[0]/1000,(s.Axis=="Y"?z:y)+s.OriginMm[1]/1000,(s.Axis=="X"?-x:s.Axis=="Y"?-y:z)+s.OriginMm[2]/1000);}
 static Dictionary<string,object> Frame(Spec s){return new Dictionary<string,object>{{"origin_mm",s.OriginMm},{"axis",s.Axis},{"initial_phase_deg",180},{"basis_x",s.Axis=="X"?new[]{0.0,0,-1}:new[]{1.0,0,0}},{"basis_y",s.Axis=="Y"?new[]{0.0,0,-1}:new[]{0.0,1,0}},{"basis_z",s.Axis=="X"?new[]{1.0,0,0}:s.Axis=="Y"?new[]{0.0,1,0}:new[]{0.0,0,1}},{"units","mm"}};}
 static int MatchEndpoint(BasePoint3D point,Prepared p,out double distance){double best=Double.PositiveInfinity;int found=-1;for(int cap=0;cap<2;cap++){double theta=(p.Input.RightHanded?1:-1)*cap*p.Input.Turns*2*Math.PI;for(int i=0;i<p.RZ.Length;i++){var v=p.RZ[i];double dx=point.X*1000+v[0]*Math.Cos(theta),dy=point.Y*1000+v[0]*Math.Sin(theta),dz=point.Z*1000-v[1]-cap*p.Input.PitchMm*p.Input.Turns;double d=Math.Sqrt(dx*dx+dy*dy+dz*dz);if(d<best){best=d;found=i;}}}distance=best;return found;}
 static void ApplyPlacement(Operation op,Prepared p){var s=p.Input;var move=op.Transformations.AddBaseTransfGroup();move.AddMoveTransf(TransformationCoordinate.X,new Parameter(s.OriginMm[0]));move.AddMoveTransf(TransformationCoordinate.Y,new Parameter(s.OriginMm[1]));move.AddMoveTransf(TransformationCoordinate.Z,new Parameter(s.OriginMm[2]));if(s.Axis=="X")op.Transformations.AddBaseTransfGroup().AddRotateTransf(TransformationCoordinate.Y,new Parameter(90.0));else if(s.Axis=="Y")op.Transformations.AddBaseTransfGroup().AddRotateTransf(TransformationCoordinate.X,new Parameter(-90.0));}
 // Own polygon derivation: ISO68-1:2023 clause5/Fig1 BASIC profile only, not external
 // rounded-root DESIGN profile (ISO724:2023 d3=d-1.226869P). No fits or root fillets.
 // Primary standard: https://www.iso.org/standard/85107.html
 // Preview: https://cdn.standards.iteh.ai/samples/85107/2562fb7b223244f5a95c287e78f257a6/ISO-68-1-2023.pdf
 internal static double[][] MetricBasicFlatCutter(double diameter,double pitch,bool external,double overlap){
  Positive(diameter,"diameter",2000);Positive(pitch,"pitch",1000);Positive(overlap,"radial overlap",pitch/64);
  double R=diameter/2,H=Math.Sqrt(3)*pitch/2,h=5*H/8,r=R-h;if(r-overlap<=0)throw new ArgumentException("Nonpositive root/bore radius");
  // Return radial OFFSETS from R and axial Z. Cutter closure lies outside the material
  // (external) or inside the separately prepared basic-minor bore (internal).
  if(external)return new[]{new[]{-h,-pitch/8},new[]{overlap,-7*pitch/16-overlap/Math.Sqrt(3)},new[]{overlap,7*pitch/16+overlap/Math.Sqrt(3)},new[]{-h,pitch/8}};
  return new[]{new[]{-h-overlap,-3*pitch/8-overlap/Math.Sqrt(3)},new[]{0.0,-pitch/16},new[]{0.0,pitch/16},new[]{-h-overlap,3*pitch/8+overlap/Math.Sqrt(3)}};
 }
}



}
