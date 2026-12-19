using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using TFlex.Model;
using TFlex.Model.Model3D;

namespace TflexCodexBridge {
  // Test bridge only. This assembly cannot register a service from an installed CAD.
  internal static class ReserveLab {
    internal const string Template="centered-block-v1";
    internal static string Root { get { return Environment.GetEnvironmentVariable("TFLEX_RESERVE_LAB_ROOT"); } }
    internal static string Data { get { return Path.Combine(Root,"bridge-data"); } }
    internal static bool Enabled {
      get {
        try {
          string root=Path.GetFullPath(Root);
          string expected=Path.Combine(root,"host","Program","TFlexCad.exe");
          string actual=Process.GetCurrentProcess().MainModule.FileName;
          return Path.IsPathRooted(Root)&&String.Equals(actual,expected,StringComparison.OrdinalIgnoreCase)&&
            File.ReadAllText(Path.Combine(root,"reserve-lab.marker")).Trim()==Template;
        } catch { return false; }
      }
    }
    internal static bool UnsupportedAfterNormal { get { return Environment.GetEnvironmentVariable("TFLEX_RESERVE_LAB_MODE")=="normal_then_unsupported"; } }
    internal static string ModelPath(string input) {
      if(!Enabled||String.IsNullOrEmpty(input)||!Path.IsPathRooted(input))throw new ArgumentException("RESERVE_LAB_PATH_REQUIRED");
      string path=Path.GetFullPath(input),directory=Path.Combine(Path.GetFullPath(Root),"models");
      if(!String.Equals(Path.GetDirectoryName(path),directory,StringComparison.OrdinalIgnoreCase)||
         !String.Equals(Path.GetExtension(path),".grb",StringComparison.OrdinalIgnoreCase)||
         (File.GetAttributes(directory)&FileAttributes.ReparsePoint)!=0||
         File.Exists(path)&&(File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0)
        throw new ArgumentException("RESERVE_LAB_PATH_REQUIRED");
      return path;
    }
  }

  public sealed partial class Engineering {
    Dictionary<string,object> reserveStep;
    bool ReserveOwned(Document d) {
      string creator;
      return ReserveLab.Enabled&&d!=null&&!d.IsDisposed&&ownedDocuments.TryGetValue(d,out creator)&&creator==owner&&
        Object.ReferenceEquals(d,TFlex.Application.ActiveDocument)&&TFlex.Application.Documents.Cast<Document>().Count()==1;
    }
    bool ReserveIsolatedUnsaved(Document d) {
      return ReserveOwned(d)&&String.IsNullOrEmpty(d.FilePath)&&String.IsNullOrEmpty(d.FileName);
    }
    bool ReserveEmpty(Document d) {
      return ReserveIsolatedUnsaved(d)&&
        !Document3D.GetOperations(d).Any()&&!Document3D.GetProfiles(d).Any()&&!Document3D.GetNodes3D(d).Any()&&
        !Document3D.GetPaths3D(d).Any()&&!Document3D.GetLCSs(d).Any()&&
        Document3D.GetWorkplanes(d).All(w=>w.GetType().Name=="StandardWorkplane");
    }
    bool ReserveRequestContext(Dictionary<string,object> a,Document d) {
      return ReserveOwned(d)&&S(a,"document_id")==Register(d)&&a.ContainsKey("expected_revision")&&
        IsJsonNumber(a["expected_revision"])&&N(a,"expected_revision",-1)==revisions[d];
    }
    static double[] ReserveVector(object value) {
      var list=value as IList;
      if(list==null||list.Count!=3||list.Cast<object>().Any(x=>!IsJsonNumber(x)))throw new ArgumentException("RESERVE_VECTOR_REQUIRED");
      var result=list.Cast<object>().Select(x=>Convert.ToDouble(x,System.Globalization.CultureInfo.InvariantCulture)).ToArray();
      if(result.Any(x=>Double.IsNaN(x)||Double.IsInfinity(x)))throw new ArgumentException("RESERVE_VECTOR_FINITE_REQUIRED");
      return result;
    }
    static double[] ReserveSize(Dictionary<string,object> args) {
      if(args==null||args.Keys.Any(k=>!new[]{"x_mm","y_mm","z_mm","center_mm"}.Contains(k)))throw new ArgumentException("RESERVE_PARAMETERS_INVALID");
      var keys=new[]{"x_mm","y_mm","z_mm"};
      if(keys.Any(k=>!args.ContainsKey(k)||!IsJsonNumber(args[k])))throw new ArgumentException("RESERVE_PARAMETERS_INVALID");
      var size=keys.Select(k=>Positive(args,k)).ToArray();
      if(size.Any(x=>x>10000)||args.ContainsKey("center_mm")&&ReserveVector(args["center_mm"]).Any(x=>x!=0))throw new ArgumentException("RESERVE_PARAMETERS_INVALID");
      return size;
    }
    static bool ReserveUuid(string id) {
      Guid g;return id!=null&&Guid.TryParse(id,out g)&&g.ToString()==id.ToLowerInvariant()&&id.Length==36&&id[14]=='4'&&"89abAB".Contains(id[19]);
    }
    string ReserveHash(object value) {
      using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(json.Serialize(Sort(value))))).Replace("-","").ToLowerInvariant();
    }
    Dictionary<string,object> ReservePrimaryReceipt(Dictionary<string,object> a) {
      if(!ReserveLab.UnsupportedAfterNormal||S(a,"id")!="create_block")return null;
      string id=S(a,"operation_id"),hash=S(a,"request_hash");Dictionary<string,object> prior;
      if(id!=null&&journal.TryGetValue(id,out prior)) {
        if(S(prior,"request_hash")!=hash||S(prior,"id")!="create_block")throw new InvalidOperationException("IDEMPOTENCY_CONFLICT");
        return prior;
      }
      if(!journal.Values.Any(r=>S(r,"id")=="create_block"&&S(r,"status")=="succeeded"&&!r.ContainsKey("template")))return null;
      if(journal.Values.Any(r=>S(r,"error_code")=="CONTROLLED_RESERVE_UNSUPPORTED"||RollbackProof.BlocksMutation(S(r,"status"))))throw new InvalidOperationException("RESERVE_TEST_LIMIT");
      var d=Require();var args=Obj(a,"args");ReserveSize(args);
      if(!ReserveUuid(id)||!ReserveRequestContext(a,d)||!ReserveEmpty(d)||
         hash!=ReserveHash(D("id","create_block","args",args,"document_id",a["document_id"],"expected_revision",a["expected_revision"])))
        throw new InvalidOperationException("RESERVE_PRIMARY_SCOPE_INVALID");
      var row=D("status","failed","id","create_block","operation_id",id,"request_hash",hash,"instance_id",Instance,
        "document_before",DocInfo(d),"args",args,"error_code","CONTROLLED_RESERVE_UNSUPPORTED","error",D("code","UNSUPPORTED","message","Isolated controlled pre-entry rejection"),
        "cad_entered",false,"mutation_started",false,"time",DateTime.UtcNow.ToString("o"));
      Record(row);return row;
    }
    bool ReserveRunAllowed(Dictionary<string,object> a) {
      if(!ReserveLab.Enabled)return false;
      string id=S(a,"operation_id"),operation=S(a,"id");Dictionary<string,object> prior;
      if(id!=null&&journal.TryGetValue(id,out prior))return true; // Mutate checks the immutable prior request.
      var args=Obj(a,"args")??D();
      if(operation=="create_document")return !TFlex.Application.Documents.Cast<Document>().Any();
      if(operation=="open_document")return !TFlex.Application.Documents.Cast<Document>().Any()&&File.Exists(ReserveLab.ModelPath(S(args,"path")));
      var d=Require();if(!ReserveRequestContext(a,d))return false;
      if(operation=="create_block"){ReserveSize(args);return ReserveEmpty(d);}
      if(operation=="save_document")return !File.Exists(ReserveLab.ModelPath(S(args,"path")));
      return operation=="close_test_document";
    }
    Dictionary<string,object> ReserveStep(Dictionary<string,object> a) {
      if(!ReserveLab.Enabled||!ReserveLab.UnsupportedAfterNormal||S(a,"template")!=ReserveLab.Template)throw new InvalidOperationException("RESERVE_TEST_CAPABILITY_REQUIRED");
      var passport=Obj(a,"passport");var parameters=Obj(a,"parameters");
      string id=S(a,"operation_id"),parent=S(a,"parent_operation_id"),hash=S(a,"request_hash"),parentHash=S(a,"parent_request_hash");
      if(!ReserveUuid(id)||!ReserveUuid(parent)||id==parent||passport==null||passport.Count!=2||
         S(passport,"drawing_id")!=Environment.GetEnvironmentVariable("TFLEX_RESERVE_LAB_DRAWING_ID")||
         S(passport,"revision")!=Environment.GetEnvironmentVariable("TFLEX_RESERVE_LAB_REVISION")||
         parameters==null||parameters.Count!=1||!parameters.ContainsKey("size_mm")||!a.ContainsKey("expected_revision")||!a.ContainsKey("document_id"))
        throw new ArgumentException("RESERVE_CHILD_SCOPE_INVALID");
      var size=ReserveVector(parameters["size_mm"]);if(size.Any(n=>n<=0||n>10000))throw new ArgumentException("RESERVE_PARAMETERS_INVALID");
      string calculated=ReserveHash(D("operation_id",id,"template",ReserveLab.Template,"parameters",parameters,"document_id",a["document_id"],
        "expected_revision",a["expected_revision"],"parent_operation_id",parent,"parent_request_hash",parentHash,"passport",passport));
      if(calculated!=hash)throw new ArgumentException("RESERVE_REQUEST_HASH_MISMATCH");
      Dictionary<string,object> prior;
      if(journal.TryGetValue(id,out prior)){
        if(S(prior,"request_hash")!=hash||S(prior,"template")!=ReserveLab.Template||S(prior,"reserve_parent_operation_id")!=parent)throw new InvalidOperationException("IDEMPOTENCY_CONFLICT");return prior;
      }
      if(journal.Values.Any(r=>S(r,"reserve_parent_operation_id")==parent||RollbackProof.BlocksMutation(S(r,"status"))))throw new InvalidOperationException("RESERVE_PARENT_ALREADY_CONSUMED_OR_UNKNOWN");
      Dictionary<string,object> primary;
      if(!journal.TryGetValue(parent,out primary)||S(primary,"request_hash")!=parentHash||S(primary,"status")!="failed"||S(primary,"id")!="create_block"||
         S(primary,"error_code")!="CONTROLLED_RESERVE_UNSUPPORTED"||!Object.Equals(primary["cad_entered"],false)||!Object.Equals(primary["mutation_started"],false)||
         !size.SequenceEqual(ReserveSize(Obj(primary,"args"))))throw new InvalidOperationException("RESERVE_PRIMARY_UNPROVED");
      var d=Require();var before=Obj(primary,"document_before");
      if(!ReserveRequestContext(a,d)||!ReserveEmpty(d)||before==null||S(before,"document_id")!=S(a,"document_id")||N(before,"revision",-1)!=N(a,"expected_revision",-2))
        throw new InvalidOperationException("RESERVE_DOCUMENT_CHANGED");
      var args=D("x_mm",size[0],"y_mm",size[1],"z_mm",size[2],"center_mm",new[]{0,0,0});
      reserveStep=a;
      try{return Mutate(D("id","create_block","operation_id",id,"request_hash",hash,"document_id",a["document_id"],"expected_revision",a["expected_revision"],"args",args));}
      finally{reserveStep=null;}
    }
  }
}
