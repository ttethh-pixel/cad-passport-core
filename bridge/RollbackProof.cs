using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
namespace TflexCodexBridge {
 // Proof is limited to actual measured invariants, not complete document equality.
 internal static class RollbackProof {
  public static bool BlocksMutation(string status){return status=="running"||status=="outcome_unknown";}
  public static bool Requires2DEvidence(string operation,bool hasPagesOrProjections){
   if(hasPagesOrProjections)return true;
   // Only builders confined to 3D model objects qualify with the current snapshot.
   switch(operation){
    case "create_block":case "create_cylinder":case "create_cone":case "create_sphere":case "create_torus":
    case "test_resize_cylinder":case "test_resize_fillet":case "transform_operation":
    case "extrude":case "extrude_curve_surface":case "revolve_profile":case "sweep_profile":case "loft_profiles":case "create_spiral":
    case "boolean":case "hole":case "drill_side_blind_bore":case "fillet_edges":case "chamfer_edges":case "shell_body":case "cut_by_plane":case "taper_face":
    case "linear_array":case "mirror_operation":case "create_polyline_path":case "create_node":case "create_points_lcs":
     return false;
    default:return true;
   }
  }
  internal sealed class Ownership {
   readonly object document;readonly string instance,session,operation;readonly int thread;
   public readonly string DocumentId;public readonly long InitialRevision;
   public long LatestRevision {get;private set;}public bool Valid {get;private set;}
   public string NativePhase;readonly List<object> advances=new List<object>();
   public Ownership(object document,string instance,string session,string operation,string documentId,long revision){
    this.document=document;this.instance=instance;this.session=session;this.operation=operation;DocumentId=documentId;
    thread=Thread.CurrentThread.ManagedThreadId;InitialRevision=LatestRevision=revision;
    Guid id;Valid=document!=null&&!String.IsNullOrEmpty(instance)&&!String.IsNullOrEmpty(session)&&!String.IsNullOrEmpty(documentId)&&Guid.TryParse(operation,out id)&&revision>=0;
   }
   public void Validate(object target,string currentInstance,string currentSession,string currentOperation,string documentId){
    if(!Valid||!Object.ReferenceEquals(document,target)||instance!=currentInstance||session!=currentSession||operation!=currentOperation||DocumentId!=documentId||thread!=Thread.CurrentThread.ManagedThreadId)
     throw new InvalidOperationException("ROLLBACK_TRANSACTION_OWNERSHIP_MISMATCH");
   }
   public void Observe(object target,long previous,long current,string source){
    // Existing in-process events; cannot detect all same-thread reentrant user changes.
    bool native=NativePhase=="build"||NativePhase=="cancel";
    bool known=new[]{"bridge","ObjectCreated","ObjectChanged","DeletingObject","DocumentRegenerated"}.Contains(source)||(source=="AfterUndoAction"&&NativePhase=="cancel");
    bool own=Object.ReferenceEquals(document,target)&&thread==Thread.CurrentThread.ManagedThreadId&&native&&known&&previous==LatestRevision&&current==previous+1;
    Valid&=own;if(Object.ReferenceEquals(document,target))LatestRevision=current;
    advances.Add(new Dictionary<string,object>{{"from",previous},{"to",current},{"source",source},{"phase",NativePhase},{"attributed_to_transaction",own}});
   }
   string SessionFingerprint(){using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(session??""))).Replace("-","");}
   public Dictionary<string,object> Evidence(){return new Dictionary<string,object>{{"instance_id",instance},{"session_fingerprint_sha256",SessionFingerprint()},{"operation_id",operation},{"document_id",DocumentId},{"ui_thread_id",thread},{"initial_revision",InitialRevision},{"observed_revision",LatestRevision},{"valid",Valid},{"advances",advances.ToArray()},{"attribution_scope","authenticated synchronous UI transaction and existing event sources; does not detect all reentrant user changes"}};}
  }
  internal sealed class Snapshot {
   public readonly Ownership Owner;public readonly long RevisionStart,RevisionEnd;public readonly string FactsSha256;public readonly bool Healthy;
   public readonly Dictionary<string,object> Facts;
   public Snapshot(Ownership owner,long start,long end,Dictionary<string,object> facts,bool healthy){Owner=owner;RevisionStart=start;RevisionEnd=end;Facts=facts;Healthy=healthy;FactsSha256=Digest(facts);}
  }
  internal sealed class Result {
   public readonly bool Verified;public readonly string Reason;
   public Result(bool verified,string reason){Verified=verified;Reason=reason;}
  }
  public static Snapshot Capture(Ownership owner,Func<long> readRevision,Func<Dictionary<string,object>> readFacts,Func<Dictionary<string,object>,bool> healthy){
   if(owner==null||!owner.Valid||owner.NativePhase!=null)throw new InvalidOperationException("ROLLBACK_OWNERSHIP_UNAVAILABLE");
   long start=readRevision();if(start!=owner.LatestRevision)throw new InvalidOperationException("ROLLBACK_UNATTRIBUTED_REVISION");
   var facts=readFacts();bool valid=healthy(facts);long end=readRevision();
   if(!owner.Valid||start!=end||end!=owner.LatestRevision)throw new InvalidOperationException("ROLLBACK_REVISION_CHANGED_DURING_READ");
   return new Snapshot(owner,start,end,facts,valid);
  }
  public static void RequireSameObject(object baseline,object current){
   if(baseline==null||!Object.ReferenceEquals(baseline,current))throw new InvalidOperationException("ROLLBACK_SOURCE_IDENTITY_REUSED");
  }
  public static Dictionary<string,object> Rebind(Dictionary<string,object> baseline,Ownership owner,long readRevision){
   if(baseline==null||owner==null||!owner.Valid||readRevision!=owner.LatestRevision||!baseline.ContainsKey("revision")||Convert.ToInt64(baseline["revision"],CultureInfo.InvariantCulture)!=owner.InitialRevision||!baseline.ContainsKey("document_id")||Convert.ToString(baseline["document_id"])!=owner.DocumentId)
    throw new InvalidOperationException("ROLLBACK_BASELINE_REFERENCE_MISMATCH");
   if(!baseline.ContainsKey("id")||!baseline.ContainsKey("kind"))throw new InvalidOperationException("ROLLBACK_BASELINE_REFERENCE_INVALID");
   Convert.ToUInt32(baseline["id"],CultureInfo.InvariantCulture);string kind=Convert.ToString(baseline["kind"]);
   if(!new[]{"operation","body","face","edge","node","plane","path","lcs","profile","sketch"}.Contains(kind))throw new InvalidOperationException("ROLLBACK_BASELINE_KIND_INVALID");
   foreach(string ordinal in new[]{"body_index","face_index","edge_index"})
    if(baseline.ContainsKey(ordinal)&&Convert.ToInt32(baseline[ordinal],CultureInfo.InvariantCulture)<0)throw new InvalidOperationException("ROLLBACK_TOPOLOGY_ORDINAL_INVALID");
   if((kind=="body"||kind=="face"||kind=="edge")&&!baseline.ContainsKey("body_index")||kind=="face"&&!baseline.ContainsKey("face_index")||kind=="edge"&&!baseline.ContainsKey("edge_index"))throw new InvalidOperationException("ROLLBACK_TOPOLOGY_ORDINAL_MISSING");
   var result=new Dictionary<string,object>(baseline);result["revision"]=readRevision;return result;
  }
  static object Semantic(object value){
   var map=value as IDictionary<string,object>;
   if(map!=null){
    bool reference=map.ContainsKey("document_id")&&map.ContainsKey("id")&&map.ContainsKey("kind");
    bool document=map.ContainsKey("document_id")&&map.ContainsKey("title")&&map.ContainsKey("path");
    var result=new SortedDictionary<string,object>(StringComparer.Ordinal);
    foreach(var pair in map)if(!(pair.Key=="revision"&&(reference||document))&&!(pair.Key=="active"&&document))result.Add(pair.Key,Semantic(pair.Value));
    return result;
   }
   var list=value as IEnumerable;if(list!=null&&!(value is string))return list.Cast<object>().Select(Semantic).ToArray();return value;
  }
  static string Digest(Dictionary<string,object> facts){
   if(facts==null)return null;
   var json=new JavaScriptSerializer{MaxJsonLength=16*1024*1024};
   using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(json.Serialize(Semantic(facts))))).Replace("-","");
  }
  public static Result Evaluate(bool nativeCancelReturned,Snapshot before,Snapshot after,bool requires2DEvidence){
   if(!nativeCancelReturned)return new Result(false,"native_cancel_did_not_return");
   if(requires2DEvidence)return new Result(false,"2d_state_not_measured");
   if(before==null||after==null)return new Result(false,"missing_snapshot");
   if(!before.Healthy||!after.Healthy)return new Result(false,"invalid_measured_geometry");
   var owner=before.Owner;
   if(owner==null||!Object.ReferenceEquals(owner,after.Owner)||!owner.Valid||owner.NativePhase!=null)return new Result(false,"transaction_ownership_mismatch");
   if(before.RevisionStart!=before.RevisionEnd||after.RevisionStart!=after.RevisionEnd||before.RevisionStart!=owner.InitialRevision||after.RevisionStart!=owner.LatestRevision)return new Result(false,"unstable_or_unattributed_revision");
   if(String.IsNullOrEmpty(before.FactsSha256)||before.FactsSha256!=after.FactsSha256)return new Result(false,"measured_facts_mismatch");
   return new Result(true,"measured_invariants_restored");
  }
 }
}
