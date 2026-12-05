using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using TFlex.Model;
using TFlex.Model.Model3D;

namespace TflexCodexBridge {
  public sealed partial class Engineering {
    sealed class ThreadedBoreEdit {
      public BooleanOperation Bore;
      public TFlex.Model.Model3D.Thread Thread;
      public Cylinder Cutter;
      public double Depth;
      public string ThreadId,StartNode,EndNode;
      public Dictionary<string,object> Evidence;
    }

    static bool BoreValue(double value,double expected) {return Math.Abs(value-expected)<0.001;}
    static bool BoreVector(Dictionary<string,object> facts,string field,params double[] expected) {
      object raw;
      if(!facts.TryGetValue(field,out raw))return false;
      var values=raw as double[];
      return values!=null&&values.Length==expected.Length&&expected.Select((v,i)=>BoreValue(values[i],v)).All(match=>match);
    }
    static void RequireThreadedBore(bool condition,string detail) {
      if(!condition)throw new InvalidOperationException("THREADED_BORE_"+detail);
    }
    Dictionary<string,object> ThreadDepthEditSource(TFlex.Model.Model3D.Thread thread) {
      if(!NativeThreadParentLayoutVerified||!thread.TopLevel)return null;
      var direct=thread.Parents.Where(p=>p.Object is BooleanOperation)
        .Select(p=>(BooleanOperation)p.Object).ToList();
      if(thread.Faces.Count==1) {
        var wall=thread.Faces.Cast<TFlex.Model.Model3D.Geometry.ModelFace>().Single();
        var source=wall.Owner as BooleanOperation;
        if(source!=null)direct.Add(source);
      }
      var matches=direct.Where(source=>!source.TopLevel&&source.Function==BooleanOperation.FunctionType.Subtract
        &&source.FirstOperands.Count==1&&source.SecondOperands.Count==1)
        .Select(source=>new {Source=source,Cutter=source.SecondOperands[0].Operation as Cylinder})
        .Where(link=>link.Cutter!=null&&!link.Cutter.TopLevel&&link.Cutter.Symmetry&&
          link.Cutter.Name=="Blind metric bore cutter"&&BoreValue(link.Cutter.Diameter.Value,5))
        .GroupBy(link=>link.Source.ObjectId).Select(group=>group.First()).ToArray();
      if(matches.Length!=1)return null;
      return D("target_ref",Ref(matches[0].Source,"operation"),"tool_ref",Ref(matches[0].Cutter,"operation"));
    }

    ThreadedBoreEdit PrepareThreadedBore(Document d,Dictionary<string,object> args,Dictionary<string,object> row) {
      string creator;
      RequireThreadedBore(ownedDocuments.TryGetValue(d,out creator)&&creator==owner&&Object.ReferenceEquals(TFlex.Application.ActiveDocument,d)&&
        TFlex.Application.Documents.Cast<Document>().Count()==1,"REQUIRES_ISOLATED_OWNED_DOCUMENT");
      RequireThreadedBore(NativeThreadParentLayoutVerified,"REQUIRES_CAD_17_1_33");
      object raw;
      double depth=N(args,"depth_mm");
      RequireThreadedBore(args.TryGetValue("depth_mm",out raw)&&IsJsonNumber(raw)&&(depth==10||depth==12),"UNSUPPORTED_DEPTH");
      RequireThreadedBore(S(Obj(args,"target_ref"),"kind")=="operation"&&S(Obj(args,"tool_ref"),"kind")=="operation","OPERATION_REFS_REQUIRED");
      var bore=Resolve(Obj(args,"target_ref")) as BooleanOperation;
      var cutter=Resolve(Obj(args,"tool_ref")) as Cylinder;
      // TFlexAPI3D.xml: BooleanOperation.SecondOperands and Operand.Operation,
      // Cylinder.Height/Diameter and Primitive.Symmetry. Height is a half-length on this symmetric cutter.
      RequireThreadedBore(bore!=null&&bore.Function==BooleanOperation.FunctionType.Subtract&&bore.FirstOperands.Count==1&&
        bore.SecondOperands.Count==1&&cutter!=null&&!cutter.TopLevel&&cutter.Symmetry&&cutter.Name=="Blind metric bore cutter"&&
        bore.SecondOperands[0].Operation.ObjectId.Equals(cutter.ObjectId)&&Document3D.GetOperations(d).Count(op=>op.TopLevel)==1,"CUTTER_MISMATCH");
      var thread=Document3D.GetThreads(d).Cast<TFlex.Model.Model3D.Thread>().Single();
      var limits=NativeThreadLimits(thread);
      var edit=new ThreadedBoreEdit {Bore=bore,Thread=thread,Cutter=cutter,Depth=depth,ThreadId=thread.ObjectId.ToString(),
        StartNode=S(limits,"start_limit_node_id"),EndNode=S(limits,"end_limit_node_id"),Evidence=D("requested_depth_mm",depth,
        "cutter_id",cutter.ObjectId.ToString(),"boolean_id",bore.ObjectId.ToString(),"thread_id",thread.ObjectId.ToString())};
      row["threaded_bore_evidence"]=edit.Evidence;
      VerifyThreadedBore(d,edit,9,"before");
      return edit;
    }
    // A reopened GRB exposes the solid on the terminal Thread. Its consumed Boolean
    // and symmetric cutter retain their native operand references and parameters.
    // TFlexAPI3D.xml: Thread.Faces, ModelTopol.Owner, Operation.TopOperation;
    // TFlexAPI.xml: ModelObject.Parents/DependsOn.
    static Dictionary<string,object> ThreadedBoreInput(ThreadedBoreEdit edit,ModelObject selected) {
      var thread=edit.Thread;
      var bore=edit.Bore;
      var cutter=edit.Cutter;
      if(selected.ObjectId.Equals(cutter.ObjectId)) {
        bool operand=bore.SecondOperands.Count==1&&bore.SecondOperands[0].Operation.ObjectId.Equals(cutter.ObjectId);
        return D("result_kind","cutter_parameters","object_id",cutter.ObjectId.ToString(),"operand_of",bore.ObjectId.ToString(),
          "diameter_mm",cutter.Diameter.Value,"half_height_mm",cutter.Height.Value,"symmetry",cutter.Symmetry,
          "valid",operand&&cutter.Symmetry&&BoreValue(cutter.Diameter.Value,5)&&cutter.Height.Value>0);
      }
      RequireThreadedBore(selected.ObjectId.Equals(bore.ObjectId),"FOREIGN_INPUT");
      var parentIds=thread.Parents.Where(p=>p.Object is Operation).Select(p=>p.Object.ObjectId.ToString()).ToArray();
      var wall=thread.Faces.Count==1?thread.Faces.Cast<TFlex.Model.Model3D.Geometry.ModelFace>().Single():null;
      string faceOwner=wall==null||wall.Owner==null?null:wall.Owner.ObjectId.ToString();
      bool linked=parentIds.Contains(bore.ObjectId.ToString())||faceOwner==bore.ObjectId.ToString()||thread.DependsOn(bore);
      return D("result_kind","thread_source_boolean","object_id",bore.ObjectId.ToString(),"thread_id",thread.ObjectId.ToString(),
        "thread_operation_parents",parentIds,"thread_wall_owner",faceOwner,"valid",thread.TopLevel&&!bore.TopLevel&&linked);
    }
    void VerifyThreadedBore(Document d,ThreadedBoreEdit edit,double depth,string stage) {
      var cutter=edit.Cutter;
      double halfLength=depth==12?9:depth-4;
      var tool=ThreadedBoreInput(edit,cutter);
      RequireThreadedBore(Object.Equals(tool["valid"],true)&&BoreValue(cutter.Height.Value,halfLength),"CUTTER_GEOMETRY_MISMATCH");
      var relationship=ThreadedBoreInput(edit,edit.Bore);
      RequireThreadedBore(Object.Equals(relationship["valid"],true),"THREAD_SOURCE_MISMATCH");
      var reference=Ref(edit.Thread,"operation");
      var solid=MeasureSelected(d,edit.Thread,reference,"threaded_bore");
      double floor=12-depth;
      RequireThreadedBore(Object.Equals(solid["valid"],true)&&N(solid,"body_count")==1&&BoreVector(solid,"min_mm",0,0,0)&&
        BoreVector(solid,"max_mm",80,50,12)&&BoreValue(N(solid,"volume_mm3"),48000-Math.PI*(300+6.25*depth)),"SOLID_MISMATCH");
      var faces=((IEnumerable)Faces(reference,true)["faces"]).Cast<Dictionary<string,object>>().ToArray();
      Func<double,double,double,double,Dictionary<string,object>> wall=(x,diameter,low,high)=>faces.Single(f=>
        BoreValue(N(f,"cylinder_diameter_mm"),diameter)&&BoreVector(f,"bore_axial_span_mm",low,high)&&
        BoreVector(f,"min_mm",x-diameter/2,15-diameter/2,low)&&BoreVector(f,"max_mm",x+diameter/2,15+diameter/2,high));
      var subject=wall(65,5,floor,12);
      RequireThreadedBore(Object.Equals(subject["bore_axis_void_below"],depth==12)&&Object.Equals(subject["bore_axis_void_above"],true),"OPEN_END_MISMATCH");
      var floorCount=faces.Count(f=>f.ContainsKey("plane_normal")&&BoreVector(f,"min_mm",62.5,12.5,floor)&&BoreVector(f,"max_mm",67.5,17.5,floor));
      RequireThreadedBore(floorCount==(depth==12?0:1),"FLOOR_MISMATCH");
      var adjacent=new[]{wall(15,6,0,9),wall(15,10,9,12),wall(40,6,0,9),
        faces.Single(f=>f.ContainsKey("plane_normal")&&BoreVector(f,"min_mm",10,10,9)&&BoreVector(f,"max_mm",20,20,9)),
        faces.Single(f=>BoreVector(f,"countersink_axial_span_mm",9,12)&&BoreVector(f,"countersink_signed_diameters_mm",6,12)&&
          BoreVector(f,"min_mm",34,9,9)&&BoreVector(f,"max_mm",46,21,12)&&BoreValue(N(f,"countersink_angle_deg"),90))};
      RequireThreadedBore(Object.Equals(adjacent[0]["bore_axis_void_below"],true)&&Object.Equals(adjacent[2]["bore_axis_void_below"],true),"ADJACENT_BORES_MISMATCH");
      var thread=Document3D.GetThreads(d).Cast<TFlex.Model.Model3D.Thread>().Single();
      var limits=D("requested_start_mm",new[]{65.0,15,12},"requested_end_mm",new[]{65.0,15,6},"bore_axial_span_mm",new[]{floor,12},
        "bore_diameter_mm",5,"start_node_id",edit.StartNode,"end_node_id",edit.EndNode);
      RequireThreadedBore(thread.ObjectId.ToString()==edit.ThreadId&&thread.Spec.Side==ThreadSide.Inner&&
        thread.Standard.Name=="Резьба метрическая ISO 261:1998"&&BoreValue(thread.Diameter.Value,6)&&BoreValue(thread.Step.Value,1)&&
        VerifyNativeThreadLimits(thread,limits,"observed"),"THREAD_ASSOCIATION_MISMATCH");
      edit.Evidence[stage]=D("solid",solid,"boolean_source",relationship,"cutter",tool,"wall",subject,"floor_count",floorCount,
        "neighbor_faces",adjacent,"native_limits",limits["observed"],"thread_id",thread.ObjectId.ToString());
    }
  }
}
