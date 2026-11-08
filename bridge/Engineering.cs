using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
using TFlex;
using TFlex.Model;
using TFlex.Model.Model3D;
using TFlex.Model.Model3D.Geometry;

namespace TflexCodexBridge {
  // All CAD access is dispatched on the host UI thread. Journal I/O precedes mutations.
  public sealed class Engineering {
    public readonly string Instance = Process.GetCurrentProcess().Id + "-" + Process.GetCurrentProcess().StartTime.ToUniversalTime().Ticks;
    public readonly string Secret = Guid.NewGuid().ToString("N") + Guid.NewGuid().ToString("N");
    readonly Plugin plugin;
    readonly Dictionary<Document,string> documents = new Dictionary<Document,string>();
    readonly Dictionary<Document,long> revisions = new Dictionary<Document,long>();
    readonly Dictionary<string,Dictionary<string,object>> journal = new Dictionary<string,Dictionary<string,object>>();
    readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 16*1024*1024 };
    Document pinned;
    string owner;
    public string Folder { get; private set; }
    string JournalPath { get { return Path.Combine(Folder,"operations.jsonl"); } }
    public Engineering(Plugin plugin) {
      this.plugin=plugin;
      Folder=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"TflexAssistant","instances",Instance);
      Directory.CreateDirectory(Folder);
      if(File.Exists(JournalPath)) {
        foreach(string line in File.ReadAllLines(JournalPath)) {
          if(String.IsNullOrWhiteSpace(line))continue;
          var row=json.Deserialize<Dictionary<string,object>>(line);
          journal[(string)row["operation_id"]]=row;
        }
        foreach(var row in journal.Values.ToArray())if((string)row["status"]=="running"){row["status"]="outcome_unknown";Record(row);}
      }
    }
    static Dictionary<string,object> D(params object[] pairs) {
      var d=new Dictionary<string,object>(); for(int i=0;i<pairs.Length;i+=2)d[(string)pairs[i]]=pairs[i+1]; return d;
    }
    static string S(Dictionary<string,object> a,string k,string fallback=null) { object v;return a.TryGetValue(k,out v)&&v!=null?Convert.ToString(v,CultureInfo.InvariantCulture):fallback; }
    static double N(Dictionary<string,object> a,string k,double fallback=0) {
      object v;double n=a.TryGetValue(k,out v)?Convert.ToDouble(v,CultureInfo.InvariantCulture):fallback;
      if(double.IsNaN(n)||double.IsInfinity(n))throw new ArgumentException(k+": finite number required");return n;
    }
    static double Positive(Dictionary<string,object> a,string k) {double n=N(a,k);if(n<=0)throw new ArgumentException(k+" must be positive");return n;}
    static Dictionary<string,object> Obj(Dictionary<string,object> a,string k) {object v;return a.TryGetValue(k,out v)?v as Dictionary<string,object>:null;}
    static object Sort(object value) {
      var map=value as IDictionary<string,object>;
      if(map!=null)return new SortedDictionary<string,object>(map.ToDictionary(p=>p.Key,p=>Sort(p.Value)),StringComparer.Ordinal);
      var list=value as IEnumerable;if(list!=null&&!(value is string))return list.Cast<object>().Select(Sort).ToArray();return value;
    }
    static double[] Vec(Dictionary<string,object> a,string k) {
      object v;if(!a.TryGetValue(k,out v))return new double[]{0,0,0};
      var list=v as IEnumerable;if(list==null)throw new ArgumentException(k+": array expected");
      var r=list.Cast<object>().Select(x=>Convert.ToDouble(x,CultureInfo.InvariantCulture)).ToArray();
      if(r.Length!=3||r.Any(x=>double.IsNaN(x)||double.IsInfinity(x)))throw new ArgumentException(k+": three finite values expected");return r;
    }
    public void Touch(Document d) {if(d!=null&&revisions.ContainsKey(d))revisions[d]++;}
    public Dictionary<string,object> ReadStatus(Dictionary<string,object> a) {
      Auth(a);var statusJson=new JavaScriptSerializer { MaxJsonLength=16*1024*1024 };string id=S(a,"operation_id");Dictionary<string,object> last=null;
      if(File.Exists(JournalPath)) {
        using(var file=new FileStream(JournalPath,FileMode.Open,FileAccess.Read,FileShare.ReadWrite))
        using(var reader=new StreamReader(file)) {string line;while((line=reader.ReadLine())!=null){if(String.IsNullOrWhiteSpace(line))continue;try{var row=statusJson.Deserialize<Dictionary<string,object>>(line);if(S(row,"operation_id")==id)last=row;}catch(ArgumentException){ /* A concurrent append can leave a partial last line. */ }}}
      }
      return last??D("status","not_found");
    }
    string Register(Document d) {
      if(d==null||d.IsDisposed)throw new InvalidOperationException("DOCUMENT_CLOSED");
      if(!documents.ContainsKey(d)){documents[d]=Guid.NewGuid().ToString();revisions[d]=0;d.AttachPlugin(plugin);}
      return documents[d];
    }
    Document Require() {
      if(pinned==null||pinned.IsDisposed||!TFlex.Application.Documents.Cast<Document>().Any(x=>Object.ReferenceEquals(x,pinned)))throw new InvalidOperationException("DOCUMENT_CLOSED: select a document explicitly");return pinned;
    }
    void Auth(Dictionary<string,object> a) {
      if(S(a,"secret")!=Secret||S(a,"instance_id")!=Instance)throw new InvalidOperationException("INSTANCE_MISMATCH");
      if(owner==null||S(a,"session_id")!=owner)throw new InvalidOperationException("SESSION_MISMATCH");
    }
    public Dictionary<string,object> Call(Dictionary<string,object> a) {
      string action=S(a,"action");
      if(action=="connect") {
        if(S(a,"secret")!=Secret||S(a,"instance_id")!=Instance)throw new InvalidOperationException("INSTANCE_MISMATCH");
        if(owner!=null&&owner!=S(a,"session_id"))throw new InvalidOperationException("SESSION_BUSY");
        owner=S(a,"session_id");if(String.IsNullOrEmpty(owner))throw new ArgumentException("session_id required");
        return D("status","succeeded","instance_id",Instance,"session_id",owner,"pid",Process.GetCurrentProcess().Id,"documents",ListDocs());
      }
      Auth(a);
      if(action=="ui_status") {
        var tabs=new List<object>();var window=TFlex.Application.ActiveMainWindow;
        if(window!=null&&window.RibbonBar!=null)foreach(RibbonTab tab in window.RibbonBar.Tabs){
          if(tab.Caption!="ИИ-ассистент")continue;var groups=new List<object>();
          foreach(RibbonGroup group in tab.Groups)groups.Add(D("caption",group.Caption,"visible",group.Visible,"buttons",group.Buttons.Cast<RibbonButton>().Select(b=>D("caption",b.Caption,"id",b.ID)).ToArray()));
          tabs.Add(D("caption",tab.Caption,"groups",groups));
        }
        return D("status","succeeded","tabs",tabs);
      }
      if(action=="disconnect"){owner=null;pinned=null;return D("status","succeeded");}
      if(action=="documents")return D("status","succeeded","documents",ListDocs());
      if(action=="bind") {
        string id=S(a,"document_id");
        var selected=TFlex.Application.Documents.Cast<Document>().FirstOrDefault(d=>Register(d)==id);
        if(selected==null)throw new InvalidOperationException("DOCUMENT_NOT_FOUND");pinned=selected;return Context();
      }
      if(action=="context")return Context();
      if(action=="measure")return D("status","succeeded","context",Context(),"measurement",Measure(Require(),Obj(a,"target_ref")));
      if(action=="faces")return Faces(Obj(a,"target_ref"));
      if(action=="edges")return Edges(Obj(a,"target_ref"));
      if(action=="operation_status") {
        Dictionary<string,object> row;return journal.TryGetValue(S(a,"operation_id"),out row)?row:D("status","not_found");
      }
      if(action=="reconcile") {
        Dictionary<string,object> row;
        return D("status","succeeded","operation",journal.TryGetValue(S(a,"operation_id"),out row)?row:null,"context",pinned!=null&&!pinned.IsDisposed?Context():null,
          "note","Сверка показывает текущее состояние; неизвестный исход не разрешает автоматический повтор.");
      }
      if(action=="run") {
        try{return Mutate(a);}catch(Exception e) {
          string id=S(a,"operation_id");Dictionary<string,object> persisted;
          // A failed final journal write cannot turn a possibly committed operation into a rejection.
          if(id!=null&&journal.TryGetValue(id,out persisted)&&new[]{"running","outcome_unknown"}.Contains((string)persisted["status"]))return D("status","outcome_unknown","operation_id",id,"request_hash",S(a,"request_hash"),"error",D("message",e.Message));
          return D("status","failed","operation_id",id,"request_hash",S(a,"request_hash"),"error",D("code","PREFLIGHT_REJECTED","message",e.Message),"cad_entered",false);
        }
      }
      throw new ArgumentException("Unknown engineering action: "+action);
    }
    object[] ListDocs() {return TFlex.Application.Documents.Cast<Document>().Where(d=>!d.IsDisposed).Select(d=>(object)DocInfo(d)).ToArray();}
    Dictionary<string,object> DocInfo(Document d) {return D("document_id",Register(d),"title",d.Title,"path",d.FilePath,"revision",revisions[d],"active",Object.ReferenceEquals(d,TFlex.Application.ActiveDocument));}
    Dictionary<string,object> Ref(ModelObject o,string kind) {return D("document_id",Register(o.Document),"revision",revisions[o.Document],"kind",kind,"id",o.ID);}
    Dictionary<string,object> Context() {
      var d=Require();var ops=Document3D.GetOperations(d);
      return D("status","succeeded","instance_id",Instance,"document",DocInfo(d),"operations",ops.Select(o=>D("name",o.Name,"type",o.GetType().Name,"ref",Ref(o,"operation"),"top_level",o.TopLevel)).ToArray(),
        "profiles",Document3D.GetProfiles(d).Select(p=>D("name",p.Name,"ref",Ref(p,"profile"))).ToArray());
    }
    ModelObject Resolve(Dictionary<string,object> r) {
      var d=Require();if(r==null)throw new ArgumentException("target_ref required");
      if(S(r,"document_id")!=Register(d)||N(r,"revision",-1)!=revisions[d])throw new InvalidOperationException("STALE_REFERENCE: refresh context");
      uint id=Convert.ToUInt32(r["id"],CultureInfo.InvariantCulture);
      var op=Document3D.GetOperations(d).FirstOrDefault(o=>o.ID==id);if(op!=null)return op;
      var p=Document3D.GetProfiles(d).FirstOrDefault(o=>o.ID==id);if(p!=null)return p;
      throw new InvalidOperationException("OBJECT_NOT_FOUND");
    }
    static double[] Box(Operation o) {
      // Operation.AABoundBox mis-scales translations in CAD 17; measure physical solids.
      var boxes=o.Geometry.Solid.Cast<BaseBody>().Select(body=>body.FindBoundBox()).ToList();
      if(boxes.Count==0||boxes.Any(b=>!b.Valid))throw new InvalidOperationException("INVALID_GEOMETRY");
      return new[]{boxes.Min(b=>Math.Min(b.Minimum.X,b.Maximum.X))*1000,boxes.Min(b=>Math.Min(b.Minimum.Y,b.Maximum.Y))*1000,boxes.Min(b=>Math.Min(b.Minimum.Z,b.Maximum.Z))*1000,boxes.Max(b=>Math.Max(b.Minimum.X,b.Maximum.X))*1000,boxes.Max(b=>Math.Max(b.Minimum.Y,b.Maximum.Y))*1000,boxes.Max(b=>Math.Max(b.Minimum.Z,b.Maximum.Z))*1000};
    }
    Dictionary<string,object> Measure(Document d,Dictionary<string,object> target) {
      var ops=target==null?Document3D.GetOperations(d).Where(o=>o.TopLevel).ToArray():new[]{Resolve(target) as Operation};
      var bodies=new List<BaseBody>();var boxes=new List<double[]>();
      foreach(var o in ops){if(o==null)throw new ArgumentException("Operation required");foreach(BaseBody b in o.Geometry.Solid)bodies.Add(b);if(o.Geometry.Solid.Cast<object>().Any())boxes.Add(Box(o));}
      double volume=bodies.Count==0?0:BaseBody.EvalMassProperty(bodies,null).Volume*1e9;
      if(double.IsNaN(volume)||double.IsInfinity(volume)||volume<0)throw new InvalidOperationException("INVALID_VOLUME");
      var min=new double[3];var max=new double[3];if(boxes.Count>0)for(int i=0;i<3;i++){min[i]=boxes.Min(b=>b[i]);max[i]=boxes.Max(b=>b[i+3]);}
      return D("units","mm","volume_units","mm3","body_count",bodies.Count,"volume_mm3",volume,"min_mm",min,"max_mm",max,"size_mm",Enumerable.Range(0,3).Select(i=>max[i]-min[i]).ToArray(),"valid",boxes.Count>0&&volume>0);
    }
    Dictionary<string,object> Faces(Dictionary<string,object> r) {
      var o=Resolve(r) as Operation;if(o==null)throw new ArgumentException("Operation required");var result=new List<object>();int bi=0;
      foreach(ModelBody b in o.Geometry.Solid){int fi=0;foreach(ModelFace f in b.Faces){var rr=Ref(o,"face");rr["body_index"]=bi;rr["face_index"]=fi++;
        var info=D("ref",rr,"surface_type",f.Surface.GetType().Name);result.Add(info);}bi++;}
      return D("status","succeeded","faces",result);
    }
    Dictionary<string,object> Edges(Dictionary<string,object> r) {
      var source=Resolve(r) as Operation;if(source==null)throw new ArgumentException("Operation required");var result=new List<object>();int bi=0;
      foreach(ModelBody b in source.Geometry.Solid){int ei=0;foreach(ModelEdge edge in b.Edges){var rr=Ref(source,"edge");rr["body_index"]=bi;rr["edge_index"]=ei++;var box=edge.FindBoundBox();result.Add(D("ref",rr,"min_mm",new[]{box.Minimum.X*1000,box.Minimum.Y*1000,box.Minimum.Z*1000},"max_mm",new[]{box.Maximum.X*1000,box.Maximum.Y*1000,box.Maximum.Z*1000}));}bi++;}
      return D("status","succeeded","edges",result);
    }
    static CoordinateNode3D PointNode(Document d,double[] xyz) {var node=new CoordinateNode3D(d);node.X=xyz[0];node.Y=xyz[1];node.Z=xyz[2];return node;}
    void Record(Dictionary<string,object> row) {
      string line=json.Serialize(row)+Environment.NewLine;
      using(var file=new FileStream(JournalPath,FileMode.Append,FileAccess.Write,FileShare.Read)){var bytes=Encoding.UTF8.GetBytes(line);file.Write(bytes,0,bytes.Length);file.Flush(true);}
      journal[(string)row["operation_id"]]=json.Deserialize<Dictionary<string,object>>(line);
    }
    Dictionary<string,object> Mutate(Dictionary<string,object> a) {
      string id=S(a,"operation_id"),hash=S(a,"request_hash"),operation=S(a,"id");Guid guid;
      var payload=D("id",operation,"args",Obj(a,"args"),"document_id",S(a,"document_id"),"expected_revision",S(a,"expected_revision"));
      string bridgeHash;
      using(var sha=SHA256.Create())bridgeHash=BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(json.Serialize(Sort(payload))))).Replace("-","");
      if(!Guid.TryParse(id,out guid)||guid.ToString()!=id.ToLowerInvariant()||id[14]!='4')throw new ArgumentException("UUID v4 required");
      Dictionary<string,object> previous;
      if(journal.TryGetValue(id,out previous)){if(S(previous,"bridge_hash")!=bridgeHash)throw new InvalidOperationException("IDEMPOTENCY_CONFLICT");return previous;}
      if(journal.Values.Any(r=>(string)r["status"]=="running"||(string)r["status"]=="outcome_unknown"))throw new InvalidOperationException("OUTCOME_UNKNOWN: unresolved mutation blocks further changes");
      var args=Obj(a,"args")??new Dictionary<string,object>();
      Document d=operation=="create_document"||operation=="open_document"?null:Require();
      if(d!=null&&(S(a,"document_id")!=Register(d)||N(a,"expected_revision",-1)!=revisions[d]))throw new InvalidOperationException("REVISION_MISMATCH");
      var row=D("operation_id",id,"request_hash",hash,"bridge_hash",bridgeHash,"id",operation,"status","running","instance_id",Instance,"time",DateTime.UtcNow.ToString("o"),"document_before",d==null?null:DocInfo(d),"args",args);
      Record(row);bool started=false,committed=false;
      try {
        ModelObject created=null;object before=null;
        if(operation=="create_document"){d=TFlex.Application.NewDocument(true,true);Register(d);pinned=d;committed=true;}
        else if(operation=="open_document"){var p=S(args,"path");if(!File.Exists(p))throw new FileNotFoundException(p);d=TFlex.Application.OpenDocument(p);Register(d);pinned=d;committed=true;}
        else if(operation=="save_document") {string p=S(args,"path");if(String.IsNullOrEmpty(p)&&String.IsNullOrEmpty(d.FileName))throw new ArgumentException("A path is required for an unsaved document");bool ok=String.IsNullOrEmpty(p)?d.Save():d.SaveAs(p);if(!ok)throw new IOException("Save returned false");committed=true;}
        else {
          before=Measure(d,null);d.BeginChanges("Tflex Assistant: "+operation);started=true;
          created=Build(d,operation,args);
          var end=d.EndChanges();started=false;if(end.ToString()!="OK")throw new InvalidOperationException("END_CHANGES_"+end);committed=true;Touch(d);
        }
        row["status"]="succeeded";row["document_after"]=DocInfo(d);row["context"]=Context();row["before"]=before;row["measurement"]=Measure(d,null);
        if(created!=null)row["created_ref"]=Ref(created,created is Operation?"operation":"profile");
        if(created is Operation&&!((Operation)created).Geometry.Solid.Cast<object>().Any()) {
          row["status"]="verification_failed";row["geometry_error"]="Created operation contains no physical solid; model may have changed. Do not repeat blindly.";
        }
        var expected=Obj(args,"expected");
        if(expected!=null) {
          var measured=(Dictionary<string,object>)row["measurement"];var checks=new List<object>();bool valid=true;
          if(expected.ContainsKey("volume_mm3")){double actual=(double)measured["volume_mm3"],want=N(expected,"volume_mm3"),tol=N(expected,"tolerance_mm3",0.001);bool pass=Math.Abs(actual-want)<=tol;valid&=pass;checks.Add(D("quantity","volume_mm3","expected",want,"actual",actual,"tolerance",tol,"passed",pass));}
          if(expected.ContainsKey("body_count")){bool pass=N(expected,"body_count")==Convert.ToDouble(measured["body_count"]);valid&=pass;checks.Add(D("quantity","body_count","passed",pass));}
          if(expected.ContainsKey("size_mm")){var want=Vec(expected,"size_mm");var actual=(double[])measured["size_mm"];double tol=N(expected,"tolerance_mm",0.001);bool pass=Enumerable.Range(0,3).All(i=>Math.Abs(want[i]-actual[i])<=tol);valid&=pass;checks.Add(D("quantity","size_mm","expected",want,"actual",actual,"tolerance",tol,"passed",pass));}
          if(expected.ContainsKey("volume_delta_mm3")&&before!=null){double delta=(double)measured["volume_mm3"]-(double)((Dictionary<string,object>)before)["volume_mm3"];double want=N(expected,"volume_delta_mm3"),tol=N(expected,"tolerance_mm3",0.001);bool pass=Math.Abs(delta-want)<=tol;valid&=pass;checks.Add(D("quantity","volume_delta_mm3","actual",delta,"expected",want,"passed",pass));}
          row["checks"]=checks;if(!valid)row["status"]="verification_failed";
        }
      } catch(Exception e) {
        row["error"]=D("type",e.GetType().Name,"message",e.Message);row["status"]=committed?"committed_unverified":"failed";
        if(started){try{d.CancelChanges();row["rollback"]="completed";Touch(d);}catch(Exception rollback){row["rollback"]="unknown";row["rollback_error"]=rollback.Message;row["status"]="outcome_unknown";}}
      }
      row["finished"]=DateTime.UtcNow.ToString("o");Record(row);return row;
    }
    static void Place(Object3D o,double[] center,string axis) {
      var move=o.Transformations.AddBaseTransfGroup();move.AddMoveTransf(TransformationCoordinate.X,new Parameter(center[0]));move.AddMoveTransf(TransformationCoordinate.Y,new Parameter(center[1]));move.AddMoveTransf(TransformationCoordinate.Z,new Parameter(center[2]));
      if(axis=="X")o.Transformations.AddBaseTransfGroup().AddRotateTransf(TransformationCoordinate.Y,new Parameter(90.0));
      else if(axis=="Y")o.Transformations.AddBaseTransfGroup().AddRotateTransf(TransformationCoordinate.X,new Parameter(90.0));
      else if(axis!="Z")throw new ArgumentException("axis must be X/Y/Z");
    }
    static Cylinder Cylinder(Document d,double dia,double length,double[] center,string axis,string name) {
      var c=new Cylinder(d);c.Name=name;c.Diameter=dia;c.Height=length/2;c.Symmetry=true;Place(c,center,axis);return c;
    }
    ModelObject Build(Document d,string id,Dictionary<string,object> a) {
      string name=S(a,"name",id+"_"+Guid.NewGuid().ToString("N").Substring(0,8));var center=Vec(a,"center_mm");string axis=S(a,"axis","Z");
      if(id=="fillet_edges"||id=="chamfer_edges") {
        var references=((System.Collections.IEnumerable)a["edge_refs"]).Cast<object>().Select(x=>(Dictionary<string,object>)x).ToArray();
        if(references.Length==0)throw new ArgumentException("edge_refs required");var source=Resolve(references[0]) as Operation;
        if(source==null||!source.TopLevel)throw new ArgumentException("TopLevel source required");var blend=new EdgeBlending(d);blend.Name=name;
        if(id=="fillet_edges")blend.CommonAttrib=new EdgeBlending.ConstantBlendAttribute(new Parameter(Positive(a,"radius_mm")));
        else blend.CommonAttrib=new EdgeBlending.ChamferLengthAttribute(new Parameter(Positive(a,"width_mm")),new Parameter(Positive(a,"angle_deg")));
        foreach(var reference in references){if(S(reference,"kind")!="edge"||Resolve(reference).ID!=source.ID)throw new ArgumentException("Edges must belong to same source");var body=source.Geometry.Solid.Cast<ModelBody>().ElementAt((int)N(reference,"body_index"));blend.AddTopol((ModelEdge)body.Edges[(int)N(reference,"edge_index")]);}
        return blend;
      }
      if(id=="create_spiral") {
        var profile=Resolve(Obj(a,"profile_ref")) as Profile;if(profile==null)throw new ArgumentException("Profile required");
        var first=PointNode(d,Vec(a,"axis_start_mm"));var second=PointNode(d,Vec(a,"axis_end_mm"));var anchor=PointNode(d,Vec(a,"anchor_start_mm"));var anchor2=PointNode(d,Vec(a,"anchor_end_mm"));
        if(d.ApplyChanges(true).ToString()!="OK")throw new InvalidOperationException("Spiral source calculation failed");
        var spiral=new Spiral(d);spiral.Name=name;spiral.Contour=profile;spiral.FirstPoint=first.Geometry.Point;spiral.SecondPoint=second.Geometry.Point;spiral.ContourFirstPoint=anchor.Geometry.Point;spiral.ContourSecondPoint=anchor2.Geometry.Point;
        spiral.StartRadius=new Parameter(Positive(a,"radius_mm"));spiral.EndRadius=new Parameter(Positive(a,"radius_mm"));spiral.Coils=new Parameter(Positive(a,"turns"));spiral.Step=new Parameter(Positive(a,"pitch_mm"));spiral.LengthMethod=Spiral.LengthType.CoilsAndStep;
        spiral.ProfileOrientation=Spiral.ProfileOrientationType.ParallelToAxis;spiral.RadiusFromStartPoint=false;spiral.CounterClockwise=S(a,"handedness","right")=="right";spiral.SetStartSmooth(0,0);spiral.SetEndSmooth(0,0);return spiral;
      }
      if(id=="transform_operation") {
        var source=Resolve(Obj(a,"target_ref")) as Operation;
        if(source==null||!source.TopLevel)throw new ArgumentException("Transform requires a top-level solid operation");
        var translation=Vec(a,"translation_mm");var rotation=Vec(a,"rotation_deg");
        if(a.ContainsKey("name"))source.Name=S(a,"name");
        var move=source.Transformations.AddBaseTransfGroup();
        move.AddMoveTransf(TransformationCoordinate.X,new Parameter(translation[0]));move.AddMoveTransf(TransformationCoordinate.Y,new Parameter(translation[1]));move.AddMoveTransf(TransformationCoordinate.Z,new Parameter(translation[2]));
        foreach(int i in new[]{2,1,0})if(rotation[i]!=0)source.Transformations.AddBaseTransfGroup().AddRotateTransf(i==0?TransformationCoordinate.X:i==1?TransformationCoordinate.Y:TransformationCoordinate.Z,new Parameter(rotation[i]));
        return source;
      }
      if(id=="create_block"){var o=new Block(d);o.Name=name;o.Cube=false;o.Symmetry=true;o.XSize=Positive(a,"x_mm");o.YSize=Positive(a,"y_mm");o.ZSize=Positive(a,"z_mm")/2;Place(o,center,"Z");return o;}
      if(id=="create_cylinder")return Cylinder(d,Positive(a,"diameter_mm"),Positive(a,"height_mm"),center,axis,name);
      if(id=="extrude"){var p=Resolve(Obj(a,"profile_ref")) as AreaProfile;if(p==null)throw new ArgumentException("AreaProfile required");var o=new ThickenExtrusion(d);o.Name=name;o.Thickness1=0;o.LengthType=ThickenExtrusion.LengthValue.ValueNo;o.ForwardLength=Positive(a,"depth_mm");o.Profile.Add(p.Geometry.SheetContour);if(a.ContainsKey("start_mm"))Place(o,new[]{0.0,0.0,Convert.ToDouble(a["start_mm"])},"Z");return o;}
      if(id=="boolean"||id=="hole") {
        var target=Resolve(Obj(a,"target_ref")) as Operation;if(target==null)throw new ArgumentException("Operation required");Operation tool;
        if(id=="hole") {
          var box=Box(target);int dim=axis=="X"?0:axis=="Y"?1:axis=="Z"?2:-1;if(dim<0)throw new ArgumentException("axis must be X/Y/Z");
          center=Enumerable.Range(0,3).Select(i=>(box[i]+box[i+3])/2).ToArray();string mode=S(a,"mode","through");double length;
          if(mode=="through")length=box[dim+3]-box[dim]+2;
          else if(mode=="blind"){length=Positive(a,"depth_mm");if(length>=box[dim+3]-box[dim])throw new ArgumentException("Blind depth must be less than body span");center[dim]=box[dim+3]-length/2;}
          else throw new ArgumentException("mode must be through/blind");
          tool=Cylinder(d,Positive(a,"diameter_mm"),length,center,axis,name+"_tool");
          var applied=d.ApplyChanges(true);if(applied.ToString()!="OK")throw new InvalidOperationException("APPLY_CHANGES_"+applied);
        } else {tool=Resolve(Obj(a,"tool_ref")) as Operation;if(tool==null)throw new ArgumentException("tool_ref required");}
        var o=new BooleanOperation(d);o.Name=name;string type=id=="hole"?"Subtract":S(a,"type","Subtract");
        o.Function=(BooleanOperation.FunctionType)Enum.Parse(typeof(BooleanOperation.FunctionType),type,true);
        o.FirstOperands.Add(new BooleanOperation.OperandsArray.Operand(target,false));o.SecondOperands.Add(new BooleanOperation.OperandsArray.Operand(tool,false));return o;
      }
      if(id=="create_polygon_profile") {
        var raw=a["points_mm"] as System.Collections.IEnumerable;if(raw==null)throw new ArgumentException("points_mm required");
        var pts=new List<TFlex.Drawing.Point>();
        foreach(var row in raw){var values=((System.Collections.IEnumerable)row).Cast<object>().Select(Convert.ToDouble).ToArray();if(values.Length!=2)throw new ArgumentException("Each point needs X,Y");pts.Add(new TFlex.Drawing.Point(values[0],values[1]));}
        if(pts.Count<3)throw new ArgumentException("At least three points required");pts.Add(pts[0]);
        var area=new TFlex.Model.Model2D.Area(d);var outline=new TFlex.Model.Model2D.PolylineOutline(d,new TFlex.Model.Model2D.PolylineGeometry(pts));outline.IsService=true;
        var seg=new TFlex.Model.Model2D.OutlineContourSegment(area.AppendContour());seg.Outline=outline;seg.Direction=true;
        var profile=new AreaProfile(d);profile.Name=name;profile.Area=area;profile.WorkSurface=new StandardWorkplane(d,StandardWorkplane.StandardType.Top);return profile;
      }
      if(id=="create_rectangle_profile") {
        double x=Positive(a,"x_mm")/2,y=Positive(a,"y_mm")/2;var pts=new List<TFlex.Drawing.Point>{new TFlex.Drawing.Point(-x,-y),new TFlex.Drawing.Point(x,-y),new TFlex.Drawing.Point(x,y),new TFlex.Drawing.Point(-x,y),new TFlex.Drawing.Point(-x,-y)};
        var area=new TFlex.Model.Model2D.Area(d);var outline=new TFlex.Model.Model2D.PolylineOutline(d,new TFlex.Model.Model2D.PolylineGeometry(pts));outline.IsService=true;var seg=new TFlex.Model.Model2D.OutlineContourSegment(area.AppendContour());seg.Outline=outline;seg.Direction=true;
        var profile=new AreaProfile(d);profile.Name=name;profile.Area=area;profile.WorkSurface=new StandardWorkplane(d,StandardWorkplane.StandardType.Top);return profile;
      }
      if(id=="create_circle_profile") {
        var area=new TFlex.Model.Model2D.Area(d);var node=new TFlex.Model.Model2D.FreeNode(d,new Parameter(center[0]),new Parameter(center[1]));
        var outline=new TFlex.Model.Model2D.CircleOutline(d,node,Positive(a,"diameter_mm")/2);outline.IsService=true;
        var seg=new TFlex.Model.Model2D.OutlineContourSegment(area.AppendContour());seg.Outline=outline;seg.Direction=true;
        var profile=new AreaProfile(d);profile.Name=name;profile.Area=area;profile.WorkSurface=new StandardWorkplane(d,StandardWorkplane.StandardType.Top);return profile;
      }
      throw new ArgumentException("Unsupported operation: "+id);
    }
  }
}


