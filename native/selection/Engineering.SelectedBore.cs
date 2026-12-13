using System;
using System.Collections.Generic;
using System.Linq;
using TFlex.Model;
using TFlex.Model.Model3D;
using TFlex.Model.Model3D.Geometry;

namespace TflexCodexBridge {
  public sealed partial class Engineering {
    // Only the ephemeral preview crosses calls. Never retain a Parasolid face
    // or an editable parameter across a regeneration or a tool round trip.
    sealed class SelectedBoreTicket {
      public string Id,Session,Key;
      public double Delta,Volume;
      public bool AllowFaceChange;
      public Document Document;
    }
    SelectedBoreTicket selectedBoreTicket;

    sealed class SelectedBoreEdit {
      public Document Doc;
      public Operation Target;
      public Cylinder Tool;
      public ModelFace Wall;
      public int Axis;
      public double X,Y,Low,High,Before,After,Volume,Expected;
      public long Revision;
      public double[] Min,Max;
      public Dictionary<string,object> Info;
    }

    static void BoreGuard(bool ok,string message) {
      if(!ok)throw new InvalidOperationException("SELECTED_BORE_"+message);
    }
    static bool BoreNear(double a,double b) {return Math.Abs(a-b)<0.0001;}

    static bool BoreWallMatches(SelectedBoreEdit edit,ModelBody body,ModelFace face,double radius) {
      var c=face.Surface as BaseCylinderSurface;
      if(!face.Valid||c==null||!BoreNear(1000*c.Radius,radius))return false;
      int k=edit.Axis,u=(k+1)%3,v=(k+2)%3;
      var p=c.Axis.Origin;
      if(!p.Valid||!c.Axis.Direction.Valid||Math.Abs(DirectionValues(c.Axis.Direction)[k])<.99999999)return false;
      var center=new[]{p.X*1000,p.Y*1000,p.Z*1000};
      if(!BoreNear(center[u],edit.X)||!BoreNear(center[v],edit.Y))return false;
      var bounds=D();AddBounds(bounds,face.FindBoundBox());
      var lo=bounds["min_mm"] as double[];var hi=bounds["max_mm"] as double[];
      if(lo==null||hi==null||!BoreNear(lo[k],edit.Low)||!BoreNear(hi[k],edit.High)||
         !BoreNear(lo[u],edit.X-radius)||!BoreNear(hi[u],edit.X+radius)||
         !BoreNear(lo[v],edit.Y-radius)||!BoreNear(hi[v],edit.Y+radius))return false;
      var evidence=D();InspectAxisBore(body,face,c,evidence,k);
      return Equals(evidence.ContainsKey("bore_axis_void_below")?evidence["bore_axis_void_below"]:null,true)&&
             Equals(evidence.ContainsKey("bore_axis_void_above")?evidence["bore_axis_void_above"]:null,true);
    }
    Dictionary<string,object> SelectedBoreSolid(Document doc,Operation op) {
      var measurement=MeasureSelected(doc,op,Ref(op,"operation"),"selected_bore");
      BoreGuard(op.TopLevel&&Equals(measurement["valid"],true)&&N(measurement,"body_count")==1&&
        measurement["volume_mm3"]!=null&&N(measurement,"volume_mm3")>0,"SOLID_REQUIRED");
      return measurement;
    }
    SelectedBoreEdit InspectSelectedBore(double delta,bool allowFaceChange) {
      var doc=Require();
      BoreGuard(Object.ReferenceEquals(doc,TFlex.Application.ActiveDocument)&&!doc.IsReadOnly,"ACTIVE_WRITABLE_DOCUMENT_REQUIRED");
      var edit=new SelectedBoreEdit{Doc=doc,Revision=revisions[doc]};
      var sel=doc.Selection;
      BoreGuard(sel!=null&&sel.GetSize()==1,"ONE_FACE_REQUIRED");
      var selected=sel.GetAt(0) as TopolReference;
      var face=selected==null?null:selected.Topol as ModelFace;
      BoreGuard(face!=null&&face.Valid,"ONE_FACE_REQUIRED");
      var op=face.Owner as Operation;
      BoreGuard(op!=null&&op.TopLevel&&Object.ReferenceEquals(op.Document,doc),"TOP_LEVEL_FACE_REQUIRED");
      var reference=SelectionTopologyRef(face,"face");
      BoreGuard(reference!=null&&S(reference,"document_id")==Register(doc),"AMBIGUOUS_FACE");
      var operations=Document3D.GetOperations(doc).Where(o=>o!=null).ToArray();
      BoreGuard(!operations.Any(o=>o is ArrayOperation||o is TFlex.Model.Model3D.Thread),"ARRAY_OR_THREAD_UNSUPPORTED");
      var solid=SelectedBoreSolid(doc,op);
      var body=op.Geometry.Solid.Cast<ModelBody>().Single();
      var c=face.Surface as BaseCylinderSurface;
      BoreGuard(c!=null&&c.Axis.Direction.Valid&&c.Axis.Origin.Valid,"CYLINDRICAL_WALL_REQUIRED");
      int k=Array.FindIndex(DirectionValues(c.Axis.Direction),a=>Math.Abs(a)>.99999999);
      BoreGuard(k>=0,"OBLIQUE_AXIS_UNSUPPORTED");
      int u=(k+1)%3,v=(k+2)%3;
      var p=c.Axis.Origin;var center=new[]{p.X*1000,p.Y*1000,p.Z*1000};
      edit.Axis=k;edit.X=center[u];edit.Y=center[v];
      edit.Min=(double[])solid["min_mm"];edit.Max=(double[])solid["max_mm"];
      edit.Low=edit.Min[k];edit.High=edit.Max[k];edit.Before=c.Radius*1000;edit.After=edit.Before+delta;
      edit.Target=op;edit.Wall=face;edit.Volume=N(solid,"volume_mm3");
      BoreGuard(edit.High>edit.Low&&BoreWallMatches(edit,body,face,edit.Before),"FULL_THROUGH_WALL_REQUIRED");
      BoreGuard(Math.Abs(delta)>.0001&&edit.After>.0001&&
        edit.X-edit.After>edit.Min[u]&&edit.X+edit.After<edit.Max[u]&&
        edit.Y-edit.After>edit.Min[v]&&edit.Y+edit.After<edit.Max[v],"RADIUS_OUT_OF_RANGE");
      edit.Expected=edit.Volume-Math.PI*(edit.High-edit.Low)*(edit.After*edit.After-edit.Before*edit.Before);
      BoreGuard(edit.Expected>0,"INSUFFICIENT_MATERIAL");
      var cut=op as BooleanOperation;
      if(cut!=null&&cut.Function==BooleanOperation.FunctionType.Subtract&&
         cut.FirstOperands.Count==1&&cut.SecondOperands.Count==1&&operations.Length==3&&
         !cut.FirstOperands[0].KeepVisible&&!cut.SecondOperands[0].KeepVisible&&
         (cut.FirstOperands[0].Operation is Block||cut.FirstOperands[0].Operation is Cylinder)) {
        var tool=cut.SecondOperands[0].Operation as Cylinder;
        if(tool!=null&&!tool.TopLevel&&BoreNear(tool.Diameter.Value,2*edit.Before)){
          BoreGuard(tool.Diameter.Variable==null,"VARIABLE_CONTROLLED");
          edit.Tool=tool;
        }
      }
      BoreGuard(edit.Tool!=null||allowFaceChange,"FACE_CHANGE_OPT_IN_REQUIRED");
      edit.Info=D("status","succeeded","instance_id",Instance,"document_id",Register(doc),"revision",edit.Revision,
        "face_ref",reference,"selection_id",selected.ObjectId.ToString(),"route",edit.Tool==null?"face_change":"cylinder_diameter",
        "tool_id",edit.Tool==null?null:edit.Tool.ObjectId.ToString(),"axis","XYZ"[k].ToString(),"center_uv_mm",new[]{edit.X,edit.Y},
        "span_mm",new[]{edit.Low,edit.High},"min_mm",edit.Min,"max_mm",edit.Max,"volume_before_mm3",edit.Volume,
        "volume_expected_mm3",edit.Expected,"radius_delta_mm",delta,"radius_before_mm",edit.Before,
        "radius_after_mm",edit.After,"diameter_before_mm",2*edit.Before,"diameter_after_mm",2*edit.After);
      BoreGuard(edit.Revision==revisions[doc],"STALE_REVISION");
      return edit;
    }

    string BoreKey(SelectedBoreEdit edit) {
      // Native volume integration is not bit-repeatable, even within one revision.
      var signature=new Dictionary<string,object>(edit.Info);
      signature.Remove("volume_before_mm3");signature.Remove("volume_expected_mm3");
      return json.Serialize(Sort(signature));
    }
    bool BoreCurrent(SelectedBoreEdit edit,SelectedBoreTicket ticket) {
      return Math.Abs(edit.Volume-ticket.Volume)<.00001&&BoreKey(edit)==ticket.Key;
    }
    Dictionary<string,object> PreviewSelectedBore(Dictionary<string,object> a) {
      selectedBoreTicket=null;
      BoreGuard(a.ContainsKey("radius_delta_mm")&&IsJsonNumber(a["radius_delta_mm"]),"DELTA_REQUIRED");
      double delta=N(a,"radius_delta_mm");
      bool allow=a.ContainsKey("allow_face_change")&&Equals(a["allow_face_change"],true);
      var edit=InspectSelectedBore(delta,allow);
      selectedBoreTicket=new SelectedBoreTicket{Id=Guid.NewGuid().ToString(),Session=owner,Delta=delta,
        Document=edit.Doc,Volume=edit.Volume,Key=BoreKey(edit),AllowFaceChange=allow};
      edit.Info["preview_id"]=selectedBoreTicket.Id;
      return edit.Info;
    }

    Dictionary<string,object> VerifySelectedBore(SelectedBoreEdit edit,Operation result,double radius,double volume) {
      var solid=SelectedBoreSolid(edit.Doc,result);
      if(edit.Tool!=null)BoreGuard(BoreNear(edit.Tool.Diameter.Value,2*radius)&&edit.Tool.Diameter.Variable==null,"DIAMETER_MISMATCH");
      var body=result.Geometry.Solid.Cast<ModelBody>().Single();
      BoreGuard(body.Faces.Cast<ModelFace>().Count(f=>BoreWallMatches(edit,body,f,radius))==1,"WALL_MISMATCH");
      BoreGuard(Enumerable.Range(0,3).All(i=>BoreNear(((double[])solid["min_mm"])[i],edit.Min[i])&&
        BoreNear(((double[])solid["max_mm"])[i],edit.Max[i])),"BOUNDS_CHANGED");
      BoreGuard(Math.Abs(N(solid,"volume_mm3")-volume)<=Math.Max(.001,Math.Abs(volume-edit.Volume)*1e-6),"VOLUME_MISMATCH");
      return solid;
    }

    Dictionary<string,object> ApplySelectedBore(Dictionary<string,object> a) {
      string id=S(a,"operation_id"),hash=S(a,"request_hash"),preview=S(a,"preview_id");
      Guid operationId;
      BoreGuard(Guid.TryParseExact(id,"D",out operationId)&&operationId.ToString()==id&&id[14]=='4'&&
        "89ab".Contains(id[19])&&hash!=null&&System.Text.RegularExpressions.Regex.IsMatch(hash,"\\A[0-9a-fA-F]{64}\\z"),"REQUEST_IDENTITY_REQUIRED");
      Dictionary<string,object> prior;
      if(journal.TryGetValue(id,out prior)){
        BoreGuard(S(prior,"id")=="apply_selected_bore"&&S(prior,"request_hash")==hash&&S(prior,"preview_id")==preview,"IDEMPOTENCY_CONFLICT");
        return prior;
      }
      BoreGuard(!journal.Values.Any(r=>RollbackProof.BlocksMutation(S(r,"status"))),"UNRESOLVED_MUTATION");
      var ticket=selectedBoreTicket;
      BoreGuard(ticket!=null&&ticket.Id==preview&&ticket.Session==owner&&Object.ReferenceEquals(ticket.Document,Require()),"PREVIEW_REQUIRED");
      selectedBoreTicket=null;
      var edit=InspectSelectedBore(ticket.Delta,ticket.AllowFaceChange);
      BoreGuard(BoreCurrent(edit,ticket),"STALE_PREVIEW");
      var doc=edit.Doc;
      var row=edit.Info;
      row["status"]="running";row["id"]="apply_selected_bore";row["operation_id"]=id;
      row["preview_id"]=preview;row["request_hash"]=hash;row["time"]=DateTime.UtcNow.ToString("o");
      row["document_before"]=DocInfo(doc);row["revision_before"]=edit.Revision;
      var txn=new RollbackProof.Ownership(doc,Instance,owner,id,Register(doc),edit.Revision);
      var bindings=Document3D.GetOperations(doc).Select(op=>new RollbackBinding{
        Reference=Ref(op,"operation"),Object=op,Measure=op.ObjectId.Equals(edit.Target.ObjectId)}).ToList();
      var before=CaptureRollbackSnapshot(doc,txn,bindings,false,row,"rollback_before");
      BoreGuard(before.Healthy,"INVALID_BASELINE");
      Record(row);
      bool open=false,entered=false,ending=false,committed=false;
      rollbackTransaction=txn;
      try {
        BoreGuard(revisions[doc]==edit.Revision&&Object.ReferenceEquals(doc,TFlex.Application.ActiveDocument)&&
          BoreCurrent(InspectSelectedBore(ticket.Delta,ticket.AllowFaceChange),ticket),"STALE_PREVIEW");
        txn.NativePhase="build";entered=true;
        doc.BeginChanges("T-FLEX Assistant: selected bore radius");open=true;
        Operation result=edit.Target;
        if(edit.Tool!=null)edit.Tool.Diameter=2*edit.After;
        else {
          var change=new FaceChange(doc){RelativeParameter=false};
          change.AddFace(edit.Wall,new Parameter(edit.After),new Parameter(0.0),false);
          result=change;
        }
        BoreGuard(doc.ApplyChanges(true).ToString()=="OK","REGENERATION_FAILED");
        row["precommit"]=VerifySelectedBore(edit,result,edit.After,edit.Expected);
        BoreGuard(txn.Valid&&Object.ReferenceEquals(doc,TFlex.Application.ActiveDocument),"CONTEXT_CHANGED");
        Record(row);
        ending=true;
        var end=doc.EndChanges();open=false;
        BoreGuard(end.ToString()=="OK","END_CHANGES_FAILED");
        committed=true;Touch(doc);txn.NativePhase=null;
        row["measurement"]=VerifySelectedBore(edit,result,edit.After,edit.Expected);
        row["result_ref"]=Ref(result,"operation");
        row["status"]="succeeded";
      } catch(Exception error) {
        row["error"]=D("code","SELECTED_BORE_EDIT_FAILED","message",error.Message);
        row["status"]=entered?"outcome_unknown":"failed";
        if(open&&!ending){
          try{
            txn.NativePhase="cancel";doc.CancelChanges();txn.NativePhase=null;
            row["native_cancel_returned"]=true;
            var after=CaptureRollbackSnapshot(doc,txn,bindings,true,row,"rollback_after");
            var proof=RollbackProof.Evaluate(true,before,after,
              (bool)before.Facts["has_pages_or_projections"]||(bool)after.Facts["has_pages_or_projections"]);
            row["restored_measurement"]=VerifySelectedBore(edit,edit.Target,edit.Before,edit.Volume);
            row["rollback_proof"]=D("verified",proof.Verified,"reason",proof.Reason,"ownership",txn.Evidence());
            row["rollback"]=proof.Verified?"verified_against_snapshot":"unverified";
            if(proof.Verified)row["status"]="failed";
          }catch(Exception cancel){row["rollback_error"]=cancel.Message;row["rollback"]="unverified";}
        }
        if(entered&&!committed)Touch(doc);
        row["partial_changes_possible"]=Equals(row["status"],"outcome_unknown");
      } finally {rollbackTransaction=null;}
      row["cad_entered"]=entered;row["committed"]=committed;
      row["revision"]=revisions[doc];row["document_after"]=DocInfo(doc);
      row["finished"]=DateTime.UtcNow.ToString("o");Record(row);
      return row;
    }
  }
}
