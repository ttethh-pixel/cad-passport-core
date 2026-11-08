using System;
using System.IO;
using System.Reflection;
using System.Linq;
using System.Collections.Generic;
using System.Globalization;
using TFlex.Model;
using TFlex.Model.Model3D;
using TFlex.Model.Model3D.Geometry;
class EdgeBlendProbe {
 static string program=@"D:\Program Files\T-FLEX CAD\Program";
 static string evidence;
 static int failures;
 static Dictionary<string,double> volumes=new Dictionary<string,double>();
 static int Main(string[] args) {
  evidence=args.Length>0?Path.GetFullPath(args[0]):Path.GetFullPath(@"C:\Users\Vova\Documents\Codex\2026-11-08\yfq-2\work\edge-blend-evidence");
  Directory.CreateDirectory(evidence);
  AppDomain.CurrentDomain.AssemblyResolve+=(s,a)=>{string p=Path.Combine(program,new AssemblyName(a.Name).Name+".dll");return File.Exists(p)?Assembly.LoadFrom(p):null;};
  Environment.SetEnvironmentVariable("PATH",program+";"+Environment.GetEnvironmentVariable("PATH"));
  Directory.SetCurrentDirectory(program);
  return Run();
 }
 static int Run() {
  var setup=new TFlex.ApplicationSessionSetup();setup.ReadOnly=false;setup.Enable3D=true;setup.EnableDOCs=false;setup.EnableMacros=false;setup.PromptToSaveModifiedDocuments=false;setup.ProtectionLicense=TFlex.ApplicationSessionSetup.License.TFlexAPI;
  if(!TFlex.Application.InitSession(setup)){Console.WriteLine("INIT FAILED");return 1;}
  try {foreach(string shape in new[]{"block","cylinder"})foreach(string mode in new[]{"fillet","chamfer"})Test(shape,mode);foreach(var pair in volumes){var reopened=TFlex.Application.OpenDocument(Path.Combine(evidence,pair.Key+".grb"),false,true);try{var blend=Document3D.GetOperations(reopened).OfType<EdgeBlending>().Single();double volume=Measure("REOPEN_"+pair.Key,blend);if(Math.Abs(volume-pair.Value)>1e-6)throw new Exception("Reopened volume mismatch");Console.WriteLine("REOPEN_PASS="+pair.Key);}finally{reopened.Close();}}return failures==0?0:2;}
  finally {TFlex.Application.ExitSession();}
 }
 static double Measure(string label,Operation op) {
  var bodies=op.Geometry.Solid.Cast<BaseBody>().ToList();
  if(bodies.Count!=1)throw new InvalidOperationException("Expected one solid, got "+bodies.Count);
  var box=bodies[0].FindBoundBox();double volume=BaseBody.EvalMassProperty(bodies,null).Volume*1e9;
  var model=(ModelBody)bodies[0];
  Console.WriteLine(label+" bodies="+bodies.Count+" volume_mm3="+volume.ToString("R",CultureInfo.InvariantCulture)+" faces="+model.Faces.Length+" edges="+model.Edges.Length+" min_mm="+Point(box.Minimum.X,box.Minimum.Y,box.Minimum.Z)+" max_mm="+Point(box.Maximum.X,box.Maximum.Y,box.Maximum.Z));
  return volume;
 }
 static string Point(double x,double y,double z){return (x*1000).ToString("R",CultureInfo.InvariantCulture)+","+(y*1000).ToString("R",CultureInfo.InvariantCulture)+","+(z*1000).ToString("R",CultureInfo.InvariantCulture);}
 static void Test(string shape,string mode) {
  var d=TFlex.Application.NewDocument(true,false);string label=shape+"_"+mode;bool inChange=false;
  try {
   d.BeginChanges(label+" source");inChange=true;Operation source;
   if(shape=="block"){var b=new Block(d);b.Cube=false;b.Symmetry=true;b.XSize=10;b.YSize=8;b.ZSize=3;b.Name="source_block_10_8_6";source=b;}
   else{var c=new Cylinder(d);c.Diameter=10;c.Height=3;c.Symmetry=true;c.Name="source_cylinder_D10_H6";source=c;}
   string end=d.EndChanges().ToString();inChange=false;Console.WriteLine("CASE="+label+" source_end="+end);if(end!="OK")throw new Exception("Source transaction not OK");
   double before=Measure("BEFORE",source);
   var body=source.Geometry.Solid.Cast<ModelBody>().Single();var bodyBox=body.FindBoundBox();double top=bodyBox.Maximum.Z;
   var selected=body.Edges.Cast<ModelEdge>().Where(edge=>{var box=edge.FindBoundBox();return Math.Abs(box.Minimum.Z-top)<1e-8&&Math.Abs(box.Maximum.Z-top)<1e-8;}).ToArray();
   Console.WriteLine("selected_top_edges="+selected.Length+" source_top_m="+top.ToString("R",CultureInfo.InvariantCulture));
   if(selected.Length!=(shape=="block"?4:1))throw new Exception("Unexpected top rim edge count");
   for(int i=0;i<selected.Length;i++){var box=selected[i].FindBoundBox();Console.WriteLine("EDGE="+i+" min_mm="+Point(box.Minimum.X,box.Minimum.Y,box.Minimum.Z)+" max_mm="+Point(box.Maximum.X,box.Maximum.Y,box.Maximum.Z));}
   d.BeginChanges(label+" operation");inChange=true;
   var blend=new EdgeBlending(d);blend.Name=label+"_top_rim_0_5";
   if(mode=="fillet")blend.CommonAttrib=new EdgeBlending.ConstantBlendAttribute(new Parameter(0.5));
   else blend.CommonAttrib=new EdgeBlending.ChamferLengthAttribute(new Parameter(0.5),new Parameter(45.0));
   foreach(var edge in selected)blend.AddTopol(edge);
   Console.WriteLine("attrib="+blend.CommonAttrib.GetType().FullName+" topol_count="+blend.TopolCount);
   end=d.EndChanges().ToString();inChange=false;Console.WriteLine("BLEND_END="+end);if(end!="OK")throw new Exception("Blend transaction not OK");
   double after=Measure("AFTER",blend);Console.WriteLine("REMOVED_mm3="+(before-after).ToString("R",CultureInfo.InvariantCulture));
   if(!(after>0&&after<before))throw new Exception("Expected actual material removal");
   string file=Path.Combine(evidence,label+".grb");bool saved=d.SaveAs(file);Console.WriteLine("SAVE="+saved+" path="+file);if(!saved||!File.Exists(file))throw new Exception("Save failed");
   volumes[label]=after;Console.WriteLine("PASS="+label);
  }catch(Exception e){failures++;Console.WriteLine("FAIL="+label+" "+e.GetType().FullName+": "+e.Message);if(inChange)try{d.CancelChanges();}catch{}}
  finally {d.Close();}
 }
}

