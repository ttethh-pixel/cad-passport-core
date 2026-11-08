using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
namespace TflexCodexBridge {
 // Pure policy over measured facts; no CAD calls or inferred solid requirement.
 internal static class GeometrySafety {
  static bool Flag(Dictionary<string,object> m,string key,bool value){object v;return m!=null&&m.TryGetValue(key,out v)&&v is bool&&(bool)v==value;}
  public static bool HasDiagnostics(Dictionary<string,object> m){object v;return m!=null&&m.TryGetValue("geometry_diagnostics",out v)&&v is IEnumerable&&((IEnumerable)v).Cast<object>().Any();}
  public static bool MissingGeometry(Dictionary<string,object> m){
   object v;if(m==null||!m.TryGetValue("geometry_diagnostics",out v)||!(v is IEnumerable))return false;
   foreach(var item in (IEnumerable)v){var d=item as Dictionary<string,object>;if(d==null)continue;object state;
    if(d.TryGetValue("state",out state)&&Convert.ToString(state,System.Globalization.CultureInfo.InvariantCulture)=="13803")return true;
    string text=String.Join(" ",new[]{"caption","description"}.Where(d.ContainsKey).Select(k=>Convert.ToString(d[k]))).ToLowerInvariant();
    if(text.Contains("отсутств")&&text.Contains("геометр"))return true;
   }return false;
  }
  public static bool InvalidInput(Dictionary<string,object> measurement){return Flag(measurement,"valid",false)||MissingGeometry(measurement);}
  public static void RequireHealthyRegeneratedInput(Dictionary<string,object> measurement){
   if(measurement!=null&&!InvalidInput(measurement)&&!HasDiagnostics(measurement))return;
   var error=new InvalidOperationException("SOURCE_GEOMETRY_INVALID_AFTER_INTERNAL_REGENERATION");
   error.Data["source_after_internal_regeneration"]=measurement;
   throw error;
  }
  public static bool ExistingModelInvalidated(Dictionary<string,object> before,Dictionary<string,object> after){
   object count;return Flag(before,"valid",true)&&before.TryGetValue("body_count",out count)&&count!=null&&Convert.ToDouble(count)>0&&Flag(after,"valid",false)&&HasDiagnostics(after);
  }
  public static bool Auxiliary(string kind){return new[]{"node","plane","lcs","profile","curve","surface"}.Contains(kind);}
  public static string RegenerationStatus(bool returned,bool? result){return !returned?"outcome_unknown":result==false?"verification_failed":"succeeded";}
  public static string RegenerationMode(Dictionary<string,object> args){
   object value;string mode=args.TryGetValue("mode",out value)?value as string:"3d";
   if(mode!="3d"&&mode!="full")throw new ArgumentException("mode must be 3d or full");return mode;
  }
  public static bool BuilderHasInvalidModel(string operation,Dictionary<string,object> before){
   return !new[]{"save_document","open_document","create_document","regenerate_document","close_test_document","activate_test_document"}.Contains(operation)&&HasDiagnostics(before);
  }
  public static string AfterMutationError(string resultKind,Dictionary<string,object> before,Dictionary<string,object> after){
   if(!HasDiagnostics(after))return null;
   return Auxiliary(resultKind)&&ExistingModelInvalidated(before,after)?"EXISTING_MODEL_GEOMETRY_INVALIDATED":"MODEL_GEOMETRY_INVALID_AFTER_MUTATION";
  }
  public static bool RevisionMatches(long expected,long current){return expected==current;}
  public static string ReferenceKey(Dictionary<string,object> reference){
   return String.Join("|",new[]{"document_id","revision","kind","id","body_index","face_index","edge_index"}.Select(k=>{
    object v;if(!reference.TryGetValue(k,out v)||v==null)return "-";
    string text=Convert.ToString(v,System.Globalization.CultureInfo.InvariantCulture);return text.Length+":"+text;
   }));
  }
  public static Dictionary<string,object> OwnerReference(Dictionary<string,object> reference){
   var owner=new Dictionary<string,object>(reference);owner["kind"]="operation";
   owner.Remove("body_index");owner.Remove("face_index");owner.Remove("edge_index");return owner;
  }
  public static Dictionary<string,object> CachedInputMeasurement(Dictionary<string,Dictionary<string,object>> cache,Dictionary<string,object> reference,string scope,Func<Dictionary<string,object>,Dictionary<string,object>> measure){
   string key=ReferenceKey(reference);Dictionary<string,object> facts;
   if(!cache.TryGetValue(key,out facts)){facts=measure(reference);cache.Add(key,facts);}
   // Cache only native facts; each evidence use retains its own scope and original reference metadata.
   var result=new Dictionary<string,object>(facts);result["scope"]=scope;result["ref"]=new Dictionary<string,object>(reference);return result;
  }
  public static IEnumerable<Dictionary<string,object>> InputReferences(object value){
   var d=value as Dictionary<string,object>;
   if(d!=null){if(new[]{"document_id","revision","kind","id"}.All(d.ContainsKey)){yield return d;yield break;}
    foreach(var item in d.Values)foreach(var r in InputReferences(item))yield return r;
   }else if(value is IEnumerable&&!(value is string))foreach(var item in (IEnumerable)value)foreach(var r in InputReferences(item))yield return r;
  }
 }
}
