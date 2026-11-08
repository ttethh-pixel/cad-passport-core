using System;using System.Collections.Generic;using System.Linq;
using TflexCodexBridge;
class GeometrySafetyTests {
 static Dictionary<string,object> D(params object[] pairs){var d=new Dictionary<string,object>();for(int i=0;i<pairs.Length;i+=2)d[(string)pairs[i]]=pairs[i+1];return d;}
 static void Check(bool condition,string name){if(!condition)throw new Exception(name);}
 static int Main(){try{Run();Console.WriteLine("GeometrySafety policies passed (no CAD)");return 0;}catch(Exception e){Console.Error.WriteLine(e.Message);return 1;}}
 static void Run(){
  var missing=new object[]{D("state",13803,"caption","Отсутствует геометрия")};
  Check(GeometrySafety.InvalidInput(D("valid",false,"volume_mm3",18)),"invalid source with plausible old volume must reject");
  Check(GeometrySafety.InvalidInput(D("valid",true,"geometry_diagnostics",missing)),"missing geometry overrides optimistic valid flag");
  Check(GeometrySafety.InvalidInput(D("geometry_diagnostics",new object[]{D("description","Отсутствующая геометрия")})),"text-only missing geometry must reject");
  foreach(string kind in new[]{"surface","curve","profile","node","plane","lcs"})
   Check(!GeometrySafety.InvalidInput(D("result_kind",kind,"valid",true,"volume_applicable",false,"volume_mm3",null)),"valid nonvolume input rejected: "+kind);
  var before=D("valid",true,"body_count",1,"volume_mm3",18);
  var after=D("valid",false,"body_count",1,"volume_mm3",0,"geometry_diagnostics",missing);
  Check(GeometrySafety.ExistingModelInvalidated(before,after),"valid auxiliary result cannot hide lost existing solid");
  Check(!GeometrySafety.ExistingModelInvalidated(D("valid",false,"body_count",1),after),"previously invalid model must not be called newly invalidated");
  Check(!GeometrySafety.ExistingModelInvalidated(D("valid",true,"body_count",0),after),"empty model must not require solid");
  Check(!GeometrySafety.ExistingModelInvalidated(before,D("valid",false,"body_count",0)),"no diagnostics must not invent invalidation evidence");
  Check(GeometrySafety.RegenerationStatus(true,false)=="verification_failed","known false must not succeed");
  Check(GeometrySafety.RegenerationStatus(false,false)=="outcome_unknown","unreturned call must not be retryable failure");
  Check(GeometrySafety.RegenerationStatus(true,true)=="succeeded","normal true outcome");
  Check(GeometrySafety.RegenerationStatus(true,null)=="succeeded","void full normal return is distinct from false, not bool true");
  Check(GeometrySafety.RegenerationStatus(false,null)=="outcome_unknown","void full exception before return is unknown");
  Check(GeometrySafety.RegenerationMode(D())=="3d"&&GeometrySafety.RegenerationMode(D("mode","3d"))=="3d"&&GeometrySafety.RegenerationMode(D("mode","full"))=="full","explicit mode/default mapping");
  bool rejected=false;try{GeometrySafety.RegenerationMode(D("mode","FULL"));}catch(ArgumentException){rejected=true;}Check(rejected,"unsupported native mode rejected");
  var empty=D("valid",false,"body_count",0,"geometry_diagnostics",new object[0]);
  var surface=D("valid",false,"body_count",0,"result_kind","surface","geometry_diagnostics",new object[0]);
  foreach(var nonvolume in new[]{empty,surface}){
   Check(!GeometrySafety.BuilderHasInvalidModel("create_block",nonvolume),"empty/surface model without diagnostics must permit builder");
   Check(!GeometrySafety.BuilderHasInvalidModel("create_points_lcs",nonvolume),"aux builder must not require solid");
  }
  foreach(string builder in new[]{"create_block","create_points_lcs","taper_face"})Check(GeometrySafety.BuilderHasInvalidModel(builder,after),"native model diagnostics block builder: "+builder);
  Check(GeometrySafety.BuilderHasInvalidModel("create_block",D("valid",true,"geometry_diagnostics",missing)),"diagnostics must not be hidden by optimistic valid");
  foreach(string lifecycle in new[]{"save_document","open_document","create_document","regenerate_document"})Check(!GeometrySafety.BuilderHasInvalidModel(lifecycle,after),"explicit lifecycle/recovery bypass: "+lifecycle);
  Check(GeometrySafety.AfterMutationError("plane",before,after)=="EXISTING_MODEL_GEOMETRY_INVALIDATED","precise auxiliary preservation code retained");
  Check(GeometrySafety.AfterMutationError("solid",before,after)=="MODEL_GEOMETRY_INVALID_AFTER_MUTATION","new solid cannot hide whole model diagnostics");
  Check(GeometrySafety.AfterMutationError("plane",empty,after)=="MODEL_GEOMETRY_INVALID_AFTER_MUTATION","no invented valid-before claim");
  Check(GeometrySafety.AfterMutationError("surface",before,surface)==null,"no universal model solid requirement after builder");
  Check(GeometrySafety.RevisionMatches(21,21)&&!GeometrySafety.RevisionMatches(21,22),"changed preflight revision must not enter builder");
  var r=D("document_id","owned","revision",1,"kind","profile","id",4);
  var input=D("profile_refs",new object[]{r},"tool_refs",new object[]{r,r},"expected",D("body_count",0));
  Check(GeometrySafety.InputReferences(input).Count()==3,"all nested profile/tool inputs must be examined");
  int nativeReads=0;var cache=new Dictionary<string,Dictionary<string,object>>();
  Func<Dictionary<string,object>,Dictionary<string,object>> measure=reference=>{nativeReads++;return D("valid",true,"scope","native","ref",reference,"geometry_diagnostics",new object[0]);};
  var operation=D("document_id","owned","revision",21,"kind","operation","id",4,"note","target-original");
  var target=GeometrySafety.CachedInputMeasurement(cache,operation,"target",measure);
  var face=D("document_id","owned","revision",21,"kind","face","id",4,"body_index",0,"face_index",2);
  var owner=GeometrySafety.OwnerReference(face);
  var ownerRead=GeometrySafety.CachedInputMeasurement(cache,owner,"input_owner",measure);
  var nested=new Dictionary<string,object>(operation);nested["note"]="nested-original";
  var reused=GeometrySafety.CachedInputMeasurement(cache,nested,"input",measure);
  Check(nativeReads==1,"target/input/face-owner native measurement duplicated");
  Check((string)target["scope"]=="target"&&(string)ownerRead["scope"]=="input_owner"&&(string)reused["scope"]=="input","scope overwritten by cache reuse");
  Check((string)((Dictionary<string,object>)target["ref"])["note"]=="target-original"&&(string)((Dictionary<string,object>)reused["ref"])["note"]=="nested-original","original metadata must be retained per evidence use");
  Check(!owner.ContainsKey("body_index")&&!owner.ContainsKey("face_index")&&GeometrySafety.ReferenceKey(owner)==GeometrySafety.ReferenceKey(operation),"owner canonical key must match operation");
  foreach(string field in new[]{"document_id","revision","kind","id","body_index","face_index","edge_index"}){
   var changed=new Dictionary<string,object>(face);changed[field]="different";
   Check(GeometrySafety.ReferenceKey(face)!=GeometrySafety.ReferenceKey(changed),"cache key omits "+field);
  }
  cache.Clear();GeometrySafety.CachedInputMeasurement(cache,operation,"new_preflight",measure);Check(nativeReads==2,"measurement must be fresh after clearing local preflight cache");
  Check(GeometrySafety.Auxiliary("plane")&&!GeometrySafety.Auxiliary("document")&&!GeometrySafety.Auxiliary("solid"),"preservation guard scope");
  GeometrySafety.RequireHealthyRegeneratedInput(D("valid",true,"body_count",1,"volume_mm3",8.0,"geometry_diagnostics",new object[0]));
  foreach(var broken in new[]{D("valid",false,"body_count",0,"volume_mm3",0.0,"geometry_diagnostics",new object[0]),D("valid",true,"volume_mm3",8.0,"geometry_diagnostics",new object[]{D("state",13803)})}){
   bool constructed=false;
   try{GeometrySafety.RequireHealthyRegeneratedInput(broken);constructed=true;throw new Exception("invalid regenerated input accepted");}
   catch(InvalidOperationException error){Check(!constructed,"feature must not be constructed after invalid regeneration");Check(error.Message=="SOURCE_GEOMETRY_INVALID_AFTER_INTERNAL_REGENERATION"&&Object.ReferenceEquals(error.Data["source_after_internal_regeneration"],broken),"actual source facts must survive failure for journal");}
  }
 }
}
