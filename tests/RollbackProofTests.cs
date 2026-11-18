using System;
using System.Collections;
using System.Collections.Generic;
using System.Threading;
using System.Web.Script.Serialization;
using TflexCodexBridge;
class RollbackProofTests {
 static int checks;static readonly string operation="c616a5e3-e9e4-498b-94ee-9279009a65e0";
 static void Check(bool condition,string message){checks++;if(!condition)throw new Exception(message);}
 static void Throws(Action action,string message){bool rejected=false;try{action();}catch(InvalidOperationException){rejected=true;}Check(rejected,message);}
 static Dictionary<string,object> D(params object[] pairs){var d=new Dictionary<string,object>();for(int i=0;i<pairs.Length;i+=2)d[(string)pairs[i]]=pairs[i+1];return d;}
 static Dictionary<string,object> R(long revision=6,string kind="operation"){return D("document_id","doc","revision",revision,"kind",kind,"id",101);}
 static Dictionary<string,object> Facts(long revision,string change=null){
  return D("model",D("valid",true,"body_count",change=="count"?2:1,"volume_mm3",change=="volume"?0:3*Math.PI,"min_mm",new[]{-1.0,-1.0,-1.5},"max_mm",new[]{1.0,1.0,1.5}),
   "inputs",new[]{D("ref",change=="source"?D("document_id","doc","revision",revision,"kind","operation","id",102):R(revision),"valid",true,"point_mm",new[]{0.0,0.0,change=="point"?1.0:0.0})},
   "context",D("instance_id","process-lifetime","document",D("document_id","doc","title","Owned","path","","revision",revision,"active",revision==6),"operations",new[]{D("name",change=="name"?"different":"cylinder","type","Cylinder","ref",R(revision),"top_level",true)}));
 }
 static RollbackProof.Ownership Own(object doc){return new RollbackProof.Ownership(doc,"instance","session",operation,"doc",6);}
 static RollbackProof.Snapshot Capture(RollbackProof.Ownership own,long revision,string change=null,bool healthy=true){return RollbackProof.Capture(own,()=>revision,()=>Facts(revision,change),f=>healthy);}
 static void Advance(RollbackProof.Ownership own,object doc,int count){
  for(int i=0;i<count;i++){own.NativePhase=i==count-1?"cancel":"build";long n=own.LatestRevision;own.Observe(doc,n,n+1,i==0?"ObjectCreated":"ObjectChanged");}own.NativePhase=null;
 }
 static bool HasCredentialKey(object value){
  var map=value as IDictionary<string,object>;
  if(map!=null){foreach(var pair in map){if(new HashSet<string>{"session_id","secret","token","api_key","auth_token","access_token"}.Contains(pair.Key)||HasCredentialKey(pair.Value))return true;}return false;}
  var items=value as IEnumerable;if(items!=null&&!(value is string))foreach(var item in items)if(HasCredentialKey(item))return true;
  return false;
 }
 static int Main(){try{
  const string credential="private-session-guid-37d2ba49-89d5-48ba-a995-fd92382ba1c3";
  var exportDoc=new object();var exportOwner=new RollbackProof.Ownership(exportDoc,"instance",credential,operation,"doc",6);Advance(exportOwner,exportDoc,2);
  var exported=exportOwner.Evidence();string exportJson=new JavaScriptSerializer().Serialize(exported);
  Check(!HasCredentialKey(exported),"exported ownership evidence must not contain raw credential keys, including nested advances");
  Check(!exportJson.Contains(credential),"exported ownership evidence must not contain the private session value");
  Check(exported.ContainsKey("session_fingerprint_sha256")&&((string)exported["session_fingerprint_sha256"]).Length==64,"session correlation exports only a SHA256 fingerprint");
  exportOwner.Validate(exportDoc,"instance",credential,operation,"doc");
  Throws(()=>exportOwner.Validate(exportDoc,"instance","different-session",operation,"doc"),"private in-memory session ownership still requires exact equality");
  foreach(int delta in new[]{0,1,2,7}){
   var doc=new object();var own=Own(doc);var before=Capture(own,6);Advance(own,doc,delta);var after=Capture(own,6+delta);
   Check(RollbackProof.Evaluate(true,before,after,RollbackProof.Requires2DEvidence("create_cylinder",false)).Verified,"own variable revision advance with same measured semantics must verify for a 3D-only builder in a document without pages or projections");
   Check(before.RevisionStart==6&&after.RevisionStart==6+delta,"actual observed revisions retained separately");
   Check(Convert.ToInt64(((Dictionary<string,object>)((Dictionary<string,object>)after.Facts["context"])["document"])["revision"])==6+delta,"raw fact revision must not be normalized in place");
  }
  foreach(string operationId in new[]{"create_shaft_drawing","regenerate_shaft_drawing","create_flange_drawing","regenerate_flange_drawing",
   "add_section_linear_dimension","add_section_between_dimension","add_section_angular_dimension","add_end_linear_dimension","add_end_diameter_dimension","add_end_radial_dimension",
   "create_polygon_profile","create_rectangle_profile","create_circle_profile","create_helical_sweep","create_standard_plane","create_lcs_plane","unclassified_builder"}){
   var doc=new object();var own=Own(doc);var before=Capture(own,6);Advance(own,doc,2);var after=Capture(own,8);
   Check(before.FactsSha256==after.FactsSha256,"matching 3D snapshots for "+operationId);
   var proof=RollbackProof.Evaluate(true,before,after,RollbackProof.Requires2DEvidence(operationId,false));
   Check(!proof.Verified&&proof.Reason=="2d_state_not_measured",operationId+" requires evidence of restored 2D state");
   Check(RollbackProof.BlocksMutation(proof.Verified?"failed":"outcome_unknown"),operationId+" must retain the mutation barrier");
  }
  var drawingDoc=new object();var drawingOwner=Own(drawingDoc);var drawingBefore=Capture(drawingOwner,6);
  Advance(drawingOwner,drawingDoc,2);var drawingAfter=Capture(drawingOwner,8);
  var proofWithSheets=RollbackProof.Evaluate(true,drawingBefore,drawingAfter,RollbackProof.Requires2DEvidence("create_cylinder",true));
  Check(!proofWithSheets.Verified&&proofWithSheets.Reason=="2d_state_not_measured","existing sheets or projections prevent 3D-only verification even for a 3D builder");
  foreach(string change in new[]{"source","name","count","point","volume"}){
   var doc=new object();var own=Own(doc);var before=Capture(own,6);Advance(own,doc,2);var after=Capture(own,8,change);
   var proof=RollbackProof.Evaluate(true,before,after,false);Check(!proof.Verified&&proof.Reason=="measured_facts_mismatch",change+" drift must remain unknown");
   Check(RollbackProof.BlocksMutation(proof.Verified?"failed":"outcome_unknown"),"failed proof must retain mutation barrier");
  }
  var target=new object();var scope=Own(target);var baseline=Capture(scope,6);Advance(scope,target,2);
  var rebound=RollbackProof.Rebind(R(),scope,8);Check(Convert.ToInt64(rebound["revision"])==8&&Convert.ToInt32(rebound["id"])==101,"same source rebound only to observed read revision");
  Check(Convert.ToInt64(R()["revision"])==6,"original request ref remains stale");
  var edge=R(6,"edge");edge["body_index"]=0;edge["edge_index"]=3;var reboundEdge=RollbackProof.Rebind(edge,scope,8);
  Check(Convert.ToInt32(reboundEdge["body_index"])==0&&Convert.ToInt32(reboundEdge["edge_index"])==3&&(string)reboundEdge["kind"]=="edge","same kind and topology ordinals preserved");
  Throws(()=>RollbackProof.Rebind(R(5),scope,8),"old stale ref must not be accepted");
  Throws(()=>RollbackProof.Rebind(R(),scope,9),"unobserved revision must not be accepted");
  Throws(()=>RollbackProof.Rebind(R(6,"edge"),scope,8),"missing topology ordinal rejected");
  RollbackProof.RequireSameObject(target,target);Throws(()=>RollbackProof.RequireSameObject(target,new object()),"ID reuse cannot substitute a new object");
  foreach(string changed in new[]{"document","instance","session","operation","id"}){
   Throws(()=>scope.Validate(changed=="document"?new object():target,changed=="instance"?"other":"instance",changed=="session"?"other":"session",changed=="operation"?Guid.NewGuid().ToString():operation,changed=="id"?"other":"doc"),"ownership "+changed+" mismatch");
  }
  Exception threadFailure=null;var thread=new Thread(()=>{try{scope.Validate(target,"instance","session",operation,"doc");}catch(Exception e){threadFailure=e;}});thread.Start();thread.Join();Check(threadFailure is InvalidOperationException,"wrong thread rejected");
  int reads=0;Throws(()=>RollbackProof.Capture(scope,()=>++reads==1?8:9,()=>Facts(8),f=>true),"revision change during native reads rejected");
  Throws(()=>RollbackProof.Capture(scope,()=>9,()=>Facts(9),f=>true),"advance without event attribution rejected");
  Check(!RollbackProof.Evaluate(true,baseline,new RollbackProof.Snapshot(scope,8,9,Facts(8),true),false).Verified,"unstable snapshot must not verify");
  Check(!RollbackProof.Evaluate(false,baseline,Capture(scope,8),false).Verified,"native cancel throw cannot verify");
  var drawingCancelFailure=RollbackProof.Evaluate(false,baseline,Capture(scope,8),true);
  Check(!drawingCancelFailure.Verified&&drawingCancelFailure.Reason=="native_cancel_did_not_return","native cancel failure remains explicit for 2D mutations");
  Check(!RollbackProof.Evaluate(true,baseline,null,false).Verified,"missing after cannot verify");
  Check(!RollbackProof.Evaluate(true,null,Capture(scope,8),false).Verified,"missing before cannot verify");
  Check(!RollbackProof.Evaluate(true,baseline,Capture(scope,8,healthy:false),false).Verified,"invalid geometry cannot verify");
  var replacement=Own(target);Advance(replacement,target,2);Check(!RollbackProof.Evaluate(true,baseline,Capture(replacement,8),false).Verified,"new transaction identity cannot verify");
  foreach(string foreign in new[]{"outside_phase","foreign_document","unknown_event","undo_during_build"}){
   var own=Own(target);var before=Capture(own,6);own.NativePhase=foreign=="outside_phase"?null:"build";
   own.Observe(foreign=="foreign_document"?new object():target,6,7,foreign=="unknown_event"?"Unknown":foreign=="undo_during_build"?"AfterUndoAction":"ObjectChanged");own.NativePhase=null;
   Check(!own.Valid,"external/unsupported event attribution must invalidate ownership: "+foreign);
   Check(!RollbackProof.Evaluate(true,before,new RollbackProof.Snapshot(own,7,7,Facts(7),true),false).Verified,"invalid attribution cannot verify");
  }
  Check(RollbackProof.BlocksMutation("running")&&RollbackProof.BlocksMutation("outcome_unknown")&&!RollbackProof.BlocksMutation("failed"),"journal barrier remains fail closed");
  Console.WriteLine("PASS: "+checks+" real C# rollback capture, ownership, semantic proof, reference and barrier assertions");return 0;
 }catch(Exception error){Console.Error.WriteLine(error);return 1;}}
}
