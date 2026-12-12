using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using TFlex;
using TFlex.Model;
using TFlex.Model.Model3D;
using TFlex.Model.Model3D.Geometry;

namespace TflexCodexBridge {
  // All CAD access is dispatched on the host UI thread. Journal I/O precedes mutations.
  public sealed partial class Engineering {
    public readonly string Instance = Process.GetCurrentProcess().Id + "-" + Process.GetCurrentProcess().StartTime.ToUniversalTime().Ticks;
    public readonly string Secret = Guid.NewGuid().ToString("N") + Guid.NewGuid().ToString("N");
    readonly Plugin plugin;
    readonly Dictionary<Document,string> documents = new Dictionary<Document,string>();
    readonly Dictionary<Document,long> revisions = new Dictionary<Document,long>();
    readonly Dictionary<Document,string> ownedDocuments = new Dictionary<Document,string>();
    sealed class SavedOwnedFile {public string Session;public string Sha256;}
    readonly Dictionary<string,SavedOwnedFile> savedOwnedFiles = new Dictionary<string,SavedOwnedFile>(StringComparer.OrdinalIgnoreCase);
    readonly Dictionary<string,Dictionary<string,object>> journal = new Dictionary<string,Dictionary<string,object>>();
    // Verified by setting the two references separately on T-FLEX CAD 17.1.33.0
    // and reading TFlexAPI.xml ModelObject.Parents / ParentObject.Type.
    const int NativeThreadStartParentType=6509,NativeThreadEndParentType=6512;
    static readonly bool NativeThreadParentLayoutVerified=
      typeof(TFlex.Model.Model3D.Thread).Assembly.GetName().Version.Equals(new Version(17,1,33,0))&&
      Process.GetCurrentProcess().MainModule.FileVersionInfo.FileVersion=="17.1.33.0";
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
    static bool IsJsonNumber(object value) {return value is int||value is long||value is double||value is decimal;}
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
    RollbackProof.Ownership rollbackTransaction;
    sealed class RollbackBinding {
      public Dictionary<string,object> Reference;public ModelObject Object;public bool Measure;public ThreadedBoreEdit ThreadedBore;
      public Func<ModelObject,Dictionary<string,object>> MeasureConsumedBoreOperand;
    }
    public void Touch(Document d,string source="bridge") {
      if(d!=null&&revisions.ContainsKey(d)){
        long previous=revisions[d];revisions[d]++;
        if(rollbackTransaction!=null)rollbackTransaction.Observe(d,previous,revisions[d],source);
      }
    }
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
    // TFlexAPI.xml: TFlex.Control.ViewPoint = Top/Bottom/Front/Back/Left/Right/Isometric.
    static TFlex.Control.ViewPoint ParseView(string name) {
      switch(name) {
        case "isometric": return TFlex.Control.ViewPoint.Isometric;
        case "top": return TFlex.Control.ViewPoint.Top;
        case "bottom": return TFlex.Control.ViewPoint.Bottom;
        case "front": return TFlex.Control.ViewPoint.Front;
        case "back": return TFlex.Control.ViewPoint.Back;
        case "left": return TFlex.Control.ViewPoint.Left;
        case "right": return TFlex.Control.ViewPoint.Right;
        default: throw new ArgumentException("MODEL_PREVIEW_UNKNOWN_VIEW: "+name);
      }
    }
    // Headless Control render to a .bmp (parallel projection, no annotations/constructions).
    void RenderViewToBitmap(Document document, TFlex.Control.ViewPoint direction, string bitmap, int width, int height) {
      using(var control=new TFlex.Control {Size=new System.Drawing.Size(width,height),
        AutoSelectViewType=false,ShowPageTabs=false,ShowControlButtons=false}) {
        control.CreateControl();
        try {
          control.Document=document;control.ShowView3D=true;
          control.SetViewPoint(direction);control.ZoomLimits();
          var exporter=new ExportToBitmap3D(control){Width=width,Height=height,Annotations=false,Constructions=false};
          if(!exporter.Export(bitmap)||!File.Exists(bitmap))throw new IOException("MODEL_PREVIEW_EXPORT_FAILED");
        } finally { control.Document=null; }
      }
    }
    // Content bounding box of a white-background render (tolerance keeps anti-aliased edges).
    static System.Drawing.Rectangle ContentBox(System.Drawing.Bitmap bmp) {
      int minX=bmp.Width,minY=bmp.Height,maxX=-1,maxY=-1;
      for(int y=0;y<bmp.Height;y++)for(int x=0;x<bmp.Width;x++) {
        var c=bmp.GetPixel(x,y);
        if(c.R<245||c.G<245||c.B<245){if(x<minX)minX=x;if(x>maxX)maxX=x;if(y<minY)minY=y;if(y>maxY)maxY=y;}
      }
      if(maxX<0)return new System.Drawing.Rectangle(0,0,bmp.Width,bmp.Height);
      int m=6;minX=Math.Max(0,minX-m);minY=Math.Max(0,minY-m);maxX=Math.Min(bmp.Width-1,maxX+m);maxY=Math.Min(bmp.Height-1,maxY+m);
      return new System.Drawing.Rectangle(minX,minY,maxX-minX+1,maxY-minY+1);
    }
    // Render one view name (or {"view":..} / {"viewpoint":[x,y,z]}) to a freshly created, content-trimmed PNG.
    Dictionary<string,object> EmitViewImage(Document document,long revision,string identifier,object spec,string output,string label) {
      if(String.IsNullOrWhiteSpace(output)||!Path.IsPathRooted(output)||File.Exists(output)||
         !String.Equals(Path.GetExtension(output),".png",StringComparison.OrdinalIgnoreCase))
        throw new ArgumentException("A new absolute PNG path is required for a view");
      string bitmap=Path.ChangeExtension(output,".bmp");
      if(File.Exists(bitmap))throw new IOException("MODEL_PREVIEW_TARGET_EXISTS");
      const int width=900,height=680;
      string name=null;
      var d=spec as Dictionary<string,object>;
      if(d!=null) {
        if(d.ContainsKey("viewpoint"))throw new InvalidOperationException("MODEL_PREVIEW_ARBITRARY_UNSUPPORTED: arbitrary planes not available in this build; use a named view");
        name=S(d,"view");
      } else { name=spec as string; if(String.IsNullOrEmpty(name))throw new ArgumentException("view name required"); }
      int ow=0,oh=0;
      try {
        RenderViewToBitmap(document,ParseView(name),bitmap,width,height);
        using(var src=new System.Drawing.Bitmap(bitmap)) {
          var box=ContentBox(src);
          using(var cropped=new System.Drawing.Bitmap(box.Width,box.Height))
          using(var g=System.Drawing.Graphics.FromImage(cropped)) {
            g.InterpolationMode=System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
            g.DrawImage(src,new System.Drawing.Rectangle(0,0,box.Width,box.Height),box,System.Drawing.GraphicsUnit.Pixel);
            ow=Math.Min(box.Width,1600);oh=Math.Min(box.Height,1600);
            double f=Math.Min(1.0,Math.Min((double)ow/box.Width,(double)oh/box.Height));
            ow=(int)Math.Round(box.Width*f);oh=(int)Math.Round(box.Height*f);
            using(var final=new System.Drawing.Bitmap(ow,oh))
            using(var gf=System.Drawing.Graphics.FromImage(final))
            using(var file=new FileStream(output,FileMode.CreateNew,FileAccess.Write)) {
              gf.InterpolationMode=System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
              gf.DrawImage(cropped,0,0,ow,oh);
              final.Save(file,System.Drawing.Imaging.ImageFormat.Png);
            }
          }
        }
      } finally { if(File.Exists(bitmap))File.Delete(bitmap); }
      return D("view",name,"label",label,"path",output,"width",ow,"height",oh);
    }
    Dictionary<string,object> PreviewModel(Dictionary<string,object> a) {
      var document=Require();
      long revision=revisions[document];
      string identifier=Register(document);
      if(S(a,"document_id")!=identifier||N(a,"expected_revision",-1)!=revision)
        throw new InvalidOperationException("MODEL_PREVIEW_REVISION_MISMATCH");
      if(a.ContainsKey("viewpoint"))throw new InvalidOperationException("MODEL_PREVIEW_ARBITRARY_UNSUPPORTED: arbitrary planes not available in this build; use a named view (top/bottom/front/back/left/right/isometric)");
      string view=S(a,"view");ParseView(view);
      var row=EmitViewImage(document,revision,identifier,new Dictionary<string,object>{{"view",view}},S(a,"path"),view);
      if(revision!=revisions[document]||!Object.ReferenceEquals(Require(),document))
        throw new InvalidOperationException("MODEL_PREVIEW_REVISION_MISMATCH");
      return D("status","succeeded","document_id",identifier,"revision",revision,"view",view,
        "width",row["width"],"height",row["height"],"bytes",new FileInfo(S(a,"path")).Length);
    }
    // Render a set of views and lay them out on one sheet (projection-array check).
    Dictionary<string,object> ProjectViews(Dictionary<string,object> a) {
      var document=Require();
      long revision=revisions[document];
      string identifier=Register(document);
      if(S(a,"document_id")!=identifier||N(a,"expected_revision",-1)!=revision)
        throw new InvalidOperationException("MODEL_PREVIEW_REVISION_MISMATCH");
      object raw;
      if(!a.TryGetValue("views",out raw))throw new ArgumentException("views: array required");
      var specs=(IEnumerable)raw;
      var rendered=new List<Dictionary<string,object>>();
      var temps=new List<string>();
      string output=S(a,"path");
      if(String.IsNullOrWhiteSpace(output)||!Path.IsPathRooted(output)||File.Exists(output)||
         !String.Equals(Path.GetExtension(output),".png",StringComparison.OrdinalIgnoreCase))
        throw new ArgumentException("A new absolute PNG sheet path is required");
      string dir=Path.GetDirectoryName(output);
      int cell=a.ContainsKey("cell")?(int)N(a,"cell"):480;
      try {
        int idx=0;
        foreach(object spec in specs) {
          string tmp=Path.Combine(dir,".pfw"+Guid.NewGuid().ToString("N").Substring(0,8)+".png");
          if(File.Exists(tmp))File.Delete(tmp);
          string label;
          var sd=spec as Dictionary<string,object>;
          if(sd!=null) label=(sd.ContainsKey("view")?S(sd,"view"):"viewpoint");
          else label=(spec as string) ?? "view";
          var row=EmitViewImage(document,revision,identifier,spec,tmp,label);
          rendered.Add(row);temps.Add(tmp);idx++;
        }
        var images=rendered.Select(r=>System.Drawing.Image.FromFile((string)r["path"])).ToList();
        try {
          int n=images.Count;if(n==0)throw new ArgumentException("views is empty");
          int cols=a.ContainsKey("cols")?(int)N(a,"cols"):(int)Math.Ceiling(Math.Sqrt(n));
          int rows=(int)Math.Ceiling((double)n/cols);
          int capH=22,gap=14,pad=18;
          int cw=0,ch=0;foreach(var im in images){if(im.Width>cw)cw=im.Width;if(im.Height>ch)ch=im.Height;}
          if(cw>cell)cw=cell;if(ch>cell)ch=cell;
          int W=pad*2+cols*cw+(cols-1)*gap,H=pad*2+rows*(ch+capH)+(rows-1)*gap;
          using(var sheet=new System.Drawing.Bitmap(W,H))
          using(var g=System.Drawing.Graphics.FromImage(sheet)) {
            g.Clear(System.Drawing.Color.White);
            var font=new System.Drawing.Font("Arial",9f);var brush=new System.Drawing.SolidBrush(System.Drawing.Color.FromArgb(190,0,0));
            for(int i=0;i<n;i++) {
              var im=images[i];int r=i/cols,c=i%cols;
              double f=Math.Min((double)cw/im.Width,(double)ch/im.Height);
              int iw=(int)Math.Round(im.Width*f),ih=(int)Math.Round(im.Height*f);
              int x0=pad+c*(cw+gap)+(cw-iw)/2,y0=pad+r*(ch+capH+gap)+(ch-ih)/2;
              g.InterpolationMode=System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
              g.DrawImage(im,x0,y0,iw,ih);
              g.DrawString(Convert.ToString(rendered[i]["label"]),font,brush,pad+c*(cw+gap),pad+r*(ch+capH+gap)+ch);
            }
            font.Dispose();brush.Dispose();
            using(var file=new FileStream(output,FileMode.CreateNew,FileAccess.Write))sheet.Save(file,System.Drawing.Imaging.ImageFormat.Png);
          }
        } finally { foreach(var im in images)im.Dispose(); }
      } finally { foreach(var t in temps)if(File.Exists(t))File.Delete(t); }
      return D("status","succeeded","document_id",identifier,"revision",revision,"path",output,"views",rendered);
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
        return D("status","succeeded","instance_id",Instance,"session_id",owner,"pid",Process.GetCurrentProcess().Id,"documents",ListDocs(),"versions",VersionInfo(),"selection_context",true,"arc_line_profile",true,"document_save_copy",true,"selected_face_bore",true,"drawing_end_diameter_candidate",true,"drawing_view_position",true,"drawing_annotations_version",63,"test_resize_through_bore_candidate",true,"test_resize_plate_bore_candidate",true,"test_resize_pocket_depth_candidate",true,"tower_slot_candidate",true,"test_move_plate_bore_candidate",true,"plate_cut_refresh_candidate",true,"plate_bore_datums_candidate",true,"test_edit_linear_bore_array_candidate",true,"drill_side_blind_bore_candidate",true,"parametric_plate_candidate",true,"parametric_block",true,"parametric_block_recovery",true,"stock_bore_datums",true,"named_axial_profile",true,"named_taper_profile",true,"named_orthogonal_profile",true,"named_diagonal_profile",true,"resize_orthogonal_profile",true,"resize_axial_section",true,"resize_capsule_stock",true,"circular_pattern",true,"resize_circular_bore_array",true,"flange_cutter_datums",true,"step_exchange_candidate",true,"sheet_metal_candidate",true,"sheet_development",true,"drawing_area_geometry_candidate",true,"flange_dimension_layout_diagnostic",true,"technical_annotations_inspection_candidate",true,"roughness_absolute_candidate",true,"subsequent_drawing_sheet_candidate",true);
      }
      Auth(a);
      if(rollbackTransaction!=null)throw new InvalidOperationException("NATIVE_TRANSACTION_REENTRANT_CALL");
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
      if(action=="selection")return ReadSelection();
      if(action=="documents")return D("status","succeeded","documents",
        ListDocs(a.ContainsKey("include_projection_sources")&&Object.Equals(a["include_projection_sources"],true)));
      if(action=="bind") {
        string id=S(a,"document_id");
        var selected=TFlex.Application.Documents.Cast<Document>().FirstOrDefault(d=>Register(d)==id);
        if(selected==null)throw new InvalidOperationException("DOCUMENT_NOT_FOUND");pinned=selected;return Context();
      }
      if(action=="context") {
        var context=Context();
        if(a.ContainsKey("include_research_editing")&&Equals(a["include_research_editing"],true)) {
          var candidate=TowerSlotEditingContext(Require());
          if(candidate!=null)context["tower_slot_research_editing"]=candidate;
        }
        if(a.ContainsKey("include_plate_cut_chain")&&Equals(a["include_plate_cut_chain"],true)) {
          var chain=PlateCutChainContext(Require());
          if(chain!=null)context["plate_cut_chain"]=chain;
        }
        return context;
      }
      if(action=="inspect_model_threads")return InspectModelThreads(Require());
      if(action=="inspect_projection_verification")return InspectProjectionVerification(Require(),a);
      if(action=="inspect_flange_dimension_layout")return InspectFlangeDimensionLayout(Require(),
        a.ContainsKey("include_contours")&&Object.Equals(a["include_contours"],true),
        a.ContainsKey("include_rendered_annotations")&&Object.Equals(a["include_rendered_annotations"],true),
        a.ContainsKey("include_section_areas")&&Object.Equals(a["include_section_areas"],true));
      if(action=="inspect_technical_annotations")return InspectTechnicalAnnotations(Require(),S(a,"page_name"));
      if(action=="preview_model")return PreviewModel(a);
      if(action=="project_views")return ProjectViews(a);
      if(action=="inspect_dwg_source")return InspectDwgSource(a);
      if(action=="inspect_bound_vector_document")return InspectBoundVectorDocument(a);
      if(action=="test_export_dwg_fixture")return ExportDwgFixture(a);
      if(action=="export_drawing_png") {
        var document=Require();
        var page=document.GetPages().FirstOrDefault(item=>item.Name==S(a,"page_name"));
        if(page==null)throw new InvalidOperationException("DRAWING_PAGE_NOT_FOUND");
        string output=S(a,"path");
        if(String.IsNullOrWhiteSpace(output)||!Path.IsPathRooted(output)||
           !String.Equals(Path.GetExtension(output),".png",StringComparison.OrdinalIgnoreCase)||File.Exists(output))
          throw new ArgumentException("A new absolute PNG output path is required");
        var exporter=new TFlex.Model.ExportToBitmap(document){Page=page,PageRectangle=page.Rectangle,Resolution=200f};
        if(!exporter.Export(output,TFlex.Model.ImageExport.Default,TFlex.Model.ImageExportFormat.Png)||!File.Exists(output))
          throw new IOException("DRAWING_PNG_EXPORT_FAILED");
        return D("status","succeeded","page_name",page.Name,"path",output,"bytes",new FileInfo(output).Length);
      }
      if(action=="export_drawing_pdf") {
        var document=Require();var page=document.GetPages().FirstOrDefault(item=>item.Name==S(a,"page_name"));
        if(page==null)throw new InvalidOperationException("DRAWING_PAGE_NOT_FOUND");
        string output=S(a,"path");
        if(String.IsNullOrWhiteSpace(output)||!Path.IsPathRooted(output)||!String.Equals(Path.GetExtension(output),".pdf",StringComparison.OrdinalIgnoreCase)||File.Exists(output))
          throw new ArgumentException("A new absolute PDF output path is required");
        // TFlexAPI.xml: ExportToPDF.ExportPages and Export(string); explicitly select this sheet.
        var exporter=new TFlex.Model.ExportToPDF(document){ExportPages=new List<Page>{page},IsSelectPagesDialogEnabled=false,OpenExportFile=false,Export3DModel=false,ConvertToRaster=false};
        if(!exporter.Export(output)||!File.Exists(output))throw new IOException("DRAWING_PDF_EXPORT_FAILED");
        return D("status","succeeded","page_name",page.Name,"path",output,"bytes",new FileInfo(output).Length);
      }
      if(action=="drawing_frame_info") {
        var document=Require();
        string pageName=S(a,"page_name")??FlangeSheetName;
        var frames=document.GetFragments().Cast<TFlex.Model.Model2D.Fragment>()
          .Where(fragment=>fragment.Page!=null&&fragment.Page.Name==pageName)
          .Select(fragment=>D("path",fragment.FilePath,"page",fragment.Page.Name,"source_diagnostic",FrameDiagnostic(fragment),
            "variables",fragment.GetVariables(true).Select(variable=>D("name",variable.Name,
              "is_text",variable.IsText,"is_real",variable.IsReal,"is_external",CadApiCompatibility.IsExternal(fragment,variable),
              "text",variable.IsText?variable.TextValue:null,"number",variable.IsReal?(object)variable.RealValue.Value:null)).ToArray())).ToArray();
        return D("status","succeeded","frames",frames,"context",Context());
      }
      if(action=="open_drawing_view") {
        var document=Require();
        var page=document.GetPages().FirstOrDefault(item=>item.Name==S(a,"page_name"));
        if(page==null)throw new InvalidOperationException("DRAWING_PAGE_NOT_FOUND");
        document.Activate();
        var view=document.Open2DView();
        if(view==null)throw new InvalidOperationException("DRAWING_2D_VIEW_OPEN_FAILED: T-FLEX returned no view");
        view.Page=page;view.Activate();
        var view2D=view as TFlex.Model.Model2D.View2D;
        if(view2D!=null)view2D.ZoomRectangle=page.Rectangle;
        return D("status","succeeded","page_name",page.Name,"view_type",view.GetType().FullName,
          "zoom_applied",view2D!=null,"context",Context());
      }
      if(action=="inspect_helix") {
        var reference=Obj(a,"target_ref");var operation=Resolve(reference) as Operation;
        if(operation==null)throw new ArgumentException("Helix inspection requires an operation reference");
        return D("status","succeeded","context",Context(),"target_ref",reference,"helical_verification",HelicalGeometry.Inspect(operation,HelicalGeometry.PrepareArguments(Obj(a,"construction"))));
      }
      if(action=="inspect_thread") {
        var reference=Obj(a,"target_ref");var operation=Resolve(reference) as Operation;
        if(operation==null)throw new ArgumentException("Thread inspection requires an operation reference");
        return D("status","succeeded","context",Context(),"target_ref",reference,"thread_verification",ThreadGeometry.Inspect(operation,Obj(a,"spec")));
      }
      if(action=="sample_material")return SampleMaterial(Obj(a,"target_ref"),a["points_mm"] as IEnumerable);
      if(action=="measure") {
        var document=Require();
        var target=Obj(a,"target_ref");
        var measurement=Measure(document,target);
        if(!CadApiCompatibility.HasMassProperties&&measurement["volume_mm3"]==null&&
           Object.Equals(measurement["valid"],true)&&N(measurement,"body_count")==1) {
          var recovered=ReadSavedImportedVolume(document,target);
          string source=recovered.HasValue?"saved_native_copy":"verified_rectangular_topology";
          if(!recovered.HasValue)recovered=ReadLegacyStockVolume(document,target,measurement);
          if(!recovered.HasValue) {
            recovered=ReadLegacyAxialVolume(document,target,measurement);
            source="verified_axial_topology";
          }
          if(recovered.HasValue) {
            measurement["volume_mm3"]=recovered.Value;
            measurement["volume_applicable"]=true;
            measurement["volume_source"]=source;
          }
        }
        return D("status","succeeded","context",Context(),"measurement",measurement);
      }
      if(action=="faces")return Faces(Obj(a,"target_ref"),a.ContainsKey("include_bore_evidence")&&Object.Equals(a["include_bore_evidence"],true),
        a.ContainsKey("include_channel_evidence")&&Object.Equals(a["include_channel_evidence"],true));
      if(action=="edges")return Edges(Obj(a,"target_ref"),Object.Equals(a.ContainsKey("include_curve_evidence")?a["include_curve_evidence"]:null,true));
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
    // Installed TFlexAPI.xml members used for this candidate:
    // M:TFlex.Model.Document.GetPages
    // M:TFlex.Model.Document.Get2DObjects
    // P:TFlex.Model.Model2D.RoughnessSymbol.Page
    // P:TFlex.Model.Model2D.RoughnessSymbol.AttachmentType
    // P:TFlex.Model.Model2D.RoughnessSymbol.SymbolType
    // P:TFlex.Model.Model2D.RoughnessSymbol.UnsetType
    // P:TFlex.Model.Model2D.RoughnessSymbol.TextBefore
    // P:TFlex.Model.Model2D.RoughnessSymbol.TextAfter
    // P:TFlex.Model.Model2D.RoughnessSymbol.TextInstruction
    // P:TFlex.Model.Model2D.RoughnessSymbol.TextDirection
    // P:TFlex.Model.Model2D.RoughnessSymbol.HeightParameter
    // F:TFlex.Model.Model2D.RoughnessSymbol.HeightParameters.ParameterType
    // F:TFlex.Model.Model2D.RoughnessSymbol.HeightParameters.Minimum
    // F:TFlex.Model.Model2D.RoughnessSymbol.HeightParameters.MaximumOrNominal
    // F:TFlex.Model.Model2D.RoughnessSymbol.HeightParameters.Deviation
    // F:TFlex.Model.Model2D.RoughnessSymbol.HeightParameters.BasicLength
    // P:TFlex.Model.Model2D.Formlimits.Page
    // P:TFlex.Model.Model2D.FormlimitsBase.Datum
    // P:TFlex.Model.Model2D.FormlimitsSymbol.ToleranceType
    // P:TFlex.Model.Model2D.FormlimitsSymbol.Value
    // P:TFlex.Model.Model2D.FormlimitsSymbol.Datum1
    // P:TFlex.Model.Model2D.FormlimitsSymbol.Datum2
    // P:TFlex.Model.Model2D.FormlimitsSymbol.Datum3
    // P:TFlex.Model.Model2D.FormlimitsSymbol.TextAfter
    // TFlexAPI.xml: Object2D.BoundRect reports the native object rectangle.
    static Dictionary<string,object> TechnicalAnnotationBounds(TFlex.Model.Model2D.Object2D annotation) {
      var bounds=annotation.BoundRect;
      var coordinates=new[]{bounds.Left,bounds.Bottom,bounds.Right,bounds.Top};
      bool measured=coordinates.All(value=>!double.IsNaN(value)&&!double.IsInfinity(value))&&bounds.Left<bounds.Right&&bounds.Bottom<bounds.Top;
      return D("id",annotation.ObjectId.ToString(),"status",measured?"measured":"unverified","bounds_mm",measured?coordinates:null);
    }
    // TFlexAPI.xml: Formlimits.Outline, Formlimits.Dimension and Formlimits.FormlimitsObj.
    static Dictionary<string,object> FormlimitsAttachment(Func<TFlex.Model.Model2D.Object2D> read) {
      TFlex.Model.Model2D.Object2D target;
      try{target=read();}catch(NotSupportedException){return D("state","unavailable");}
      if(target==null)return D("state","absent");
      return D("state","reported","object_id",target.ObjectId.ToString(),"native_type",target.GetType().Name,
        "page",target.Page==null?null:target.Page.Name);
    }
    static Dictionary<string,object> FormlimitsAttachments(TFlex.Model.Model2D.Formlimits annotation) {
      return D("outline",FormlimitsAttachment(()=>annotation.Outline),"dimension",FormlimitsAttachment(()=>annotation.Dimension),
        "formlimits_object",FormlimitsAttachment(()=>annotation.FormlimitsObj));
    }
    Dictionary<string,object> InspectTechnicalAnnotations(Document document,string pageName) {
      string creator;if(!ownedDocuments.TryGetValue(document,out creator)||creator!=owner)throw new InvalidOperationException("TEST_DOCUMENT_NOT_OWNED");
      if(String.IsNullOrWhiteSpace(pageName))throw new ArgumentException("page_name required");
      var pages=document.GetPages().Where(p=>p.Name==pageName).ToArray();
      if(pages.Length!=1)throw new InvalidOperationException(pages.Length==0?"DRAWING_PAGE_NOT_FOUND":"DRAWING_PAGE_AMBIGUOUS");
      var page=pages[0];var objects=document.Get2DObjects().Cast<ModelObject>().ToArray();
      var roughness=objects.OfType<TFlex.Model.Model2D.RoughnessSymbol>()
        .Where(o=>o.Page!=null&&o.Page.ObjectId.Equals(page.ObjectId)).Select(o=> {
          var h=o.HeightParameter;
          return D("ref",Ref(o,"roughness_symbol"),"object_id",o.ObjectId.ToString(),
            "layout_bounds",TechnicalAnnotationBounds(o),"attachment_type",o.AttachmentType.ToString(),"symbol_type",o.SymbolType.ToString(),"unset_type",o.UnsetType.ToString(),
            "text_before",o.TextBefore,"text_after",o.TextAfter,"text_instruction",o.TextInstruction,"text_direction",o.TextDirection,
            "height",D("parameter_type",h.ParameterType.ToString(),"minimum",h.Minimum,"maximum_or_nominal",h.MaximumOrNominal,"deviation",h.Deviation,"basic_length",h.BasicLength));
        }).ToArray();
      var bases=objects.OfType<TFlex.Model.Model2D.FormlimitsBase>()
        .Where(o=>o.Page!=null&&o.Page.ObjectId.Equals(page.ObjectId))
        .Select(o=>D("ref",Ref(o,"formlimits_base"),"object_id",o.ObjectId.ToString(),"datum",o.Datum,
          "layout_bounds",TechnicalAnnotationBounds(o),"native_attachments",FormlimitsAttachments(o))).ToArray();
      var tolerances=objects.OfType<TFlex.Model.Model2D.FormlimitsSymbol>()
        .Where(o=>o.Page!=null&&o.Page.ObjectId.Equals(page.ObjectId))
        .Select(o=>D("ref",Ref(o,"formlimits_symbol"),"object_id",o.ObjectId.ToString(),"tolerance_type",o.ToleranceType.ToString(),
          "layout_bounds",TechnicalAnnotationBounds(o),"native_attachments",FormlimitsAttachments(o),
          "value",Convert.ToString(o.Value,CultureInfo.InvariantCulture),"datum1",o.Datum1,"datum2",o.Datum2,"datum3",o.Datum3,"text_after",o.TextAfter)).ToArray();
      return D("status","succeeded","verification_status","unverified","instance_id",Instance,"document",DocInfo(document),
        "page",D("name",page.Name,"object_id",page.ObjectId.ToString()),"roughness",roughness,"datums",bases,"geometric_tolerances",tolerances,
        "unverified",new[]{"approved_sources","normative_rules","attachment_targets_and_scope","technical_requirement_text","material","coating","dimensional_tolerances","embedded_annotations","completeness"});
    }
    object[] ListDocs(bool includeProjectionSources=false) {
      return TFlex.Application.Documents.Cast<Document>().Where(d=>!d.IsDisposed)
        .Select(d=>(object)DocumentSourceInfo(d,includeProjectionSources)).ToArray();
    }
    Dictionary<string,object> DocumentSourceInfo(Document document,bool includeProjectionSources) {
      var info=DocInfo(document);
      info["changed"]=document.Changed;
      // TFlexAPI3D.xml: Document3D.GetOperations(Document), Document3D.GetProjections(Document), Projection.Page.
      // TFlexAPI.xml: Document.Get2DObjects(), Object2D.Page, Page.PageType.
      try {
        var operations=Document3D.GetOperations(document).Where(item=>item!=null).ToArray();
        info["has_model"]=operations.Any(operation=>operation.TopLevel);
        info["imported_solid_only"]=operations.Length==1&&operations[0].TopLevel&&operations[0] is ImportedOperation;
        var projections=Document3D.GetProjections(document).Where(projection=>projection!=null).ToArray();
        var sheetPages=projections.Select(projection=>projection.Page)
          .Concat(document.Get2DObjects().OfType<TFlex.Model.Model2D.Object2D>()
            .Where(item=>item is TFlex.Model.Model2D.Outline || item is TFlex.Model.Model2D.DrawingView ||
                         item is TFlex.Model.Model2D.Fragment).Select(item=>item.Page))
          .Where(page=>page!=null&&page.PageType==PageType.Normal)
          .Select(page=>page.Name).Distinct(StringComparer.Ordinal).ToArray();
        info["has_drawing"]=sheetPages.Length>0;
        info["drawing_pages"]=sheetPages;
        if(includeProjectionSources)
          info["projection_sources"]=projections.Select(projection=>OpenProjectionSource(document,projection))
            .Where(source=>source!=null).ToArray();
      } catch {
        info.Remove("has_model");
        info.Remove("has_drawing");
      }
      return info;
    }
    static Dictionary<string,object> OpenProjectionSource(Document document,Projection projection) {
      // TFlexAPI3D.xml: Projection.Page, Projection.SourcePage, Projection.FileLink.
      // TFlexAPI.xml: FileLink.IsEmpty, FileLink.IsEmbedded, FileLink.FullFilePath, ModelObject.Document.
      try {
        var page=projection.Page;
        if(page==null||page.PageType!=PageType.Normal)return null;
        var file=projection.FileLink;
        if(file!=null&&!file.IsEmpty) {
          if(file.IsEmbedded)return null;
          string path=file.FullFilePath;
          if(String.IsNullOrWhiteSpace(path)||!Path.IsPathRooted(path))return null;
          return D("page",page.Name,"source_kind","external_file","source_file",Path.GetFullPath(path));
        }
        var source=projection.SourcePage;
        if(source!=null&&Object.ReferenceEquals(source.Document,document))
          return D("page",page.Name,"source_kind","same_document");
      } catch (Exception) {
        // A broken source must not hide other projections or stop document discovery.
      }
      return null;
    }
    Dictionary<string,object> DocInfo(Document d) {return D("document_id",Register(d),"title",d.Title,"path",d.FilePath,"file_name",d.FileName,"revision",revisions[d],"active",Object.ReferenceEquals(d,TFlex.Application.ActiveDocument));}
    Dictionary<string,object> Ref(ModelObject o,string kind) {return D("document_id",Register(o.Document),"revision",revisions[o.Document],"kind",kind,"id",o.ID);}
    static string SavedPath(Document d) {
      if(String.IsNullOrEmpty(d.FileName))return null;
      return Path.GetFullPath(Path.Combine(d.FilePath??"",d.FileName));
    }
    static string FileSha256(string path) {
      using(var stream=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read))
      using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","");
    }
    void RememberOwnedSave(Document d) {
      string creator;if(!ownedDocuments.TryGetValue(d,out creator)||creator!=owner)return;
      string path=SavedPath(d);if(path==null||!File.Exists(path))throw new IOException("Saved owned document file is missing");
      savedOwnedFiles[path]=new SavedOwnedFile {Session=owner,Sha256=FileSha256(path)};
    }
    Document OpenWithOwnership(string inputPath,bool keepFileLinks=false) {
      string path=Path.GetFullPath(inputPath);if(!File.Exists(path))throw new FileNotFoundException(path);
      SavedOwnedFile entry;bool eligible=savedOwnedFiles.TryGetValue(path,out entry)&&entry.Session==owner;
      string before=eligible?FileSha256(path):null;
      var d=keepFileLinks?TFlex.Application.OpenDocument(path,new TFlex.OpenDocumentOptions {
        Visible=true,ThrowOnError=true,FileLinksRefreshMode=TFlex.Application.FileLinksRefreshMode.DoNotRefresh
      }):TFlex.Application.OpenDocument(path);
      if(d==null)throw new InvalidOperationException("OPEN_DOCUMENT_FAILED");
      Register(d);
      if(eligible&&before==entry.Sha256&&FileSha256(path)==entry.Sha256)ownedDocuments[d]=owner;
      else ownedDocuments.Remove(d);
      return d;
    }
    static Dictionary<string,object> VersionInfo() {
      return D("tflex_version",FileVersionInfo.GetVersionInfo(Process.GetCurrentProcess().MainModule.FileName).FileVersion,
        "bridge_version",typeof(Engineering).Assembly.GetName().Version.ToString(),
        "bridge_sha256",FileSha256(typeof(Engineering).Assembly.Location),
        "bridge_loaded_path",typeof(Engineering).Assembly.Location,
        "api_version",typeof(Document).Assembly.GetName().Version.ToString(),
        "api3d_version",typeof(Operation).Assembly.GetName().Version.ToString(),
        "native_mass_properties",CadApiCompatibility.HasMassProperties,
        "legacy_rectangular_step",true,"legacy_axial_step",true,"legacy_tapered_step",true,
        "native_diameter_arrow_attachment",CadApiCompatibility.HasDiameterArrowAttachment,
        "mass_properties_required_operations",MassPropertyOperations,
        "diagnostic_events_enabled",Environment.GetEnvironmentVariable("TFLEX_DIAGNOSTIC_EVENTS")=="1");
    }
    static string ReferenceKind(ModelObject o) {
      if(o is Operation)return "operation";
      if(o is SketchProfile)return "sketch";
      if(o is Profile)return "profile";
      if(o is Node3D)return "node";
      if(o is Workplane)return "plane";
      if(o is Path3D)return "path";
      if(o is LCS)return "lcs";
      throw new ArgumentException("Unsupported model reference type: "+o.GetType().FullName);
    }
    Dictionary<string,object> ObjectInfo(ModelObject o,string kind=null) {
      return D("name",o.Name,"type",o.GetType().Name,"ref",Ref(o,kind??ReferenceKind(o)));
    }
    Dictionary<string,object> ContextOperationInfo(Operation operation) {
      var info=DatumOperationInfo(operation);
      var block=operation as Block;
      if(block!=null)AddStockParametersToContext(block,info);
      var rotation=operation as Rotation;
      if(rotation!=null)AddNamedAxialParameters(rotation,info);
      var extrusion=operation as ThickenExtrusion;
      if(extrusion!=null||operation is BooleanOperation)AddNamedOrthogonalParameters(operation,info);
      var cut=operation as BooleanOperation;
      if(cut!=null&&cut.TopLevel&&cut.Function==BooleanOperation.FunctionType.Subtract&&cut.FirstOperands.Count==1&&
         cut.SecondOperands.Count==1&&cut.FirstOperands[0].Operation is Rotation&&
         cut.SecondOperands[0].Operation is CircularArrayOperation)
        AddNamedAxialParameters((Rotation)cut.FirstOperands[0].Operation,info,false);
      else if(cut!=null&&cut.TopLevel&&cut.SecondOperands.Count==1&&cut.SecondOperands[0].Operation is Cylinder) {
        var document=cut.Document;
        if(document.FindVariable(FlangeCutterHalfHeight)!=null) {
          TryAddIndependentAxialParameters(cut,info);
        }
      }
      var loft=operation as LoftOperation;
      if(loft!=null) {
        info["loft_section_count"]=loft.CountSections();
        info["loft_tolerance"]=loft.Tolerance.Value;
        info["loft_simplify"]=loft.Simplify;
        info["loft_faces"]=loft.Faces.ToString();
      }
      return info;
    }
    Dictionary<string,object> Context() {
      var d=Require();var ops=Document3D.GetOperations(d);var profiles=Document3D.GetProfiles(d);
      return D("status","succeeded","instance_id",Instance,"document",DocInfo(d),
        "native_mass_properties",CadApiCompatibility.HasMassProperties,
        "native_diameter_arrow_attachment",CadApiCompatibility.HasDiameterArrowAttachment,
        "operations",ops.Select(ContextOperationInfo).ToArray(),
        "profiles",profiles.Select(p=>ObjectInfo(p,"profile")).ToArray(),
        "sketches",profiles.OfType<SketchProfile>().Select(p=>ObjectInfo(p,"sketch")).ToArray(),
        "nodes",Document3D.GetNodes3D(d).Select(n=>ObjectInfo(n,"node")).ToArray(),
        "planes",Document3D.GetWorkplanes(d).Select(w=>ObjectInfo(w,"plane")).ToArray(),
        "paths",Document3D.GetPaths3D(d).Select(path=>ObjectInfo(path,"path")).ToArray(),
        "lcss",Document3D.GetLCSs(d).Select(lcs=>ObjectInfo(lcs,"lcs")).ToArray());
    }
    ModelObject Resolve(Dictionary<string,object> r) {
      var d=Require();if(r==null)throw new ArgumentException("target_ref required");
      if(S(r,"document_id")!=Register(d)||N(r,"revision",-1)!=revisions[d])throw new InvalidOperationException("STALE_REFERENCE: refresh context");
      uint id=Convert.ToUInt32(r["id"],CultureInfo.InvariantCulture);string kind=S(r,"kind");
      ModelObject found=null;
      if(new[]{"operation","face","edge","body"}.Contains(kind))found=Document3D.GetOperations(d).FirstOrDefault(o=>o.ID==id);
      else if(kind=="profile")found=Document3D.GetProfiles(d).FirstOrDefault(o=>o.ID==id);
      else if(kind=="sketch")found=Document3D.GetProfiles(d).OfType<SketchProfile>().FirstOrDefault(o=>o.ID==id);
      else if(kind=="node")found=Document3D.GetNodes3D(d).FirstOrDefault(o=>o.ID==id);
      else if(kind=="plane")found=Document3D.GetWorkplanes(d).FirstOrDefault(o=>o.ID==id);
      else if(kind=="path")found=Document3D.GetPaths3D(d).FirstOrDefault(o=>o.ID==id);
      else if(kind=="lcs")found=Document3D.GetLCSs(d).FirstOrDefault(o=>o.ID==id);
      else throw new ArgumentException("REFERENCE_KIND_UNSUPPORTED: "+kind);
      if(found==null)throw new InvalidOperationException("OBJECT_NOT_FOUND_OR_KIND_MISMATCH");return found;
    }
    static readonly string[] SheetDevelopmentOperations={
      "create_sheet_neutral_surface","create_sheet_development_profile","create_sheet_flat_body"
    };
    static bool IsSheetDevelopment(string operation) {
      return SheetDevelopmentOperations.Contains(operation);
    }
    static string ExpectedResultKind(string operation,ModelObject selected) {
      switch(operation) {
        case "test_add_native_metric_thread":return "document";
        case "test_add_perpendicular_drawing_section":case "add_pitch_circle_dimension":case "add_pitch_step_dimension":return "document";
        case "adjust_drawing_linear_offset":case "move_drawing_view":case "scale_drawing_view":case "reflow_scaled_drawing":case "adjust_drawing_outer_diameter":return "document";
        case "create_document":case "open_document":case "save_document":case "save_test_document_copy":case "close_step_analysis":case "close_test_document":case "activate_test_document":case "regenerate_document":case "test_regenerate_plate_for_bore_move":case "create_flange_drawing":case "regenerate_flange_drawing":case "regenerate_linked_drawing":case "create_shaft_drawing":case "regenerate_shaft_drawing":case "add_section_linear_dimension":case "add_end_linear_dimension":case "add_section_between_dimension":case "add_end_diameter_dimension":case "add_end_radial_dimension":case "add_end_leader":case "add_section_angular_dimension":case "add_roughness_absolute":case "add_subsequent_drawing_sheet":case "create_parametric_rectangle_sheet":return "document";
        case "create_block":case "create_parametric_block":case "resize_parametric_block":case "resize_axial_section":case "resize_capsule_stock":case "resize_orthogonal_profile":case "import_step":case "create_sheet_metal_stock":case "bend_sheet_metal":case "create_cylinder":case "test_resize_cylinder":case "test_resize_fillet":case "test_resize_through_bore":case "test_edit_threaded_bore_depth":case "test_resize_pocket_depth":case "test_resize_tower_slot":case "test_move_plate_bore":case "test_edit_linear_bore_array":case "test_edit_parametric_plate_width":case "test_move_pattern_cutter":case "create_cone":case "extrude":case "boolean":case "hole":case "drill_side_blind_bore":
        case "fillet_edges":case "chamfer_edges":case "create_spiral":
        case "create_sphere":case "create_torus":case "revolve_profile":case "sweep_profile":case "loft_profiles":case "create_helical_sweep":
        case "shell_body":case "cut_by_plane":case "taper_face":case "linear_array":case "circular_array":case "resize_circular_bore_array":case "mirror_operation":return "solid";
        case "create_arc_line_profile":case "create_scalloped_profile":case "create_capsule_profile":case "create_polygon_profile":case "create_rectangle_profile":case "create_parametric_plate_profile":case "create_circle_profile":return "profile";
        case "create_polyline_path":return "curve";
        case "create_lcs_plane":return "plane";
        case "extrude_curve_surface":case "create_sheet_neutral_surface":return "surface";
        case "create_sheet_development_profile":return "profile";
        case "create_sheet_flat_body":return "solid";
        case "create_node":return "node";
        case "create_standard_plane":return "plane";
        case "create_points_lcs":return "lcs";
        case "transform_operation":return ActualResultKind(selected);
        default:throw new ArgumentException("RESULT_CONTRACT_NOT_DEFINED: "+operation);
      }
    }
    static bool HasBodies(IEnumerable value) {return value!=null&&value.Cast<object>().Any();}
    static string ActualResultKind(ModelObject value) {
      var op=value as Operation;
      if(op!=null) {
        if(HasBodies(op.Geometry.Solid))return "solid";
        if(HasBodies(op.Geometry.Sheet))return "surface";
        if(HasBodies(op.Geometry.Wire)||(op.Geometry.Curve!=null&&op.Geometry.Curve.Valid))return "curve";
        return "empty";
      }
      if(value is Profile)return "profile";
      if(value is Node3D)return "node";
      if(value is Workplane)return "plane";
      if(value is Path3D)return "curve";
      if(value is LCS)return "lcs";
      return "unsupported";
    }
    static Dictionary<string,object> ResultEvidence(string expected,ModelObject value,Document d) {
      string actual=value==null?"document":ActualResultKind(value);bool valid=false;
      var op=value as Operation;
      if(expected=="document")valid=d!=null&&!d.IsDisposed;
      else if(op!=null&&actual==expected) {
        if(expected=="solid")valid=op.Geometry.Solid.Cast<BaseBody>().All(b=>b.FindBoundBox().Valid);
        else if(expected=="surface")valid=op.Geometry.Sheet.Cast<BaseBody>().All(b=>b.FindBoundBox().Valid);
        else if(expected=="curve")valid=HasBodies(op.Geometry.Wire)?op.Geometry.Wire.Cast<BaseBody>().All(b=>b.FindBoundBox().Valid):op.Geometry.Curve.Valid;
      } else if(value is Profile&&expected=="profile") {
        var p=(Profile)value;valid=(p.Geometry.SheetBox!=null&&p.Geometry.SheetBox.Valid)||(p.Geometry.WireBox!=null&&p.Geometry.WireBox.Valid);
      } else if(value is Node3D&&expected=="node")valid=((Node3D)value).Geometry.Point.Valid;
      else if(value is Workplane&&expected=="plane")valid=((Workplane)value).Geometry.Plane.Valid;
      else if(value is Path3D&&expected=="curve")valid=((Path3D)value).Geometry.Box.Valid;
      else if(value is LCS&&expected=="lcs")valid=LcsValid((LCS)value);
      return D("expected_kind",expected,"actual_kind",actual,"verified",valid&&actual==expected,"scope","result",
        "verification","Native geometry/bounds availability; this is not a general manifold-quality assertion. Solid volume is measured separately.");
    }
    static double[] DirectionValues(BaseDirection value) {return new[]{value.X,value.Y,value.Z};}
    static bool LcsValid(LCS lcs) {
      var g=lcs.Geometry;if(!g.Origin.Valid||!g.DirectionX.Valid||!g.DirectionY.Valid||!g.DirectionZ.Valid)return false;
      var x=DirectionValues(g.DirectionX);var y=DirectionValues(g.DirectionY);var z=DirectionValues(g.DirectionZ);
      double xx=x.Sum(v=>v*v),yy=y.Sum(v=>v*v),zz=z.Sum(v=>v*v);
      double xy=x.Zip(y,(a,b)=>a*b).Sum(),xz=x.Zip(z,(a,b)=>a*b).Sum(),yz=y.Zip(z,(a,b)=>a*b).Sum();
      double determinant=x[0]*(y[1]*z[2]-y[2]*z[1])-x[1]*(y[0]*z[2]-y[2]*z[0])+x[2]*(y[0]*z[1]-y[1]*z[0]);
      return Math.Abs(xx-1)<1e-6&&Math.Abs(yy-1)<1e-6&&Math.Abs(zz-1)<1e-6&&Math.Abs(xy)<1e-6&&Math.Abs(xz)<1e-6&&Math.Abs(yz)<1e-6&&Math.Abs(determinant-1)<1e-6;
    }
    static double[] Box(Operation o) {
      // Operation.AABoundBox mis-scales translations in CAD 17; measure physical solids.
      var boxes=o.Geometry.Solid.Cast<BaseBody>().Select(body=>body.FindBoundBox()).ToList();
      if(boxes.Count==0||boxes.Any(b=>!b.Valid))throw new InvalidOperationException("INVALID_GEOMETRY");
      return new[]{boxes.Min(b=>Math.Min(b.Minimum.X,b.Maximum.X))*1000,boxes.Min(b=>Math.Min(b.Minimum.Y,b.Maximum.Y))*1000,boxes.Min(b=>Math.Min(b.Minimum.Z,b.Maximum.Z))*1000,boxes.Max(b=>Math.Max(b.Minimum.X,b.Maximum.X))*1000,boxes.Max(b=>Math.Max(b.Minimum.Y,b.Maximum.Y))*1000,boxes.Max(b=>Math.Max(b.Minimum.Z,b.Maximum.Z))*1000};
    }
    Dictionary<string,object> Measure(Document d,Dictionary<string,object> target,string scope=null) {
      if(target!=null)return MeasureSelected(d,Resolve(target),target,scope??"target");
      var ops=target==null?Document3D.GetOperations(d).Where(o=>o.TopLevel).ToArray():new[]{Resolve(target) as Operation};
      var bodies=new List<BaseBody>();var boxes=new List<double[]>();
      var owners=new List<Tuple<Operation,int>>();
      foreach(var o in ops){
        if(o==null)throw new ArgumentException("Operation required");
        int bodyIndex=0;
        foreach(BaseBody b in o.Geometry.Solid){
          bodies.Add(b);
          owners.Add(Tuple.Create(o,bodyIndex++));
        }
        if(o.Geometry.Solid.Cast<object>().Any())boxes.Add(Box(o));
      }
      double? volume=bodies.Count==0?0:CadApiCompatibility.VolumeMm3(bodies);
      if(volume.HasValue&&(double.IsNaN(volume.Value)||double.IsInfinity(volume.Value)||volume.Value<0))throw new InvalidOperationException("INVALID_VOLUME");
      var min=new double[3];var max=new double[3];if(boxes.Count>0)for(int i=0;i<3;i++){min[i]=boxes.Min(b=>b[i]);max[i]=boxes.Max(b=>b[i+3]);}
      var diagnostics=BodyDiagnostics(bodies,index=>DiagnosticBodyOwner(owners[index].Item1,owners[index].Item2));
      return D("units","mm","volume_units","mm3","body_count",bodies.Count,"volume_mm3",volume,"min_mm",min,"max_mm",max,"size_mm",Enumerable.Range(0,3).Select(i=>max[i]-min[i]).ToArray(),"volume_applicable",volume.HasValue,"valid",boxes.Count>0&&(!volume.HasValue||volume.Value>0)&&diagnostics.Length==0,"geometry_diagnostics",diagnostics,"scope",scope??"model","result_kind","solid","selection","top_level_operations");
    }
    double? ReadSavedImportedVolume(Document source,Dictionary<string,object> reference) {
      string path=SavedPath(source),creator;
      SavedOwnedFile saved;
      if(source.Changed||path==null||!ownedDocuments.TryGetValue(source,out creator)||creator!=owner||
         !savedOwnedFiles.TryGetValue(path,out saved)||saved.Session!=owner||!File.Exists(path)||
         (reference!=null&&S(reference,"kind")!="operation"))
        return null;
      var operations=Document3D.GetOperations(source).Where(item=>item!=null).ToArray();
      if(operations.Length!=1||!(operations[0] is ImportedOperation)||!operations[0].TopLevel)
        return null;
      var original=operations[0];
      if(reference!=null&&!Object.Equals(Resolve(reference).ObjectId,original.ObjectId))return null;
      // SaveCopy on the live model triggers regeneration even when its Changed flag is unchanged.
      string file=Path.Combine(Folder,Guid.NewGuid().ToString("N")+".grb");
      long revision=revisions[source];
      var active=TFlex.Application.ActiveDocument;
      try {
        File.Copy(path,file,false);
        if(FileSha256(file)!=saved.Sha256)return null;
        return MeasureImportedVolumeCopy(file,original.ObjectId);
      } catch(IOException) {
        // The working copy can still be measured without a volume if the GRB is no longer readable.
        return null;
      } finally {
        if(File.Exists(file))File.Delete(file);
        if(revisions[source]!=revision||source.Changed||!Object.ReferenceEquals(active,TFlex.Application.ActiveDocument))
          throw new InvalidOperationException("LEGACY_VOLUME_SOURCE_STATE_CHANGED");
      }
    }

    static double? MeasureImportedVolumeCopy(string file,ObjectId sourceId) {
      var copy=TFlex.Application.OpenDocument(file,new TFlex.OpenDocumentOptions {
        Visible=false,ForceNewObject=true,ThrowOnError=true,
        FileLinksRefreshMode=TFlex.Application.FileLinksRefreshMode.DoNotRefresh
      });
      if(copy==null)return null;
      try {
        var operations=Document3D.GetOperations(copy).Where(item=>item!=null).ToArray();
        if(operations.Length!=1||!(operations[0] is ImportedOperation)||!operations[0].TopLevel||
           !operations[0].ObjectId.Equals(sourceId))return null;
        copy.BeginChanges("T-FLEX Assistant: measure imported volume");
        try {
          // T-FLEX get_u(operation id, "volume", unit) requests cubic millimetres explicitly.
          string unit=TFlex.Model.Units.StandardUnits.Volume.CubicMillimeter.GlobalName;
          if(String.IsNullOrEmpty(unit)||unit.Contains("\""))return null;
          var variable=new Variable(copy,"TFlexAssistantVolume_"+Guid.NewGuid().ToString("N").Substring(0,12),
            "get_u(\""+sourceId.ToString()+"\",\"volume\",\""+unit+"\")");
          if(copy.ApplyChanges(false).ToString()!="OK")return null;
          double value=variable.RealValue;
          return value>0&&!Double.IsInfinity(value)?(double?)value:null;
        } finally {copy.CancelChanges();}
      } finally {copy.Close();}
    }

    static void AddBounds(Dictionary<string,object> result,BaseBox box) {
      if(box==null||!box.Valid){result["bounds_valid"]=false;return;}
      var min=new[]{Math.Min(box.Minimum.X,box.Maximum.X)*1000,Math.Min(box.Minimum.Y,box.Maximum.Y)*1000,Math.Min(box.Minimum.Z,box.Maximum.Z)*1000};
      var max=new[]{Math.Max(box.Minimum.X,box.Maximum.X)*1000,Math.Max(box.Minimum.Y,box.Maximum.Y)*1000,Math.Max(box.Minimum.Z,box.Maximum.Z)*1000};
      result["min_mm"]=min;result["max_mm"]=max;result["size_mm"]=Enumerable.Range(0,3).Select(i=>max[i]-min[i]).ToArray();result["bounds_valid"]=true;
    }
    static void AddBodyBounds(Dictionary<string,object> result,List<BaseBody> bodies) {
      var boxes=bodies.Select(b=>b.FindBoundBox()).ToArray();if(boxes.Length==0||boxes.Any(b=>!b.Valid)){result["bounds_valid"]=false;return;}
      var min=new double[3];var max=new double[3];
      for(int i=0;i<3;i++){int axis=i;min[i]=boxes.Min(b=>axis==0?Math.Min(b.Minimum.X,b.Maximum.X):axis==1?Math.Min(b.Minimum.Y,b.Maximum.Y):Math.Min(b.Minimum.Z,b.Maximum.Z))*1000;max[i]=boxes.Max(b=>axis==0?Math.Max(b.Minimum.X,b.Maximum.X):axis==1?Math.Max(b.Minimum.Y,b.Maximum.Y):Math.Max(b.Minimum.Z,b.Maximum.Z))*1000;}
      result["min_mm"]=min;result["max_mm"]=max;result["size_mm"]=Enumerable.Range(0,3).Select(i=>max[i]-min[i]).ToArray();result["bounds_valid"]=true;
    }
    Dictionary<string,object> DiagnosticBodyOwner(Operation operation,int index) {
      return D("operation_ref",Ref(operation,"operation"),"object_id",operation.ObjectId.ToString(),
        "operation_type",operation.GetType().Name,"body_index",index);
    }
    static object[] BodyDiagnostics(List<BaseBody> bodies,Func<int,Dictionary<string,object>> owner=null) {
      return bodies.SelectMany((body,index)=>(body.Check()??new List<BaseBody.CheckResult>()).Select(c=>{
        var diagnostic=D("state",c.State,"caption",c.StateCaption,"description",c.StateDescription);
        if(owner!=null)diagnostic["body_owner"]=owner(index);
        return (object)diagnostic;
      })).ToArray();
    }
    Dictionary<string,object> MeasureSelected(Document d,ModelObject selected,Dictionary<string,object> reference,string scope) {
      string kind=S(reference,"kind");
      var result=D("scope",scope,"ref",reference,"result_kind",ActualResultKind(selected),"units","mm","volume_units","mm3",
        "body_count",null,"volume_mm3",null,"valid",false,"volume_applicable",false);
      var op=selected as Operation;
      if(op!=null) {
        if(kind=="face"||kind=="edge") {
          var body=op.Geometry.Solid.Cast<ModelBody>().ElementAt((int)N(reference,"body_index",-1));
          var topol=kind=="face"?(ModelTopol)body.Faces[(int)N(reference,"face_index",-1)]:(ModelTopol)body.Edges[(int)N(reference,"edge_index",-1)];
          AddBounds(result,topol.FindBoundBox());result["valid"]=topol.Valid;result["result_kind"]=kind;return result;
        }
        var bodies=op.Geometry.Solid.Cast<BaseBody>().ToList();
        if(kind=="body")bodies=new List<BaseBody>{bodies.ElementAt((int)N(reference,"body_index",-1))};
        if(bodies.Count>0) {
          double? volume=CadApiCompatibility.VolumeMm3(bodies);
          if(volume.HasValue&&(double.IsNaN(volume.Value)||double.IsInfinity(volume.Value)||volume.Value<0))throw new InvalidOperationException("INVALID_VOLUME");
          result["body_count"]=bodies.Count;result["volume_mm3"]=volume;result["volume_applicable"]=volume.HasValue;
          int start=kind=="body"?(int)N(reference,"body_index",-1):0;
          var diagnostics=BodyDiagnostics(bodies,index=>DiagnosticBodyOwner(op,start+index));result["geometry_diagnostics"]=diagnostics;
          result["valid"]=bodies.All(b=>b.FindBoundBox().Valid)&&(!volume.HasValue||volume.Value>0)&&diagnostics.Length==0;
          var boxes=bodies.Select(b=>b.FindBoundBox()).ToArray();
          var min=new double[3];var max=new double[3];
          if(boxes.All(b=>b.Valid)) {
            for(int i=0;i<3;i++){int dim=i;min[i]=boxes.Min(b=>dim==0?Math.Min(b.Minimum.X,b.Maximum.X):dim==1?Math.Min(b.Minimum.Y,b.Maximum.Y):Math.Min(b.Minimum.Z,b.Maximum.Z))*1000;max[i]=boxes.Max(b=>dim==0?Math.Max(b.Minimum.X,b.Maximum.X):dim==1?Math.Max(b.Minimum.Y,b.Maximum.Y):Math.Max(b.Minimum.Z,b.Maximum.Z))*1000;}
            result["min_mm"]=min;result["max_mm"]=max;result["size_mm"]=Enumerable.Range(0,3).Select(i=>max[i]-min[i]).ToArray();result["bounds_valid"]=true;
          } else result["bounds_valid"]=false;
          return result;
        }
        var sheets=op.Geometry.Sheet.Cast<BaseBody>().ToList();var wires=op.Geometry.Wire.Cast<BaseBody>().ToList();result["surface_count"]=sheets.Count;result["wire_count"]=wires.Count;
        if(sheets.Count>0) {
          double? area=CadApiCompatibility.AreaMm2(sheets);var errors=BodyDiagnostics(sheets);AddBodyBounds(result,sheets);
          result["area_mm2"]=area;result["area_units"]="mm2";result["result_kind"]="surface";result["geometry_diagnostics"]=errors;
          result["valid"]=(!area.HasValue||(area.Value>0&&!double.IsInfinity(area.Value)&&!double.IsNaN(area.Value)))&&(bool)result["bounds_valid"]&&errors.Length==0;
        } else if(wires.Count>0) {
          double length=wires.Sum(b=>b.LengthIfWire)*1000;var errors=BodyDiagnostics(wires);AddBodyBounds(result,wires);
          result["length_mm"]=length;result["result_kind"]="curve";result["geometry_diagnostics"]=errors;result["valid"]=length>0&&!double.IsInfinity(length)&&!double.IsNaN(length)&&(bool)result["bounds_valid"]&&errors.Length==0;
        } else result["valid"]=false;
        return result;
      }
      var profile=selected as Profile;
      if(profile!=null) {
        var box=profile.Geometry.SheetBox;
        if(box==null||!box.Valid)box=profile.Geometry.WireBox;
        AddBounds(result,box);
        result["valid"]=box!=null&&box.Valid;
        var areaProfile=profile as AreaProfile;
        if(areaProfile!=null) {
          var area=areaProfile.Area;
          var contour=area!=null&&area.ContourCount==1?area.GetContour(0):null;
          var segment=contour!=null&&contour.SegmentCount==1?contour.GetSegment(0) as TFlex.Model.Model2D.OutlineContourSegment:null;
          result["area_profile_outline"]=segment!=null&&segment.Outline is TFlex.Model.Model2D.CircleOutline?"circle":"other";
        }
        return result;
      }
      var node=selected as Node3D;
      if(node!=null){var point=node.Geometry.Point;result["valid"]=point.Valid;if(point.Valid)result["point_mm"]=new[]{point.X*1000,point.Y*1000,point.Z*1000};return result;}
      var plane=selected as Workplane;
      if(plane!=null){var nativePlane=plane.Geometry.Plane;result["valid"]=nativePlane.Valid&&nativePlane.Normal.Valid;result["bounds_applicable"]=false;if(nativePlane.Valid&&nativePlane.Normal.Valid){result["normal"]=DirectionValues(nativePlane.Normal);result["origin_mm"]=new[]{nativePlane.Origin.X*1000,nativePlane.Origin.Y*1000,nativePlane.Origin.Z*1000};result["axis_x"]=DirectionValues(nativePlane.XAxis);}return result;}
      var path=selected as Path3D;
      if(path!=null){var wires=path.Geometry.Wire.Cast<BaseBody>().ToList();double length=wires.Sum(b=>b.LengthIfWire)*1000;var errors=BodyDiagnostics(wires);AddBodyBounds(result,wires);result["length_mm"]=length;result["wire_count"]=wires.Count;result["geometry_diagnostics"]=errors;result["valid"]=path.Geometry.Wire.Valid&&wires.Count>0&&length>0&&!double.IsInfinity(length)&&!double.IsNaN(length)&&(bool)result["bounds_valid"]&&errors.Length==0;return result;}
      var lcs=selected as LCS;
      if(lcs!=null){var g=lcs.Geometry;result["valid"]=LcsValid(lcs);result["bounds_applicable"]=false;result["origin_mm"]=new[]{g.Origin.X*1000,g.Origin.Y*1000,g.Origin.Z*1000};result["axis_x"]=DirectionValues(g.DirectionX);result["axis_y"]=DirectionValues(g.DirectionY);result["axis_z"]=DirectionValues(g.DirectionZ);return result;}
      throw new ArgumentException("Measurement unsupported for "+selected.GetType().FullName);
    }
    static void AddNativeTestThread(Document document,ModelFace wall,Dictionary<string,object> args,
      Dictionary<string,object> limits,Dictionary<string,object> row) {
      CoordinateNode3D start=null,end=null;
      if(limits!=null) {
        // TFlexAPI3D.xml: CoordinateNode3D(Document), Node3D.GeometryData.Point and
        // Thread.StartLimitPoint/EndLimitPoint. Zero offset projects each point onto the bore axis.
        // https://tflexcad.ru/help/cad/17/3at_par.htm
        start=PointNode(document,(double[])limits["requested_start_mm"]);
        end=PointNode(document,(double[])limits["requested_end_mm"]);
        start.Name="Thread start limit";
        end.Name="Thread end limit";
        if(document.ApplyChanges(true).ToString()!="OK"||!start.Geometry.Point.Valid||!end.Geometry.Point.Valid)
          throw new InvalidOperationException("NATIVE_THREAD_LIMIT_POINTS_UNCONFIRMED");
      }
      // TFlexAPI3D.xml: Thread(Document), Thread.Standard/Diameter/Step/Faces and ThreadSpecification.Side/Direction.
      var thread=new TFlex.Model.Model3D.Thread(document);
      var standards=thread.Standards.Cast<ThreadStandard>().ToArray();
      var standard=standards.SingleOrDefault(item=>String.Equals(item.Name,S(args,"standard"),StringComparison.OrdinalIgnoreCase));
      if(standard==null)throw new InvalidOperationException("NATIVE_THREAD_STANDARD_NOT_FOUND");
      thread.Faces.Add(wall);
      var spec=thread.Spec;
      spec.Side=ThreadSide.Inner;spec.Direction=ThreadDirection.RightHand;
      thread.Diameter=new Parameter(Positive(args,"diameter_mm"));
      thread.Step=new Parameter(Positive(args,"pitch_mm"));
      thread.Standard=standard;
      row["native_thread_requested_standard"]=D("name",standard.Name,"id",standard.Id);
      if(thread.Standard.Id==standard.Id+1) {
        // This T-FLEX 17 build selects the next database row through Thread.Standard.
        // Only compensate between two consecutive cylindrical metric rows in this fixture.
        const string metric="Резьба метрическая ";
        var previous=standards.SingleOrDefault(item=>item.Id==standard.Id-1);
        if(previous!=null&&standard.Name.StartsWith(metric,StringComparison.Ordinal)&&
          previous.Name.StartsWith(metric,StringComparison.Ordinal)&&
          !standard.Name.Contains("коническая")&&!previous.Name.Contains("коническая")) {
          thread.Standard=previous;
          row["native_thread_fixture_standard_id_adjustment"]=true;
        }
      }
      if(limits!=null) {
        thread.StartLimitType=ThreadStartLimit.FromObject;
        thread.EndLimitType=ThreadEndLimit.FromObject;
        thread.StartLimitMeasure=ThreadLimitsMeasure.Units;
        thread.EndLimitMeasure=ThreadLimitsMeasure.Units;
        thread.StartLimitValue=new Parameter(0.0);
        thread.EndLimitValue=new Parameter(0.0);
        // TFlexAPI.xml: ModelObject.Parents; ParentObject.Type/Object.
        // Discover the link type for each setter from the native object's own parents.
        var unbound=thread.Parents.Where(parent=>parent.Object is CoordinateNode3D).ToArray();
        thread.StartLimitPoint=start.Geometry.Point;
        var startLinks=thread.Parents.Where(parent=>parent.Object is CoordinateNode3D).ToArray();
        thread.EndLimitPoint=end.Geometry.Point;
        var bothLinks=thread.Parents.Where(parent=>parent.Object is CoordinateNode3D).ToArray();
        limits["unbound_point_parents"]=NativeThreadParentEvidence(unbound);
        limits["start_point_parents"]=NativeThreadParentEvidence(startLinks);
        limits["both_point_parents"]=NativeThreadParentEvidence(bothLinks);
        bool linksVerified=unbound.Length==0&&startLinks.Length==1&&bothLinks.Length==2&&
          startLinks[0].Type==NativeThreadStartParentType&&startLinks[0].Object.ObjectId.Equals(start.ObjectId)&&
          bothLinks.Any(parent=>parent.Type==NativeThreadStartParentType&&parent.Object.ObjectId.Equals(start.ObjectId))&&
          bothLinks.Any(parent=>parent.Type==NativeThreadEndParentType&&parent.Object.ObjectId.Equals(end.ObjectId));
        if(!linksVerified)throw new InvalidOperationException("NATIVE_THREAD_LIMIT_PARENT_LINKS_UNCONFIRMED");
        limits["start_parent_type"]=NativeThreadStartParentType;
        limits["end_parent_type"]=NativeThreadEndParentType;
        limits["after_binding"]=NativeThreadLimits(thread);
        limits["start_node_id"]=start.ObjectId.ToString();
        limits["end_node_id"]=end.ObjectId.ToString();
        limits["requested_points_resolved_mm"]=new[]{ThreadLimitPointMm(start.Geometry.Point),ThreadLimitPointMm(end.Geometry.Point)};
      }
      row["native_thread_standard_before_apply"]=D("name",thread.Standard.Name,"id",thread.Standard.Id);
      if(thread.Standard.Id!=standard.Id||document.ApplyChanges(true).ToString()!="OK"||thread.Faces.Count!=1||
        Math.Abs(thread.Diameter.Value-Positive(args,"diameter_mm"))>=0.001||
        Math.Abs(thread.Step.Value-Positive(args,"pitch_mm"))>=0.001||thread.Spec.Side!=ThreadSide.Inner)
        throw new InvalidOperationException("NATIVE_THREAD_CREATE_UNCONFIRMED");
      if(limits!=null) {
        limits["depends_on_start_node"]=thread.DependsOn(start);
        limits["depends_on_end_node"]=thread.DependsOn(end);
        if(!VerifyNativeThreadLimits(thread,limits,"before_commit"))
          throw new InvalidOperationException("NATIVE_THREAD_LIMITS_UNCONFIRMED");
      }
      row["native_thread_id"]=thread.ObjectId.ToString();
    }
    static double[] ThreadLimitPointMm(ModelPoint3D point) {
      return point!=null&&point.Valid?new[]{point.X*1000,point.Y*1000,point.Z*1000}:null;
    }
    static object[] NativeThreadParentEvidence(ParentObject[] parents) {
      return parents.Select(parent=>(object)D("type",parent.Type,"object_id",parent.Object.ObjectId.ToString())).ToArray();
    }
    static double[] ReadNativeThreadLimitPoint(TFlex.Model.Model3D.Thread thread,ModelPoint3D point,int parentType,
      out string source,out string nodeId) {
      source=null;nodeId=null;
      if(point==null)return null;
      var direct=ThreadLimitPointMm(point);
      if(direct!=null){source="thread_point";return direct;}
      if(!NativeThreadParentLayoutVerified)return null;
      // A present ModelPoint3D wrapper may have no coordinates in CAD 17. Resolve
      // its proven public parent link and read the referenced node's native geometry.
      var matches=thread.Parents.Where(parent=>parent.Type==parentType&&parent.Object is CoordinateNode3D).ToArray();
      if(matches.Length!=1)return null;
      var node=(CoordinateNode3D)matches[0].Object;
      var resolved=ThreadLimitPointMm(node.Geometry.Point);
      if(resolved!=null){source="thread_parent_node";nodeId=node.ObjectId.ToString();}
      return resolved;
    }
    static Dictionary<string,object> NativeThreadLimits(TFlex.Model.Model3D.Thread thread) {
      var start=thread.StartLimitType;var end=thread.EndLimitType;
      var startPoint=start==ThreadStartLimit.FromObject?thread.StartLimitPoint:null;
      var endPoint=end==ThreadEndLimit.FromObject?thread.EndLimitPoint:null;
      string startSource,endSource,startNodeId,endNodeId;
      var startCoordinates=ReadNativeThreadLimitPoint(thread,startPoint,NativeThreadStartParentType,out startSource,out startNodeId);
      var endCoordinates=ReadNativeThreadLimitPoint(thread,endPoint,NativeThreadEndParentType,out endSource,out endNodeId);
      return D("start_limit_type",start.ToString(),"end_limit_type",end.ToString(),
        "start_limit_measure",thread.StartLimitMeasure.ToString(),"end_limit_measure",thread.EndLimitMeasure.ToString(),
        "start_limit_value",thread.StartLimitValue.Value,"end_limit_value",thread.EndLimitValue.Value,
        "start_limit_point_present",startPoint!=null,"end_limit_point_present",endPoint!=null,
        "start_limit_point_mm",startCoordinates,"end_limit_point_mm",endCoordinates,
        "start_limit_point_source",startSource,"end_limit_point_source",endSource,
        "start_limit_node_id",startNodeId,"end_limit_node_id",endNodeId);
    }
    static bool NativeThreadCoordinatesMatch(double[] actual,double[] expected) {
      return actual!=null&&Enumerable.Range(0,3).All(i=>Math.Abs(actual[i]-expected[i])<0.001);
    }
    static bool VerifyNativeThreadLimits(TFlex.Model.Model3D.Thread thread,Dictionary<string,object> limits,string stage) {
      if(thread==null)return false;
      var actual=NativeThreadLimits(thread);
      limits[stage]=actual;
      if(thread.Faces.Count!=1)return false;
      var wall=thread.Faces.Cast<ModelFace>().Single();
      var cylinder=wall.Surface as BaseCylinderSurface;
      var bounds=wall.FindBoundBox();
      var expectedStart=(double[])limits["requested_start_mm"];
      var expectedEnd=(double[])limits["requested_end_mm"];
      bool verified=S(actual,"start_limit_type")=="FromObject"&&S(actual,"end_limit_type")=="FromObject"&&
        S(actual,"start_limit_measure")=="Units"&&S(actual,"end_limit_measure")=="Units"&&
        Math.Abs(N(actual,"start_limit_value"))<1e-9&&Math.Abs(N(actual,"end_limit_value"))<1e-9&&
        NativeThreadCoordinatesMatch((double[])actual["start_limit_point_mm"],expectedStart)&&
        NativeThreadCoordinatesMatch((double[])actual["end_limit_point_mm"],expectedEnd)&&
        (S(actual,"start_limit_point_source")=="thread_point"||S(actual,"start_limit_node_id")==S(limits,"start_node_id"))&&
        (S(actual,"end_limit_point_source")=="thread_point"||S(actual,"end_limit_node_id")==S(limits,"end_node_id"))&&
        cylinder!=null&&cylinder.Axis.Origin.Valid&&cylinder.Axis.Direction.Valid&&bounds.Valid&&
        Math.Abs(cylinder.Axis.Direction.Z)>0.999999&&Math.Abs(cylinder.Axis.Origin.X*1000-expectedStart[0])<0.001&&
        Math.Abs(cylinder.Axis.Origin.Y*1000-expectedStart[1])<0.001&&
        Math.Abs(cylinder.Radius*2000-N(limits,"bore_diameter_mm"))<0.001&&
        Math.Abs(bounds.Minimum.Z*1000-((double[])limits["bore_axial_span_mm"])[0])<0.001&&
        Math.Abs(bounds.Maximum.Z*1000-expectedStart[2])<0.001;
      actual["verified"]=verified;
      return verified;
    }
    Dictionary<string,object> InspectModelThreads(Document document) {
      long revision=revisions[document];
      var result=new List<object>();
      // TFlexAPI3D.xml: Document3D.GetThreads; Thread.Spec/Standard/Diameter/Step/
      // Faces; ThreadSpecification.Notation/Side/Direction; ThreadFacesArray.GetEnumerator.
      // TFlexAPI.xml: ModelObject.DependsOn(ModelObject).
      var topOperations=Document3D.GetOperations(document).Where(operation=>operation.TopLevel).ToArray();
      foreach(var thread in Document3D.GetThreads(document).Cast<TFlex.Model.Model3D.Thread>()) {
        try {
          var spec=thread.Spec;var standard=thread.Standard;var diameter=thread.Diameter;var step=thread.Step;
          var walls=thread.Faces.Cast<ModelFace>().Select(face=>{
            var surface=face.Surface as BaseCylinderSurface;
            if(surface==null||!surface.Axis.Direction.Valid||!surface.Axis.Origin.Valid)return null;
            var center=surface.Axis.Origin;
            var wall=D("center_mm",new[]{center.X*1000,center.Y*1000,center.Z*1000},
              "axis",DirectionValues(surface.Axis.Direction),"diameter_mm",surface.Radius*2000);
            AddBounds(wall,face.FindBoundBox());
            return wall;
          }).ToArray();
          var details=NativeThreadLimits(thread);
          details["object_id"]=thread.ObjectId.ToString();
          details["notation"]=spec.Notation;
          details["side"]=spec.Side.ToString();
          details["direction"]=spec.Direction.ToString();
          details["standard"]=standard.Name;
          details["standard_id"]=standard.Id;
          details["diameter_mm"]=diameter.Value;
          details["pitch_mm"]=step.Value;
          details["walls"]=walls;
          details["support_operation_ids"]=topOperations.Where(operation=>thread.DependsOn(operation))
            .Select(operation=>operation.ID).ToArray();
          var depthEditSource=ThreadDepthEditSource(thread);
          if(depthEditSource!=null)details["depth_edit_source"]=depthEditSource;
          result.Add(details);
        } catch(Exception error) {
          result.Add(D("object_id",thread.ObjectId.ToString(),"reason","thread_parameters_unavailable","error",error.GetType().Name));
        }
      }
      if(revision!=revisions[document])throw new InvalidOperationException("THREAD_INSPECTION_DOCUMENT_CHANGED");
      return D("status","succeeded","document_id",documents[document],"revision",revision,"threads",result.ToArray());
    }
    Dictionary<string,object> SampleMaterial(Dictionary<string,object> reference,IEnumerable values) {
      if(reference==null||S(reference,"kind")!="operation"||values==null)
        throw new ArgumentException("An operation reference and points_mm are required");
      var points=values.Cast<object>().Take(65).Select(value=>{
        var input=value as IEnumerable;
        if(input==null)throw new ArgumentException("Each sample requires three finite coordinates");
        var coordinates=input.Cast<object>().Take(4).ToArray();
        if(coordinates.Length!=3||!coordinates.All(IsJsonNumber))
          throw new ArgumentException("Each sample requires three finite coordinates");
        return Vec(D("point",coordinates),"point");
      }).ToArray();
      if(points.Length<1||points.Length>64)throw new ArgumentException("Expected 1–64 sample points");
      var operation=Resolve(reference) as Operation;
      if(operation==null||!operation.TopLevel)throw new ArgumentException("A current top-level operation is required");
      var bodies=operation.Geometry.Solid.Cast<ModelBody>().ToArray();
      if(bodies.Length!=1)throw new ArgumentException("Material sampling requires one solid in the selected operation");
      var body=bodies[0];
      // TFlexAPI3D.xml: BaseBody.ContainsPoint(BasePoint3D) and BaseBody.Enclosure.
      var samples=points.Select(point=>{
        var enclosure=body.ContainsPoint(new Point3D(point[0]/1000,point[1]/1000,point[2]/1000));
        return D("point_mm",point,"enclosure",enclosure.ToString().ToLowerInvariant());
      }).ToArray();
      return D("status","succeeded","target_ref",reference,"samples",samples);
    }

    Dictionary<string,object> Faces(Dictionary<string,object> r,bool includeBoreEvidence=false,bool includeChannelEvidence=false) {
      var o=Resolve(r) as Operation;if(o==null)throw new ArgumentException("Operation required");var result=new List<object>();int bi=0;
      foreach(ModelBody b in o.Geometry.Solid){int fi=0;foreach(ModelFace f in b.Faces){var rr=Ref(o,"face");rr["body_index"]=bi;rr["face_index"]=fi++;
        var info=D("ref",rr,"surface_type",f.Surface.GetType().Name);AddBounds(info,f.FindBoundBox());
        // TFlexAPI3D.xml: BaseCylinderSurface.Radius/Axis, BaseAxis.Origin/Direction, BaseBody.ContainsPoint.
        var cylinder=f.Surface as BaseCylinderSurface;
        if(cylinder!=null) {
          info["cylinder_diameter_mm"]=2*cylinder.Radius*1000;
          if(includeBoreEvidence) {
            var axis=cylinder.Axis;var origin=axis.Origin;var direction=axis.Direction;
            if(origin.Valid&&direction.Valid) {
              var components=DirectionValues(direction);
              info["cylinder_axis"]=components;
              info["cylinder_axis_origin_mm"]=new[]{origin.X*1000,origin.Y*1000,origin.Z*1000};
              int coordinate=Array.FindIndex(components,value=>Math.Abs(value)>0.999999);
              if(coordinate>=0)InspectAxisBore(b,f,cylinder,info,coordinate);
            }
          }
        }
        var cone=f.Surface as BaseConeSurface;
        if(includeBoreEvidence&&cone!=null&&cone.Axis.Direction.Valid&&Math.Abs(cone.Axis.Direction.Z)>0.999999) {
          ReadAxialConeRings(f,cone,info);
          InspectVerticalCountersink(b,f,cone,info);
        }
        var planar=f.Surface as BasePlaneSurface;if(planar!=null){var plane=planar.Plane;if(plane.Valid){info["plane_normal"]=DirectionValues(plane.Normal);info["plane_origin_mm"]=new[]{plane.Origin.X*1000,plane.Origin.Y*1000,plane.Origin.Z*1000};
          if(includeChannelEvidence&&fi<=128)ReadPlanarVoidSide(b,info);
        }}
        result.Add(info);}bi++;}
      return D("status","succeeded","faces",result);
    }
    static void ReadPlanarVoidSide(ModelBody body,Dictionary<string,object> face) {
      if(!Object.Equals(face["bounds_valid"],true))return;
      var normal=(double[])face["plane_normal"];
      int axis=Array.FindIndex(normal,value=>Math.Abs(value)>0.999999);
      if(axis<0)return;
      var low=(double[])face["min_mm"];var high=(double[])face["max_mm"];
      int u=(axis+1)%3,v=(axis+2)%3;
      if(high[axis]-low[axis]>0.001||high[u]-low[u]<0.2||high[v]-low[v]<0.2)return;
      var bounds=body.FindBoundBox();
      if(!bounds.Valid)return;
      var min=new[]{bounds.Minimum.X*1000,bounds.Minimum.Y*1000,bounds.Minimum.Z*1000};
      var max=new[]{bounds.Maximum.X*1000,bounds.Maximum.Y*1000,bounds.Maximum.Z*1000};
      const double gap=0.02;
      if(low[axis]-min[axis]<gap||max[axis]-high[axis]<gap)return;
      // TFlexAPI3D.xml: BasePlane.Normal/Origin, BaseBody.FindBoundBox and ContainsPoint.
      var outside=body.ContainsPoint(new Point3D(bounds.Maximum.X+0.01,bounds.Maximum.Y+0.01,bounds.Maximum.Z+0.01));
      int side=0;
      foreach(double a in new[]{0.25,0.75})foreach(double b in new[]{0.25,0.75}) {
        var p=new double[3];p[u]=low[u]+a*(high[u]-low[u]);p[v]=low[v]+b*(high[v]-low[v]);
        p[axis]=(low[axis]+high[axis])/2-gap;
        bool negative=body.ContainsPoint(new Point3D(p[0]/1000,p[1]/1000,p[2]/1000)).Equals(outside);
        p[axis]+=2*gap;
        bool positive=body.ContainsPoint(new Point3D(p[0]/1000,p[1]/1000,p[2]/1000)).Equals(outside);
        if(positive==negative)return;
        int observed=positive?1:-1;
        if(side!=0&&side!=observed)return;
        side=observed;
      }
      face["planar_void_axis"]=axis;
      face["planar_void_side"]=side;
    }
    static void InspectVerticalBore(ModelBody body,ModelFace face,BaseCylinderSurface cylinder,Dictionary<string,object> info) {
      InspectAxisBore(body,face,cylinder,info,2);
    }
    static void InspectAxisBore(ModelBody body,ModelFace face,BaseCylinderSurface cylinder,Dictionary<string,object> info,int axis) {
      var wallBox=face.FindBoundBox();var bodyBox=body.FindBoundBox();var origin=cylinder.Axis.Origin;
      if(!wallBox.Valid||!bodyBox.Valid||cylinder.Radius<=0)return;
      var minimum=new[]{wallBox.Minimum.X,wallBox.Minimum.Y,wallBox.Minimum.Z};
      var maximum=new[]{wallBox.Maximum.X,wallBox.Maximum.Y,wallBox.Maximum.Z};
      var bodyMaximum=new[]{bodyBox.Maximum.X,bodyBox.Maximum.Y,bodyBox.Maximum.Z};
      double low=minimum[axis],high=maximum[axis],radius=cylinder.Radius;
      double epsilon=Math.Min(0.00005,Math.Min(radius,high-low)/20);
      if(epsilon<0.000001)return;
      int u=(axis+1)%3,v=(axis+2)%3;
      Func<double,double,double,Point3D> sample=(level,du,dv)=>{
        var point=new[]{origin.X,origin.Y,origin.Z};
        point[axis]=level;
        point[u]+=du;
        point[v]+=dv;
        return new Point3D(point[0],point[1],point[2]);
      };
      // The axis must be void and the full circumference must have material outside the bore.
      var outside=body.ContainsPoint(sample(bodyMaximum[axis]+0.01,0,0));
      if(!new[]{0.2,0.5,0.8}.All(fraction=>body.ContainsPoint(sample(low+(high-low)*fraction,0,0)).Equals(outside)))return;
      bool circularWall=false;
      foreach(double fraction in new[]{0.5,0.2,0.8}) {
        double level=low+(high-low)*fraction;
        circularWall=Enumerable.Range(0,8).All(i=>{
          double angle=i*Math.PI/4,x=Math.Cos(angle),y=Math.Sin(angle);
          return !body.ContainsPoint(sample(level,x*(radius+epsilon),y*(radius+epsilon))).Equals(outside)&&
             body.ContainsPoint(sample(level,x*(radius-epsilon),y*(radius-epsilon))).Equals(outside);
        });
        if(circularWall)break;
      }
      if(!circularWall)return;
      info["bore_axial_axis"]="XYZ"[axis].ToString();
      info["bore_axial_span_mm"]=new[]{low*1000,high*1000};
      info["bore_axis_void_below"]=body.ContainsPoint(sample(low-epsilon,0,0)).Equals(outside);
      info["bore_axis_void_above"]=body.ContainsPoint(sample(high+epsilon,0,0)).Equals(outside);
    }
    static void ReadAxialConeRings(ModelFace face,BaseConeSurface cone,Dictionary<string,object> info) {
      var origin=cone.Axis.Origin;
      if(!origin.Valid)return;
      var rings=new List<double[]>();
      foreach(ModelEdge edge in face.Edges) {
        var curve=edge.Curve as BaseCircleCurve;
        if(curve==null)continue;
        var center=curve.Center;
        if(!center.Valid||Math.Abs(center.X-origin.X)>1e-6||Math.Abs(center.Y-origin.Y)>1e-6)return;
        var ring=new[]{center.Z*1000,curve.Radius*1000};
        if(!rings.Any(previous=>PocketDepthSame(previous,ring)))rings.Add(ring);
      }
      if(rings.Count!=2)return;
      var ordered=rings.OrderBy(ring=>ring[0]).ToArray();
      double change=Math.Abs(ordered[1][1]-ordered[0][1]), span=ordered[1][0]-ordered[0][0];
      double angle=Math.Abs(cone.SemiAngle)*Math.PI/180;
      if(span<=.001||change<=.001||!PocketDepthNear(change,span*Math.Tan(angle)))return;
      info["cone_axial_center_mm"]=new[]{origin.X*1000,origin.Y*1000};
      info["cone_end_rings_mm"]=ordered;
    }

    static void InspectVerticalCountersink(ModelBody body,ModelFace face,BaseConeSurface cone,Dictionary<string,object> info) {
      // TFlexAPI3D.xml: BaseConeSurface.Axis and SemiAngle (degrees).
      var box=face.FindBoundBox();var bodyBox=body.FindBoundBox();var o=cone.Axis.Origin;
      if(!o.Valid||!box.Valid||!bodyBox.Valid)return;
      double rx=(box.Maximum.X-box.Minimum.X)/2,ry=(box.Maximum.Y-box.Minimum.Y)/2;
      double low=box.Minimum.Z,high=box.Maximum.Z,angle=Math.Abs(cone.SemiAngle);
      if(!(angle>0&&angle<89.9&&high>low&&rx>0&&Math.Abs(rx-ry)<0.000001)||
        Math.Abs((box.Minimum.X+box.Maximum.X)/2-o.X)>0.000001||
        Math.Abs((box.Minimum.Y+box.Maximum.Y)/2-o.Y)>0.000001)return;
      double narrow=rx-(high-low)*Math.Tan(angle*Math.PI/180);
      double epsilon=Math.Min(0.00005,narrow/20);
      if(epsilon<0.000001)return;
      var outside=body.ContainsPoint(new Point3D(o.X,o.Y,bodyBox.Maximum.Z+0.01));
      var orientations=new[]{false,true}.Where(wideAbove=>new[]{0.25,0.75}.All(fraction=>{
        double radius=narrow+(rx-narrow)*(wideAbove?fraction:1-fraction);
        double z=low+(high-low)*fraction;
        return Enumerable.Range(0,8).All(i=>{
          double direction=i*Math.PI/4,x=Math.Cos(direction),y=Math.Sin(direction);
          return !body.ContainsPoint(new Point3D(o.X+x*(radius+epsilon),o.Y+y*(radius+epsilon),z)).Equals(outside)&&
             body.ContainsPoint(new Point3D(o.X+x*(radius-epsilon),o.Y+y*(radius-epsilon),z)).Equals(outside);
        });
      })).ToArray();
      if(orientations.Length!=1)return;
      info["countersink_axis_origin_mm"]=new[]{o.X*1000,o.Y*1000,o.Z*1000};
      info["countersink_axial_span_mm"]=new[]{low*1000,high*1000};
      info["countersink_signed_diameters_mm"]=orientations[0]?new[]{narrow*2000,rx*2000}:new[]{rx*2000,narrow*2000};
      info["countersink_angle_deg"]=angle*2;
      info["countersink_axis_void_below"]=body.ContainsPoint(new Point3D(o.X,o.Y,low-epsilon)).Equals(outside);
      info["countersink_axis_void_above"]=body.ContainsPoint(new Point3D(o.X,o.Y,high+epsilon)).Equals(outside);
    }
    Dictionary<string,object> Edges(Dictionary<string,object> r,bool includeCurveEvidence=false) {
      var source=Resolve(r) as Operation;
      if(source==null)throw new ArgumentException("Operation required");
      var result=new List<object>();
      int bi=0;
      foreach(ModelBody body in source.Geometry.Solid) {
        int ei=0;
        foreach(ModelEdge edge in body.Edges) {
          var edgeRef=Ref(source,"edge");
          edgeRef["body_index"]=bi;
          edgeRef["edge_index"]=ei++;
          var box=edge.FindBoundBox();
          var info=D("ref",edgeRef,"min_mm",new[]{box.Minimum.X*1000,box.Minimum.Y*1000,box.Minimum.Z*1000},
            "max_mm",new[]{box.Maximum.X*1000,box.Maximum.Y*1000,box.Maximum.Z*1000});
          if(includeCurveEvidence) {
            if(result.Count>=128)throw new InvalidOperationException("EDGE_CURVE_EVIDENCE_LIMIT");
            AddEdgeCurveEvidence(info,edge);
          }
          result.Add(info);
        }
        bi++;
      }
      return D("status","succeeded","edges",result);
    }

    static void AddEdgeCurveEvidence(Dictionary<string,object> info,ModelEdge edge) {
      // TFlexAPI3D.xml: ModelEdge.Curve, ModelEdge.Interval, BaseCurve.Eval,
      // BaseCircleCurve.Radius and BaseCircleCurve.Center.
      var curve=edge.Curve;
      var interval=edge.Interval;
      const int segments=64;
      var samples=new double[segments+1][];
      info["curve_type"]=curve.GetType().Name;
      for(int i=0;i<=segments;i++) {
        var point=curve.Eval(interval.Start+(interval.End-interval.Start)*i/segments);
        if(!point.Valid)throw new InvalidOperationException("EDGE_CURVE_SAMPLE_INVALID");
        samples[i]=new[]{point.X*1000,point.Y*1000,point.Z*1000};
      }
      info["curve_samples_mm"]=samples;
      var circle=curve as BaseCircleCurve;
      if(circle!=null&&circle.Center.Valid) {
        var center=circle.Center;
        info["circle_center_mm"]=new[]{center.X*1000,center.Y*1000,center.Z*1000};
        info["circle_radius_mm"]=circle.Radius*1000;
      }
    }
    static CoordinateNode3D PointNode(Document d,double[] xyz) {var node=new CoordinateNode3D(d);node.X=xyz[0];node.Y=xyz[1];node.Z=xyz[2];return node;}
    void Record(Dictionary<string,object> row) {
      string line=json.Serialize(row)+Environment.NewLine;
      using(var file=new FileStream(JournalPath,FileMode.Append,FileAccess.Write,FileShare.Read)){var bytes=Encoding.UTF8.GetBytes(line);file.Write(bytes,0,bytes.Length);file.Flush(true);}
      journal[(string)row["operation_id"]]=json.Deserialize<Dictionary<string,object>>(line);
    }
    static readonly string[] MassPropertyOperations=SheetDevelopmentOperations.Concat(new[]{
      "create_helical_sweep","test_resize_through_bore","test_edit_threaded_bore_depth",
      "test_resize_pocket_depth","test_resize_tower_slot","test_move_plate_bore","test_edit_linear_bore_array",
      "test_edit_parametric_plate_width","resize_orthogonal_profile","resize_capsule_stock","resize_circular_bore_array",
      "test_regenerate_plate_for_bore_move","drill_side_blind_bore","scale_drawing_view",
      "adjust_drawing_outer_diameter","reflow_scaled_drawing","test_add_perpendicular_drawing_section"
    }).ToArray();

    static void ValidateMassPropertyRequirements(string operation,Dictionary<string,object> expected) {
      if(CadApiCompatibility.HasMassProperties)return;
      if((expected!=null&&(expected.ContainsKey("volume_mm3")||expected.ContainsKey("volume_delta_mm3")||expected.ContainsKey("area_mm2")))||
        MassPropertyOperations.Contains(operation))
        throw new NotSupportedException(CadApiCompatibility.MassPropertiesUnavailable);
    }

    Dictionary<string,object> Mutate(Dictionary<string,object> a) {
      string id=S(a,"operation_id"),hash=S(a,"request_hash"),operation=S(a,"id");Guid guid;
      var payload=D("id",operation,"args",Obj(a,"args"),"document_id",S(a,"document_id"),"expected_revision",S(a,"expected_revision"));
      string bridgeHash;
      using(var sha=SHA256.Create())bridgeHash=BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(json.Serialize(Sort(payload))))).Replace("-","");
      if(!Guid.TryParse(id,out guid)||guid.ToString()!=id.ToLowerInvariant()||id[14]!='4')throw new ArgumentException("UUID v4 required");
      Dictionary<string,object> previous;
      if(journal.TryGetValue(id,out previous)){if(S(previous,"bridge_hash")!=bridgeHash)throw new InvalidOperationException("IDEMPOTENCY_CONFLICT");return previous;}
      if(journal.Values.Any(r=>RollbackProof.BlocksMutation((string)r["status"])))throw new InvalidOperationException("OUTCOME_UNKNOWN: unresolved mutation blocks further changes");
      var args=Obj(a,"args")??new Dictionary<string,object>();
      ValidateMassPropertyRequirements(operation,Obj(args,"expected"));
      var preparedHelix=operation=="create_helical_sweep"?HelicalGeometry.PrepareArguments(args):null;
      Document d=operation=="create_document"||operation=="open_document"?null:Require();
      if(d!=null&&(S(a,"document_id")!=Register(d)||N(a,"expected_revision",-1)!=revisions[d]))throw new InvalidOperationException("REVISION_MISMATCH");
      // Parametric sketches are preconditioned on an empty, isolated, owned document.
      // Reject that before opening a transaction: a deterministic guard must publish
      // PREFLIGHT_REJECTED (terminal failed), never an outcome_unknown that latches the journal.
      PrevalidateParametricSketch(operation,d);
      long preflightRevision=d==null?0:revisions[d];
      var row=D("operation_id",id,"request_hash",hash,"bridge_hash",bridgeHash,"id",operation,"status","running","instance_id",Instance,"time",DateTime.UtcNow.ToString("o"),"document_before",d==null?null:DocInfo(d),"args",args);
      ModelObject targetBefore=null,toolBefore=null;
      var targetReference=Obj(args,"target_ref")??Obj(args,"profile_ref")??Obj(args,"path_ref")??Obj(args,"lcs_ref");var toolReference=Obj(args,"tool_ref");
      object targetMeasurement=null,toolMeasurement=null;string expectedResult=null;var initialInputs=new List<object>();
      var scoped=D("target",D("before",null),"tool",D("before",null));
      row["measurements"]=scoped;
      Record(row);bool started=false,committed=false,regenerateEntered=false,regenerateReturned=false;
      bool closeEntered=false,closeConfirmed=false;
      bool requires2DEvidence=true,endChangesUnconfirmed=false,saveCopyEntered=false,saveCopyVerified=false,stepExchangeEntered=false,stepExchangeReturned=false;
      RollbackProof.Snapshot rollbackBefore=null;RollbackProof.Ownership transaction=null;var rollbackBindings=new List<RollbackBinding>();
      BooleanOperation testBore=null;
      Cylinder testBoreTool=null; Operation testBoreStock=null;
      bool testPlateBore=false;
      double newTestBoreDiameter=0;
      Dictionary<string,object> testBoreEvidence=null;
      Func<ModelObject,Dictionary<string,object>> measureConsumedStock=null,measureConsumedCutter=null;
      Projection endLinearView=null,sectionLinearView=null;
      ProjectionOutline endLinearOutline=null,sectionLinearOutline=null;
      TFlex.Model.Model2D.LinearDimension endLinearDimension=null;
      Dictionary<string,object> endLinearSettings=null,endLinearEvidence=null;
      Dictionary<string,object> endLeaderSettings=null;
      Projection endLeaderView=null;
      ProjectionOutline endLeaderOutline=null;
      TFlex.Model.Model2D.LeaderNote endLeaderNote=null;
      Projection sectionPairView=null;
      ProjectionOutline firstSectionOutline=null,secondSectionOutline=null;
      Dictionary<string,object> sectionPairSettings=null;
      var contourExtent=Obj(args,"contour_extent");
      double[] angularTextAnchorPosition=null;
      TFlex.Model.Model2D.FreeNode angularTextAnchor=null;
      string drawingSheetFormat=null,drawingFramePath=null;
      Page subsequentFirstPage=null,subsequentCreatedPage=null;
      RectangleSheet rectangleSheet=null;
      TFlex.Model.Model2D.Fragment subsequentCreatedFrame=null;
      string subsequentName=null,subsequentFormat=null,subsequentPath=null,firstFrameBefore=null;
      int subsequentPageCount=0,subsequentFragmentCount=0;
      Page roughnessPage=null; TFlex.Model.Model2D.RoughnessSymbol roughnessCreated=null;
      string roughnessRa=null,roughnessSource=null; double roughnessX=0,roughnessY=0;
      try {
      if(operation=="create_parametric_rectangle_sheet") {
        string rectangleOwner;
        if(!ownedDocuments.TryGetValue(d,out rectangleOwner)||rectangleOwner!=owner||
           !Object.ReferenceEquals(TFlex.Application.ActiveDocument,d))
          throw new InvalidOperationException("RECTANGLE_SHEET_REQUIRES_ACTIVE_OWNED_DOCUMENT");
        ValidateRectangleSheet(d,args);
      }
      if(operation=="add_subsequent_drawing_sheet") {
        string creator;
        if(!args.ContainsKey("test_mode")||!(args["test_mode"] is bool)||(bool)args["test_mode"]!=true||!ownedDocuments.TryGetValue(d,out creator)||creator!=owner||!Object.ReferenceEquals(TFlex.Application.ActiveDocument,d)||TFlex.Application.Documents.Cast<Document>().Count()!=1)
          throw new InvalidOperationException("SUBSEQUENT_SHEET_REQUIRES_ISOLATED_ACTIVE_OWNED_DOCUMENT");
        if(args.Keys.Any(k=>!new[]{"test_mode","first_page_name","page_name","sheet_format","frame_template_path"}.Contains(k)))throw new ArgumentException("SUBSEQUENT_SHEET_ARGUMENT_UNSUPPORTED");
        foreach(string key in new[]{"first_page_name","page_name","sheet_format","frame_template_path"})if(!args.ContainsKey(key)||!(args[key] is string)||String.IsNullOrWhiteSpace((string)args[key]))throw new ArgumentException("SUBSEQUENT_SHEET_TYPED_ARGUMENTS_REQUIRED");
        row["subsequent_sheet_stage"]="validate_frame_template";
        subsequentName=S(args,"page_name");subsequentFormat=S(args,"sheet_format");
        if(subsequentFormat!="A4"&&subsequentFormat!="A3")throw new ArgumentException("DRAWING_FORMAT_UNSUPPORTED");
        subsequentPath=DrawingFrameTemplate.ValidateSubsequent(S(args,"frame_template_path"));
        row["subsequent_sheet_stage"]="enumerate_pages";
        // TFlexAPI.xml: Document.GetPages and Document.GetFragments native containers.
        // Use their enumerators and avoid ICollection.CopyTo on native containers.
        var allPages=d.GetPages().Where(p=>p!=null).ToArray();var firstPages=allPages.Where(p=>p.Name==S(args,"first_page_name")).ToArray();
        if(firstPages.Length!=1)throw new InvalidOperationException("FIRST_DRAWING_PAGE_NOT_UNIQUE");
        if(allPages.Any(p=>p.Name==subsequentName))throw new InvalidOperationException("DRAWING_SHEET_ALREADY_EXISTS");
        subsequentFirstPage=firstPages[0];
        row["subsequent_sheet_stage"]="enumerate_frames";
        var frames=d.GetFragments().OfType<TFlex.Model.Model2D.Fragment>().ToArray();
        var firstFrames=frames.Where(f=>f.Page!=null&&f.Page.ObjectId.Equals(subsequentFirstPage.ObjectId)).ToArray();
        if(firstFrames.Length!=1||!DrawingFrameTemplate.IsStockFirstSheet(PhysicalFramePath(firstFrames[0])))throw new InvalidOperationException("FIRST_DRAWING_FRAME_NOT_UNIQUE");
        subsequentPageCount=allPages.Length;subsequentFragmentCount=frames.Length;
        row["subsequent_sheet_stage"]="snapshot_first_frame";
        firstFrameBefore=json.Serialize(FrameVerificationSnapshot(subsequentFirstPage,firstFrames[0]));
        row["subsequent_sheet_preflight"]=D("first_frame",firstFrameBefore,"page_count",subsequentPageCount,"fragment_count",subsequentFragmentCount);
      }
      if(operation=="add_roughness_absolute") {
        string creator;
        if(!args.ContainsKey("test_mode")||!(args["test_mode"] is bool)||(bool)args["test_mode"]!=true||!ownedDocuments.TryGetValue(d,out creator)||creator!=owner||!Object.ReferenceEquals(TFlex.Application.ActiveDocument,d)||TFlex.Application.Documents.Cast<Document>().Count()!=1)throw new InvalidOperationException("ROUGHNESS_REQUIRES_ISOLATED_ACTIVE_OWNED_DOCUMENT");
        object pageArg,sourceArg,xArg,yArg;
        if(!args.TryGetValue("page_name",out pageArg)||!(pageArg is string)||!args.TryGetValue("source",out sourceArg)||!(sourceArg is string)||!args.TryGetValue("x_mm",out xArg)||!args.TryGetValue("y_mm",out yArg)||!IsJsonNumber(xArg)||!IsJsonNumber(yArg))throw new ArgumentException("ROUGHNESS_TYPED_ARGUMENTS_REQUIRED");
        string pageName=(string)pageArg; roughnessSource=(string)sourceArg;
        if(String.IsNullOrWhiteSpace(pageName)||String.IsNullOrWhiteSpace(roughnessSource))throw new ArgumentException("page_name and approved source identifier required");
        var pages=d.GetPages().Where(page=>page.Name==pageName).ToArray();
        if(pages.Length!=1)throw new InvalidOperationException(pages.Length==0?"DRAWING_PAGE_NOT_FOUND":"DRAWING_PAGE_AMBIGUOUS");
        roughnessPage=pages[0]; roughnessX=N(args,"x_mm",double.NaN); roughnessY=N(args,"y_mm",double.NaN);
        if(Double.IsNaN(roughnessX)||Double.IsInfinity(roughnessX)||Double.IsNaN(roughnessY)||Double.IsInfinity(roughnessY)||roughnessX<roughnessPage.Left.Value||roughnessX>roughnessPage.Right.Value||roughnessY<roughnessPage.Bottom.Value||roughnessY>roughnessPage.Top.Value)throw new ArgumentException("ROUGHNESS_POSITION_OUTSIDE_PAGE");
        object rawRa;
        if(!args.TryGetValue("ra",out rawRa)||!(rawRa is string)||!System.Text.RegularExpressions.Regex.IsMatch((string)rawRa,@"^[0-9]+([.,][0-9]+)?$"))throw new ArgumentException("RA_DECIMAL_STRING_REQUIRED");
        roughnessRa=((string)rawRa).Replace(',','.'); decimal parsedRa;
        if(!Decimal.TryParse(roughnessRa,NumberStyles.AllowDecimalPoint,CultureInfo.InvariantCulture,out parsedRa)||parsedRa<=0)throw new ArgumentException("RA_POSITIVE_DECIMAL_REQUIRED");
      }
      if(operation=="create_flange_drawing"&&args.ContainsKey("end_view")) {
        var side=S(args,"end_view");
        if(side!="bottom"&&(side!="top"||S(args,"section_kind")!="simple"))
          throw new ArgumentException("TOP_END_VIEW_REQUIRES_SIMPLE_SECTION");
      }
      var additionalSection=Obj(args,"additional_section");
      var junctionSection=Obj(args,"junction_section");
      if(operation=="create_flange_drawing"&&junctionSection!=null&&
        (additionalSection==null||N(additionalSection,"angle_deg")!=0||
         S(additionalSection,"name")=="channel-junction"||S(additionalSection,"label")=="В"))
        throw new ArgumentException("JUNCTION_SECTION_ARGUMENTS");
      if(operation=="create_flange_drawing"&&additionalSection!=null) {
        double angle=N(additionalSection,"angle_deg",double.NaN);
        if(S(args,"section_kind")!="simple"||!(angle>=0&&angle<360)||Math.Abs(angle%180-90)<0.001||
           !System.Text.RegularExpressions.Regex.IsMatch(S(additionalSection,"name")??"",@"^[A-Za-z][A-Za-z0-9_-]{0,31}$")||
           !System.Text.RegularExpressions.Regex.IsMatch(S(additionalSection,"label")??"",@"^[Б-ЯB-Z]$")||
           new[]{"base-view","section-primary"}.Contains(S(additionalSection,"name"))||
           !additionalSection.ContainsKey("position_mm"))
          throw new ArgumentException("ADDITIONAL_SECTION_ARGUMENTS");
        DrawingPosition(additionalSection,"position_mm",0,0);
      }
      if(args.ContainsKey("view")) FindDrawingView(d,args,operation.StartsWith("add_section_",StringComparison.Ordinal));
      if(operation=="add_end_diameter_dimension")
        FindUnannotatedEndCircle(d,FindDrawingView(d,args,false),Obj(args,"end_diameter"));
      if(operation=="create_shaft_drawing"||operation=="create_flange_drawing") {
        var frameFields=Obj(args,"frame_fields");
        if(frameFields!=null&&frameFields.ContainsKey("suppress_auto_mass")&&Convert.ToBoolean(frameFields["suppress_auto_mass"],CultureInfo.InvariantCulture)&&
          !DrawingFrameTemplate.IsStockFirstSheet(S(args,"frame_template_path")))
          throw new ArgumentException("FRAME_MASS_POLICY_UNSUPPORTED");
        bool isShaft=operation=="create_shaft_drawing";
        drawingSheetFormat=S(args,"sheet_format")??"A3";
        if(drawingSheetFormat!="A3"&&drawingSheetFormat!="A4")throw new ArgumentException("DRAWING_FORMAT_UNSUPPORTED");
        CheckFrameLabels(args,drawingSheetFormat);
        string pageName=isShaft?ShaftSheetName:FlangeSheetName;
        // Invalid paths and existing sheets can be rejected without starting a 2D change block.
        drawingFramePath=DrawingFrameTemplate.ValidateCreation(S(args,"frame_template_path"),
          d.GetPages().Any(page=>page.Name==pageName));
      }
      if(operation=="create_flange_drawing"||operation=="add_end_leader") {
        var leaderSettings=Obj(args,"end_leader");
        if(leaderSettings!=null&&leaderSettings.ContainsKey("arrow_own_size"))Positive(leaderSettings,"arrow_own_size");
        object arrowType;
        if(leaderSettings!=null&&leaderSettings.TryGetValue("arrow_type",out arrowType)) {
          if(!Object.Equals(arrowType,-1)&&!Object.Equals(arrowType,0)&&!Object.Equals(arrowType,3))
            throw new ArgumentException("LEADER_ARROW_TYPE_UNSUPPORTED: expected a research value -1, 0 or 3");
          string creator;
          if(!ownedDocuments.TryGetValue(d,out creator)||creator!=owner||
             !Object.ReferenceEquals(TFlex.Application.ActiveDocument,d)||TFlex.Application.Documents.Cast<Document>().Count()!=1)
            throw new InvalidOperationException("LEADER_ARROW_TYPE_REQUIRES_ISOLATED_OWNED_DOCUMENT");
        }
      }
      if(operation=="test_resize_through_bore") {
        string creator;
        if(!ownedDocuments.TryGetValue(d,out creator)||creator!=owner)throw new InvalidOperationException("TEST_DOCUMENT_NOT_OWNED");
        if(Obj(args,"target_ref")==null||toolReference==null||S(targetReference,"kind")!="operation"||S(toolReference,"kind")!="operation")
          throw new ArgumentException("The test bushing Boolean and cutter require operation references");
      }
      if(operation=="add_section_angular_dimension") {
        var settings=Obj(args,"section_angular");
        if(settings!=null&&settings.ContainsKey("text_anchor_projection_mm")) {
          if(settings.ContainsKey("text_offset"))throw new ArgumentException("Choose text_anchor_projection_mm or text_offset");
          angularTextAnchorPosition=AngularTextAnchorPosition(settings);
          string creator;
          if(!ownedDocuments.TryGetValue(d,out creator)||creator!=owner||
             !Object.ReferenceEquals(TFlex.Application.ActiveDocument,d)||TFlex.Application.Documents.Cast<Document>().Count()!=1)
            throw new InvalidOperationException("ANGLE_TEXT_ANCHOR_REQUIRES_ISOLATED_OWNED_DOCUMENT");
          var section=FindDrawingView(d,args,true);
          if(section.SourcePage==null||section.Scale.Value!=1||section.SourcePage.Scale.Value!=1)
            throw new InvalidOperationException("ANGLE_TEXT_ANCHOR_REQUIRES_UNIT_SCALE");
        }
      }
      // This cache exists only for this preflight, and is cleared before any mutation.
      var threadedBore=operation=="test_edit_threaded_bore_depth"?PrepareThreadedBore(d,args,row):null;
      bool movePlateBore=operation=="test_move_plate_bore";
      PocketDepthEdit pocketDepth=null;
      var inputCache=new Dictionary<string,Dictionary<string,object>>();
      Func<Dictionary<string,object>,string,Dictionary<string,object>> measureInput=(reference,scope)=>
        GeometrySafety.CachedInputMeasurement(inputCache,reference,scope,r=>threadedBore==null?MeasureSelected(d,Resolve(r),r,"input"):ThreadedBoreInput(threadedBore,Resolve(r)));
      if(d!=null&&targetReference!=null)targetBefore=Resolve(targetReference);
      if(d!=null&&toolReference!=null)toolBefore=Resolve(toolReference);
      if(operation=="add_end_leader") {
        endLeaderSettings=Obj(args,"end_leader");
        if(endLeaderSettings==null||String.IsNullOrWhiteSpace(S(endLeaderSettings,"text")))
          throw new ArgumentException("end_leader with a non-empty text is required");
        endLeaderView=FindDrawingView(d,args,false);
        endLeaderOutline=FindEndLeaderCircle(endLeaderView,endLeaderSettings,row);
        if(d.GetLeaderNotes().OfType<TFlex.Model.Model2D.LeaderNote>().Any(note=>note.TextOnLeader==S(endLeaderSettings,"text")&&note.DependsOn(endLeaderOutline)))
          throw new InvalidOperationException("DRAWING_LEADER_ALREADY_REFERENCES_CIRCLE");
      }
      if(operation=="test_resize_tower_slot") {
        RequireTowerSlotEditSource(d,args);
        MaterializeTowerSlotOperands(d,targetBefore,toolBefore,row);
      }
      var linearBoreArray=operation=="test_edit_linear_bore_array"?PrepareLinearBoreArrayEdit(d,args,row):null;
      expectedResult=ExpectedResultKind(operation,targetBefore);
      row["expected_result_kind"]=expectedResult;
      targetMeasurement=targetBefore==null?null:measureInput(targetReference,"target");
      toolMeasurement=toolBefore==null?null:measureInput(toolReference,"tool");
      if(movePlateBore && Object.Equals(args.ContainsKey("require_stock_datums")?args["require_stock_datums"]:null,true) &&
          toolMeasurement!=null && S((Dictionary<string,object>)toolMeasurement,"result_kind")=="empty" &&
          !GeometrySafety.HasDiagnostics((Dictionary<string,object>)toolMeasurement)) {
        pocketDepth=PreparePlateCutEdit(d,args,row,true,true);
        inputCache[GeometrySafety.ReferenceKey(toolReference)]=MeasureConsumedPlateInput(pocketDepth,pocketDepth.SelectedTool);
        toolMeasurement=measureInput(toolReference,"tool");
      }
      if(targetMeasurement!=null)initialInputs.Add(targetMeasurement);if(toolMeasurement!=null)initialInputs.Add(toolMeasurement);
      scoped["target"]=D("before",targetMeasurement);scoped["tool"]=D("before",toolMeasurement);
      if(operation=="test_resize_through_bore") {
        testBore=targetBefore as BooleanOperation;
        testBoreTool=toolBefore as Cylinder;
        testPlateBore=S(args,"stock_shape","bushing")=="plate";
        if(!testPlateBore&&S(args,"stock_shape","bushing")!="bushing")throw new ArgumentException("Unsupported test stock shape");
        testBoreStock=testPlateBore?RequireTestPlateStock(d,testBore,testBoreTool):(Operation)RequireTestBushingStock(d,testBore,testBoreTool);
        double oldDiameter=testBoreTool.Diameter.Value;
        newTestBoreDiameter=Positive(args,"diameter_mm");
        if(!(oldDiameter>0&&oldDiameter<40&&newTestBoreDiameter>0&&newTestBoreDiameter<40)||
          Math.Abs(newTestBoreDiameter-oldDiameter)<=TestBushingTolerance)
          throw new ArgumentException("The test bore diameter must be below 40 mm and differ from the current diameter by more than 0.001 mm");
        var stockEvidence=MeasureTestBoreOperand(d,testBore,testBoreStock,true,testPlateBore,40,20);
        var cutterEvidence=MeasureTestBoreOperand(d,testBore,testBoreTool,false,false,oldDiameter,22);
        testBoreEvidence=D("diameter_before_mm",oldDiameter,"diameter_requested_mm",newTestBoreDiameter,
          "stock_shape",testPlateBore?"plate":"bushing","stock",stockEvidence,"cutter_before",cutterEvidence,
          "before",testPlateBore?MeasureTestPlateSolid(d,testBore,oldDiameter):MeasureTestBushingSolid(d,testBore,40,20,oldDiameter));
        row["test_bore_evidence"]=testBoreEvidence;
        if(S(stockEvidence,"result_kind")=="consumed_primitive_parameters")
          measureConsumedStock=selected=>ReadTestBoreOperandParameters(testBore,(Operation)selected,true,testPlateBore,40,20);
        if(S(cutterEvidence,"result_kind")=="consumed_primitive_parameters") {
          measureConsumedCutter=selected=>ReadTestBoreOperandParameters(testBore,(Operation)selected,false,false,oldDiameter,22);
          // Reuse the checked native parameters for generic preflight only for the exact cutter reference.
          initialInputs.Remove(toolMeasurement);
          inputCache[GeometrySafety.ReferenceKey(toolReference)]=cutterEvidence;
          toolMeasurement=measureInput(toolReference,"tool");
          initialInputs.Add(toolMeasurement);
          scoped["tool"]=D("before",toolMeasurement);
        }
      }
      if(operation=="boolean"&&args.ContainsKey("tool_refs")) {
        var measuredTools=new List<object>();foreach(Dictionary<string,object> reference in (IEnumerable)args["tool_refs"])measuredTools.Add(measureInput(reference,"tool"));initialInputs.AddRange(measuredTools);
        scoped["tools"]=D("before",measuredTools.ToArray());
      }
      row["measurements"]=scoped;row["before_selected"]=D("target",targetMeasurement,"tool",toolMeasurement);
      // Explicit recovery bypass; save of an invalid diagnostic document also remains allowed.
      row["source_preflight"]=operation=="regenerate_document"?"bypassed_explicit_recovery":operation=="save_document"?"bypassed_diagnostic_save":"measured_inputs";
      if(d!=null&&operation!="regenerate_document"&&operation!="save_document") {
        if(initialInputs.Any(m=>GeometrySafety.InvalidInput(m as Dictionary<string,object>))){row["error_code"]="SOURCE_GEOMETRY_INVALID";throw new InvalidOperationException("SOURCE_GEOMETRY_INVALID");}
        var inputs=new List<object>();row["input_measurements"]=inputs;
        foreach(var reference in GeometrySafety.InputReferences(args)) {
          var measured=measureInput(reference,"input");inputs.Add(measured);
          if(GeometrySafety.InvalidInput(measured)){row["error_code"]="SOURCE_GEOMETRY_INVALID";throw new InvalidOperationException("SOURCE_GEOMETRY_INVALID");}
          // A topological reference can look valid while its owning solid has missing geometry.
          if(S(reference,"kind")=="face"||S(reference,"kind")=="edge") {
            var ownerRef=GeometrySafety.OwnerReference(reference);
            var ownerMeasurement=measureInput(ownerRef,"input_owner");inputs.Add(ownerMeasurement);
            if(GeometrySafety.InvalidInput(ownerMeasurement)){row["error_code"]="SOURCE_GEOMETRY_INVALID";throw new InvalidOperationException("SOURCE_GEOMETRY_INVALID");}
          }
        }
      }
      if(operation=="add_section_linear_dimension") {
        sectionLinearView=FindDrawingView(d,args,true);
        sectionLinearOutline=FindSectionLine(sectionLinearView,Obj(args,"section_linear"));
        if(d.GetDimensions().Any(dim=>dim.DependsOn(sectionLinearOutline)))
          throw new InvalidOperationException("DRAWING_DIMENSION_ALREADY_REFERENCES_LINE");
      }
      if(operation=="add_section_between_dimension"&&contourExtent!=null) {
        sectionPairView=FindDrawingView(d,args,false);
        firstSectionOutline=ExtentOutline(sectionPairView,Obj(contourExtent,"first"));
        secondSectionOutline=ExtentOutline(sectionPairView,Obj(contourExtent,"second"));
        if(S(contourExtent,"prefix")=="diameter"&&(!firstSectionOutline.ObjectId.Equals(secondSectionOutline.ObjectId)||
            S(Obj(contourExtent,"first"),"kind")!="arc"||S(Obj(contourExtent,"second"),"kind")!="arc"||
            S(Obj(contourExtent,"first"),"side")==S(Obj(contourExtent,"second"),"side")))
          throw new InvalidOperationException("DIAMETER_REQUIRES_OPPOSED_ARC_EXTREMA");
        var firstPoint=ExtentPoint(firstSectionOutline,Obj(contourExtent,"first"),S(contourExtent,"axis"));
        var b=ExtentPoint(secondSectionOutline,Obj(contourExtent,"second"),S(contourExtent,"axis"));
        int axis=S(contourExtent,"axis")=="x"?0:1;
        if(Math.Abs((b[axis]-firstPoint[axis])/sectionPairView.Scale.Value-Positive(contourExtent,"expected_mm"))>=0.001)
          throw new InvalidOperationException("DRAWING_EXTENT_MISMATCH");
      }
      if((operation=="add_section_between_dimension"&&contourExtent==null)||operation=="add_section_angular_dimension") {
        bool angular=operation=="add_section_angular_dimension";
        sectionPairSettings=Obj(args,angular?"section_angular":"section_between");
        if(sectionPairSettings==null)throw new ArgumentException("Two section line selectors are required");
        sectionPairView=FindDrawingView(d,args,true);
        firstSectionOutline=FindSectionLine(sectionPairView,Obj(sectionPairSettings,"first"));
        secondSectionOutline=FindSectionLine(sectionPairView,Obj(sectionPairSettings,"second"));
        if(firstSectionOutline.ID==secondSectionOutline.ID)throw new ArgumentException("Distinct lines required");
        if(angular&&Object.Equals(sectionPairSettings.ContainsKey("verified_outline_corner")?sectionPairSettings["verified_outline_corner"]:null,true))
          VerifyOutlineAngleInput(args,sectionPairView,sectionPairSettings,firstSectionOutline,secondSectionOutline);
        if(d.GetDimensions().Any(dim=>(!angular||dim is TFlex.Model.Model2D.AngularDimension)&&
          dim.DependsOn(firstSectionOutline)&&dim.DependsOn(secondSectionOutline)))
          throw new InvalidOperationException(angular?"DRAWING_ANGLE_ALREADY_REFERENCES_LINES":"DRAWING_DIMENSION_ALREADY_REFERENCES_LINES");
      }
      if(operation=="add_end_linear_dimension") {
        endLinearSettings=Obj(args,"end_linear");
        if(endLinearSettings==null)throw new ArgumentException("end_linear is required");
        double x=N(endLinearSettings,"mid_x_mm",double.NaN),y=N(endLinearSettings,"mid_y_mm",double.NaN);
        double length=Positive(endLinearSettings,"length_mm"),offset=N(endLinearSettings,"offset_mm");
        endLinearView=FindDrawingView(d,args,false);
        endLinearOutline=FindSectionLine(endLinearView,endLinearSettings,"END_LINEAR_OUTLINE_NOT_UNIQUE");
        if(d.GetDimensions().Any(dim=>dim.DependsOn(endLinearOutline)))
          throw new InvalidOperationException("DRAWING_DIMENSION_ALREADY_REFERENCES_LINE");
        var line=(TFlex.Model.Model2D.LineGeometry)endLinearOutline.Geometry;
        endLinearEvidence=D("verified",false,"view_role","end_view","view_id",endLinearView.ObjectId.ToString(),
          "view_scale",endLinearView.Scale.Value,"requested_midpoint_mm",new[]{x,y},"expected_mm",length,"offset_mm",offset,
          "outline_endpoints_in_projection_mm",new[]{new[]{line.X1,line.Y1},new[]{line.X2,line.Y2}});
        row["drawing_evidence"]=D("end_linear",endLinearEvidence);
      }
      var adjustment=operation=="adjust_drawing_linear_offset"?DrawingLinearAdjustmentTarget(d,args):null;
      var linkedRefresh=operation=="regenerate_linked_drawing"?PrepareLinkedProjectionRefresh(d,row):null;
      var viewMove=operation=="move_drawing_view"?PrepareDrawingViewMove(d,args,row):null;
      var viewScale=operation=="scale_drawing_view"?PrepareDrawingViewScale(d,args,row):null;
      var perpendicularSection=operation=="test_add_perpendicular_drawing_section"?PreparePerpendicularDrawingSection(d,args,row):null;
      var diameterPlacement=operation=="adjust_drawing_outer_diameter"?PrepareDrawingDiameterPlacement(d,args,row):null;
      var scaledReflow=operation=="reflow_scaled_drawing"?PrepareScaledDrawingReflow(d,args,row):null;
      if(pocketDepth==null && (operation=="test_resize_pocket_depth"||movePlateBore))
        pocketDepth=PreparePlateCutEdit(d,args,row,movePlateBore);

      var towerSlot=operation=="test_resize_tower_slot"?PrepareTowerSlotEdit(d,args,row):null;
      var parametricPlate=operation=="test_edit_parametric_plate_width"?PrepareParametricPlateEdit(d,args):null;
      var parametricBlock=operation=="create_parametric_block"?PrepareParametricBlockCreation(d,args,row):
        operation=="resize_parametric_block"?PrepareParametricBlockResize(d,args,row):null;
      OrthogonalBoreSheet orthogonalBoreSheet=null;
      if(operation=="hole"&&args.ContainsKey("center_xy_mm")) {
        ThickenExtrusion baseStock;
        CheckOrthogonalBoreCenter(d,args,out baseStock);
        orthogonalBoreSheet=ReadOrthogonalBoreSheet(d,args);
      }
      var orthogonalEdit=operation=="resize_orthogonal_profile"?PrepareOrthogonalProfileEdit(d,args,row):null;
      var capsuleEdit=operation=="resize_capsule_stock"?PrepareCapsuleStockEdit(d,args,row):null;
      var axialSection=operation=="resize_axial_section"?PrepareAxialSectionChange(d,args,row):null;
      var circularBore=operation=="resize_circular_bore_array"?PrepareCircularBoreEdit(d,args,row):null;
      var sideBore=operation=="drill_side_blind_bore"?PrepareSideBlindBore(d,args,row):null;
      ModelFace nativeThreadFace=null;
      Dictionary<string,object> nativeThreadLimits=null;
      if(operation=="test_add_native_metric_thread") {
        string creator;
        if(!ownedDocuments.TryGetValue(d,out creator)||creator!=owner||!Object.ReferenceEquals(TFlex.Application.ActiveDocument,d)||
          TFlex.Application.Documents.Cast<Document>().Count()!=1)
          throw new InvalidOperationException("NATIVE_THREAD_REQUIRES_ISOLATED_OWNED_DOCUMENT");
        var source=SolidSourceForFamily4(args);
        nativeThreadFace=ResolveFaceForFamily4(Obj(args,"face_ref"),source);
        var cylinder=nativeThreadFace.Surface as BaseCylinderSurface;
        var boreEvidence=D();
        var body=source.Geometry.Solid.Cast<ModelBody>().Single();
        if(cylinder!=null&&cylinder.Axis.Origin.Valid&&cylinder.Axis.Direction.Valid&&Math.Abs(cylinder.Axis.Direction.Z)>0.999999)
          InspectVerticalBore(body,nativeThreadFace,cylinder,boreEvidence);
        if(!boreEvidence.ContainsKey("bore_axial_span_mm"))throw new InvalidOperationException("NATIVE_THREAD_REQUIRES_VERIFIED_BORE");
        if(args.ContainsKey("length_mm")) {
          if(!NativeThreadParentLayoutVerified)throw new InvalidOperationException("NATIVE_THREAD_LENGTH_REQUIRES_CAD_17_1_33");
          if(!IsJsonNumber(args["length_mm"]))throw new ArgumentException("length_mm must be a number");
          double length=Positive(args,"length_mm");
          var span=(double[])boreEvidence["bore_axial_span_mm"];
          // Require the open end to lie on the actual top of the stock. An open
          // transition into a larger bore above the cylinder is not this fixture.
          if(!Object.Equals(boreEvidence["bore_axis_void_above"],true)||
            !Object.Equals(boreEvidence["bore_axis_void_below"],false)||
            Math.Abs(body.FindBoundBox().Maximum.Z*1000-span[1])>=0.001)
            throw new InvalidOperationException("NATIVE_THREAD_LENGTH_REQUIRES_TOP_ENTRY_BLIND_BORE");
          if(length>=span[1]-span[0]-1e-9)
            throw new ArgumentException("NATIVE_THREAD_LENGTH_MUST_BE_SHORTER_THAN_BORE");
          var origin=cylinder.Axis.Origin;
          nativeThreadLimits=D("requested_length_mm",length,"bore_axial_span_mm",span,"bore_diameter_mm",cylinder.Radius*2000,
            "requested_start_mm",new[]{origin.X*1000,origin.Y*1000,span[1]},
            "requested_end_mm",new[]{origin.X*1000,origin.Y*1000,span[1]-length});
          row["native_thread_limit_evidence"]=nativeThreadLimits;
        }
      }
      bool isPitchStep=operation=="add_pitch_step_dimension";
      var pitchSettings=isPitchStep?Obj(args,"pitch_step"):operation=="add_pitch_circle_dimension"?Obj(args,"pitch_circle"):null;
      var pitchView=pitchSettings!=null?FindDrawingView(d,args,false):null;
      var pitchOutlines=pitchView!=null?PitchCircleOutlines(pitchView,pitchSettings):null;
      if(isPitchStep)VerifyPitchStep(pitchView,pitchSettings,pitchOutlines);
      TFlex.Model.Model2D.Dimension pitchDimension=null;
      TFlex.Model.Model2D.ConstructionOutline pitchCenterline=null;
      var sheetDevelopment=IsSheetDevelopment(operation)?PrepareSheetDevelopment(d,operation,args,
        S(args,"name")??("MCP_"+operation+"_"+S(row,"operation_id").Substring(0,8)),row):null;
      Record(row); // Persist selected-input facts before any native mutation.
      inputCache.Clear();measureInput=null; // Never retain/reuse input facts across a mutation or dispatcher turn.
        ModelObject created=null;Operation generatedTool=null;object before=null;
        if(operation=="create_document") {
          string prototypeKind=S(args,"prototype","stock_3d_part");
          row["prototype_kind"]=prototypeKind;
          // TFlexAPI.xml: Application.NewDocument(Boolean,Boolean) and Application.NewDocument(String,Boolean).
          if(prototypeKind=="empty_2d"){
            d=TFlex.Application.NewDocument(false,true);
          } else {
            if(prototypeKind!="stock_3d_part")throw new ArgumentException("UNKNOWN_DOCUMENT_PROTOTYPE");
            string program=Path.GetDirectoryName(Process.GetCurrentProcess().MainModule.FileName);
            string prototype=Path.Combine(program,"Прототипы","3D Деталь.grb");
            if(!File.Exists(prototype))throw new FileNotFoundException("STOCK_3D_PART_PROTOTYPE_MISSING",prototype);
            row["prototype_file"]=prototype;
            d=TFlex.Application.NewDocument(prototype,true);
          }
          if(d==null)throw new InvalidOperationException("NEW_DOCUMENT_FAILED");
          Register(d);ownedDocuments[d]=owner;pinned=d;committed=true;
        }
        else if(operation=="open_document"){d=OpenWithOwnership(S(args,"path"),args.ContainsKey("keep_file_links")&&Equals(args["keep_file_links"],true));pinned=d;committed=true;}
        else if(operation=="close_test_document"||operation=="close_step_analysis") {
          var analysis=operation=="close_step_analysis"?Obj(args,"source_document"):null;
          var closing=d;
          if(analysis!=null) {
            closing=TFlex.Application.Documents.Cast<Document>().SingleOrDefault(document=>
              !document.IsDisposed&&documents.ContainsKey(document)&&documents[document]==S(analysis,"document_id"));
            if(closing==null||Object.ReferenceEquals(closing,d)||revisions[closing]!=N(analysis,"revision",-1))
              throw new InvalidOperationException("STEP_ANALYSIS_DOCUMENT_CHANGED");
          }
          if(operation=="close_step_analysis"){
            var ops=Document3D.GetOperations(closing).Where(item=>item!=null).ToArray();
            if(ops.Length!=1||!(ops[0] is ImportedOperation)||Document3D.GetProfiles(closing).Any()||
               Document3D.GetProjections(closing).Any())
              throw new InvalidOperationException("CLOSE_STEP_ANALYSIS_REQUIRES_UNMODIFIED_IMPORT");
          }
          string creator;if(!ownedDocuments.TryGetValue(closing,out creator)||creator!=owner)throw new InvalidOperationException("CLOSE_NOT_OWNED_BY_SESSION");
          string saved=SavedPath(closing);
          if(saved==null||!File.Exists(saved)||closing.Changed)throw new InvalidOperationException("CLOSE_REQUIRES_SAVED_UNCHANGED_DOCUMENT");
          SavedOwnedFile savedEntry;
          if(!savedOwnedFiles.TryGetValue(saved,out savedEntry)||savedEntry.Session!=owner||FileSha256(saved)!=savedEntry.Sha256)throw new InvalidOperationException("CLOSE_OWNED_FILE_NOT_CURRENT");
          var closed=DocInfo(closing);
          row["closing_document"]=closed;
          Record(row);
          closeEntered=true;
          closing.Close();
          if(!closing.IsDisposed&&TFlex.Application.Documents.Cast<Document>().Any(x=>Object.ReferenceEquals(x,closing)))throw new InvalidOperationException("CLOSE_NOT_CONFIRMED");
          closeConfirmed=true;committed=true;ownedDocuments.Remove(closing);
          row["status"]="succeeded";row["closed_document"]=closed;
          if(analysis==null) {
            pinned=null;
            row["document_after"]=null;
            row["context"]=D("status","succeeded","instance_id",Instance,"document",null,"operations",new object[0],"profiles",new object[0]);
            row["measurement"]=D("scope","model","valid",false,"reason","document_closed","volume_mm3",null,"body_count",null);
          } else {
            row["document_after"]=DocInfo(d);
            row["context"]=Context();
            row["measurement"]=Measure(d,null);
          }
          row["result_evidence"]=D("expected_kind","document","actual_kind","document","verified",true,"scope","result","state","closed");
          scoped["result"]=D("after",D("scope","result","result_kind","document","valid",true,"state","closed"));
          row["finished"]=DateTime.UtcNow.ToString("o");Record(row);return row;
        }
        else if(operation=="activate_test_document") {
          string creator;if(!ownedDocuments.TryGetValue(d,out creator)||creator!=owner)throw new InvalidOperationException("ACTIVATE_NOT_OWNED_BY_SESSION");
          // TFlexAPI.xml: Document.Activate, Document.ActiveView, View.Document and View.Activate.
          d.Activate();committed=true;
          bool systemActive=Object.ReferenceEquals(TFlex.Application.ActiveDocument,d);
          var view=d.ActiveView;
          bool activatedView=false;
          if(!systemActive&&view!=null&&Object.ReferenceEquals(view.Document,d)){view.Activate();activatedView=true;}
          row["activation_evidence"]=D("system_active_after_document_activate",systemActive,"owned_view_activated",activatedView,
            "system_active_document_matches",Object.ReferenceEquals(TFlex.Application.ActiveDocument,d),
            "active_view_document_matches",Object.ReferenceEquals(TFlex.Application.ActiveViewDocument,d));
          Touch(d);
        }
        else if(operation=="save_test_document_copy"||
          (operation=="save_document"&&args.ContainsKey("copy_only")&&Object.Equals(args["copy_only"],true))) {
          string creator;
          if(operation=="save_test_document_copy"&&(!ownedDocuments.TryGetValue(d,out creator)||creator!=owner))throw new InvalidOperationException("SAVE_COPY_NOT_OWNED_BY_SESSION");
          string input=S(args,"path");var root=String.IsNullOrEmpty(input)?null:Path.GetPathRoot(input);
          if(String.IsNullOrEmpty(root)||root.Length!=3||root[1]!=':'||!String.Equals(Path.GetExtension(input),".grb",StringComparison.OrdinalIgnoreCase))
            throw new ArgumentException("SAVE_COPY_REQUIRES_ABSOLUTE_GRB_PATH");
          string copyPath=Path.GetFullPath(input);
          if(File.Exists(copyPath)||!Directory.Exists(Path.GetDirectoryName(copyPath)))throw new InvalidOperationException("SAVE_COPY_REQUIRES_NEW_FILE_IN_EXISTING_DIRECTORY");
          string boundFile=d.FileName,boundDirectory=d.FilePath;bool wasChanged=d.Changed;
          // TFlexAPI.xml: Document.SaveCopy(String) saves the current state to another file.
          saveCopyEntered=true;
          if(!d.SaveCopy(copyPath)||!File.Exists(copyPath)||d.FileName!=boundFile||d.FilePath!=boundDirectory||d.Changed!=wasChanged)
            throw new IOException("SAVE_COPY_OR_PINNED_DOCUMENT_STATE_UNCONFIRMED");
          row["saved_copy_evidence"]=D("verified",true,"path",copyPath,"sha256",FileSha256(copyPath),"bytes",new FileInfo(copyPath).Length,
            "working_file_unchanged",true,"ownership_transferred",false);
          saveCopyVerified=true;committed=true;
        }
        else if(operation=="import_step") {
          string creator;
          if(!ownedDocuments.TryGetValue(d,out creator)||creator!=owner)
            throw new InvalidOperationException("STEP_IMPORT_REQUIRES_OWNED_DOCUMENT");
          string input=S(args,"path");
          var root=String.IsNullOrEmpty(input)?null:Path.GetPathRoot(input);
          if(String.IsNullOrEmpty(root)||root.Length!=3||root[1]!=':'||
            !new[]{".step",".stp"}.Contains(Path.GetExtension(input),StringComparer.OrdinalIgnoreCase))
            throw new ArgumentException("STEP_IMPORT_REQUIRES_ABSOLUTE_STEP_PATH");
          string file=Path.GetFullPath(input);
          if(!File.Exists(file))throw new FileNotFoundException("STEP_SOURCE_NOT_FOUND",file);
          if(!String.IsNullOrEmpty(d.FileName)||Document3D.GetOperations(d).Any()||
             Document3D.GetProfiles(d).Any()||Document3D.GetProjections(d).Any())
            throw new InvalidOperationException("STEP_IMPORT_REQUIRES_NEW_EMPTY_DOCUMENT");
          string sourceHash=FileSha256(file);
          var exchange=D("path",file,"source_sha256",sourceHash,"native_call_returned",false);
          row["step_exchange"]=exchange;
          Record(row);
          if(d.IsDisposed||!Object.ReferenceEquals(pinned,d)||!GeometrySafety.RevisionMatches(preflightRevision,revisions[d]))
            throw new InvalidOperationException("REVISION_MISMATCH_AFTER_PREFLIGHT");
          // TFlexAPI.xml: Document.ImportFromSTEP, ImportSTEPFormat.Operation, ImportFromSTEP.Import(String).
          var importer=d.ImportFromSTEP;
          importer.ImportFormat=ImportSTEPFormat.Operation;
          stepExchangeEntered=true;
          bool nativeResult=importer.Import(file);
          stepExchangeReturned=true;committed=true;
          exchange["native_call_returned"]=true;
          exchange["native_result"]=nativeResult;
          Touch(d);
          string resultHash=FileSha256(file);
          exchange["file_sha256"]=resultHash;
          if(resultHash!=sourceHash)throw new IOException("STEP_SOURCE_HASH_MISMATCH");
          var imported=Document3D.GetOperations(d).Where(value=>value.TopLevel).ToArray();
          var geometry=Measure(d,null);
          exchange["measurement"]=geometry;
          if(!nativeResult||imported.Length!=1||!(imported[0] is ImportedOperation)||
            !Object.Equals(geometry["valid"],true)||N(geometry,"body_count")!=1)
            throw new InvalidOperationException("STEP_IMPORT_SINGLE_BODY_UNCONFIRMED");
          created=imported[0];
          exchange["imported_operation_id"]=created.ObjectId.ToString();
        }
        else if(operation=="save_document") {
          string expectedPath=S(args,"expected_current_path");
          if(!String.IsNullOrEmpty(expectedPath)&&!String.Equals(expectedPath,SavedPath(d),StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("SAVE_CURRENT_FILE_CHANGED");
          string p=S(args,"path");if(String.IsNullOrEmpty(p)&&String.IsNullOrEmpty(d.FileName))throw new ArgumentException("A path is required for an unsaved document");bool ok=String.IsNullOrEmpty(p)?d.Save():d.SaveAs(p);if(!ok)throw new IOException("Save returned false");committed=true;RememberOwnedSave(d);}
        else if(operation=="regenerate_document"||operation=="test_regenerate_plate_for_bore_move") {
          // Installed TFlexAPI.xml: Regenerate3D (33199), Regenerate(RegenerateOptions) (33147).
          if(operation=="regenerate_document"){
            string recoveryOwner;
            if(!ownedDocuments.TryGetValue(d,out recoveryOwner)||recoveryOwner!=owner)
              throw new InvalidOperationException("REGENERATION_REQUIRES_OWNED_DOCUMENT");
            var target=Resolve(Obj(args,"target_ref")) as Operation;
            var operations=Document3D.GetOperations(d).Where(item=>item!=null).ToArray();
            RequireParametricBlock(S(args,"mode")=="full"&&!Document3D.GetProjections(d).Any()&&
              target!=null&&target.TopLevel&&operations.Length==1&&operations[0].ObjectId.Equals(target.ObjectId),
              "RECOVERY_REQUIRES_UNANNOTATED_SOLE_NATIVE_STOCK");
            Dictionary<string,object> cached;
            if(S(args,"recovery_family")=="capsule") {
              var binding=ReadCapsuleBindings(d,target as ThickenExtrusion);
              RequireParametricSketch(binding.Thickness!=null&&Document3D.GetProfiles(d).Count()==1,
                "CAPSULE_RECOVERY_REQUIRES_BOUND_PROFILE");
              cached=Measure(d,null);
              if(Object.Equals(cached["valid"],true))
                cached=MeasureSelected(d,target,Ref(target,"operation"),"capsule_recovery_input");
            } else {
              var block=target as Block;
              RequireParametricBlock(block!=null&&!Document3D.GetProfiles(d).Any(),"RECOVERY_REQUIRES_SOLE_NATIVE_BLOCK");
              ReadStockVariables(d,block);
              cached=ReadParametricBlockGeometry(d,block);
            }
            var diagnostics=cached["geometry_diagnostics"] as object[];
            RequireParametricBlock(diagnostics!=null && diagnostics.OfType<Dictionary<string,object>>()
              .Any(item=>N(item,"state")==13803),"RECOVERY_REQUIRES_MISSING_GEOMETRY");
          }
          var refresh=operation=="test_regenerate_plate_for_bore_move"?PrepareVerifiedPlateRefresh(d,targetBefore):null;
          string mode=refresh==null?GeometrySafety.RegenerationMode(args):"full";
          if(refresh!=null)row["plate_refresh_before"]=VerifyRefreshedPlate(refresh,row);
          row["native_regeneration_mode"]=mode;row["native_call_returned"]=false;
          try{before=Measure(d,null);}catch(Exception measurement){before=D("valid",false,"measurement_error",measurement.Message,"scope","model");}
          row["before"]=before;row["partial_changes_possible"]=true;
          var fullOptions=mode=="full"?new RegenerateOptions{Full=true,NotifyPlugins=false,Projections=false,UpdateAllLinks=false,UpdateProductStructures=false,UpdateBillOfMaterials=false,UpdateDrawingViews=false,UpdateSymbols=false}:null;
          Record(row);
          if(d.IsDisposed||!Object.ReferenceEquals(pinned,d)||!GeometrySafety.RevisionMatches(preflightRevision,revisions[d])){row["error_code"]="REVISION_MISMATCH_AFTER_PREFLIGHT";throw new InvalidOperationException("REVISION_MISMATCH_AFTER_PREFLIGHT");}
          regenerateEntered=true;committed=true;
          if(mode=="3d")row["native_regenerate3d_result"]=d.Regenerate3D();
          else d.Regenerate(fullOptions); // void: normal return is not a native boolean success claim.
          regenerateReturned=true;row["native_call_returned"]=true;
          Touch(d); // Revisions and context must describe the post-call document, even on false.
          if(refresh!=null)row["plate_refresh_after"]=VerifyRefreshedPlate(refresh,row);
        }
        else {
          before=Measure(d,null);row["before"]=before;scoped["model"]=D("before",before);
          if(GeometrySafety.BuilderHasInvalidModel(operation,before as Dictionary<string,object>)){
            row["error_code"]="MODEL_GEOMETRY_INVALID";row["mutation_started"]=false;
            throw new InvalidOperationException("MODEL_GEOMETRY_INVALID");
          }
          transaction=new RollbackProof.Ownership(d,Instance,owner,id,Register(d),preflightRevision);
          if(rollbackTransaction!=null)throw new InvalidOperationException("NATIVE_TRANSACTION_ALREADY_RUNNING");
          rollbackTransaction=transaction;
          foreach(var reference in GeometrySafety.InputReferences(args)) {
            var binding=new RollbackBinding {Reference=new Dictionary<string,object>(reference),Object=Resolve(reference),Measure=true,ThreadedBore=threadedBore};
            if(measureConsumedCutter!=null&&binding.Object.ObjectId.Equals(testBoreTool.ObjectId))
              binding.MeasureConsumedBoreOperand=measureConsumedCutter;
            if(pocketDepth!=null && pocketDepth.UseTerminalFaces && binding.Object.ObjectId.Equals(pocketDepth.SelectedTool.ObjectId))
              binding.MeasureConsumedBoreOperand=selected=>MeasureConsumedPlateInput(pocketDepth,selected);
            rollbackBindings.Add(binding);
            if(S(reference,"kind")=="face"||S(reference,"kind")=="edge"){
              var ownerReference=GeometrySafety.OwnerReference(reference);
              rollbackBindings.Add(new RollbackBinding {Reference=ownerReference,Object=Resolve(ownerReference),Measure=true});
            }
          }
          if(testBoreStock!=null)
            rollbackBindings.Add(new RollbackBinding {Reference=Ref(testBoreStock,"operation"),Object=testBoreStock,Measure=true,
              MeasureConsumedBoreOperand=measureConsumedStock});
          if(pocketDepth!=null)
            rollbackBindings.Add(new RollbackBinding {Reference=Ref(pocketDepth.Stock,"operation"),Object=pocketDepth.Stock,Measure=true,
              MeasureConsumedBoreOperand=pocketDepth.UseTerminalFaces?(Func<ModelObject,Dictionary<string,object>>)(selected=>MeasureConsumedPlateInput(pocketDepth,selected)):null});
          if(linearBoreArray!=null) {
            rollbackBindings.Add(new RollbackBinding {Reference=Ref(linearBoreArray.Stock,"operation"),Object=linearBoreArray.Stock,Measure=true});
            rollbackBindings.Add(new RollbackBinding {Reference=Ref(linearBoreArray.Seed,"operation"),Object=linearBoreArray.Seed,Measure=true});
          }
          // Preserve object identity even for unselected context entries; matching IDs alone cannot prove restoration.
          var contextObjects=Document3D.GetOperations(d).Cast<ModelObject>().Concat(Document3D.GetProfiles(d)).Concat(Document3D.GetNodes3D(d)).Concat(Document3D.GetWorkplanes(d)).Concat(Document3D.GetPaths3D(d)).Concat(Document3D.GetLCSs(d));
          foreach(var value in contextObjects)rollbackBindings.Add(new RollbackBinding {Reference=Ref(value,ReferenceKind(value)),Object=value,Measure=false});
          rollbackBefore=CaptureRollbackSnapshot(d,transaction,rollbackBindings,false,row,"rollback_before");
          requires2DEvidence=RollbackProof.Requires2DEvidence(operation,(bool)rollbackBefore.Facts["has_pages_or_projections"]);
          Record(row); // The actual restoration baseline is durable before BeginChanges.
          if(d.IsDisposed||!Object.ReferenceEquals(pinned,d)||!GeometrySafety.RevisionMatches(preflightRevision,revisions[d])){row["error_code"]="REVISION_MISMATCH_AFTER_PREFLIGHT";throw new InvalidOperationException("REVISION_MISMATCH_AFTER_PREFLIGHT");}
          transaction.NativePhase="build";
          d.BeginChanges("Tflex Assistant: "+operation);started=true;
          // TFlexAPI.xml: Page.#ctor(Document,PageType), Page.Name/Left/Bottom/Right/Top,
          // FileLink.#ctor(Document,String,Boolean), Fragment.#ctor(FileLink), Object2D.Page;
          // TFlexAPI.chm: M_TFlex_Model_Model2D_Object2D_CreateObject.htm.
          if(operation=="add_subsequent_drawing_sheet") {
            row["subsequent_sheet_stage"]="create_page";
            subsequentCreatedPage=new Page(d,PageType.Normal){Name=subsequentName,Left=0,Bottom=0,Right=subsequentFormat=="A4"?210:420,Top=297};
            row["subsequent_sheet_stage"]="create_frame";
            var frame=new TFlex.Model.Model2D.Fragment(new FileLink(d,subsequentPath,true)){Page=subsequentCreatedPage};
            subsequentCreatedFrame=frame.CreateObject() as TFlex.Model.Model2D.Fragment;
            if(subsequentCreatedFrame==null)throw new InvalidOperationException("DRAWING_FRAME_CREATION_FAILED");
          }
          // XML: RoughnessSymbol.#ctor(Document), Page, SetAbsolute, SetHeightParameter.
          // CHM T_TFlex_Model_Model2D_RoughnessHeightParameterType.htm documents RaNom;
          // M_TFlex_Model_Model2D_Object2D_CreateObject.htm documents Object2D.CreateObject().
          else if(operation=="create_parametric_rectangle_sheet") {
            rectangleSheet=BuildRectangleSheet(d,args);
            row["rectangle_sheet_before_commit"]=VerifyRectangleSheet(rectangleSheet);
          }
          else if(operation=="add_roughness_absolute") {
            var symbol=new TFlex.Model.Model2D.RoughnessSymbol(d){Page=roughnessPage};
            symbol.SetAbsolute(new Parameter(roughnessX),new Parameter(roughnessY));
            symbol.SetHeightParameter(TFlex.Model.Model2D.RoughnessHeightParameterType.RaNom,"",roughnessRa,"","");
            roughnessCreated=symbol.CreateObject() as TFlex.Model.Model2D.RoughnessSymbol;
            if(roughnessCreated==null)throw new InvalidOperationException("ROUGHNESS_CREATE_FAILED");
          }
          else if(operation=="create_shaft_drawing"||operation=="regenerate_shaft_drawing")
            ShaftDrawing(d,operation=="create_shaft_drawing",args,drawingSheetFormat,drawingFramePath,row);
          else if(operation=="create_flange_drawing"||operation=="regenerate_flange_drawing")
            FlangeDrawing(d,operation=="create_flange_drawing",S(args,"section_kind")??"aligned",Obj(args,"end_diameter"),Obj(args,"section_linear"),Obj(args,"section_between"),Obj(args,"end_leader"),args,drawingFramePath,row);
          else if(linkedRefresh!=null) {
            // TFlexAPI3D.xml: Projection.Regenerate(Boolean). Apply only these projections in the target GRB.
            foreach(var view in linkedRefresh.Views)view.Regenerate(true);
            if(d.ApplyChanges(true).ToString()!="OK")throw new InvalidOperationException("LINKED_PROJECTION_REGEN_FAILED");
            VerifyLinkedProjectionRefresh(linkedRefresh,row);
          }
          else if(viewMove!=null)
            ApplyDrawingViewMove(viewMove,row);
          else if(viewScale!=null)
            ApplyDrawingViewScale(viewScale,row);
          else if(perpendicularSection!=null)
            ApplyPerpendicularDrawingSection(perpendicularSection,row);
          else if(diameterPlacement!=null)
            ApplyDrawingDiameterPlacement(diameterPlacement,row);
          else if(scaledReflow!=null)
            ApplyScaledDrawingReflow(scaledReflow,row);
          else if(operation=="adjust_drawing_linear_offset")
            AdjustDrawingLinearOffset(d,adjustment,args,row);
          else if(operation=="add_pitch_circle_dimension")
            pitchDimension=AddPitchCircleDimension(d,pitchView,pitchSettings,pitchOutlines,out pitchCenterline);
          else if(isPitchStep)
            pitchDimension=AddPitchStepDimension(d,pitchView,pitchSettings,pitchOutlines);
          else if(operation=="test_add_native_metric_thread")
            AddNativeTestThread(d,nativeThreadFace,args,nativeThreadLimits,row);
          else if(operation=="add_section_linear_dimension")
            AddSectionLinear(d,sectionLinearView,Obj(args,"section_linear"),sectionLinearOutline);
          else if(operation=="add_end_linear_dimension")
            endLinearDimension=AddSectionLinear(d,endLinearView,endLinearSettings,endLinearOutline);
          else if(operation=="add_end_leader") {
            var target=FindEndLeaderCircle(endLeaderView,endLeaderSettings,row);
            if(!target.ObjectId.Equals(endLeaderOutline.ObjectId))throw new InvalidOperationException("LEADER_TARGET_CHANGED_AFTER_PREFLIGHT");
            endLeaderNote=AddEndLeader(d,endLeaderView,endLeaderSettings,target);
          }
          else if(operation=="add_section_between_dimension"&&contourExtent!=null)
            AddContourExtent(d,sectionPairView,contourExtent,firstSectionOutline,secondSectionOutline);
          else if(operation=="add_section_between_dimension")
            AddSectionBetween(d,sectionPairView,sectionPairSettings,firstSectionOutline,secondSectionOutline);
          else if(operation=="add_end_diameter_dimension") {
            var view=FindDrawingView(d,args,false);
            int beforeCount=d.GetDimensions().OfType<TFlex.Model.Model2D.CircularDimension>().Count();
            AddEndDiameter(d,view,0,0,Obj(args,"end_diameter"));
            if(d.GetDimensions().OfType<TFlex.Model.Model2D.CircularDimension>().Count()!=beforeCount+1)
              throw new InvalidOperationException("DIAMETER_DIMENSION_NOT_CREATED");
          }
          else if(operation=="add_end_radial_dimension") {
            var view=FindDrawingView(d,args,false);
            var settings=Obj(args,"end_radial");var arc=FindEndArc(view,settings);
            if(d.GetDimensions().OfType<TFlex.Model.Model2D.CircularDimension>().Any(dim=>dim.DependsOn(arc)))
              throw new InvalidOperationException("DRAWING_DIMENSION_ALREADY_REFERENCES_ARC");
            var dimension=new TFlex.Model.Model2D.CircularDimension(d){Page=view.Page};
            // TFlexAPI.xml: CircularDimension.SetRadial and RadialDimensionType.Opposite.
            var radialType=S(settings,"placement")=="opposite"?TFlex.Model.Model2D.RadialDimensionType.Opposite:TFlex.Model.Model2D.RadialDimensionType.Normal;
            dimension.SetRadial(arc,radialType,null,N(settings,"angle_deg")*Math.PI/180,N(settings,"offset_mm"));
            dimension.PrefixSymbol=TFlex.Model.Model2D.DimensionPrefixSymbol.Radius;
            dimension.Units=TFlex.Model.Model2D.DimensionLinearUnits.MetricComma;
            dimension=dimension.CreateObject() as TFlex.Model.Model2D.CircularDimension;
            if(dimension==null||d.ApplyChanges(true).ToString()!="OK"||dimension.PrefixSymbol!=TFlex.Model.Model2D.DimensionPrefixSymbol.Radius||!dimension.DependsOn(arc)||Math.Abs(dimension.Value.Value-Positive(settings,"radius_mm"))>=0.001)
              throw new InvalidOperationException("RADIAL_ASSOCIATION_UNCONFIRMED");
          }
          else if(operation=="add_section_angular_dimension") {
            var section=sectionPairView;var settings=sectionPairSettings;
            var firstSettings=Obj(settings,"first");var secondSettings=Obj(settings,"second");
            var first=firstSectionOutline;var second=secondSectionOutline;
            var position=(TFlex.Model.Model2D.AnglePosition)Enum.Parse(typeof(TFlex.Model.Model2D.AnglePosition),S(settings,"position"),false);
            var dimension=new TFlex.Model.Model2D.AngularDimension(d){Page=section.Page};
            if(settings.ContainsKey("use_construction_rays")&&Convert.ToBoolean(settings["use_construction_rays"]))
              AttachAngleToSectionRays(d,section,dimension,new[]{first,second},
                new[]{Convert.ToBoolean(firstSettings["end"]),Convert.ToBoolean(secondSettings["end"])});
            else
              dimension.SetTwoOutlines(first,Convert.ToBoolean(firstSettings["end"]),second,Convert.ToBoolean(secondSettings["end"]),position);
            if(angularTextAnchorPosition!=null) {
              // TFlexAPI.chm: FreeNode(Document,Parameter,Parameter), Node.Page, AngularDimension.SetOffsets (fixNode2).
              angularTextAnchor=new TFlex.Model.Model2D.FreeNode(d,new Parameter(angularTextAnchorPosition[0]),
                new Parameter(angularTextAnchorPosition[1])){Page=section.SourcePage};
            }
            dimension.SetOffsets(null,N(settings,"offset_mm"),angularTextAnchor,N(settings,"text_offset"),null,N(settings,"shelf_offset"));
            dimension=dimension.CreateObject() as TFlex.Model.Model2D.AngularDimension;
            if(dimension==null||d.ApplyChanges(true).ToString()!="OK"||!dimension.DependsOn(first)||!dimension.DependsOn(second))
              throw new InvalidOperationException("ANGLE_ASSOCIATION_UNCONFIRMED");
            if(Math.Abs(dimension.Value.Value-N(settings,"expected_deg"))>=0.001)
              throw new InvalidOperationException("ANGLE_VALUE_MISMATCH: "+dimension.Value.Value.ToString(CultureInfo.InvariantCulture));
            if(angularTextAnchor!=null&&!VerifyAngularTextAnchor(d,section.SourcePage,dimension,angularTextAnchor,angularTextAnchorPosition))
              throw new InvalidOperationException("ANGLE_TEXT_ANCHOR_UNCONFIRMED");
            if(Object.Equals(settings.ContainsKey("verified_outline_corner")?settings["verified_outline_corner"]:null,true))
              VerifyOutlineAnglePlacement(d,dimension);
          }
           else if(testBore!=null) {
             testBoreTool.Diameter=newTestBoreDiameter;
             var applied=d.ApplyChanges(true);
             testBoreEvidence["native_apply_result"]=applied.ToString();
             if(applied.ToString()!="OK")throw new InvalidOperationException("TEST_BORE_REGENERATION_FAILED");
             VerifyTestBoreResize(d,testBore,testBoreStock,testBoreTool,testPlateBore,newTestBoreDiameter,testBoreEvidence,"before_commit");
             Record(row);
             created=testBore;
           }
           else if(threadedBore!=null) {
             threadedBore.Cutter.Height=threadedBore.Depth==12?9.0:6.0;
             if(d.ApplyChanges(true).ToString()!="OK")throw new InvalidOperationException("THREADED_BORE_REGENERATION_FAILED");
             VerifyThreadedBore(d,threadedBore,threadedBore.Depth,"before_commit");
             created=threadedBore.Thread;
           }
           else if(towerSlot!=null)
            created=ApplyTowerSlot(towerSlot,row);
           else if(pocketDepth!=null)
            created=ApplyPlateCutEdit(pocketDepth,row);
           else if(parametricBlock!=null)
            created=ApplyParametricBlockChange(d,args,parametricBlock);
           else if(circularBore!=null)
            created=ApplyCircularBoreEdit(d,circularBore,row);
           else if(orthogonalEdit!=null)
            created=ApplyOrthogonalEdit(d,orthogonalEdit,row);
           else if(capsuleEdit!=null)
            created=ApplyCapsuleStockEdit(d,capsuleEdit,row);
           else if(axialSection!=null)
            created=ApplyAxialSectionChange(d,axialSection,row);
           else if(parametricPlate!=null) {
            row["parametric_plate_before"]=ParametricPlateFacts(parametricPlate);
            Record(row);
            parametricPlate.Width.RealValue=Positive(args,"width_mm");
            RequireParametricSketch(d.ApplyChanges(true).ToString()=="OK","REGENERATION_FAILED");
            VerifyParametricPlateEdit(d,parametricPlate,Positive(args,"width_mm"));
            created=parametricPlate.Extrusion;
           }
           else if(linearBoreArray!=null)
            created=ApplyLinearBoreArrayEdit(linearBoreArray,row);
           else if(sideBore!=null) {
            created=ApplySideBlindBore(sideBore,row);
            generatedTool=sideBore.Cutter;
           }
           else if(sheetDevelopment!=null)
            created=sheetDevelopment();
           else
            created=Build(d,operation,args,out generatedTool);
          if(orthogonalBoreSheet!=null)
            RefreshOrthogonalBoreSheet(d,orthogonalBoreSheet,created as Operation,row);
          if(sheetDevelopment!=null) {
            var applied=d.ApplyChanges(true);
            if(applied.ToString()!="OK")throw new InvalidOperationException("SHEET_DEVELOPMENT_APPLY_"+applied);
            VerifySheetDevelopment(d,operation,created,args,row);
          }
          if(operation=="create_arc_line_profile") {
            var profile=created as AreaProfile;
            if(d.ApplyChanges(true).ToString()!="OK"||!ArcLineSheetValid(profile))
              throw new InvalidOperationException("ARC_LINE_PROFILE_CLOSED_SHEET_REQUIRED");
          }
          // TFlexAPI.xml: Document.EndChanges closes the change block and returns the apply result.
          var end=d.EndChanges();started=false;endChangesUnconfirmed=true;
          if(end.ToString()!="OK")throw new InvalidOperationException("END_CHANGES_"+end);
          committed=true;endChangesUnconfirmed=false;Touch(d);transaction.NativePhase=null;
        }
        row["status"]="succeeded";row["document_after"]=DocInfo(d);row["context"]=Context();row["before"]=before;row["measurement"]=Measure(d,null);
        if(rectangleSheet!=null) {
          try {row["rectangle_sheet_evidence"]=VerifyRectangleSheet(rectangleSheet);}
          catch(Exception error) {
            row["status"]="verification_failed";
            row["error_code"]="RECTANGLE_SHEET_AFTER_COMMIT_UNCONFIRMED";
            row["rectangle_sheet_error"]=error.Message;
          }
        }
        if(IsSheetDevelopment(operation)) {
          try {VerifySheetDevelopment(d,operation,created,args,row);}
          catch(Exception error) {
            row["status"]="verification_failed";row["error_code"]="SHEET_DEVELOPMENT_AFTER_COMMIT_UNCONFIRMED";
            row["sheet_development_error"]=error.Message;
          }
        }
        if(sideBore!=null) {
          try {VerifySideBlindBore(sideBore,row,true);}
          catch(Exception error) {
            row["status"]="verification_failed";row["error_code"]="SIDE_BLIND_BORE_AFTER_COMMIT_UNCONFIRMED";
            row["side_blind_bore_error"]=error.Message;
          }
        }
        if(threadedBore!=null) {
          try {VerifyThreadedBore(d,threadedBore,threadedBore.Depth,"after_commit");}
          catch(Exception error) {
            row["status"]="verification_failed";row["error_code"]="THREADED_BORE_AFTER_COMMIT_UNCONFIRMED";
            row["threaded_bore_error"]=error.Message;
          }
        }
        if(towerSlot!=null) {
          try{VerifyTowerSlotEdit(towerSlot,row,true);}
          catch(Exception error){
            row["status"]="verification_failed";
            row["error_code"]="TOWER_SLOT_AFTER_COMMIT_UNCONFIRMED";
            row["tower_slot_error"]=error.Message;
          }
        }
        if(parametricBlock!=null) {
          try {
            parametricBlock.Evidence["after"]=VerifyParametricBlock(d,parametricBlock,parametricBlock.Dimensions);
            parametricBlock.Evidence["verified"]=true;
          } catch(Exception error) {
            row["status"]="verification_failed";
            row["error_code"]="PARAMETRIC_BLOCK_AFTER_COMMIT_UNCONFIRMED";
            row["parametric_block_error"]=error.Message;
          }
        }
        if(orthogonalEdit!=null) {
          try {
            orthogonalEdit.Evidence["after"]=VerifyOrthogonalEdit(d,orthogonalEdit,true);
            orthogonalEdit.Evidence["verified"]=true;
          } catch(Exception error) {
            row["status"]="verification_failed";
            row["error_code"]="ORTHOGONAL_PROFILE_AFTER_COMMIT_UNCONFIRMED";
            row["orthogonal_profile_error"]=error.Message;
          }
        }
        if(capsuleEdit!=null) {
          try {
            capsuleEdit.Evidence["after"]=VerifyCapsuleStockEdit(d,capsuleEdit);
            capsuleEdit.Evidence["verified"]=true;
          } catch(Exception error) {
            row["status"]="verification_failed";
            row["error_code"]="CAPSULE_STOCK_AFTER_COMMIT_UNCONFIRMED";
            row["capsule_stock_error"]=error.Message;
          }
        }
        if(parametricPlate!=null) {
          try {
            var updated=VerifyParametricPlateEdit(d,parametricPlate,Positive(args,"width_mm"));
            row["parametric_plate_after"]=ParametricPlateFacts(updated);
          } catch(Exception error) {
            row["status"]="verification_failed";
            row["error_code"]="PARAMETRIC_PLATE_AFTER_COMMIT_UNCONFIRMED";
            row["parametric_plate_error"]=error.Message;
          }
        }
        if(linearBoreArray!=null) {
          try {VerifyLinearBoreArrayEdit(linearBoreArray,row,true);}
          catch(Exception error) {
            ((Dictionary<string,object>)row["linear_bore_array_evidence"])["verified"]=false;
            row["status"]="verification_failed";row["error_code"]="LINEAR_BORE_ARRAY_AFTER_COMMIT_UNCONFIRMED";
            row["linear_bore_array_error"]=error.Message;
          }
        }
        if(pocketDepth!=null) {
          try {VerifyPlateCutEdit(pocketDepth,row,true);}
          catch(Exception error) {
            ((Dictionary<string,object>)row[pocketDepth.EvidenceKey])["verified"]=false;
            row["status"]="verification_failed";
            row["error_code"]=movePlateBore?"BORE_MOVE_AFTER_COMMIT_UNCONFIRMED":"POCKET_DEPTH_AFTER_COMMIT_UNCONFIRMED";
            row[movePlateBore?"bore_move_error":"pocket_depth_error"]=error.Message;
          }
        }
        if(linkedRefresh!=null) {
          try {
            VerifyLinkedProjectionRefresh(linkedRefresh,row);
            ((Dictionary<string,object>)row["linked_projection_refresh"])["verified"]=true;
          } catch(Exception error) {
            row["status"]="verification_failed";
            row["error_code"]="LINKED_PROJECTION_AFTER_COMMIT_UNCONFIRMED";
            row["linked_projection_error"]=error.Message;
          }
        }
        if(viewMove!=null) {
          try {VerifyDrawingViewMove(viewMove,row,true);}
          catch(Exception error) {
            ((Dictionary<string,object>)row["drawing_view_move_evidence"])["verified"]=false;
            row["status"]="verification_failed";row["error_code"]="DRAWING_MOVE_AFTER_COMMIT_UNCONFIRMED";
            row["drawing_view_move_error"]=error.Message;
          }
        }
        if(diameterPlacement!=null) {
          try {VerifyDrawingDiameterPlacement(diameterPlacement,row,true);}
          catch(Exception error) {
            ((Dictionary<string,object>)row["drawing_diameter_placement_evidence"])["verified"]=false;
            row["status"]="verification_failed";
            row["error_code"]="DRAWING_DIAMETER_PLACEMENT_AFTER_COMMIT_UNCONFIRMED";
            row["drawing_diameter_placement_error"]=error.Message;
          }
        }
        if(scaledReflow!=null) {
          try {VerifyScaledDrawingReflow(scaledReflow,row,true);}
          catch(Exception error) {
            ((Dictionary<string,object>)row["scaled_drawing_reflow_evidence"])["verified"]=false;
            row["status"]="verification_failed";
            row["error_code"]="DRAWING_REFLOW_AFTER_COMMIT_UNCONFIRMED";
            row["drawing_reflow_error"]=error.Message;
          }
        }
        if(perpendicularSection!=null) {
          try {VerifyPerpendicularDrawingSection(perpendicularSection,row,true);}
          catch(Exception error) {
            ((Dictionary<string,object>)row["drawing_section_add_evidence"])["verified"]=false;
            row["status"]="verification_failed";row["error_code"]="DRAWING_SECTION_ADD_AFTER_COMMIT_UNCONFIRMED";
            row["drawing_section_add_error"]=error.Message;
          }
        }
        if(viewScale!=null) {
          try {VerifyDrawingViewScale(viewScale,row,true);}
          catch(Exception error) {
            ((Dictionary<string,object>)row["drawing_view_scale_evidence"])["verified"]=false;
            row["status"]="verification_failed";row["error_code"]="DRAWING_SCALE_AFTER_COMMIT_UNCONFIRMED";
            row["drawing_view_scale_error"]=error.Message;
          }
        }
        if(operation=="test_add_native_metric_thread") {
          var thread=Document3D.GetThreads(d).Cast<TFlex.Model.Model3D.Thread>()
            .SingleOrDefault(item=>item.ObjectId.ToString()==S(row,"native_thread_id"));
          if(thread!=null)row["native_thread_standard_after_commit"]=D("name",thread.Standard.Name,"id",thread.Standard.Id);
          if(thread==null||thread.Faces.Count!=1||thread.Spec.Side!=ThreadSide.Inner||
            !String.Equals(thread.Standard.Name,S(args,"standard"),StringComparison.OrdinalIgnoreCase)||
            Math.Abs(thread.Diameter.Value-Positive(args,"diameter_mm"))>=0.001||
            Math.Abs(thread.Step.Value-Positive(args,"pitch_mm"))>=0.001) {
            row["status"]="verification_failed";row["error_code"]="NATIVE_THREAD_AFTER_COMMIT_UNCONFIRMED";
          }
          else if(nativeThreadLimits!=null&&!VerifyNativeThreadLimits(thread,nativeThreadLimits,"after_commit")) {
            row["status"]="verification_failed";row["error_code"]="NATIVE_THREAD_LIMITS_AFTER_COMMIT_UNCONFIRMED";
          }
        }
        if(pitchDimension!=null) {
          var dimensionId=pitchDimension.ObjectId;
          var dim=d.GetDimensions().SingleOrDefault(item=>item.ObjectId.Equals(dimensionId));
          double expectedPitchValue=Positive(pitchSettings,isPitchStep?"expected_deg":"diameter_mm");
          bool verified=dim!=null&&pitchOutlines.All(outline=>dim.DependsOn(outline))&&
            Math.Abs(dim.Value.Value-expectedPitchValue)<0.001;
          row[isPitchStep?"pitch_step_evidence":"pitch_circle_evidence"]=D("verified",verified,"object_id",dimensionId.ToString(),
            "outline_ids",pitchOutlines.Select(outline=>outline.ObjectId.ToString()).ToArray(),
            isPitchStep?"angle_deg":"diameter_mm",dim==null?(double?)null:dim.Value.Value);
          if(!verified){row["status"]="verification_failed";row["error_code"]=isPitchStep?"PITCH_STEP_AFTER_COMMIT_UNCONFIRMED":"PITCH_CIRCLE_AFTER_COMMIT_UNCONFIRMED";}
          if(pitchCenterline!=null) {
            // TFlexAPI.xml: Document.GetObjectById, including projection-source objects.
            var saved=d.GetObjectById(pitchCenterline.ObjectId) as TFlex.Model.Model2D.ConstructionOutline;
            bool geometryVerified=VerifyPitchCenterlineGeometry(saved,pitchView,pitchSettings);
            // In T-FLEX 17.1.33 projection dependencies can read as empty until the next dispatcher call.
            row["pitch_centerline_evidence"]=D("object_id",pitchCenterline.ObjectId.ToString(),
              "geometry_verified_after_commit",geometryVerified,"bindings_verified_before_commit",true,
              "readback_action","inspect_flange_dimension_layout");
            if(!geometryVerified){row["status"]="verification_failed";row["error_code"]="PITCH_CENTERLINE_AFTER_COMMIT_UNCONFIRMED";}
          }
        }
        if(operation=="add_subsequent_drawing_sheet") {
          row["subsequent_sheet_stage"]="verify_after_commit";
          var pages=d.GetPages().Where(p=>p!=null).ToArray();var frames=d.GetFragments().OfType<TFlex.Model.Model2D.Fragment>().ToArray();
          var first=frames.Where(f=>f.Page!=null&&f.Page.ObjectId.Equals(subsequentFirstPage.ObjectId)).ToArray();
          string firstAfter=first.Length==1?json.Serialize(FrameVerificationSnapshot(first[0].Page,first[0])):null;
          bool firstUnchanged=firstAfter==firstFrameBefore;
          var addedPages=pages.Where(p=>p.Name==subsequentName&&p.ObjectId.Equals(subsequentCreatedPage.ObjectId)).ToArray();
          var addedFrames=frames.Where(f=>f.ObjectId.Equals(subsequentCreatedFrame.ObjectId)&&f.Page!=null&&f.Page.ObjectId.Equals(subsequentCreatedPage.ObjectId)).ToArray();
          double right=subsequentFormat=="A4"?210:420;
          var actualBounds=addedPages.Length==1?PageBounds(addedPages[0]):null;
          bool boundsMatch=actualBounds!=null&&actualBounds.SequenceEqual(new[]{0.0,0.0,right,297.0});
          bool verified=pages.Length==subsequentPageCount+1&&frames.Length==subsequentFragmentCount+1&&
            addedFrames.Length==1&&firstUnchanged&&boundsMatch&&
            String.Equals(PhysicalFramePath(addedFrames[0]),subsequentPath,StringComparison.OrdinalIgnoreCase);
          row["subsequent_sheet_evidence"]=D("verified",verified,"page_name",subsequentName,"format",subsequentFormat,
            "page_bounds_mm",actualBounds,"first_frame_unchanged",firstUnchanged,"page_count_before",subsequentPageCount,
            "page_count_after",pages.Length,"fragment_count_before",subsequentFragmentCount,"fragment_count_after",frames.Length,
            "numbering_verified",false,"frame_bounds_verified",false,"standard_edition_verified",false);
          if(!verified){row["status"]="verification_failed";row["error_code"]="SUBSEQUENT_SHEET_AFTER_COMMIT_UNCONFIRMED";}
          else row["subsequent_sheet_stage"]="verified";
        }
        if(operation=="add_roughness_absolute") {
          var idAfter=roughnessCreated.ObjectId;
          var matches=d.Get2DObjects().Cast<ModelObject>().OfType<TFlex.Model.Model2D.RoughnessSymbol>().Where(item=>item.ObjectId.Equals(idAfter)).ToArray();
          var found=matches.Length==1?matches[0]:null;
          bool verified=found!=null&&found.Page!=null&&found.Page.ObjectId.Equals(roughnessPage.ObjectId)&&found.AttachmentType==TFlex.Model.Model2D.RoughnessSymbolAttachmentType.Absolute&&found.HeightParameter.ParameterType==TFlex.Model.Model2D.RoughnessHeightParameterType.RaNom&&found.HeightParameter.MaximumOrNominal==roughnessRa;
          row["roughness_evidence"]=D("verified",verified,"object_id",idAfter.ToString(),"ref",found==null?null:Ref(found,"roughness_symbol"),"page_object_id",roughnessPage.ObjectId.ToString(),"attachment_type",found==null?null:found.AttachmentType.ToString(),"height_parameter_type",found==null?null:found.HeightParameter.ParameterType.ToString(),"maximum_or_nominal",found==null?null:found.HeightParameter.MaximumOrNominal,"requested_position_mm",new[]{roughnessX,roughnessY},"position_verified",false,"source",roughnessSource,"source_approval_verified",false);
          if(!verified){row["status"]="verification_failed";row["error_code"]="ROUGHNESS_AFTER_COMMIT_UNCONFIRMED";}
        }
        if(operation=="create_shaft_drawing"||operation=="create_flange_drawing") {
          string pageName=operation=="create_shaft_drawing"?ShaftSheetName:FlangeSheetName;
          var drawingPage=d.GetPages().FirstOrDefault(page=>page.Name==pageName);
          if(drawingPage==null)throw new InvalidOperationException("DRAWING_PAGE_NOT_FOUND");
          VerifySuppressedFrameMass(d,drawingPage,args);
        }
         if(testBore!=null) {
           VerifyTestBoreResize(d,testBore,testBoreStock,testBoreTool,testPlateBore,newTestBoreDiameter,testBoreEvidence,"after_commit");
           scoped["tool"]=D("before",toolMeasurement,"after",testBoreEvidence["cutter_after_commit"],"origin","existing_boolean_cutter");
         }
        if(operation=="create_shaft_drawing"||operation=="regenerate_shaft_drawing") {
          var shaftViews=ShaftProjections(d);
          row["drawing_evidence"]=D("page_bounds_mm",new[]{shaftViews[0].Page.Left.Value,shaftViews[0].Page.Bottom.Value,shaftViews[0].Page.Right.Value,shaftViews[0].Page.Top.Value},"drawing_views",d.GetDrawingViews().Where(view=>view.Page!=null&&view.ShowPage!=null&&view.Page.ObjectId.Equals(shaftViews[0].Page.ObjectId)&&shaftViews.Any(projection=>projection.SourcePage!=null&&projection.SourcePage.ObjectId.Equals(view.ShowPage.ObjectId))).Select(view=>DrawingViewDiagnostic(view)).ToArray(),"views",shaftViews.Select(view=>D("object_id",view.ObjectId.ToString(),"name",view.Name,"outlines",new ProjectionOutlineArray(view).Length,"global_z_projection_length",ShaftAxisSpan(view),"bounds_in_sheet_mm",new[]{view.BoundRect.Left,view.BoundRect.Bottom,view.BoundRect.Right,view.BoundRect.Top},
            "areas",new ProjectionAreaArray(view).Length,"source_page",view.SourcePage==null?null:view.SourcePage.Name,
            "contours",new ProjectionOutlineArray(view).Cast<ProjectionOutline>().Select(outline=>{
              var line=outline.Geometry as TFlex.Model.Model2D.LineGeometry;
              return D("geometry_type",outline.GeometryType.ToString(),"service",outline.IsService,
                "line_in_projection_page_mm",line==null?null:D("start",new[]{line.X1,line.Y1},"end",new[]{line.X2,line.Y2},"view_scale",view.Scale.Value));
            }).ToArray())).ToArray(),
            "dimensions",d.GetDimensions().Cast<TFlex.Model.Model2D.Dimension>().Select(dim=>WithCircularArrowEvidence(dim,D("object_id",dim.ObjectId.ToString(),"native_type",dim.GetType().Name,"page",dim.Page==null?null:dim.Page.Name,"bounds_in_page_mm",new[]{dim.BoundRect.Left,dim.BoundRect.Bottom,dim.BoundRect.Right,dim.BoundRect.Top},"sheet_bounds_candidate",AnnotationBoundsCandidate(d,shaftViews[0].Page,dim),
              "value",dim.Value.Value,"prefix_symbol",dim is TFlex.Model.Model2D.CircularDimension?((TFlex.Model.Model2D.CircularDimension)dim).PrefixSymbol.ToString():null,"circular_type",dim is TFlex.Model.Model2D.CircularDimension?((TFlex.Model.Model2D.CircularDimension)dim).CircularDimType.ToString():null,"linked_view_names",shaftViews.Where(view=>new ProjectionOutlineArray(view).Cast<ProjectionOutline>().Any(outline=>dim.DependsOn(outline))).Select(view=>view.Name).ToArray(),
              "linked_outline_ids",shaftViews.SelectMany(view=>new ProjectionOutlineArray(view).Cast<ProjectionOutline>()).Where(outline=>dim.DependsOn(outline)).Select(outline=>outline.ObjectId.ToString()).ToArray()))).ToArray());
          if(shaftViews.Any(view=>new ProjectionOutlineArray(view).Length==0)){
            row["status"]="verification_failed";row["error_code"]="EMPTY_SHAFT_PROJECTION";
          }
          if(operation=="create_shaft_drawing"&&Obj(args,"side_linear")!=null){
            var side=shaftViews.Single(view=>view.Name=="Учебный вал — продольный вид");var settings=Obj(args,"side_linear");var edge=FindSectionLine(side,settings);
            if(!d.GetDimensions().OfType<TFlex.Model.Model2D.LinearDimension>().Any(dim=>dim.DependsOn(edge)&&Math.Abs(dim.Value.Value-Positive(settings,"length_mm"))<0.001)){
              row["status"]="verification_failed";row["error_code"]="SHAFT_LENGTH_UNCONFIRMED";
            }
          }
          if(operation=="create_shaft_drawing"&&Obj(args,"end_diameter")!=null){
            var end=shaftViews.Single(view=>view.Name=="Учебный вал — торец");double diameter=Positive(Obj(args,"end_diameter"),"diameter_mm");
            if(!d.GetDimensions().OfType<TFlex.Model.Model2D.CircularDimension>().Any(dim=>Math.Abs(dim.Value.Value-diameter)<0.001&&new ProjectionOutlineArray(end).Cast<ProjectionOutline>().Any(edge=>dim.DependsOn(edge)))){
              row["status"]="verification_failed";row["error_code"]="SHAFT_DIAMETER_UNCONFIRMED";
            }
          }
        }
        if(operation=="create_flange_drawing"||operation=="regenerate_flange_drawing"||operation=="add_section_linear_dimension"||operation=="add_end_linear_dimension"||operation=="add_section_between_dimension"||operation=="add_end_diameter_dimension"||operation=="add_end_radial_dimension"||operation=="add_end_leader"||operation=="add_section_angular_dimension") {
          var views=FlangeProjections(d);
          row["drawing_evidence"]=D("regenerated",operation=="regenerate_flange_drawing","drawing_views",d.GetDrawingViews().Where(view=>view.Page!=null&&view.ShowPage!=null&&view.Page.ObjectId.Equals(views[0].Page.ObjectId)&&views.Any(projection=>projection.SourcePage!=null&&projection.SourcePage.ObjectId.Equals(view.ShowPage.ObjectId))).Select(view=>DrawingViewDiagnostic(view)).ToArray(),"views",views.Select(view=>
            D("role",view is ProjectionWithSection?"section":"end_view","native_type",view.GetType().Name,"outlines",new ProjectionOutlineArray(view).Length,
              "areas",new ProjectionAreaArray(view).Length,"area_geometry_candidate",ProjectionAreaDiagnostic(view),
              "contours",new ProjectionOutlineArray(view).Cast<ProjectionOutline>().Select(outline=>{
                var rect=outline.BoundRect;
                var geometry=outline.Geometry;
                var arc=geometry as TFlex.Model.Model2D.CircleArcGeometry;
                // TFlexAPI.xml: LineGeometry.X1, Y1, X2 and Y2 give directed endpoints in projection coordinates.
                var line=geometry as TFlex.Model.Model2D.LineGeometry;
                return D("geometry_type",outline.GeometryType.ToString(),"service",outline.IsService,
                  "from_model_operation",outline.GetBodyObjectID().IsValid,
                  "bounds",new[]{rect.Left,rect.Bottom,rect.Right,rect.Top},
                  "circle_in_projection_page_mm",LeaderCircleDiagnostic(geometry as TFlex.Model.Model2D.CircleGeometry),
                  "line_in_projection_page_mm",line==null?null:D("start",new[]{line.X1,line.Y1},"end",new[]{line.X2,line.Y2},"view_scale",view.Scale.Value),
                  "arc_in_projection_page_mm",arc==null?null:D("center",new[]{arc.CenterX,arc.CenterY},"radius",arc.Radius,
                    "start",new[]{arc.StartX,arc.StartY},"end",new[]{arc.EndX,arc.EndY},"view_scale",view.Scale.Value));
              }).ToArray(),
              "body_ids",new ProjectionOutlineArray(view).Cast<ProjectionOutline>().Select(edge=>edge.GetBodyObjectID()).Distinct().ToArray(),
              "source_page",view.SourcePage==null?null:view.SourcePage.Name)).ToArray(),
            "view_symbols",d.GetViewSymbols().OfType<TFlex.Model.Model2D.SimpleViewSymbol>().Select(symbol=>D(
              "text",symbol.TopNote,"page",symbol.Page==null?null:symbol.Page.Name,
              "point",new[]{symbol.Point.X,symbol.Point.Y})).ToArray(),
            "leaders",d.GetLeaderNotes().Cast<TFlex.Model.Model2D.LeaderNote>().Select(note=>D("object_id",note.ObjectId.ToString(),"text",note.TextOnLeader,
              "page",note.Page==null?null:note.Page.Name,"visible",note.Visible,
              "arrow_point",new[]{note.ArrowPoint.X,note.ArrowPoint.Y},
               "arrow_type",ReadArrowValue(()=>note.ArrowType),
               "arrow_own_size",ReadArrowValue(()=>note.ArrowOwnSize),
               "arrow_size",ReadArrowValue(()=>note.ArrowSize.Value),
               "page_default_arrow_size",ReadArrowValue(()=>note.Page.DefaultArrowSize.Value),
              "leader_point",new[]{note.LeaderPoint.X,note.LeaderPoint.Y},
              "linked_outline_count",views.Sum(view=>new ProjectionOutlineArray(view).Cast<ProjectionOutline>().Count(outline=>note.DependsOn(outline))),
              "linked_end_circles",views.SelectMany(view=>new ProjectionOutlineArray(view).Cast<ProjectionOutline>())
                .Where(outline=>note.DependsOn(outline)).Select(outline=>LeaderCircleDiagnostic(outline.Geometry as TFlex.Model.Model2D.CircleGeometry)).Where(circle=>circle!=null).ToArray())).ToArray(),
            "dimensions",d.GetDimensions().Cast<TFlex.Model.Model2D.Dimension>()
              .Select(dim=>{
                var rect=dim.BoundRect;
                var dimensionEvidence=WithCircularArrowEvidence(dim,D("object_id",dim.ObjectId.ToString(),"native_type",dim.GetType().Name,"page",dim.Page==null?null:dim.Page.Name,"value",dim.Value.Value,"value_text",dim.ValueText,"prefix_symbol",dim is TFlex.Model.Model2D.CircularDimension?((TFlex.Model.Model2D.CircularDimension)dim).PrefixSymbol.ToString():null,"circular_units",dim is TFlex.Model.Model2D.CircularDimension?((TFlex.Model.Model2D.CircularDimension)dim).Units.ToString():null,"circular_type",dim is TFlex.Model.Model2D.CircularDimension?((TFlex.Model.Model2D.CircularDimension)dim).CircularDimType.ToString():null,
                  "bounds_in_page_mm",new[]{rect.Left,rect.Bottom,rect.Right,rect.Top},
                  "linked_outline_count",views.Sum(view=>new ProjectionOutlineArray(view).Cast<ProjectionOutline>().Count(outline=>dim.DependsOn(outline))),
                  "linked_to_view_outline",views.Any(view=>new ProjectionOutlineArray(view).Cast<ProjectionOutline>().Any(outline=>dim.DependsOn(outline)))));
                if(dim is TFlex.Model.Model2D.AngularDimension) {
                  dimensionEvidence["linked_section_lines"]=views.OfType<ProjectionWithSection>()
                    .SelectMany(section=>new ProjectionOutlineArray(section).Cast<ProjectionOutline>())
                    .Where(outline=>dim.DependsOn(outline))
                    .Select(outline=>outline.Geometry as TFlex.Model.Model2D.LineGeometry).Where(line=>line!=null)
                    .Select(line=>D("start",new[]{line.X1,line.Y1},"end",new[]{line.X2,line.Y2})).ToArray();
                }
                if(dim is TFlex.Model.Model2D.AngularDimension&&dim.Page!=null)
                  dimensionEvidence["linked_free_nodes_on_dimension_page"]=d.GetNodes().OfType<TFlex.Model.Model2D.FreeNode>()
                    .Where(node=>node.Page!=null&&node.Page.ObjectId.Equals(dim.Page.ObjectId)&&dim.DependsOn(node))
                    .Select(AngularTextAnchorEvidence).ToArray();
                return dimensionEvidence;
              }).ToArray());
          if(views.Any(view=>new ProjectionOutlineArray(view).Length==0||
             (view is ProjectionWithSection&&new ProjectionAreaArray(view).Length==0))){
            row["status"]="verification_failed";row["error_code"]="EMPTY_DRAWING_PROJECTION";
          }
          if(operation=="create_flange_drawing"&&Obj(args,"end_diameter")!=null&&
             !d.GetDimensions().Cast<TFlex.Model.Model2D.Dimension>().Any(dim=>
               views.Any(view=>new ProjectionOutlineArray(view).Cast<ProjectionOutline>().Any(outline=>dim.DependsOn(outline))))){
            row["status"]="verification_failed";row["error_code"]="DRAWING_DIMENSION_MISSING_AFTER_COMMIT";
          }
          if(operation=="create_flange_drawing"&&Obj(args,"section_linear")!=null&&
             !d.GetDimensions().OfType<TFlex.Model.Model2D.LinearDimension>().Any(dim=>
               views.OfType<ProjectionWithSection>().Any(view=>new ProjectionOutlineArray(view).Cast<ProjectionOutline>().Any(outline=>dim.DependsOn(outline))))){
            row["status"]="verification_failed";row["error_code"]="SECTION_LINEAR_MISSING_AFTER_COMMIT";
          }
          if(operation=="create_flange_drawing"&&Obj(args,"section_between")!=null&&
             !d.GetDimensions().OfType<TFlex.Model.Model2D.LinearDimension>().Any(dim=>
               views.OfType<ProjectionWithSection>().Any(view=>
                 new ProjectionOutlineArray(view).Cast<ProjectionOutline>().Count(outline=>dim.DependsOn(outline))>=2))){
            row["status"]="verification_failed";row["error_code"]="SECTION_BETWEEN_MISSING_AFTER_COMMIT";
          }
          if(operation=="add_end_leader") {
            var end=FindDrawingView(d,args,false);
            var target=FindEndLeaderCircle(end,endLeaderSettings,row);
            var note=d.GetLeaderNotes().OfType<TFlex.Model.Model2D.LeaderNote>().SingleOrDefault(item=>item.ObjectId.Equals(endLeaderNote.ObjectId));
            bool verified=note!=null&&note.Page!=null&&end.SourcePage!=null&&note.Page.ObjectId.Equals(end.SourcePage.ObjectId)&&
              note.TextOnLeader==S(endLeaderSettings,"text")&&note.DependsOn(target)&&
              views.Sum(view=>new ProjectionOutlineArray(view).Cast<ProjectionOutline>().Count(outline=>note.DependsOn(outline)))==1;
            row["end_leader_evidence"]=D("verified",verified,"object_id",note==null?null:note.ObjectId.ToString(),
              "source_page",end.SourcePage==null?null:end.SourcePage.Name,"circle",LeaderCircleDiagnostic(target.Geometry as TFlex.Model.Model2D.CircleGeometry));
            if(!verified){row["status"]="verification_failed";row["error_code"]="LEADER_CONTOUR_UNCONFIRMED_AFTER_COMMIT";}
          }
          if(operation=="create_flange_drawing"&&Obj(args,"end_leader")!=null&&
             !d.GetLeaderNotes().Cast<TFlex.Model.Model2D.LeaderNote>().Any(note=>
               note.TextOnLeader==S(Obj(args,"end_leader"),"text")&&
               views.Any(view=>new ProjectionOutlineArray(view).Cast<ProjectionOutline>().Any(outline=>note.DependsOn(outline))))){
            row["status"]="verification_failed";row["error_code"]="LEADER_MISSING_AFTER_COMMIT";
          }
          if(operation=="add_section_linear_dimension") {
            var target=FindSectionLine(FindDrawingView(d,args,true),Obj(args,"section_linear"));
            double expectedLength=Positive(Obj(args,"section_linear"),"length_mm");
            if(!d.GetDimensions().OfType<TFlex.Model.Model2D.LinearDimension>().Any(dim=>
              dim.DependsOn(target)&&Math.Abs(dim.Value.Value-expectedLength)<0.001)){
              row["status"]="verification_failed";row["error_code"]="SECTION_LINEAR_MISSING_AFTER_COMMIT";
            }
          }
          if(endLinearEvidence!=null) {
            ((Dictionary<string,object>)row["drawing_evidence"])["end_linear"]=endLinearEvidence;
            var view=FindDrawingView(d,args,false);
            var target=FindSectionLine(view,endLinearSettings,"END_LINEAR_OUTLINE_NOT_UNIQUE_AFTER_COMMIT");
            var dimension=d.GetDimensions().OfType<TFlex.Model.Model2D.LinearDimension>()
              .SingleOrDefault(dim=>dim.ObjectId.Equals(endLinearDimension.ObjectId));
            double? actual=dimension==null?(double?)null:dimension.Value.Value;
            bool linked=dimension!=null&&view.ObjectId.Equals(endLinearView.ObjectId)&&dimension.DependsOn(target);
            bool verified=linked&&actual.HasValue&&Math.Abs(actual.Value-Positive(endLinearSettings,"length_mm"))<0.001;
            endLinearEvidence["dimension_id"]=dimension==null?null:dimension.ObjectId.ToString();
            endLinearEvidence["value_mm"]=actual;
            endLinearEvidence["linked_to_outline"]=linked;
            endLinearEvidence["verified"]=verified;
            if(!verified){row["status"]="verification_failed";row["error_code"]="END_LINEAR_MISSING_AFTER_COMMIT";}
          }
          if(operation=="add_section_between_dimension"&&contourExtent!=null) {
            if(!d.GetDimensions().OfType<TFlex.Model.Model2D.LinearDimension>().Any(dim=>
                dim.DependsOn(firstSectionOutline)&&dim.DependsOn(secondSectionOutline)&&
                Math.Abs(dim.Value.Value-Positive(contourExtent,"expected_mm"))<0.001&&HasSectionPrefix(dim,contourExtent))){
              row["status"]="verification_failed";row["error_code"]="DRAWING_EXTENT_MISSING_AFTER_COMMIT";
            }
          }
          if(operation=="add_section_between_dimension"&&contourExtent==null) {
            var section=FindDrawingView(d,args,true);
            var settings=Obj(args,"section_between");
            var first=FindSectionLine(section,Obj(settings,"first"));
            var second=FindSectionLine(section,Obj(settings,"second"));
            double expectedBetween=Positive(settings,"expected_mm");
            if(!d.GetDimensions().OfType<TFlex.Model.Model2D.LinearDimension>().Any(dim=>
              dim.DependsOn(first)&&dim.DependsOn(second)&&Math.Abs(dim.Value.Value-expectedBetween)<0.001&&HasSectionPrefix(dim,settings))){
              row["status"]="verification_failed";row["error_code"]="SECTION_BETWEEN_MISSING_AFTER_COMMIT";
            }
          }
          if(operation=="add_end_diameter_dimension") {
            var view=FindDrawingView(d,args,false);
            double expectedDiameter=Positive(Obj(args,"end_diameter"),"diameter_mm");
            if(!d.GetDimensions().OfType<TFlex.Model.Model2D.CircularDimension>().Any(dim=>
              Math.Abs(dim.Value.Value-expectedDiameter)<0.001&&
              new ProjectionOutlineArray(view).Cast<ProjectionOutline>().Any(outline=>dim.DependsOn(outline)))){
              row["status"]="verification_failed";row["error_code"]="DIAMETER_MISSING_AFTER_COMMIT";
            }
          }
          if(operation=="add_end_radial_dimension") {
            var view=FindDrawingView(d,args,false);var settings=Obj(args,"end_radial");
            var arc=FindEndArc(view,settings);
            if(!d.GetDimensions().OfType<TFlex.Model.Model2D.CircularDimension>().Any(dim=>dim.DependsOn(arc)&&Math.Abs(dim.Value.Value-Positive(settings,"radius_mm"))<0.001)){
              row["status"]="verification_failed";row["error_code"]="RADIAL_MISSING_AFTER_COMMIT";
            }
          }
          if(operation=="add_section_angular_dimension") {
            var section=FindDrawingView(d,args,true);
            var settings=Obj(args,"section_angular");
            var first=FindSectionLine(section,Obj(settings,"first"));var second=FindSectionLine(section,Obj(settings,"second"));
            var matching=d.GetDimensions().OfType<TFlex.Model.Model2D.AngularDimension>().FirstOrDefault(dim=>
              dim.DependsOn(first)&&dim.DependsOn(second)&&Math.Abs(dim.Value.Value-N(settings,"expected_deg"))<0.001);
            if(matching==null){
              row["status"]="verification_failed";row["error_code"]="ANGLE_MISSING_AFTER_COMMIT";
            } else if(angularTextAnchor!=null) {
              bool verified=VerifyAngularTextAnchor(d,section.SourcePage,matching,angularTextAnchor,angularTextAnchorPosition);
              ((Dictionary<string,object>)row["drawing_evidence"])["section_angular_text_anchor"]=D(
                "verified",verified,"dimension_id",matching.ObjectId.ToString(),"node",AngularTextAnchorEvidence(angularTextAnchor));
              if(!verified){row["status"]="verification_failed";row["error_code"]="ANGLE_TEXT_ANCHOR_MISSING_AFTER_COMMIT";}
            }
          }
        }
        string modelError=created==null?null:GeometrySafety.AfterMutationError(expectedResult,before as Dictionary<string,object>,row["measurement"] as Dictionary<string,object>);
        if(modelError!=null) {
          row["status"]="verification_failed";row["error_code"]=modelError;
          row["model_evidence"]=D("scope","model","verified",false,"error_code",modelError);
          row["geometry_error"]=modelError+": whole-model native geometry diagnostics are present after builder; result-scoped validity does not establish model preservation. Changes may be committed.";
        }
        if(created!=null)row["created_ref"]=Ref(created,ReferenceKind(created));
        var evidence=ResultEvidence(expectedResult,created,d);
        if(operation=="create_arc_line_profile") {
          evidence["verified"]=ArcLineSheetValid(created as AreaProfile);
          evidence["verification"]="Closed native sheet contour on Top.";
        }
        row["result_evidence"]=evidence;
        scoped["model"]=D("before",before,"after",row["measurement"]);
        if(generatedTool!=null)scoped["tool"]=D("before",toolMeasurement,"after",MeasureSelected(d,generatedTool,Ref(generatedTool,"operation"),"tool"),"origin","generated_by_operation");
        var resultMeasurement=created==null?D("scope","result","result_kind","document","document",DocInfo(d),"valid",!d.IsDisposed):MeasureSelected(d,created,(Dictionary<string,object>)row["created_ref"],"result");
        scoped["result"]=D("after",resultMeasurement);
        if(preparedHelix!=null) {
          var helixProof=HelicalGeometry.Inspect((Operation)created,preparedHelix);row["helical_verification"]=helixProof;
          if(!Convert.ToBoolean(helixProof["sampled_verified"])) {row["status"]="verification_failed";evidence["verified"]=false;row["geometry_error"]="Sampled BRep helicity/placement checks failed; geometry may have been committed. Do not repeat blindly.";}
        }
        if((expectedResult=="curve"||expectedResult=="surface")&&!Convert.ToBoolean(resultMeasurement["valid"])) {
          row["status"]="verification_failed";row["geometry_error"]="Native curve/surface metrics or kernel diagnostics did not confirm the created result.";
        }
        evidence["verified"]=(bool)evidence["verified"]&&(bool)resultMeasurement["valid"];
        if(!(bool)evidence["verified"]) {
          row["status"]="verification_failed";row["geometry_error"]="Result does not satisfy its declared geometry kind; model may have changed. Do not repeat blindly.";
        }
        if(sideBore!=null) {
          var sideBoreEvidence=(Dictionary<string,object>)row[SideBoreEvidenceKey];
          evidence["side_blind_bore"]=sideBoreEvidence;
          evidence["verified"]=(bool)evidence["verified"]&&(bool)sideBoreEvidence["verified"];
        }
        if(linearBoreArray!=null) {
          var arrayEvidence=(Dictionary<string,object>)row["linear_bore_array_evidence"];
          evidence["linear_bore_array"]=arrayEvidence;
          evidence["verified"]=(bool)evidence["verified"]&&(bool)arrayEvidence["verified"];
        }
        if(pocketDepth!=null) {
          var depthEvidence=(Dictionary<string,object>)row[pocketDepth.EvidenceKey];
          evidence[movePlateBore?"bore_move":"pocket_depth"]=depthEvidence;
          evidence["verified"]=(bool)evidence["verified"]&&(bool)depthEvidence["verified"];
        }
        if(viewMove!=null) {
          var moveEvidence=(Dictionary<string,object>)row["drawing_view_move_evidence"];
          evidence["drawing_view_move"]=moveEvidence;
          evidence["verified"]=(bool)evidence["verified"]&&(bool)moveEvidence["verified"];
        }
        if(diameterPlacement!=null) {
          var placementEvidence=(Dictionary<string,object>)row["drawing_diameter_placement_evidence"];
          evidence["drawing_diameter_placement"]=placementEvidence;
          evidence["verified"]=(bool)evidence["verified"]&&(bool)placementEvidence["verified"];
        }
        if(scaledReflow!=null) {
          var reflowEvidence=(Dictionary<string,object>)row["scaled_drawing_reflow_evidence"];
          evidence["scaled_drawing_reflow"]=reflowEvidence;
          evidence["verified"]=(bool)evidence["verified"]&&(bool)reflowEvidence["verified"];
        }
        if(perpendicularSection!=null) {
          var sectionEvidence=(Dictionary<string,object>)row["drawing_section_add_evidence"];
          evidence["drawing_section_add"]=sectionEvidence;
          evidence["verified"]=(bool)evidence["verified"]&&(bool)sectionEvidence["verified"];
        }
        if(viewScale!=null) {
          var scaleEvidence=(Dictionary<string,object>)row["drawing_view_scale_evidence"];
          evidence["drawing_view_scale"]=scaleEvidence;
          evidence["verified"]=(bool)evidence["verified"]&&(bool)scaleEvidence["verified"];
        }
        if(endLinearEvidence!=null) {
          evidence["end_linear"]=endLinearEvidence;
          evidence["verified"]=(bool)evidence["verified"]&&(bool)endLinearEvidence["verified"];
        }
        if(operation=="regenerate_document"&&row.ContainsKey("native_regenerate3d_result")&&!Convert.ToBoolean(row["native_regenerate3d_result"])) {
          row["status"]=GeometrySafety.RegenerationStatus(true,false);evidence["verified"]=false;
          row["geometry_error"]="REGENERATION_RETURNED_FALSE: result is unconfirmed; partial changes are possible. Inspect current state; no specific cause is established. Do not repeat blindly.";
        }
        var expected=Obj(args,"expected");
        if(expected!=null) {
          var measured=(Dictionary<string,object>)row["measurement"];var checks=new List<object>();bool valid=true;
          if(expected.ContainsKey("volume_mm3")){double actual=(double)measured["volume_mm3"],want=N(expected,"volume_mm3"),tol=N(expected,"tolerance_mm3",0.001);bool pass=Math.Abs(actual-want)<=tol;valid&=pass;checks.Add(D("quantity","volume_mm3","expected",want,"actual",actual,"tolerance",tol,"passed",pass));}
          if(expected.ContainsKey("body_count")){
            double want=N(expected,"body_count"),actual=Convert.ToDouble(measured["body_count"]);
            bool pass=want==actual;valid&=pass;
            checks.Add(D("quantity","body_count","expected",want,"actual",actual,"passed",pass));
          }
          if(expected.ContainsKey("size_mm")){var want=Vec(expected,"size_mm");var actual=(double[])measured["size_mm"];double tol=N(expected,"tolerance_mm",0.001);bool pass=Enumerable.Range(0,3).All(i=>Math.Abs(want[i]-actual[i])<=tol);valid&=pass;checks.Add(D("quantity","size_mm","expected",want,"actual",actual,"tolerance",tol,"passed",pass));}
          if(expected.ContainsKey("volume_delta_mm3")&&before!=null){double delta=(double)measured["volume_mm3"]-(double)((Dictionary<string,object>)before)["volume_mm3"];double want=N(expected,"volume_delta_mm3"),tol=N(expected,"tolerance_mm3",0.001);bool pass=Math.Abs(delta-want)<=tol;valid&=pass;checks.Add(D("quantity","volume_delta_mm3","actual",delta,"expected",want,"tolerance",tol,"passed",pass));}
          foreach(Dictionary<string,object> check in checks)check["scope"]="model";
          var resultMetrics=operation=="regenerate_document"?measured:(Dictionary<string,object>)resultMeasurement;string metricScope=operation=="regenerate_document"?"model":"result";
          foreach(string quantity in new[]{"length_mm","area_mm2"})if(expected.ContainsKey(quantity)) {
            double want=N(expected,quantity),tol=N(expected,quantity=="area_mm2"?"tolerance_mm2":"tolerance_mm",0.001);object actualValue;
            bool available=resultMetrics.TryGetValue(quantity,out actualValue)&&actualValue!=null;double actual=available?Convert.ToDouble(actualValue):double.NaN;
            bool pass=available&&!double.IsNaN(actual)&&!double.IsInfinity(actual)&&Math.Abs(actual-want)<=tol;valid&=pass;
            checks.Add(D("quantity",quantity,"scope",metricScope,"expected",want,"actual",available?actualValue:null,"tolerance",tol,"passed",pass));
          }
          foreach(string quantity in new[]{"min_mm","max_mm","origin_mm"})if(expected.ContainsKey(quantity)) {
            var want=Vec(expected,quantity);object actualValue;bool available=resultMetrics.TryGetValue(quantity,out actualValue)&&actualValue is double[];var actual=available?(double[])actualValue:null;double tol=N(expected,"tolerance_mm",0.001);
            bool pass=available&&Enumerable.Range(0,3).All(i=>Math.Abs(want[i]-actual[i])<=tol);valid&=pass;checks.Add(D("quantity",quantity,"scope",metricScope,"expected",want,"actual",actual,"tolerance",tol,"passed",pass));
          }
          row["checks"]=checks;if(!valid)row["status"]="verification_failed";
        }
      } catch(Exception e) {
        row["error"]=D("type",e.GetType().Name,"message",e.Message);row["status"]=committed?"committed_unverified":"failed";
         if(e.Data.Contains("test_bushing_measurement"))row["test_bushing_failed_measurement"]=e.Data["test_bushing_measurement"];
        if(e.Data.Contains("source_after_internal_regeneration")){row["error_code"]="SOURCE_GEOMETRY_INVALID_AFTER_INTERNAL_REGENERATION";row["source_after_internal_regeneration"]=e.Data["source_after_internal_regeneration"];}
        if(committed&&row.ContainsKey("model_evidence"))row["status"]="verification_failed"; // Preserve already measured model failure if later result inspection throws.
        if(closeEntered&&!closeConfirmed){row["status"]="outcome_unknown";row["partial_changes_possible"]=true;}
        if(stepExchangeEntered&&!stepExchangeReturned){
          row["status"]="outcome_unknown";row["partial_changes_possible"]=true;
          try{Touch(d);}catch(Exception touch){row["revision_error"]=touch.Message;}
        }
        if(S(row,"tower_slot_operand_restore")=="entered"){
          row["status"]="outcome_unknown";row["partial_changes_possible"]=true;
          try{Touch(d);}catch(Exception touch){row["revision_error"]=touch.Message;}
        }
        if(saveCopyEntered&&!saveCopyVerified){row["status"]="outcome_unknown";row["partial_changes_possible"]=true;}
        if(regenerateEntered&&!regenerateReturned){row["status"]=GeometrySafety.RegenerationStatus(false,null);row["native_call_returned"]=false;row["partial_changes_possible"]=true;try{Touch(d);}catch(Exception touch){row["revision_error"]=touch.Message;}}
        if(started){
          bool nativeCancelReturned=false;RollbackProof.Snapshot rollbackAfter=null;
          row["native_cancel_returned"]=false;
          try{transaction.NativePhase="cancel";d.CancelChanges();nativeCancelReturned=true;row["native_cancel_returned"]=true;
            transaction.NativePhase=null;
            rollbackAfter=CaptureRollbackSnapshot(d,transaction,rollbackBindings,true,row,"rollback_after");
          }catch(Exception rollback){row["rollback_error"]=rollback.Message;}
          var proof=RollbackProof.Evaluate(nativeCancelReturned,rollbackBefore,rollbackAfter,
            requires2DEvidence||(rollbackAfter!=null&&(bool)rollbackAfter.Facts["has_pages_or_projections"]));
          row["rollback"]=proof.Verified?"verified_against_snapshot":"unverified";
          var rollbackEvidence=D("verified",proof.Verified,"reason",proof.Reason,"scope","measured 3D model/input/context invariants; 2D state is outside this snapshot","revision_before",rollbackBefore==null?(object)null:rollbackBefore.RevisionStart,"revision_after_cancel",rollbackAfter==null?(object)null:rollbackAfter.RevisionStart,"ownership",transaction.Evidence());
          row["rollback_proof"]=rollbackEvidence;
          if(!proof.Verified){row["status"]="outcome_unknown";row["partial_changes_possible"]=true;}
          rollbackTransaction=null; // Proof interval ends before the explicit publication revision touch.
          try{Touch(d);row["document_after"]=DocInfo(d);}catch(Exception revisionError){
            row["rollback_revision_error"]=revisionError.Message;row["status"]="outcome_unknown";row["partial_changes_possible"]=true;row["rollback"]="unverified";
            if(proof.Verified){rollbackEvidence["verified"]=false;rollbackEvidence["reason"]="post_cancel_revision_unavailable";}
          }
        }else if(requires2DEvidence&&endChangesUnconfirmed){
          row["status"]="outcome_unknown";row["partial_changes_possible"]=true;
          row["rollback"]="unverified";row["rollback_proof"]=D("verified",false,"reason","native_end_changes_not_confirmed");
        }
      }
      finally {if(Object.ReferenceEquals(rollbackTransaction,transaction))rollbackTransaction=null;}
      row["finished"]=DateTime.UtcNow.ToString("o");Record(row);return row;
    }
    RollbackProof.Snapshot CaptureRollbackSnapshot(Document d,RollbackProof.Ownership transaction,List<RollbackBinding> bindings,bool rebind,Dictionary<string,object> row,string key) {
      // Require() always resolves the pinned document, never the currently active window.
      Func<long> readRevision=()=>{
        if(d==null||d.IsDisposed||!Object.ReferenceEquals(Require(),d))throw new InvalidOperationException("ROLLBACK_DOCUMENT_IDENTITY_MISMATCH");
        transaction.Validate(d,Instance,owner,S(row,"operation_id"),Register(d));return revisions[d];
      };
      var snapshot=RollbackProof.Capture(transaction,readRevision,()=>{
        var model=Measure(d,null);var inputs=new List<Dictionary<string,object>>();var contextPoints=new List<Dictionary<string,object>>();
        foreach(var binding in bindings){
          var reference=rebind?RollbackProof.Rebind(binding.Reference,transaction,revisions[d]):new Dictionary<string,object>(binding.Reference);
          var selected=Resolve(reference);
          RollbackProof.RequireSameObject(binding.Object,selected); // ID reuse is not restoration.
          if(binding.MeasureConsumedBoreOperand!=null)inputs.Add(binding.MeasureConsumedBoreOperand(selected));
          else if(binding.Measure)inputs.Add(binding.ThreadedBore==null?MeasureSelected(d,selected,reference,"rollback_input"):ThreadedBoreInput(binding.ThreadedBore,selected));
          else if(selected is Node3D)contextPoints.Add(MeasureSelected(d,selected,reference,"rollback_context_point"));
        }
        // TFlexAPI.xml: Document.GetPages. TFlexAPI3D.xml: Document3D.GetProjections.
        bool hasPagesOrProjections=d.GetPages().Any()||Document3D.GetProjections(d).Any();
        var facts=D("model",model,"inputs",inputs.ToArray(),"context",Context(),"context_points",contextPoints.ToArray(),"has_pages_or_projections",hasPagesOrProjections);
        string operationId=S(row,"id");
        var operationArgs=Obj(row,"args");
        if(operationId=="create_parametric_block"||operationId=="resize_parametric_block"||
           (operationId=="create_cylinder"&&operationArgs!=null&&operationArgs.ContainsKey("stock_ref")))
          facts["stock_variable_state"]=StockVariableState(d);
        if(operationId=="create_capsule_profile"||operationId=="resize_capsule_stock"||
           operationId=="extrude"&&operationArgs!=null&&operationArgs.ContainsKey("bind_capsule_thickness")||
           operationId=="create_cylinder"&&operationArgs!=null&&operationArgs.ContainsKey("stock_ref"))
          facts["capsule_variable_state"]=d.GetVariables().Where(variable=>variable.Name!=null&&
            variable.Name.StartsWith("Capsule",StringComparison.Ordinal)).OrderBy(variable=>variable.Name,StringComparer.Ordinal)
            .Select(variable=>D("name",variable.Name,"value",variable.RealValue,"id",variable.ObjectId.ToString())).ToArray();
        if(operationId=="resize_orthogonal_profile"||
           operationId=="create_polygon_profile"&&operationArgs!=null&&operationArgs.ContainsKey("bind_planar_coordinates"))
          facts["named_planar_variables"]=d.GetVariables().Where(variable=>variable.Name!=null&&
            (variable.Name.StartsWith("Contour",StringComparison.Ordinal)||variable.Name.StartsWith("LocalContour",StringComparison.Ordinal)))
            .OrderBy(variable=>variable.Name,StringComparer.Ordinal)
            .Select(variable=>D("name",variable.Name,"value",variable.RealValue,"id",variable.ObjectId.ToString())).ToArray();
        if(operationId=="resize_axial_section"||
           (operationId=="create_polygon_profile"&&operationArgs!=null&&(operationArgs.ContainsKey("bind_section_coordinates")||operationArgs.ContainsKey("bind_taper_coordinates")))||
           (operationId=="create_cylinder"&&operationArgs!=null&&operationArgs.ContainsKey("flange_ref")))
          facts["named_axial_section_variables"]=d.GetVariables().Where(variable=>
            variable.Name!=null&&(variable.Name.StartsWith("SectionRadius",StringComparison.OrdinalIgnoreCase)||
               variable.Name.StartsWith("SectionZ",StringComparison.OrdinalIgnoreCase)||
               variable.Name==FlangeCutterHalfHeight||variable.Name==FlangeCutterCenterZ))
            .OrderBy(variable=>variable.Name,StringComparer.Ordinal).Select(variable=>
              D("name",variable.Name,"value",variable.RealValue,"id",variable.ObjectId.ToString())).ToArray();
        return facts;
      },facts=>{
        var model=(Dictionary<string,object>)facts["model"];var inputs=(Dictionary<string,object>[])facts["inputs"];
        var points=(Dictionary<string,object>[])facts["context_points"];
        return !GeometrySafety.HasDiagnostics(model)&&((int)model["body_count"]==0||(bool)model["valid"])&&inputs.Concat(points).All(m=>!GeometrySafety.InvalidInput(m)&&!GeometrySafety.HasDiagnostics(m));
      });
      row[key]=D("document",DocInfo(d),"revision_read_start",snapshot.RevisionStart,"revision_read_end",snapshot.RevisionEnd,"healthy",snapshot.Healthy,"facts_sha256",snapshot.FactsSha256,"facts",snapshot.Facts,"ownership",transaction.Evidence());
      return snapshot;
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
    const double TestBushingTolerance=0.001;

    static Cylinder RequireTestBushingStock(Document document,BooleanOperation bore,Cylinder cutter) {
      // TFlexAPI3D.xml: BooleanOperation.FirstOperands, SecondOperands, and OperandsArray.Operand.Operation.
      if(bore==null||cutter==null||!bore.TopLevel||cutter.TopLevel||!cutter.Symmetry||
        bore.Function!=BooleanOperation.FunctionType.Subtract||bore.FirstOperands.Count!=1||bore.SecondOperands.Count!=1)
        throw new ArgumentException("The test bushing requires a sole top-level Subtract with one cylindrical cutter");
      var first=bore.FirstOperands[0];
      var second=bore.SecondOperands[0];
      var stock=first.Operation as Cylinder;
      if(stock==null||stock.TopLevel||!stock.Symmetry||stock.ObjectId.Equals(cutter.ObjectId)||
        second.Operation==null||!second.Operation.ObjectId.Equals(cutter.ObjectId)||first.KeepVisible||second.KeepVisible||
        !String.Equals(cutter.Name,bore.Name+"_tool",StringComparison.Ordinal)||Document3D.GetOperations(document).Count()!=3)
        throw new ArgumentException("The test bushing must consist of the existing hole Boolean and its two hidden cylinder operands");
      return stock;
    }

    // TFlexAPI3D.xml: BooleanOperation.FirstOperands/SecondOperands and Operand.Operation;
    // Block.XSize/YSize/ZSize; ModelFace.Surface and BaseCylinderSurface.Radius.
    static Operation RequireTestPlateStock(Document document,BooleanOperation bore,Cylinder cutter) {
      if(bore==null||cutter==null||!bore.TopLevel||cutter.TopLevel||!cutter.Symmetry||
        bore.Function!=BooleanOperation.FunctionType.Subtract||bore.FirstOperands.Count!=1||bore.SecondOperands.Count!=1)
        throw new ArgumentException("The test plate requires a sole top-level Subtract with one cylindrical cutter");
      var first=bore.FirstOperands[0];var second=bore.SecondOperands[0];var stock=first.Operation as Block;
      if(stock==null||stock.TopLevel||stock.ObjectId.Equals(cutter.ObjectId)||
        second.Operation==null||!second.Operation.ObjectId.Equals(cutter.ObjectId)||first.KeepVisible||second.KeepVisible||
        !String.Equals(cutter.Name,bore.Name+"_tool",StringComparison.Ordinal)||Document3D.GetOperations(document).Count()!=3)
        throw new ArgumentException("The test plate must consist of the existing hole Boolean and its hidden block and cylinder operands");
      return stock;
    }
    Dictionary<string,object> MeasureTestPlateSolid(Document document,Operation operation,double boreDiameter,
      Dictionary<string,object> measurement=null) {
      if(measurement==null)measurement=MeasureSelected(document,operation,Ref(operation,"operation"),"test_plate");
      double expectedVolume=(1600-Math.PI*boreDiameter*boreDiameter/4)*20;
      measurement["expected_volume_mm3"]=expectedVolume;
      bool valid=(bool)measurement["valid"]&&Convert.ToInt32(measurement["body_count"])==1&&
        MatchesTestBushingBounds(measurement,20,10)&&
        Math.Abs(Convert.ToDouble(measurement["volume_mm3"])-expectedVolume)<=TestBushingTolerance;
      if(valid&&boreDiameter>0) {
        var matchingWalls=operation.Geometry.Solid.Cast<ModelBody>().Single().Faces.Cast<ModelFace>().Where(face=>
          face.Valid&&face.Surface is BaseCylinderSurface).Select(face=>{
          var surface=(BaseCylinderSurface)face.Surface;var bounds=D("min_mm",null,"max_mm",null);
          AddBounds(bounds,face.FindBoundBox());return D("diameter_mm",surface.Radius*2000,"bounds",bounds);
        }).Where(wall=>Math.Abs((double)wall["diameter_mm"]-boreDiameter)<=TestBushingTolerance&&
          MatchesTestBushingBounds((Dictionary<string,object>)wall["bounds"],boreDiameter/2,10)).ToArray();
        measurement["bore_walls"]=matchingWalls;valid=matchingWalls.Length==1;
      }
      if(!valid) {var error=new InvalidOperationException("TEST_PLATE_GEOMETRY_MISMATCH");
        error.Data["test_plate_measurement"]=measurement;throw error;}
      return measurement;
    }

    static bool MatchesTestBushingBounds(Dictionary<string,object> measurement,double radius,double halfHeight) {
      var limits=new[]{radius,radius,halfHeight};
      var min=measurement["min_mm"] as double[];
      var max=measurement["max_mm"] as double[];
      return min!=null&&max!=null&&Enumerable.Range(0,3).All(i=>
        Math.Abs(min[i]+limits[i])<=TestBushingTolerance&&Math.Abs(max[i]-limits[i])<=TestBushingTolerance);
    }

    Dictionary<string,object> MeasureTestBushingSolid(Document document,Operation operation,double diameter,double height,double boreDiameter,
      Dictionary<string,object> measurement=null) {
      if(measurement==null)measurement=MeasureSelected(document,operation,Ref(operation,"operation"),"test_bushing");
      double expectedVolume=Math.PI/4*(diameter*diameter-boreDiameter*boreDiameter)*height;
      measurement["expected_volume_mm3"]=expectedVolume;
      bool valid=(bool)measurement["valid"]&&Convert.ToInt32(measurement["body_count"])==1&&
        MatchesTestBushingBounds(measurement,diameter/2,height/2)&&
        Math.Abs(Convert.ToDouble(measurement["volume_mm3"])-expectedVolume)<=TestBushingTolerance;
      if(valid&&boreDiameter>0) {
        // TFlexAPI3D.xml: ModelFace.Surface and BaseCylinderSurface.Radius.
        var matchingWalls=operation.Geometry.Solid.Cast<ModelBody>().Single().Faces.Cast<ModelFace>().Where(face=>
          face.Valid&&face.Surface is BaseCylinderSurface).Select(face=>{
          var surface=(BaseCylinderSurface)face.Surface;
          var bounds=D("min_mm",null,"max_mm",null);
          AddBounds(bounds,face.FindBoundBox());
          return D("diameter_mm",surface.Radius*2000,"bounds",bounds);
        }).Where(wall=>Math.Abs((double)wall["diameter_mm"]-boreDiameter)<=TestBushingTolerance&&
          MatchesTestBushingBounds((Dictionary<string,object>)wall["bounds"],boreDiameter/2,height/2)).ToArray();
        measurement["bore_walls"]=matchingWalls;
        valid=matchingWalls.Length==1;
      }
      if(!valid) {
        var error=new InvalidOperationException("TEST_BUSHING_GEOMETRY_MISMATCH");
        error.Data["test_bushing_measurement"]=measurement;
        throw error;
      }
      return measurement;
    }

    Dictionary<string,object> MeasureTestBoreOperand(Document document,BooleanOperation bore,Operation operand,bool stock,
      bool plate,double width,double height) {
      var measurement=MeasureSelected(document,operand,Ref(operand,"operation"),plate?"test_plate":"test_bushing");
      // Consumed primitives can lack their own BRep after opening GRB. Verify their native
      // parameters and operand link, and still require the live terminal Boolean BRep.
      if(S(measurement,"result_kind")=="empty"&&!GeometrySafety.HasDiagnostics(measurement))
        return ReadTestBoreOperandParameters(bore,operand,stock,plate,width,height);
      return plate?MeasureTestPlateSolid(document,operand,0,measurement):MeasureTestBushingSolid(document,operand,width,height,0,measurement);
    }

    // TFlexAPI3D.xml: BooleanOperation.FirstOperands/SecondOperands and Operand.Operation;
    // Cylinder.Diameter/Height, Block.XSize/YSize/ZSize and Primitive.Symmetry.
    static Dictionary<string,object> ReadTestBoreOperandParameters(BooleanOperation bore,Operation operand,bool stock,
      bool plate,double width,double height) {
      var operands=stock?bore.FirstOperands:bore.SecondOperands;
      var primitive=operand as Primitive;
      bool symmetric=primitive!=null&&primitive.Symmetry;
      var cylinder=operand as Cylinder;
      var block=operand as Block;
      var dimensions=plate&&block!=null?new[]{block.XSize.Value,block.YSize.Value,block.ZSize.Value}:
        !plate&&cylinder!=null?new[]{cylinder.Diameter.Value,cylinder.Height.Value}:new double[0];
      var expected=plate?new[]{width,width,height/2}:new[]{width,height/2};
      bool valid=!operand.TopLevel&&symmetric&&operands.Count==1&&operands[0].Operation!=null&&
        operands[0].Operation.ObjectId.Equals(operand.ObjectId)&&!operands[0].KeepVisible&&
        dimensions.Length==expected.Length&&expected.Select((value,index)=>Math.Abs(value-dimensions[index])<=TestBushingTolerance).All(match=>match);
      var evidence=D("result_kind","consumed_primitive_parameters","object_id",operand.ObjectId.ToString(),
        "operand_of",bore.ObjectId.ToString(),"operand_role",stock?"stock":"cutter","primitive_type",operand.GetType().Name,
        "symmetry",symmetric,"parameters_mm",dimensions,"expected_parameters_mm",expected,"valid",valid,
        "expected_volume_mm3",plate?width*width*height:Math.PI*width*width*height/4);
      if(!valid) {
        var error=new InvalidOperationException(plate?"TEST_PLATE_GEOMETRY_MISMATCH":"TEST_BUSHING_GEOMETRY_MISMATCH");
        error.Data[plate?"test_plate_measurement":"test_bushing_measurement"]=evidence;
        throw error;
      }
      return evidence;
    }

    void VerifyTestBoreResize(Document document,BooleanOperation bore,Operation stock,Cylinder cutter,bool plate,double diameter,
      Dictionary<string,object> evidence,string phase) {
      if(!(plate?RequireTestPlateStock(document,bore,cutter):(Operation)RequireTestBushingStock(document,bore,cutter)).ObjectId.Equals(stock.ObjectId))
        throw new InvalidOperationException("TEST_BUSHING_STOCK_CHANGED");
      evidence["cutter_"+phase]=MeasureTestBoreOperand(document,bore,cutter,false,false,diameter,22);
      if(plate||S((Dictionary<string,object>)evidence["stock"],"result_kind")=="consumed_primitive_parameters")
        evidence["stock_"+phase]=MeasureTestBoreOperand(document,bore,stock,true,plate,40,20);
      evidence[phase]=plate?MeasureTestPlateSolid(document,bore,diameter):MeasureTestBushingSolid(document,bore,40,20,diameter);
    }

    Workplane ProfilePlane(Document d,Dictionary<string,object> a) {
      if(a.ContainsKey("profile_workplane_ref")) {
        if(a.ContainsKey("plane"))throw new ArgumentException("Choose plane OR profile_workplane_ref");
        var plane=Resolve(Obj(a,"profile_workplane_ref")) as Workplane;
        if(plane==null)throw new ArgumentException("Workplane required");return plane;
      }
      string type=S(a,"plane","Top");if(!new[]{"Front","Back","Top","Bottom","Left","Right"}.Contains(type))throw new ArgumentException("Invalid standard plane");
      return new StandardWorkplane(d,(StandardWorkplane.StandardType)Enum.Parse(typeof(StandardWorkplane.StandardType),type));
    }
    Operation SolidSourceForFamily4(Dictionary<string,object> args) {
      var source=Resolve(Obj(args,"target_ref")) as Operation;
      if(source==null||!source.TopLevel||source.Geometry.Solid.Cast<BaseBody>().Count()!=1)throw new ArgumentException("TopLevel target with exactly one solid required");
      return source;
    }
    ModelFace ResolveFaceForFamily4(Dictionary<string,object> reference,Operation source) {
      if(S(reference,"kind")!="face"||Resolve(reference).ID!=source.ID)throw new ArgumentException("Face must reference target operation");
      int bodyIndex=(int)N(reference,"body_index",-1),faceIndex=(int)N(reference,"face_index",-1);
      var bodies=source.Geometry.Solid.Cast<ModelBody>().ToArray();
      if(bodyIndex<0||bodyIndex>=bodies.Length||faceIndex<0||faceIndex>=bodies[bodyIndex].Faces.Length)throw new ArgumentException("Face index out of range");
      return (ModelFace)bodies[bodyIndex].Faces[faceIndex];
    }
    const string ShaftSheetName="Учебный вал — обычные виды";
    static double[] PageBounds(Page page) {
      return new[]{page.Left.Value,page.Bottom.Value,page.Right.Value,page.Top.Value};
    }
    // TFlexAPI.xml: Fragment.GetVariables(Boolean) and FragmentVariableValue name/type/value properties.
    static Dictionary<string,object> FrameVerificationSnapshot(Page page,TFlex.Model.Model2D.Fragment fragment) {
      // Enumerate native values before sorting. The vendor collection can be enumerated,
      // but sorting it directly may call its unsupported ICollection.CopyTo.
      var variables=fragment.GetVariables(true)
        .Select(variable=>D("name",variable.Name,"is_external",CadApiCompatibility.IsExternal(fragment,variable),
          "text",variable.IsText?variable.TextValue:null,"number",variable.IsReal?(object)variable.RealValue.Value:null))
        .OrderBy(variable=>S(variable,"name"),StringComparer.Ordinal).ToArray();
      return D("id",fragment.ObjectId.ToString(),"path",fragment.FilePath,"page",page.Name,
        "diagnostic",FrameDiagnostic(fragment),"page_bounds",PageBounds(page),"variables",variables);
    }
    static string PhysicalFramePath(TFlex.Model.Model2D.Fragment fragment) {
      // TFlexAPI.xml: FileLink.FullFilePath resolves logical library references on other drives.
      var link=fragment.FileLink;
      return link==null||link.IsEmpty?null:link.FullFilePath;
    }
    static Dictionary<string,object> FrameDiagnostic(TFlex.Model.Model2D.Fragment fragment) {
      // TFlexAPI.xml: Fragment.Transformation, Fragment.FileLink, AffineMap.ToWCS.
      double x0=0,y0=0,x1=1,y1=0,x2=0,y2=1;
      using(var map=fragment.Transformation){map.ToWCS(ref x0,ref y0);map.ToWCS(ref x1,ref y1);map.ToWCS(ref x2,ref y2);}
      var link=fragment.FileLink;
      return D("visible",fragment.Visible,"link_is_empty",link==null?(object)null:link.IsEmpty,"link_is_embedded",link==null?(object)null:link.IsEmbedded,"link_is_original_format",link==null?(object)null:link.IsOriginalFormat,"mapped_basis",new[]{new[]{x0,y0},new[]{x1,y1},new[]{x2,y2}},"verification","diagnostic_only");
    }
    static object DrawingViewDiagnostic(TFlex.Model.Model2D.DrawingView view) {
      // TFlexAPI.xml: DrawingView.Transformation and AffineMap.ToWCS; diagnostics only.
      double x0=0,y0=0,x1=1,y1=0,x2=0,y2=1;
      using(var map=view.Transformation){map.ToWCS(ref x0,ref y0);map.ToWCS(ref x1,ref y1);map.ToWCS(ref x2,ref y2);}
      return D("page",view.Page==null?null:view.Page.Name,"shown_page",view.ShowPage==null?null:view.ShowPage.Name,"visible",view.Visible,"clipping",view.Clipping,"mapped_basis",new[]{new[]{x0,y0},new[]{x1,y1},new[]{x2,y2}});
    }
    static object ProjectionAreaDiagnostic(Projection view) {
      // TFlexAPI.xml: Area.GetContour, Contour.GetSegment and ContourSegment.Geometry.
      try {
        var areas=new List<object>();
        foreach(var item in new ProjectionAreaArray(view)) {
          var area=item as TFlex.Model.Model2D.Area;
          if(area==null)return D("status","unsupported_area_type");
          var contours=new List<object>();
          for(int i=0;i<area.ContourCount;i++) {
            var contour=area.GetContour(i);var segments=new List<object>();
            for(int j=0;j<contour.SegmentCount;j++) {
              var segment=contour.GetSegment(j);var line=segment.Geometry as TFlex.Model.Model2D.LineGeometry;
              segments.Add(D("type",segment.GeometryType.ToString(),"line",line==null?null:new[]{line.X1,line.Y1,line.X2,line.Y2}));
            }
            contours.Add(segments.ToArray());
          }
          areas.Add(contours.ToArray());
        }
        return D("status","candidate_unverified","areas",areas.ToArray());
      } catch(Exception error) {return D("status","unavailable","error",error.Message);}
    }
    // TFlexAPI.xml: Object2D.Page, Object2D.BoundRect, DrawingView.Page, DrawingView.ShowPage,
    // DrawingView.Visible/Clipping/Transformation and AffineMap.ToWCS.
    static Dictionary<string,object> AnnotationBoundsCandidate(Document document,Page sheet,TFlex.Model.Model2D.Dimension dimension,bool requireUnclippedView=false) {
      if(dimension.Page==null)return D("status","page_unknown");
      var rect=dimension.BoundRect;double[] values={rect.Left,rect.Bottom,rect.Right,rect.Top};
      if(!DrawingLayoutGeometry.IsUsableRectangle(values))return D("status","bounds_invalid");
      if(dimension.Page.ObjectId.Equals(sheet.ObjectId))return D("status","sheet_page","bounds_mm",values);
      var matches=document.GetDrawingViews().Where(view=>view.Page!=null&&view.ShowPage!=null&&view.Page.ObjectId.Equals(sheet.ObjectId)&&view.ShowPage.ObjectId.Equals(dimension.Page.ObjectId)).ToArray();
      if(matches.Length!=1)return D("status","view_mapping_ambiguous","matches",matches.Length);
      if(requireUnclippedView&&(!matches[0].Visible||matches[0].Clipping))return D("status","view_hidden_or_clipped");
      double[] xs={rect.Left,rect.Left,rect.Right,rect.Right},ys={rect.Bottom,rect.Top,rect.Bottom,rect.Top};
      using(var map=matches[0].Transformation)for(int i=0;i<4;i++)map.ToWCS(ref xs[i],ref ys[i]);
      if(xs.Concat(ys).Any(value=>Double.IsNaN(value)||Double.IsInfinity(value))||xs.Min()>=xs.Max()||ys.Min()>=ys.Max())return D("status","transform_invalid");
      return D("status","candidate_unverified","bounds_mm",new[]{xs.Min(),ys.Min(),xs.Max(),ys.Max()});
    }
    Dictionary<string,object> InspectProjectionVerification(Document drawing,Dictionary<string,object> request) {
      string drawingId=Register(drawing);
      long revision=revisions[drawing];
      if(drawingId!=S(request,"document_id")||revision!=N(request,"expected_revision",-1))
        throw new InvalidOperationException("DRAWING_PROJECTION_REVISION_MISMATCH");
      string viewId=S(request,"view_id");
      var views=SheetProjections(drawing).Where(view=>viewId==null||view.ObjectId.ToString()==viewId).ToArray();
      var openModels=OpenDocumentsByFile();
      var models=new Dictionary<Document,Dictionary<string,object>>();
      var perView=new Dictionary<string,object>();
      var outlines=new List<ProjectionOutline>();
      var viewRows=new List<object>();
      foreach(var view in views) {
        string id=view.ObjectId.ToString();
        var source=OpenProjectionSource(drawing,view);
        var model=source!=null&&S(source,"source_kind")=="same_document"?drawing:null;
        if(source!=null&&S(source,"source_kind")=="external_file") {
          var matches=openModels[S(source,"source_file")].Take(2).ToArray();
          if(matches.Length==1)model=matches[0];
        }
        var viewOutlines=new ProjectionOutlineArray(view).Cast<ProjectionOutline>().ToArray();
        outlines.AddRange(viewOutlines);
        viewRows.Add(D("object_id",id,"scale",view.Scale.Value,"projected_world_axes",ReadProjectedWorldAxes(view),
          "contours",viewOutlines.Select(ProjectionContour).ToArray()));
        if(model==null) {
          perView[id]=D("reason",source==null?"PROJECTION_SOURCE_UNCONFIRMED":"OPEN_PROJECTION_SOURCE_REQUIRED");
          continue;
        }
        Dictionary<string,object> modelReceipt;
        if(!models.TryGetValue(model,out modelReceipt)) {
          Register(model);
          long modelRevision=revisions[model];
          var measurement=Measure(model,null);
          if(revisions[model]!=modelRevision)throw new InvalidOperationException("DRAWING_PROJECTION_REVISION_MISMATCH");
          modelReceipt=D("source_document_id",Register(model),"source_revision",modelRevision,"measurement",measurement);
          models.Add(model,modelReceipt);
        }
        perView[id]=modelReceipt;
      }
      var dimensions=drawing.GetDimensions().OfType<TFlex.Model.Model2D.LinearDimension>().Select(dimension=>{
        var supports=outlines.Where(outline=>dimension.DependsOn(outline)).ToArray();
        return D("object_id",dimension.ObjectId.ToString(),"native_type","LinearDimension","value",dimension.Value.Value,
          "value_type",dimension.ValueType.ToString(),"manual_value_correction",dimension.ManualValueCorrection,
          "linked_outline_ids",supports.Select(outline=>outline.ObjectId.ToString()).ToArray(),
          "linear_node_supports",ReadLinearNodeSupports(dimension,supports));
      }).Where(dimension=>((string[])dimension["linked_outline_ids"]).Length>0).ToArray();
      if(revisions[drawing]!=revision||models.Any(model=>revisions[model.Key]!=Convert.ToInt64(model.Value["source_revision"])))
        throw new InvalidOperationException("DRAWING_PROJECTION_REVISION_MISMATCH");
      return D("status","succeeded","document_id",drawingId,"revision_read_start",revision,"revision_read_end",revision,
        "views",viewRows.ToArray(),"dimensions",dimensions,"projection_models",perView);
    }
    Dictionary<string,object> InspectFlangeDimensionLayout(Document document,bool includeContours,bool includeRenderedAnnotations,bool includeSectionAreas=false) {
      long revisionStart=revisions[document];
      // TFlexAPI.xml: Document.GetPages, Page.Left/Bottom/Right/Top, ModelObjectCollection`1.GetEnumeratorT.
      // TFlexAPI3D.xml: Document3D.GetProjections, Projection.SourcePage.
      var pages=document.GetPages().Where(page=>page.Name==FlangeSheetName).ToArray();
      if(pages.Length!=1)throw new InvalidOperationException(pages.Length==0?"DRAWING_PAGE_NOT_FOUND":"DRAWING_PAGE_AMBIGUOUS");
      var sheet=pages[0];
      var projections=FlangeProjections(document);
      var projectionPages=projections.Select(view=>view.SourcePage)
        .Where(page=>page!=null).Select(page=>page.ObjectId).ToArray();
      var sheetDrawingViews=document.GetDrawingViews().Where(view=>view.Page!=null&&view.Page.ObjectId.Equals(sheet.ObjectId)
        &&view.ShowPage!=null).ToArray();
      var drawingViewPages=sheetDrawingViews.Select(view=>view.ShowPage.ObjectId).ToArray();
      double[] sheetBounds={sheet.Left.Value,sheet.Bottom.Value,sheet.Right.Value,sheet.Top.Value};
      if(!DrawingLayoutGeometry.IsUsableRectangle(sheetBounds))sheetBounds=null;
      var frame=FlangeFrameBoundsCandidate(document,sheet,sheetBounds);
      var frameBounds=frame.ContainsKey("bounds_mm")?(double[])frame["bounds_mm"]:null;
      var titleBlockBounds=DrawingLayoutGeometry.NominalTitleBlock(frameBounds);
      var titleBlock=titleBlockBounds==null?D("status","unknown","reason","frame_bounds_unavailable"):
        D("status","candidate_unverified","basis",frameBounds[2]<300?"nominal_stock_a4_title_block":"nominal_stock_a3_title_block","bounds_mm",titleBlockBounds);
      var views=projections.Select(view=>{
        var placement=FlangeViewPlacement(view,sheetBounds,frameBounds,titleBlockBounds);
        var wrappers=sheetDrawingViews.Where(drawing=>view.SourcePage!=null&&
          drawing.ShowPage.ObjectId.Equals(view.SourcePage.ObjectId)).ToArray();
        if(wrappers.Length==1)placement["drawing_view_object_id"]=wrappers[0].ObjectId.ToString();
        return placement;
      }).ToArray();
      if(includeContours)for(int i=0;i<views.Length;i++) {
        var view=projections[i];
        views[i]["scale"]=view.Scale.Value;
        views[i]["contours"]=new ProjectionOutlineArray(view).Cast<ProjectionOutline>().Select(ProjectionContour).ToArray();
        views[i]["projected_world_axes"]=ReadProjectedWorldAxes(view);
      }
      if(includeSectionAreas)for(int i=0;i<views.Length;i++) {
        var section=projections[i] as ProjectionWithSection;
        if(section==null)continue;
        views[i]["scale"]=section.Scale.Value;
        views[i]["hatch_enabled"]=section.UseHatch;
        views[i]["area_geometry_candidate"]=ProjectionAreaDiagnostic(section);
      }
      var outlines=projections.SelectMany(view=>new ProjectionOutlineArray(view).Cast<ProjectionOutline>()).ToArray();
      var pitchCenterlines=document.GetObjects().OfType<TFlex.Model.Model2D.ConstructionOutline>()
        .Where(outline=>outline.Page!=null&&projectionPages.Contains(outline.Page.ObjectId)&&IsPitchCenterline(outline))
        .Select(outline=>new {
          Outline=outline,
          View=projections.Single(view=>view.SourcePage!=null&&view.SourcePage.ObjectId.Equals(outline.Page.ObjectId)),
          Supports=PitchConstructionSupports(outline.Construction,outlines)
        }).Where(line=>line.Supports.Length==3).ToArray();
      var placementNodes=includeContours?document.GetObjects().OfType<TFlex.Model.Model2D.FreeNode>().ToArray():new TFlex.Model.Model2D.FreeNode[0];
      var dimensions=new List<object>();
      var renderable=new List<TFlex.Model.Model2D.Object2D>();
      int excluded=0;
      foreach(TFlex.Model.Model2D.Dimension dimension in document.GetDimensions()) {
        var page=dimension.Page;
        bool onSheet=page!=null&&page.ObjectId.Equals(sheet.ObjectId);
        bool onProjection=page!=null&&projectionPages.Contains(page.ObjectId);
        if(page!=null&&!onSheet&&!onProjection&&!drawingViewPages.Contains(page.ObjectId)){excluded++;continue;}
        renderable.Add(dimension);
        Dictionary<string,object> candidate;
        try{candidate=AnnotationBoundsCandidate(document,sheet,dimension,true);}
        catch(Exception error){candidate=D("status","bounds_unavailable","error",error.GetType().Name);}
        var bounds=candidate.ContainsKey("bounds_mm")?(double[])candidate["bounds_mm"]:null;
        var linear=dimension as TFlex.Model.Model2D.LinearDimension;
        var attachedOutlines=outlines.Where(outline=>dimension.DependsOn(outline)).ToArray();
        if(dimension is TFlex.Model.Model2D.CircularDimension) {
          var circle=dimension.Parents.Select(parent=>parent.Object)
            .OfType<TFlex.Model.Model2D.CircleConstruction>().FirstOrDefault();
          var explicitSupports=PitchConstructionSupports(circle,outlines);
          if(explicitSupports.Length==3)attachedOutlines=explicitSupports;
        }
        var supports=attachedOutlines.Select(outline=>outline.ObjectId.ToString()).ToArray();
        dimensions.Add(D("object_id",dimension.ObjectId.ToString(),"native_type",dimension.GetType().Name,"page",page==null?null:page.Name,
          "linear_prefix",linear==null?null:linear.PrefixSymbol.ToString(),
          "linear_node_supports",linear==null||!includeContours?null:ReadLinearNodeSupports(linear,attachedOutlines),
          // TFlexAPI.xml: P:TFlex.Model.Model2D.Dimension.Offset1.
          "linear_offset_mm",linear==null?(double?)null:linear.Offset1,
          "value",dimension.Value.Value,"value_type",dimension.ValueType.ToString(),
          "manual_value_correction",dimension.ManualValueCorrection,"linked_outline_count",supports.Length,"linked_outline_ids",supports,
          "placement_node_ids",dimension is TFlex.Model.Model2D.CircularDimension&&includeContours?
            placementNodes.Where(node=>node.Page!=null&&page!=null&&node.Page.ObjectId.Equals(page.ObjectId)&&
              dimension.DependsOn(node)).Select(node=>node.ObjectId.ToString()).ToArray():new string[0],
          "membership",onSheet?"sheet_page":page==null?"unknown":onProjection?"projection_page":"drawing_view_page",
          "sheet_bounds_candidate",candidate,
          "sheet_placement",RectanglePlacement(sheetBounds,bounds,onSheet),
          "frame_placement",RectanglePlacement(frameBounds,bounds,false),
          "title_block_placement",DrawingLayoutGeometry.TitleBlockPlacement(titleBlockBounds,bounds)));
      }
      string sheetName=sheet.Name;
      var notes=document.GetLeaderNotes().Cast<TFlex.Model.Model2D.LeaderNote>()
        .Where(note=>note.Page!=null&&(note.Page.ObjectId.Equals(sheet.ObjectId)||
          projectionPages.Contains(note.Page.ObjectId)||drawingViewPages.Contains(note.Page.ObjectId))).ToArray();
      renderable.AddRange(notes);
      var leaderBindings=notes.Select(note=>D("object_id",note.ObjectId.ToString(),"text",note.TextOnLeader,"arrow_type",ReadArrowValue(()=>note.ArrowType),
          "linked_outline_count",outlines.Count(outline=>note.DependsOn(outline)))).ToArray();
      var pitchCenterlineEvidence=pitchCenterlines.Select(line=>ReadPitchCenterline(line.Outline,line.View,line.Supports,
        pitchCenterlines.Count(other=>other.View.ObjectId.Equals(line.View.ObjectId))==1?notes:null)).ToArray();
      var texts=document.GetObjects().OfType<TFlex.Model.Model2D.LineText>()
        .Where(label=>label.Page!=null&&(projectionPages.Contains(label.Page.ObjectId)||label.Page.ObjectId.Equals(sheet.ObjectId))).ToArray();
      renderable.AddRange(texts);
      var sectionSymbols=document.GetObjects().OfType<TFlex.Model.Model2D.SectionViewSymbol>()
        .Where(symbol=>symbol.Page!=null&&symbol.Page.ObjectId.Equals(sheet.ObjectId)).ToArray();
      if(includeRenderedAnnotations)renderable.AddRange(sectionSymbols);
      // TFlexAPI.xml: SectionViewSymbol.Nodes and Node.AbsX/AbsY.
      var sectionMarks=includeContours?sectionSymbols.Select(symbol=>D("object_id",symbol.ObjectId.ToString(),
        "points_mm",(symbol.Nodes??new TFlex.Model.Model2D.Node[0]).Where(node=>node!=null)
          .Select(node=>new[]{node.AbsX,node.AbsY}).ToArray())).ToArray():null;
      var labels=texts.Select(label=>D("object_id",label.ObjectId.ToString(),"text",label.TextValue,"page",label.Page.Name,
          "position_mm",new[]{label.AbsX,label.AbsY})).ToArray();
      var centerlineIds=new HashSet<string>(pitchCenterlines.Select(line=>line.Outline.ObjectId.ToString()));
      if(includeRenderedAnnotations)renderable.AddRange(pitchCenterlines.Select(line=>line.Outline));
      var ink=includeRenderedAnnotations?InspectAnnotationInk(document,sheet,sheetBounds,renderable,centerlineIds):null;
      bool sameDocument=Object.ReferenceEquals(document,Require());
      long revisionEnd=revisions[document];
      if(!sameDocument||revisionStart!=revisionEnd)throw new InvalidOperationException("DRAWING_LAYOUT_DOCUMENT_CHANGED");
      return D("status","succeeded","instance_id",Instance,"document_id",documents[document],
        "revision_read_start",revisionStart,"revision_read_end",revisionEnd,"page_name",sheetName,
        "sheet_bounds_mm",sheetBounds,"frame_bounds_candidate",frame,"title_block_bounds_candidate",titleBlock,
        "views",views,"dimensions",dimensions,"excluded_other_page_count",excluded,"leader_bindings",leaderBindings,
        "leaders","not_checked","labels",labels,"section_marks",sectionMarks,"collisions","not_checked","rendered_annotation_ink",ink,
        "pitch_centerlines",pitchCenterlineEvidence);
    }
    static Dictionary<string,object> InspectAnnotationInk(Document document,Page sheet,double[] bounds,List<TFlex.Model.Model2D.Object2D> annotations,HashSet<string> centerlineIds) {
      const int pixelsPerMm=5;
      if(bounds==null||annotations.Count>100||(bounds[2]-bounds[0])>600||(bounds[3]-bounds[1])>450)
        return D("status","unavailable","reason","render_limit");
      var views=document.GetDrawingViews().Where(view=>view.Page!=null&&view.Page.ObjectId.Equals(sheet.ObjectId)&&view.ShowPage!=null).ToArray();
      var masks=new List<DrawingAnnotationInk.Mask>();
      var unavailable=new List<object>();
      using(var bitmap=new System.Drawing.Bitmap((int)Math.Ceiling((bounds[2]-bounds[0])*pixelsPerMm),
        (int)Math.Ceiling((bounds[3]-bounds[1])*pixelsPerMm),System.Drawing.Imaging.PixelFormat.Format32bppRgb)) {
        foreach(var annotation in annotations) {
          try {
            if(annotation.Page==null)throw new InvalidOperationException("annotation_page_unknown");
            var mappings=views.Where(view=>view.ShowPage.ObjectId.Equals(annotation.Page.ObjectId)).ToArray();
            bool onSheet=annotation.Page.ObjectId.Equals(sheet.ObjectId);
            if(!onSheet&&(mappings.Length!=1||!mappings[0].Visible||mappings[0].Clipping))
              throw new InvalidOperationException("annotation_mapping_unavailable");
            var mask=DrawingAnnotationInk.Read(annotation,onSheet?null:mappings[0],bitmap,bounds);
            if(mask.Pixels.Length<4||mask.Pixels.Length>bitmap.Width*bitmap.Height/4)
              throw new InvalidOperationException("annotation_ink_unavailable");
            masks.Add(mask);
          } catch(Exception error) {unavailable.Add(D("object_id",annotation.ObjectId.ToString(),"reason",error.Message));}
        }
      }
      var overlaps=new List<object>();
      var centerlineContacts=new List<object>();
      for(int i=0;i<masks.Count;i++)for(int j=0;j<i;j++) {
        var shared=DrawingAnnotationInk.SharedPixels(masks[i],masks[j]);
        if(shared.Length>0) {
          int width=(int)Math.Ceiling((bounds[2]-bounds[0])*pixelsPerMm);
          var contacts=centerlineIds.Contains(masks[i].Id)||centerlineIds.Contains(masks[j].Id)?centerlineContacts:overlaps;
          contacts.Add(D("object_ids",new[]{masks[j].Id,masks[i].Id},"shared_pixels",shared.Length,
            "kind",DrawingAnnotationInk.ContactKind(shared,width),
            "bounds_mm",new[]{bounds[0]+shared.Min(p=>p%width)/(double)pixelsPerMm,
              bounds[3]-shared.Max(p=>p/width)/(double)pixelsPerMm,bounds[0]+shared.Max(p=>p%width)/(double)pixelsPerMm,
              bounds[3]-shared.Min(p=>p/width)/(double)pixelsPerMm}));
        }
      }
      return D("status",unavailable.Count==0?"checked":masks.Count>0?"partial":"unavailable",
        "pixels_per_mm",pixelsPerMm,"assessed",masks.Select(mask=>D("object_id",mask.Id,"ink_pixels",mask.Pixels.Length)).ToArray(),
        "unassessed",unavailable.ToArray(),"overlaps",overlaps.ToArray(),"centerline_contacts",centerlineContacts.ToArray());
    }
    static Dictionary<string,object> FlangeViewPlacement(Projection view,double[] sheetBounds,double[] frameBounds,double[] titleBlockBounds) {
      // TFlexAPI3D.xml: Projection.BoundRect and Projection.Page.
      Dictionary<string,object> candidate;double[] bounds=null;
      try {
        var rect=view.BoundRect;var values=new[]{rect.Left,rect.Bottom,rect.Right,rect.Top};
        if(DrawingLayoutGeometry.IsUsableRectangle(values)) {
          bounds=values;candidate=D("status","candidate_unverified","bounds_mm",bounds);
        } else candidate=D("status","bounds_invalid");
      } catch(Exception error) {candidate=D("status","bounds_unavailable","error",error.GetType().Name);}
      return D("object_id",view.ObjectId.ToString(),"name",view.Name,"native_type",view.GetType().Name,"scale",view.Scale.Value,"role",view is ProjectionWithSection?"section":"end_view",
        "sheet_bounds_candidate",candidate,"sheet_placement",RectanglePlacement(sheetBounds,bounds,false),
        "frame_placement",RectanglePlacement(frameBounds,bounds,false),
        "title_block_placement",DrawingLayoutGeometry.TitleBlockPlacement(titleBlockBounds,bounds));
    }
    static string RectanglePlacement(double[] container,double[] bounds,bool confirmed) {
      if(container==null||bounds==null)return "unknown";
      bool outside=bounds[0]<container[0]||bounds[1]<container[1]||bounds[2]>container[2]||bounds[3]>container[3];
      return (confirmed?"":"candidate_")+(outside?"outside":"inside");
    }
    static Dictionary<string,object> FlangeFrameBoundsCandidate(Document document,Page sheet,double[] sheetBounds) {
      var fragments=document.GetFragments().Where(fragment=>fragment.Page!=null&&fragment.Page.ObjectId.Equals(sheet.ObjectId)).ToArray();
      if(fragments.Length==0)return D("status","unknown","reason","no_sheet_fragment");
      if(fragments.Length!=1)return D("status","unknown","reason","multiple_sheet_fragments");
      var frame=fragments[0];
      if(!DrawingFrameTemplate.IsStockFirstSheet(PhysicalFramePath(frame)))
        return D("status","unknown","reason","unrecognized_frame_template");
      if(sheetBounds==null||Math.Abs(sheetBounds[0])>0.001||Math.Abs(sheetBounds[1])>0.001||Math.Abs(sheetBounds[3]-297)>0.001)
        return D("status","unknown","reason","unexpected_sheet_bounds");
      bool a4=Math.Abs(sheetBounds[2]-210)<=0.001;
      if(!a4&&Math.Abs(sheetBounds[2]-420)>0.001)
        return D("status","unknown","reason","unexpected_sheet_bounds");
      Dictionary<string,object> source;
      try{source=FrameDiagnostic(frame);}
      catch(Exception error){return D("status","unknown","reason","frame_diagnostic_unavailable","error",error.GetType().Name);}
      if(!Equals(source["visible"],true)||!Equals(source["link_is_empty"],false)||!Equals(source["link_is_embedded"],true)||!Equals(source["link_is_original_format"],true))
        return D("status","unknown","reason","frame_source_unconfirmed");
      double[] identity={0,0,1,0,0,1};
      var basis=((double[][])source["mapped_basis"]).SelectMany(point=>point).ToArray();
      if(basis.Where((value,index)=>Double.IsNaN(value)||Double.IsInfinity(value)||Math.Abs(value-identity[index])>0.000001).Any())
        return D("status","unknown","reason","frame_transform_unconfirmed");
      // Same nominal margins as CheckDrawingViewPlacement; frame geometry has not been measured.
      return D("status","candidate_unverified","basis",a4?"nominal_stock_a4_margins":"nominal_stock_a3_margins",
        "bounds_mm",new[]{sheetBounds[0]+20,sheetBounds[1]+5,sheetBounds[2]-5,sheetBounds[3]-5});
    }
    static void CheckFrameLabels(Dictionary<string,object> args,string sheetFormat) {
      var fields=Obj(args,"frame_fields");if(fields==null)return;
      if(S(args,"frame_template_path")==null)throw new ArgumentException("Frame template required");
      if(fields.ContainsKey("format")) {
        var format=Convert.ToString(fields["format"],CultureInfo.InvariantCulture).Trim().ToUpperInvariant().Replace('А','A');
        if(format!=sheetFormat)throw new ArgumentException("FRAME_FORMAT_MISMATCH: label must match the physical sheet");
      }
      if(fields.ContainsKey("scale")) {
        double scale=N(args,"view_scale",1);string expected=scale==0.5?"1:2":scale==1?"1:1":scale==2?"2:1":null;
        if(expected==null||Convert.ToString(fields["scale"],CultureInfo.InvariantCulture).Trim()!=expected)throw new ArgumentException("FRAME_SCALE_MISMATCH");
      }
      foreach(string key in new[]{"sheet_number","sheet_count"})if(fields.ContainsKey(key)) {
        double value=N(fields,key);if(Double.IsNaN(value)||Double.IsInfinity(value)||value<1||value>10000||value!=Math.Floor(value))throw new ArgumentException("FRAME_INVALID_SHEET_NUMBER");
      }
      if(fields.ContainsKey("sheet_number")&&fields.ContainsKey("sheet_count")&&N(fields,"sheet_number")>N(fields,"sheet_count"))
        throw new ArgumentException("FRAME_SHEET_NUMBER_EXCEEDS_COUNT");
    }
    static void SuppressUnverifiedFrameMass(TFlex.Model.Model2D.Fragment frame,string validatedTemplatePath,Dictionary<string,object> fields) {
      if(fields==null||!fields.ContainsKey("suppress_auto_mass")||!Convert.ToBoolean(fields["suppress_auto_mass"],CultureInfo.InvariantCulture))return;
      if(!DrawingFrameTemplate.IsStockFirstSheet(validatedTemplatePath))throw new ArgumentException("FRAME_MASS_POLICY_UNSUPPORTED");
      var variable=frame.GetVariableValue("$mass_auto",true);
      if(variable==null||!variable.IsText||!CadApiCompatibility.IsExternal(frame,variable))throw new InvalidOperationException("FRAME_MASS_POLICY_UNAVAILABLE");
      // This is the template's display sentinel, not a physical mass value.
      variable.TextValue="0";
    }
    static void VerifySuppressedFrameMass(Document document,Page page,Dictionary<string,object> args) {
      var fields=Obj(args,"frame_fields");
      if(fields==null||!fields.ContainsKey("suppress_auto_mass")||!Convert.ToBoolean(fields["suppress_auto_mass"],CultureInfo.InvariantCulture))return;
      var frames=document.GetFragments().Cast<TFlex.Model.Model2D.Fragment>().Where(f=>f.Page!=null&&f.Page.ObjectId.Equals(page.ObjectId)).ToArray();
      if(frames.Length!=1)throw new InvalidOperationException("FRAME_MASS_HIDDEN_UNCONFIRMED");
      var variables=frames[0].GetVariables(true);
      var manual=variables.FirstOrDefault(variable=>variable.Name=="$massa");var automatic=variables.FirstOrDefault(variable=>variable.Name=="$mass_auto");var visibility=variables.FirstOrDefault(variable=>variable.Name=="massa_autovis");
      if(manual==null||!manual.IsText||manual.TextValue!=""||automatic==null||!automatic.IsText||automatic.TextValue!="0"||visibility==null||!visibility.IsReal||Math.Abs(visibility.RealValue.Value+10)>0.000001)
        throw new InvalidOperationException("FRAME_MASS_HIDDEN_UNCONFIRMED");
    }
    static object DrawingCoordinate(double value) { return double.IsNaN(value)||double.IsInfinity(value)?null:(object)value; }
    static void CheckDrawingViewPlacement(Document document,Page page,Projection[] views,Dictionary<string,object> row,
      Func<Projection,TFlex.Drawing.Rectangle> predictedBounds=null) {
      var frames=document.GetFragments().Cast<TFlex.Model.Model2D.Fragment>().Where(fragment=>fragment.Page!=null&&fragment.Page.Name==page.Name).ToArray();
      if(frames.Length>1)throw new InvalidOperationException("DRAWING_FRAME_AMBIGUOUS");
      if(frames.Length==1&&!DrawingFrameTemplate.IsStockFirstSheet(PhysicalFramePath(frames[0])))
        throw new InvalidOperationException("DRAWING_FRAME_BOUNDS_UNKNOWN");
      if(frames.Length==1) {
        var frame=frames[0];var link=frame.FileLink;
        if(!frame.Visible||link==null||link.IsEmpty||!link.IsEmbedded||!link.IsOriginalFormat)throw new InvalidOperationException("DRAWING_FRAME_SOURCE_UNCONFIRMED");
        double x0=0,y0=0,x1=1,y1=0,x2=0,y2=1;
        using(var map=frame.Transformation){map.ToWCS(ref x0,ref y0);map.ToWCS(ref x1,ref y1);map.ToWCS(ref x2,ref y2);}
        var basis=new[]{x0,y0,x1,y1,x2,y2};var identity=new[]{0.0,0.0,1.0,0.0,0.0,1.0};
        if(basis.Where((value,index)=>Double.IsNaN(value)||Double.IsInfinity(value)||Math.Abs(value-identity[index])>0.000001).Any())throw new InvalidOperationException("DRAWING_FRAME_TRANSFORM_UNCONFIRMED");
      }
      // Preliminary bounds for the recognised first-sheet frame; its actual geometry needs separate verification.
      double left=page.Left.Value+(frames.Length==1?20:5),bottom=page.Bottom.Value+5,right=page.Right.Value-5,top=page.Top.Value-5;
      double width=page.Right.Value-page.Left.Value,height=page.Top.Value-page.Bottom.Value;
      // TFlexAPI3D.xml: Projection.BoundRect reports the rendered view rectangle on the sheet.
      var rectangles=views.Select(view=>predictedBounds==null?view.BoundRect:predictedBounds(view)).ToArray();
      var placement=D("status","checking","page",page.Name,"sheet_size_mm",new[]{DrawingCoordinate(width),DrawingCoordinate(height)},
        "frame_count",frames.Length,"candidate_frame_bounds_mm",new[]{left,bottom,right,top}.Select(DrawingCoordinate).ToArray(),
        "views",views.Select((view,i)=>D("index",i,"type",view.GetType().Name,"scale",DrawingCoordinate(view.Scale.Value),
          "bounds_in_sheet_mm",new[]{rectangles[i].Left,rectangles[i].Bottom,rectangles[i].Right,rectangles[i].Top}.Select(DrawingCoordinate).ToArray())).ToArray());
      row["drawing_placement_diagnostic"]=placement;
      if((Math.Abs(width-420)>0.001&&Math.Abs(width-210)>0.001)||Math.Abs(height-297)>0.001){placement["status"]="sheet_bounds_unknown";throw new InvalidOperationException("DRAWING_SHEET_BOUNDS_UNKNOWN");}
      for(int i=0;i<rectangles.Length;i++){
        var rect=rectangles[i];
        if(new[]{rect.Left,rect.Bottom,rect.Right,rect.Top}.Any(value=>Double.IsNaN(value)||Double.IsInfinity(value))||rect.Left>=rect.Right||rect.Bottom>=rect.Top)
          {placement["status"]="view_bounds_invalid";placement["view_index"]=i;throw new InvalidOperationException("DRAWING_VIEW_BOUNDS_INVALID");}
        if(rect.Left<left||rect.Right>right||rect.Bottom<bottom||rect.Top>top){placement["status"]="outside_frame";placement["view_index"]=i;throw new InvalidOperationException("DRAWING_VIEW_OUTSIDE_FRAME");}
        // Reserve the 185 x 55 mm title-block area of the recognised first-sheet format.
        if(frames.Length==1&&rect.Right>right-185&&rect.Left<right&&rect.Top>bottom&&rect.Bottom<bottom+55)
          {placement["status"]="overlaps_title_block";placement["view_index"]=i;throw new InvalidOperationException("DRAWING_VIEW_OVERLAPS_TITLE_BLOCK");}
      }
      for(int i=0;i<views.Length;i++)for(int j=i+1;j<views.Length;j++){
        var a=rectangles[i];var b=rectangles[j];const double margin=5;
        if(a.Left<b.Right+margin&&a.Right>b.Left-margin&&a.Bottom<b.Top+margin&&a.Top>b.Bottom-margin){
          placement["status"]="views_overlap";placement["view_indices"]=new[]{i,j};
          throw new InvalidOperationException("DRAWING_VIEWS_OVERLAP");
        }
      }
      placement["status"]="candidate_clear";
    }
    // TFlexAPI3D.xml: Projection.ProjectPoint(Point3D) exposes the native projection basis.
    static object ReadProjectedWorldAxes(Projection view) {
      var origin=view.ProjectPoint(new TFlex.Model.Model3D.Geometry.Point3D(0,0,0));
      if(origin==null)return null;
      var world=new[]{new TFlex.Model.Model3D.Geometry.Point3D(1,0,0),
        new TFlex.Model.Model3D.Geometry.Point3D(0,1,0),new TFlex.Model.Model3D.Geometry.Point3D(0,0,1)};
      var points=world.Select(view.ProjectPoint).ToArray();
      if(points.Any(point=>point==null))return null;
      return points.Select(point=>new[]{point.X-origin.X,point.Y-origin.Y}).ToArray();
    }
    static object ReadLinearNodeSupports(TFlex.Model.Model2D.LinearDimension dimension,ProjectionOutline[] outlines) {
      // TFlexAPI.xml: LinearDimension.LinkedStart/LinkedEnd, LinkedObject.Node,
      // Node.AbsX/AbsY and ModelObject.DependsOn. ExtentNode creates associative native nodes.
      if(outlines.Length!=2)return null;
      try {
        var start=dimension.LinkedStart;
        var end=dimension.LinkedEnd;
        if(start==null||end==null)return null;
        var nodes=new[]{start.Node,end.Node};
        var result=new List<Dictionary<string,object>>();
        foreach(var node in nodes) {
          if(node==null||node.Page==null)return null;
          var matches=outlines.Where(outline=>outline.Page!=null&&
            outline.Page.ObjectId.Equals(node.Page.ObjectId)&&node.DependsOn(outline)).ToArray();
          if(matches.Length!=1)return null;
          result.Add(D("outline_id",matches[0].ObjectId.ToString(),"point_model_mm",new[]{node.AbsX,node.AbsY}));
        }
        return result;
      } catch (Exception) {
        return null;
      }
    }
    static double ShaftAxisSpan(Projection view) {
      var first=view.ProjectPoint(new TFlex.Model.Model3D.Geometry.Point3D(0,0,0));
      var second=view.ProjectPoint(new TFlex.Model.Model3D.Geometry.Point3D(0,0,1));
      if(first==null||second==null)throw new InvalidOperationException("SHAFT_VIEW_TRANSFORM_UNAVAILABLE");
      double x=second.X-first.X,y=second.Y-first.Y;return Math.Sqrt(x*x+y*y);
    }
    Projection[] ShaftProjections(Document document) {
      var views=Document3D.GetProjections(document).Cast<Projection>().Where(view=>view.Page!=null&&view.Page.Name==ShaftSheetName).ToArray();
      if(views.Length!=2||views.Any(view=>!(view is SimpleDrawingProjection))||views.Count(view=>view.Name=="Учебный вал — торец")!=1||views.Count(view=>view.Name=="Учебный вал — продольный вид")!=1)
        throw new InvalidOperationException("EXPECTED_TWO_NAMED_SHAFT_PROJECTIONS");
      if(ShaftAxisSpan(views.Single(view=>view.Name=="Учебный вал — торец"))>0.001||ShaftAxisSpan(views.Single(view=>view.Name=="Учебный вал — продольный вид"))<0.0001)
        throw new InvalidOperationException("SHAFT_VIEW_ORIENTATION_UNCONFIRMED");
      return views;
    }
    static void CheckShaftProjectionLayout(Projection[] views) {
      var end=views.Single(view=>view.Name=="Учебный вал — торец").BoundRect;
      var side=views.Single(view=>view.Name=="Учебный вал — продольный вид").BoundRect;
      if(Math.Abs((end.Left+end.Right-side.Left-side.Right)/2)>0.001||end.Bottom<side.Top+5)
        throw new InvalidOperationException("SHAFT_PROJECTION_ALIGNMENT_UNCONFIRMED");
    }
    static void CheckShaftDimensionPlacement(Document document,Projection[] views) {
      var sheet=views[0].Page;
      bool frame=document.GetFragments().Cast<TFlex.Model.Model2D.Fragment>().Any(fragment=>fragment.Page!=null&&fragment.Page.ObjectId.Equals(sheet.ObjectId));
      // BoundRect and the nominal frame geometry provide only preliminary placement bounds.
      double[] nominalField={sheet.Left.Value+(frame?20:5),sheet.Bottom.Value+5,sheet.Right.Value-5,sheet.Top.Value-5};
      var nominalTitleBlock=frame?DrawingLayoutGeometry.NominalTitleBlock(nominalField):null;
      if(frame&&nominalTitleBlock==null)throw new InvalidOperationException("DRAWING_DIMENSION_BOUNDS_UNKNOWN");
      var sourcePageIds=views.Where(view=>view.SourcePage!=null).Select(view=>view.SourcePage.ObjectId).ToArray();
      if(sourcePageIds.Distinct().Count()!=views.Length)throw new InvalidOperationException("DRAWING_DIMENSION_BOUNDS_UNKNOWN");
      foreach(var dim in document.GetDimensions().Cast<TFlex.Model.Model2D.Dimension>()) {
        var page=dim.Page;
        if(page==null)throw new InvalidOperationException("DRAWING_DIMENSION_BOUNDS_UNKNOWN");
        if(!DrawingLayoutGeometry.IsDimensionPageInScope(page.ObjectId,sheet.ObjectId,sourcePageIds))continue;
        var candidate=AnnotationBoundsCandidate(document,sheet,dim,true);
        string status=Convert.ToString(candidate["status"],CultureInfo.InvariantCulture);
        var bounds=candidate.ContainsKey("bounds_mm")?(double[])candidate["bounds_mm"]:null;
        var error=DrawingLayoutGeometry.ShaftDimensionPlacementError(status,bounds,nominalField,nominalTitleBlock);
        if(error!=null)throw new InvalidOperationException(error);
      }
    }
    void ShaftDrawing(Document document,bool create,Dictionary<string,object> args,string sheetFormat,string framePath,Dictionary<string,object> row) {
      if(!create) { var views=ShaftProjections(document);foreach(var view in views)view.Regenerate(true);if(document.ApplyChanges(true).ToString()!="OK")throw new InvalidOperationException("SHAFT_VIEWS_REGEN_FAILED");CheckDrawingViewPlacement(document,views[0].Page,views,row);CheckShaftProjectionLayout(views);CheckShaftDimensionPlacement(document,views);return; }
      var bodies=Document3D.GetOperations(document).Where(op=>op.TopLevel).ToArray();
      if(bodies.Length!=1||!(bodies[0] is Cylinder))throw new InvalidOperationException("SHAFT_REQUIRES_ONE_CYLINDER");
      var page=new Page(document,PageType.Normal);page.Name=ShaftSheetName;page.Left=0;page.Bottom=0;page.Right=sheetFormat=="A4"?210:420;page.Top=297;
      var fields=Obj(args,"frame_fields");
      if(framePath!=null) {
        var frame=new TFlex.Model.Model2D.Fragment(new FileLink(document,framePath,true)){Page=page};
        frame=frame.CreateObject() as TFlex.Model.Model2D.Fragment;if(frame==null)throw new InvalidOperationException("DRAWING_FRAME_CREATION_FAILED");
        var names=new Dictionary<string,string>{{"designation","$oboznach"},{"title","$naimen1"},{"material","$material1"},{"scale","$maschtab"},{"format","$format"},{"sheet_number","$list"},{"sheet_count","$listov"}};
        if(fields!=null)foreach(var field in fields){if(field.Key=="suppress_auto_mass")continue;string name;if(!names.TryGetValue(field.Key,out name))throw new ArgumentException("Unknown frame field");var variable=frame.GetVariableValue(name,true);if(variable==null||!variable.IsText||!CadApiCompatibility.IsExternal(frame,variable))throw new InvalidOperationException("FRAME_FIELD_NOT_AVAILABLE: "+field.Key);variable.TextValue=Convert.ToString(field.Value,CultureInfo.InvariantCulture);}
        SuppressUnverifiedFrameMass(frame,framePath,fields);
      }
      double scale=N(args,"view_scale",1);if(!new[]{0.5,1.0,2.0}.Contains(scale))throw new ArgumentException("Unsupported drawing scale");
      var end=new SimpleDrawingProjection(document,page);end.Name="Учебный вал — торец";end.SetViewType(ProjectionType.BottomProjection);
      var side=new SimpleDrawingProjection(document,page);side.Name="Учебный вал — продольный вид";side.SetViewType(ProjectionType.FrontProjection);
      var sidePosition=DrawingPosition(args,"side_position_mm",sheetFormat=="A4"?105:210,110);var endPosition=DrawingPosition(args,"end_position_mm",sidePosition[0],sidePosition[1]+95);
      if(Math.Abs(endPosition[0]-sidePosition[0])>0.001||endPosition[1]<=sidePosition[1])throw new ArgumentException("SHAFT_PROJECTION_ALIGNMENT_REQUIRED");
      foreach(var entry in new[]{new{View=end,Position=endPosition},new{View=side,Position=sidePosition}}){entry.View.Scale=new Parameter(scale);entry.View.SetTiePoint(entry.Position[0],entry.Position[1]);entry.View.AxisCreate=true;entry.View.AddBody(bodies[0]);if(!entry.View.Complete())throw new InvalidOperationException("SHAFT_VIEW_COMPLETE_FAILED");}
      if(document.ApplyChanges(true).ToString()!="OK")throw new InvalidOperationException("SHAFT_VIEWS_APPLY_FAILED");
      CheckDrawingViewPlacement(document,page,new Projection[]{end,side},row);
      CheckShaftProjectionLayout(new Projection[]{end,side});
      if(Obj(args,"end_diameter")!=null)AddEndDiameter(document,end,0,0,Obj(args,"end_diameter"));
      if(Obj(args,"side_linear")!=null)AddSectionLinear(document,side,Obj(args,"side_linear"));
      CheckShaftDimensionPlacement(document,new Projection[]{end,side});
    }
    const string FlangeSheetName="ПС 28.00.009 — Торцевой вид и разрез";
    void FlangeDrawing(Document document,bool create,string sectionKind,Dictionary<string,object> endDiameter,Dictionary<string,object> sectionLinear,Dictionary<string,object> sectionBetween,Dictionary<string,object> endLeader,Dictionary<string,object> args,string framePath,Dictionary<string,object> row) {
      if(create) {
        if(sectionKind!="simple"&&sectionKind!="aligned")throw new ArgumentException("Expected simple or aligned section.");
        var bodies=Document3D.GetOperations(document).Where(op=>op.TopLevel).ToArray();
        if(bodies.Length!=1)throw new InvalidOperationException("DRAWING_REQUIRES_ONE_TOP_LEVEL_OPERATION");
        row["flange_drawing_stage"]="create_page";
        var page=new Page(document,PageType.Normal);
        page.Name=FlangeSheetName;page.Left=0;page.Bottom=0;page.Right=S(args,"sheet_format")=="A4"?210:420;page.Top=297;
        if(framePath!=null) {
          row["flange_drawing_stage"]="create_first_frame";
          var frame=new TFlex.Model.Model2D.Fragment(new FileLink(document,framePath,true)){Page=page};
          frame=frame.CreateObject() as TFlex.Model.Model2D.Fragment;
          if(frame==null)throw new InvalidOperationException("DRAWING_FRAME_CREATION_FAILED");
          row["flange_drawing_stage"]="populate_first_frame";
          var fields=Obj(args,"frame_fields");
          if(fields!=null) {
            var fieldNames=new Dictionary<string,string>{{"designation","$oboznach"},{"title","$naimen1"},{"material","$material1"},{"scale","$maschtab"},{"format","$format"},{"sheet_number","$list"},{"sheet_count","$listov"}};
            foreach(var field in fields) {
              if(field.Key=="suppress_auto_mass")continue;
              string variableName;
              if(!fieldNames.TryGetValue(field.Key,out variableName))throw new ArgumentException("Unknown frame field");
              var variable=frame.GetVariableValue(variableName,true);
              if(variable==null||!variable.IsText||!CadApiCompatibility.IsExternal(frame,variable))throw new InvalidOperationException("FRAME_FIELD_NOT_AVAILABLE: "+field.Key);
              variable.TextValue=Convert.ToString(field.Value,CultureInfo.InvariantCulture);
            }
            row["flange_drawing_stage"]="verify_mass_policy";
            SuppressUnverifiedFrameMass(frame,framePath,fields);
          }
        }
        row["flange_drawing_stage"]="create_end_projection";
        var endView=new SimpleDrawingProjection(document,page);
        var additional=Obj(args,"additional_section");
        if(additional!=null)endView.Name="base-view";
        // TFlexAPI3D.xml Projection.SetViewType(ProjectionType), ProjectionType.TopProjection / BottomProjection.
        endView.SetViewType(S(args,"end_view")=="top"?ProjectionType.TopProjection:ProjectionType.BottomProjection);
        var endPosition=DrawingPosition(args,"end_position_mm",280,155);
        var sectionPosition=DrawingPosition(args,"section_position_mm",117,155);
        double scale=N(args,"view_scale",1);
        if(!new[]{0.5,1.0,2.0}.Contains(scale))throw new ArgumentException("Unsupported drawing scale");
        endView.Scale=new Parameter(scale);endView.SetTiePoint(endPosition[0],endPosition[1]);endView.AxisCreate=true;
        endView.AddBody(bodies[0]);
        if(!endView.Complete())throw new InvalidOperationException("END_VIEW_COMPLETE_FAILED");
        if(document.ApplyChanges(true).ToString()!="OK")
          throw new InvalidOperationException("END_VIEW_APPLY_FAILED");
        var bounds=endView.BoundRect;
        double cx=(bounds.Left+bounds.Right)/2,cy=(bounds.Top+bounds.Bottom)/2;
        double radius=Math.Max(Math.Abs(bounds.Right-bounds.Left),Math.Abs(bounds.Top-bounds.Bottom))/2+5;
        if(radius<=5||endView.GetProjectionTransform()==null)
          throw new InvalidOperationException("END_VIEW_NOT_READY_FOR_SECTION");
        double width=bounds.Right-bounds.Left,height=bounds.Top-bounds.Bottom;
        double primaryX=cx,primaryY=cy;
        if(args.ContainsKey("primary_section_point_mm"))
          row["primary_section_trace_shift_mm"]=ShiftSectionTrace(endView,bodies[0],Vec(args,"primary_section_point_mm"),scale,90,ref primaryX,ref primaryY);
        var cut=BuildDrawingSection(document,page,endView,bodies[0],sectionPosition,primaryX,primaryY,
          additional==null?radius:SectionTraceRadius(width,height,90),scale,90,
          sectionKind=="aligned","А",additional==null?null:"section-primary",row);
        var allViews=new List<Projection>{endView,cut};
        if(additional!=null) {
          double angle=N(additional,"angle_deg");
          double sectionX=cx,sectionY=cy;
          if(additional.ContainsKey("through_model_point_mm"))
            row["section_trace_shift_mm"]=ShiftSectionTrace(endView,bodies[0],Vec(additional,"through_model_point_mm"),scale,angle,ref sectionX,ref sectionY);
          allViews.Add(BuildDrawingSection(document,page,endView,bodies[0],DrawingPosition(additional,"position_mm",0,0),
            sectionX,sectionY,SectionTraceRadius(width,height,angle),scale,angle,false,S(additional,"label"),S(additional,"name"),row));
        }
        var junction=Obj(args,"junction_section");
        if(junction!=null) {
          double x=cx,y=cy;
          var point=Vec(junction,"through_model_point_mm");
          row["junction_void_verified"]=VerifyJunctionVoid(bodies[0],Vec(junction,"min_mm"),Vec(junction,"max_mm"),point);
          var shift=ShiftSectionTrace(endView,bodies[0],point,scale,0,ref x,ref y);
          double previousShift=row.ContainsKey("section_trace_shift_mm")?Convert.ToDouble(row["section_trace_shift_mm"],CultureInfo.InvariantCulture):0;
          // Reserve room for opposed arrowheads and letters on the base projection.
          if(Math.Abs(shift-previousShift)<16)throw new ArgumentException("JUNCTION_SECTION_TRACES_TOO_CLOSE");
          row["junction_section_trace_shift_mm"]=shift;
          allViews.Add(BuildDrawingSection(document,page,endView,bodies[0],DrawingPosition(junction,"position_mm",0,0),
            x,y,SectionTraceRadius(width,height,0),scale,0,false,"В","channel-junction",row));
        }
        if(args.ContainsKey("side_views")) {
          var views=(args["side_views"] as IEnumerable).Cast<Dictionary<string,object>>().ToArray();
          if(additional==null||views.Length>4)
            throw new ArgumentException("SIDE_VIEWS_REQUIRE_TWO_BASE_SECTIONS");
          var names=new HashSet<string>();
          foreach(var settings in views) {
            string axis=S(settings,"axis"), side=S(settings,"side");
            string name="side-"+(axis??"").ToLowerInvariant()+"-"+side;
            ProjectionType direction;
            if(axis=="X"&&side=="positive")direction=ProjectionType.LeftProjection;
            else if(axis=="X"&&side=="negative")direction=ProjectionType.RightProjection;
            else if(axis=="Y"&&side=="positive")direction=ProjectionType.FrontProjection;
            else if(axis=="Y"&&side=="negative")direction=ProjectionType.BackProjection;
            else throw new ArgumentException("SIDE_VIEW_DIRECTION_INVALID");
            if(!names.Add(name))throw new ArgumentException("DUPLICATE_SIDE_VIEW");
            var position=DrawingPosition(settings,"position_mm",0,0);
            var sideView=new SimpleDrawingProjection(document,page){Name=name,Scale=new Parameter(scale)};
            sideView.SetViewType(direction);
            sideView.SetTiePoint(position[0],position[1]);
            sideView.AxisCreate=true;
            sideView.AddBody(bodies[0]);
            if(!sideView.Complete()||document.ApplyChanges(true).ToString()!="OK")
              throw new InvalidOperationException("SIDE_VIEW_APPLY_FAILED");
            allViews.Add(sideView);
          }
        }
        row["flange_drawing_stage"]="validate_view_placement";
        CheckDrawingViewPlacement(document,page,allViews.ToArray(),row);
        if(args.ContainsKey("show_section_captions")&&Object.Equals(args["show_section_captions"],true)) {
          row["flange_drawing_stage"]="create_section_captions";
          AddSectionCaption(document,cut,"А",N(args,"section_caption_gap_mm",4));
          if(additional!=null)AddSectionCaption(document,(ProjectionWithSection)allViews[2],S(additional,"label"),N(additional,"caption_gap_mm",4));
          if(junction!=null)AddSectionCaption(document,(ProjectionWithSection)allViews[3],"В",4);
        }
        if(sectionLinear!=null&&sectionBetween!=null&&SameSectionSpan(cut,sectionLinear,sectionBetween))
          throw new InvalidOperationException("DUPLICATE_DIMENSION_FEATURE");
        if(endDiameter!=null)
          AddEndDiameter(document,endView,cx,cy,endDiameter);
        if(endLeader!=null)
          AddEndLeader(document,endView,endLeader,FindEndLeaderCircle(endView,endLeader,row));
        if(sectionLinear!=null)
          AddSectionLinear(document,cut,sectionLinear);
        if(sectionBetween!=null)
          AddSectionBetween(document,cut,sectionBetween);
        var labelSettings=Obj(args,"section_label");
        if(labelSettings!=null) {
          var label=new TFlex.Model.Model2D.LineText(document){Page=cut.SourcePage,TextValue=S(labelSettings,"text"),
            X=new Parameter(N(labelSettings,"x_mm")),Y=new Parameter(N(labelSettings,"y_mm"))};
          if(label.CreateObject()==null)throw new InvalidOperationException("SECTION_LABEL_CREATE_FAILED");
        }
      }
      else {var views=FlangeProjections(document);foreach(var view in views)view.Regenerate(true);if(document.ApplyChanges(true).ToString()!="OK")throw new InvalidOperationException("DRAWING_REGEN_FAILED");CheckDrawingViewPlacement(document,views[0].Page,views,row);}
    }
    static bool VerifyJunctionVoid(Operation operation,double[] low,double[] high,double[] point) {
      const double margin=0.05;
      if(low.Length!=3||high.Length!=3||point.Length!=3||Enumerable.Range(0,3).Any(i=>
        !(low[i]+margin<point[i]&&point[i]<high[i]-margin)))return false;
      var body=operation.Geometry.Solid.Cast<ModelBody>().Single();
      var bodyBox=body.FindBoundBox();
      if(!bodyBox.Valid)return false;
      // TFlexAPI3D.xml: BaseBody.ContainsPoint and model topology FindBoundBox.
      // Face bounds cannot intersect the interiors of the two crossing test boxes.
      // A void sample then classifies the connected interior of each box.
      var outside=body.ContainsPoint(new Point3D(bodyBox.Maximum.X+0.01,bodyBox.Maximum.Y+0.01,bodyBox.Maximum.Z+0.01));
      if(!body.ContainsPoint(new Point3D(point[0]/1000,point[1]/1000,point[2]/1000)).Equals(outside))return false;
      var faces=body.Faces.Cast<ModelFace>().Select(face=>face.FindBoundBox()).ToArray();
      if(faces.Any(box=>!box.Valid))return false;
      for(int arm=0;arm<2;arm++){
        var innerLow=Enumerable.Range(0,3).Select(i=>(low[i]+(i==arm?-margin:margin))/1000).ToArray();
        var innerHigh=Enumerable.Range(0,3).Select(i=>(high[i]+(i==arm?margin:-margin))/1000).ToArray();
        foreach(var face in faces){
          var first=new[]{face.Minimum.X,face.Minimum.Y,face.Minimum.Z};
          var last=new[]{face.Maximum.X,face.Maximum.Y,face.Maximum.Z};
          if(Enumerable.Range(0,3).All(i=>Math.Min(first[i],last[i])<innerHigh[i]&&
            Math.Max(first[i],last[i])>innerLow[i]))return false;
        }
      }
      return true;
    }
    static double ShiftSectionTrace(Projection view,Operation body,double[] point,double scale,double angle,ref double x,ref double y) {
      if(point.Length!=3||point.Any(value=>Double.IsNaN(value)||Double.IsInfinity(value)))
        throw new ArgumentException("SECTION_POINT_INVALID");
      var box=body.Geometry.Solid.Cast<ModelBody>().Single().FindBoundBox();
      if(!box.Valid)throw new InvalidOperationException("SECTION_BODY_BOUNDS_UNAVAILABLE");
      // TFlexAPI3D.xml: Projection.ProjectPoint(Point3D) maps model points to the projection.
      double mx=(box.Minimum.X+box.Maximum.X)/2,my=(box.Minimum.Y+box.Maximum.Y)/2,mz=(box.Minimum.Z+box.Maximum.Z)/2;
      var centered=view.ProjectPoint(new Point3D(mx,my,mz));
      var unitX=view.ProjectPoint(new Point3D(mx+0.001,my,mz));
      var target=view.ProjectPoint(new Point3D(point[0]/1000,point[1]/1000,point[2]/1000));
      if(centered==null||target==null||unitX==null)throw new InvalidOperationException("SECTION_POINT_PROJECTION_UNAVAILABLE");
      double dx=unitX.X-centered.X,dy=unitX.Y-centered.Y,units=Math.Sqrt(dx*dx+dy*dy);
      if(!(units>1e-8))throw new InvalidOperationException("SECTION_PROJECTION_SCALE_UNAVAILABLE");
      double theta=angle*Math.PI/180,nx=-Math.Sin(theta),ny=Math.Cos(theta);
      double shift=((target.X-centered.X)*nx+(target.Y-centered.Y)*ny)*scale/units;
      x+=shift*nx;y+=shift*ny;
      var bounds=view.BoundRect;
      if(x<=bounds.Left||x>=bounds.Right||y<=bounds.Bottom||y>=bounds.Top)
        throw new InvalidOperationException("SECTION_POINT_OUTSIDE_VIEW");
      return shift;
    }
    static void AddSectionCaption(Document document,ProjectionWithSection view,string letter,double gap) {
      // TFlexAPI3D.xml Projection.BoundRect; TFlexAPI.xml LineText.X, Y, TextValue and alignment.
      var bounds=view.BoundRect;
      var caption=new TFlex.Model.Model2D.LineText(document){Page=view.Page,TextValue=letter+"–"+letter,
        X=new Parameter((bounds.Left+bounds.Right)/2),
        Y=new Parameter(bounds.Top+gap),
        HorizontalAlignment=TFlex.Model.Model2D.TextHorizontalAlignment.Center,
        VerticalAlignment=TFlex.Model.Model2D.TextVerticalAlignment.Bottom};
      if(caption.CreateObject()==null||document.ApplyChanges(true).ToString()!="OK")
        throw new InvalidOperationException("SECTION_CAPTION_CREATE_FAILED");
    }
    static double SectionTraceRadius(double width,double height,double angleDegrees) {
      var angle=angleDegrees*Math.PI/180;
      var x=Math.Abs(Math.Cos(angle));var y=Math.Abs(Math.Sin(angle));
      return Math.Min(x<1e-8?double.PositiveInfinity:width/(2*x),y<1e-8?double.PositiveInfinity:height/(2*y))+5;
    }
    // Installed TFlexAPI3D.xml: ProjectionWithSection.ViewSection, TypeOfSection, UseHatch;
    // TFlexAPI.xml: SectionViewSymbol.Note and FreeNode(Document,Parameter,Parameter).
    static ProjectionWithSection BuildDrawingSection(Document document,Page page,SimpleDrawingProjection source,
      Operation body,double[] position,double cx,double cy,double radius,double scale,double angleDegrees,
      bool aligned,string label,string name,Dictionary<string,object> row) {
      var angles=aligned?new[]{90.0,225.0}:new[]{angleDegrees,angleDegrees+180};
      var nodes=new List<TFlex.Model.Model2D.Node>();
      foreach(double degrees in angles) {
        if(nodes.Count==1&&aligned)
          nodes.Add(new TFlex.Model.Model2D.FreeNode(document,new Parameter(cx),new Parameter(cy)){Page=page});
        double angle=degrees*Math.PI/180;
        nodes.Add(new TFlex.Model.Model2D.FreeNode(document,new Parameter(cx+radius*Math.Cos(angle)),
          new Parameter(cy+radius*Math.Sin(angle))){Page=page});
      }
      row["flange_drawing_stage"]="create_section_trace";
      var mark=new TFlex.Model.Model2D.SectionViewSymbol(document){Page=page,Nodes=nodes.ToArray(),Note=label,ViewDirection=true};
      var section=new Section2DSection(document,page){Section2D=mark,Projection=source,ShowOn3D=false};
      if(document.ApplyChanges(true).ToString()!="OK")throw new InvalidOperationException("SECTION_TRACE_APPLY_FAILED");
      row["flange_drawing_stage"]="create_section_projection";
      var cut=new ProjectionWithSection(document,page);
      if(name!=null)cut.Name=name;
      cut.ViewSection=section;cut.TypeOfSection=aligned?SectionType.AlignedSecion:SectionType.Section;
      cut.UseHatch=true;cut.Scale=new Parameter(scale);cut.SetTiePoint(position[0],position[1]);cut.AddBody(body);
      if(!cut.Complete())throw new InvalidOperationException("SECTION_VIEW_COMPLETE_FAILED");
      if(document.ApplyChanges(true).ToString()!="OK")throw new InvalidOperationException("SECTION_VIEW_APPLY_FAILED");
      return cut;
    }
    static Dictionary<string,object> ProjectionContour(ProjectionOutline outline) {
      var geometry=outline.Geometry;
      var line=geometry as TFlex.Model.Model2D.LineGeometry;
      var arc=geometry as TFlex.Model.Model2D.CircleArcGeometry;
      double mx=0,my=0;
      if(arc!=null){double sx=0,sy=0,ex=0,ey=0;arc.GetThreePoints(ref sx,ref sy,ref mx,ref my,ref ex,ref ey);}
      return D("geometry_type",outline.GeometryType.ToString(),"service",outline.IsService,
        "outline_id",outline.ObjectId.ToString(),
        "attachment_points",Enumerable.Range(0,outline.GetPointCount()).Select(index=>{
          uint id=outline.GetPointID(index);var point=outline.GetPoint(id);
          return D("id",id,"position",new[]{point.X,point.Y});
        }).ToArray(),
        "from_model_operation",outline.GetBodyObjectID().IsValid,
        "circle_in_projection_page_mm",LeaderCircleDiagnostic(geometry as TFlex.Model.Model2D.CircleGeometry),
        "line_in_projection_page_mm",line==null?null:D("start",new[]{line.X1,line.Y1},"end",new[]{line.X2,line.Y2}),
        "arc_in_projection_page_mm",arc==null?null:D("center",new[]{arc.CenterX,arc.CenterY},"radius",arc.Radius,
          "start",new[]{arc.StartX,arc.StartY},"end",new[]{arc.EndX,arc.EndY},"middle",new[]{mx,my}));
    }
    static bool SamePoint(double ax,double ay,double bx,double by) {
      return Math.Abs(ax-bx)<0.001&&Math.Abs(ay-by)<0.001;
    }
    static bool SameSectionSpan(Projection view,Dictionary<string,object> segment,Dictionary<string,object> between) {
      var segmentLine=(TFlex.Model.Model2D.LineGeometry)FindSectionLine(view,segment).Geometry;
      var first=Obj(between,"first");var second=Obj(between,"second");
      var firstLine=(TFlex.Model.Model2D.LineGeometry)FindSectionLine(view,first).Geometry;
      var secondLine=(TFlex.Model.Model2D.LineGeometry)FindSectionLine(view,second).Geometry;
      bool firstAtStart=SamePoint(firstLine.X1,firstLine.Y1,segmentLine.X1,segmentLine.Y1)||SamePoint(firstLine.X2,firstLine.Y2,segmentLine.X1,segmentLine.Y1);
      bool firstAtEnd=SamePoint(firstLine.X1,firstLine.Y1,segmentLine.X2,segmentLine.Y2)||SamePoint(firstLine.X2,firstLine.Y2,segmentLine.X2,segmentLine.Y2);
      bool secondAtStart=SamePoint(secondLine.X1,secondLine.Y1,segmentLine.X1,segmentLine.Y1)||SamePoint(secondLine.X2,secondLine.Y2,segmentLine.X1,segmentLine.Y1);
      bool secondAtEnd=SamePoint(secondLine.X1,secondLine.Y1,segmentLine.X2,segmentLine.Y2)||SamePoint(secondLine.X2,secondLine.Y2,segmentLine.X2,segmentLine.Y2);
      return (firstAtStart&&secondAtEnd)||(firstAtEnd&&secondAtStart);
    }
    static double[] DrawingPosition(Dictionary<string,object> args,string key,double x,double y) {
      object value;
      if(!args.TryGetValue(key,out value))return new[]{x,y};
      var items=value as IEnumerable;
      if(items==null||value is string)throw new ArgumentException(key+": two coordinates required");
      var coordinates=items.Cast<object>().Select(item=>Convert.ToDouble(item,CultureInfo.InvariantCulture)).ToArray();
      if(coordinates.Length!=2||coordinates.Any(item=>double.IsNaN(item)||double.IsInfinity(item)))
        throw new ArgumentException(key+": two finite coordinates required");
      return coordinates;
    }
    static double[] AngularTextAnchorPosition(Dictionary<string,object> settings) {
      const string key="text_anchor_projection_mm";
      var enumerable=settings[key] as IEnumerable;
      var input=enumerable==null?null:enumerable.Cast<object>().ToArray();
      if(input==null||input.Length!=2||input.Any(item=>!(item is int||item is long||item is double||item is decimal)))
        throw new ArgumentException(key+": two finite numeric coordinates required");
      return DrawingPosition(settings,key,0,0);
    }

    // TFlexAPI.chm: Document.GetNodes, ModelObject.DependsOn, Node.AbsX and Node.AbsY.
    static bool VerifyAngularTextAnchor(Document document,Page sourcePage,TFlex.Model.Model2D.AngularDimension dimension,
      TFlex.Model.Model2D.FreeNode anchor,double[] position) {
      if(sourcePage==null||dimension.Page==null||!dimension.Page.ObjectId.Equals(sourcePage.ObjectId))return false;
      var node=document.GetNodes().OfType<TFlex.Model.Model2D.FreeNode>().SingleOrDefault(item=>item.ObjectId.Equals(anchor.ObjectId));
      return node!=null&&node.Page!=null&&node.Page.ObjectId.Equals(sourcePage.ObjectId)&&
        SamePoint(node.AbsX,node.AbsY,position[0],position[1])&&dimension.DependsOn(node);
    }

    static Dictionary<string,object> AngularTextAnchorEvidence(TFlex.Model.Model2D.FreeNode anchor) {
      return D("node_id",anchor.ObjectId.ToString(),"page",anchor.Page==null?null:anchor.Page.Name,
        "position_in_projection_mm",new[]{anchor.AbsX,anchor.AbsY});
    }

    // TFlexAPI.xml: CircularDimensionBase.StartArrowType, EndArrowType, StartArrowSize and EndArrowSize.
    static Dictionary<string,object> WithCircularArrowEvidence(TFlex.Model.Model2D.Dimension dimension,Dictionary<string,object> evidence) {
      var circular=dimension as TFlex.Model.Model2D.CircularDimension;
      if(circular==null)return evidence;
      evidence["start_arrow_type"]=ReadArrowValue(()=>circular.StartArrowType);
      evidence["end_arrow_type"]=ReadArrowValue(()=>circular.EndArrowType);
      evidence["start_arrow_size"]=ReadArrowValue(()=>circular.StartArrowSize.Value);
      evidence["end_arrow_size"]=ReadArrowValue(()=>circular.EndArrowSize.Value);
      return evidence;
    }

    // TFlexAPI.xml: LeaderNote.ArrowType, LeaderNote.ArrowOwnSize, LeaderNote.ArrowSize and Page.DefaultArrowSize.
    static object ReadArrowValue(Func<double> getValue) {
      try {
        double value=getValue();
        return Double.IsNaN(value)||Double.IsInfinity(value)?"unknown":(object)value;
      } catch(Exception) {
        return "unknown";
      }
    }

    // TFlexAPI.xml: Outline.Geometry; CircleGeometry.CenterX, CenterY and Radius.
    static Dictionary<string,object> LeaderCircleDiagnostic(TFlex.Model.Model2D.CircleGeometry circle) {
      return circle==null?null:D("center_mm",new[]{DrawingCoordinate(circle.CenterX),DrawingCoordinate(circle.CenterY)},
        "diameter_mm",DrawingCoordinate(2*circle.Radius));
    }
    static ProjectionOutline[] AnnotationOutlineMatches(Projection view,Func<ProjectionOutline,bool> predicate) {
      var matches=new ProjectionOutlineArray(view).Cast<ProjectionOutline>().Where(predicate).ToArray();
      var ordinary=matches.Where(outline=>!outline.IsService).ToArray();
      if(ordinary.Length!=0)return ordinary;
      // TFlexAPI3D.xml: ProjectionOutline.GetBodyObjectID identifies the operation that generated the outline.
      // A service outline is eligible only when it is actual projected model geometry.
      return matches.Where(outline=>outline.GetBodyObjectID().IsValid).ToArray();
    }
    static ProjectionOutline FindEndLeaderCircle(Projection view,Dictionary<string,object> settings,Dictionary<string,object> row) {
      if(view.SourcePage==null)throw new InvalidOperationException("LEADER_SOURCE_PAGE_UNAVAILABLE");
      double scale=view.Scale.Value;
      double x=N(settings,"center_x_mm")*scale,y=N(settings,"center_y_mm")*scale,diameter=Positive(settings,"diameter_mm")*scale;
      const double tolerance=0.001;
      var circles=new ProjectionOutlineArray(view).Cast<ProjectionOutline>()
        .Select(outline=>outline.Geometry as TFlex.Model.Model2D.CircleGeometry).Where(circle=>circle!=null).ToArray();
      var matches=AnnotationOutlineMatches(view,outline=>{
        var circle=outline.Geometry as TFlex.Model.Model2D.CircleGeometry;
        return circle!=null&&Math.Abs(circle.CenterX-x)<tolerance&&Math.Abs(circle.CenterY-y)<tolerance&&
          Math.Abs(2*circle.Radius-diameter)<tolerance;
      });
      row["leader_selector_diagnostic"]=D("source_page",view.SourcePage.Name,"view_scale",DrawingCoordinate(scale),
        "requested_center_in_projection_mm",new[]{DrawingCoordinate(x),DrawingCoordinate(y)},"requested_diameter_in_projection_mm",DrawingCoordinate(diameter),
        "candidate_circle_count",circles.Length,"match_count",matches.Length,
        "same_center_circles",circles.Where(circle=>Math.Abs(circle.CenterX-x)<tolerance&&Math.Abs(circle.CenterY-y)<tolerance)
          .Select(LeaderCircleDiagnostic).ToArray());
      if(matches.Length!=1)throw new InvalidOperationException("LEADER_CIRCLE_NOT_UNIQUE");
      return matches[0];
    }
    static TFlex.Model.Model2D.LeaderNote AddEndLeader(Document document,Projection view,Dictionary<string,object> settings,ProjectionOutline target) {
      double angle=N(settings,"angle_deg")*Math.PI/180;
      // TFlexAPI.xml: LeaderNote.TextOnLeader, SetArrowCircle, SetLeaderFirstPoint and ModelObject.DependsOn.
      var note=new TFlex.Model.Model2D.LeaderNote(document){Page=view.SourcePage};
      note.TextOnLeader=S(settings,"text");
      note.SetArrowCircle(target,new Parameter(Math.Cos(angle)),new Parameter(Math.Sin(angle)));
      note.SetLeaderFirstPoint(new Parameter(N(settings,"offset_x_mm")),new Parameter(N(settings,"offset_y_mm")));
      // LeaderNote.ArrowType documents -1 for drawing without an arrow. Other trial values have no documented shape.
      // Value 3 was measured on the installed T-FLEX 17; see docs/LEADER-ARROW-TEST.md.
      bool filled=S(settings,"arrow_style")=="filled";
      if(filled)note.ArrowType=3;
      else if(settings.ContainsKey("arrow_type"))note.ArrowType=(int)settings["arrow_type"];
      if(settings.ContainsKey("arrow_own_size"))note.ArrowOwnSize=N(settings,"arrow_own_size");
      note=note.CreateObject() as TFlex.Model.Model2D.LeaderNote;
      if(note==null||document.ApplyChanges(true).ToString()!="OK"||!note.DependsOn(target)||(filled&&note.ArrowType!=3))
        throw new InvalidOperationException("LEADER_UNCONFIRMED");
      return note;
    }
    static ProjectionOutline FindEndArc(Projection view,Dictionary<string,object> settings) {
      double scale=view.Scale.Value;const double tolerance=0.001;
      var matches=AnnotationOutlineMatches(view,outline=>{
        var arc=outline.Geometry as TFlex.Model.Model2D.CircleArcGeometry;
        return arc!=null&&Math.Abs(arc.CenterX-N(settings,"center_x_mm")*scale)<tolerance&&
          Math.Abs(arc.CenterY-N(settings,"center_y_mm")*scale)<tolerance&&Math.Abs(arc.Radius-Positive(settings,"radius_mm")*scale)<tolerance&&
          Math.Abs(arc.StartX-N(settings,"start_x_mm")*scale)<tolerance&&Math.Abs(arc.StartY-N(settings,"start_y_mm")*scale)<tolerance&&
          Math.Abs(arc.EndX-N(settings,"end_x_mm")*scale)<tolerance&&Math.Abs(arc.EndY-N(settings,"end_y_mm")*scale)<tolerance;
      });
      if(matches.Length!=1)throw new InvalidOperationException("DRAWING_RADIAL_ARC_NOT_UNIQUE");
      return matches[0];
    }
    static void VerifyOutlineAngleInput(Dictionary<string,object> args,Projection view,Dictionary<string,object> settings,
      ProjectionOutline first,ProjectionOutline second) {
      if(S(args,"view")==null||view is ProjectionWithSection||!PocketDepthNear(view.Scale.Value,1)||
          settings.ContainsKey("use_construction_rays")||settings.ContainsKey("text_anchor_projection_mm")||
          settings.ContainsKey("text_offset")||settings.ContainsKey("shelf_offset")||
          !PocketDepthNear(N(settings,"offset_mm"),18))
        throw new InvalidOperationException("OUTLINE_ANGLE_REQUIRES_EXPLICIT_PLAIN_VIEW");
      var lines=new[]{(TFlex.Model.Model2D.LineGeometry)first.Geometry,(TFlex.Model.Model2D.LineGeometry)second.Geometry};
      var ends=new[]{Convert.ToBoolean(Obj(settings,"first")["end"]),Convert.ToBoolean(Obj(settings,"second")["end"])};
      var anchors=lines.Select((line,i)=>ends[i]?new[]{line.X2,line.Y2}:new[]{line.X1,line.Y1}).ToArray();
      var rays=lines.Select((line,i)=>ends[i]?new[]{line.X1-line.X2,line.Y1-line.Y2}:
        new[]{line.X2-line.X1,line.Y2-line.Y1}).ToArray();
      var bases=rays.Select(ray=>Math.Abs(ray[1])<.001).ToArray();
      bool diagonal=rays.Where((ray,i)=>!bases[i]).All(ray=>Math.Abs(ray[0])>.001&&Math.Abs(ray[1])>.001);
      if(!PocketDepthSame(anchors[0],anchors[1])||bases.Count(value=>value)!=1||!diagonal)
        throw new InvalidOperationException("OUTLINE_ANGLE_REQUIRES_SHARED_HORIZONTAL_BASE");
      for(int axis=0;axis<2;axis++)rays[bases[0]?0:1][axis]*=-1;
      double dot=rays[0][0]*rays[1][0]+rays[0][1]*rays[1][1];
      double cross=rays[0][0]*rays[1][1]-rays[0][1]*rays[1][0];
      double angle=Math.Atan2(cross,dot)*180/Math.PI;
      var directions=bases.Select((isBase,i)=>ends[i]==isBase?"Head":"Tail").ToArray();
      if(angle<25||angle>85||!PocketDepthNear(angle,N(settings,"expected_deg"))||
          S(settings,"position")!="Between"+directions[0]+"And"+directions[1])
        throw new InvalidOperationException("OUTLINE_ANGLE_SECTOR_UNCONFIRMED");
    }

    void VerifyOutlineAnglePlacement(Document document,TFlex.Model.Model2D.AngularDimension dimension) {
      var layout=InspectFlangeDimensionLayout(document,false,true);
      var id=dimension.ObjectId.ToString();
      var bounds=((IEnumerable<object>)layout["dimensions"]).Cast<Dictionary<string,object>>().Single(row=>S(row,"object_id")==id);
      var ink=(Dictionary<string,object>)layout["rendered_annotation_ink"];
      bool measured=((IEnumerable<Dictionary<string,object>>)ink["assessed"]).Any(row=>S(row,"object_id")==id);
      bool overlap=((IEnumerable<object>)ink["overlaps"]).Cast<Dictionary<string,object>>().Any(row=>S(row,"kind")=="nonlinear_overlap"&&
        ((IEnumerable<string>)row["object_ids"]).Contains(id));
      if(S(bounds,"frame_placement")!="candidate_inside"||S(bounds,"title_block_placement")!="candidate_clear"||
          S(ink,"status")!="checked"||!measured||overlap)
        throw new InvalidOperationException("OUTLINE_ANGLE_PLACEMENT_UNCONFIRMED");
    }

    static ProjectionOutline FindSectionLine(Projection view,Dictionary<string,object> settings,string error="SECTION_LINE_NOT_UNIQUE") {
      if(settings==null)throw new ArgumentException("Line selector required");
      double scale=view.Scale.Value;
      double x=N(settings,"mid_x_mm")*scale,y=N(settings,"mid_y_mm")*scale,length=Positive(settings,"length_mm")*scale;
      string direction=S(settings,"direction");
      if(direction!=null&&direction!="horizontal"&&direction!="vertical")
        throw new ArgumentException("DRAWING_LINE_DIRECTION");
      var matches=AnnotationOutlineMatches(view,outline=>{
        var line=outline.Geometry as TFlex.Model.Model2D.LineGeometry;
        if(line==null)return false;
        double dx=line.X2-line.X1,dy=line.Y2-line.Y1;
        if(direction=="horizontal"&&Math.Abs(dy)>=0.001||direction=="vertical"&&Math.Abs(dx)>=0.001)return false;
        return Math.Abs((line.X1+line.X2)/2-x)<0.001&&Math.Abs((line.Y1+line.Y2)/2-y)<0.001&&
          Math.Abs(Math.Sqrt(dx*dx+dy*dy)-length)<0.001;
      });
      if(matches.Length!=1)throw new InvalidOperationException(error);
      return matches[0];
    }
    static ProjectionOutline ExtentOutline(Projection view,Dictionary<string,object> anchor) {
      return AnnotationOutlineMatches(view,o=>o.ObjectId.ToString()==S(anchor,"outline_id")).Single();
    }
    static double Turn(double radians) { return (radians%(2*Math.PI)+2*Math.PI)%(2*Math.PI); }
    static double[] ExtentPoint(ProjectionOutline outline,Dictionary<string,object> anchor,string axis) {
      if(S(anchor,"kind")=="point") {
        var id=(uint)N(anchor,"point_id");
        if(!Enumerable.Range(0,outline.GetPointCount()).Any(i=>outline.GetPointID(i)==id))
          throw new InvalidOperationException("DRAWING_EXTENT_POINT_NOT_FOUND");
        if(!(outline.Geometry is TFlex.Model.Model2D.LineGeometry))
          throw new InvalidOperationException("DRAWING_EXTENT_POINT_REQUIRES_LINE");
        var p=outline.GetPoint(id);return new[]{p.X,p.Y};
      }
      var arc=outline.Geometry as TFlex.Model.Model2D.CircleArcGeometry;
      if(arc==null)throw new InvalidOperationException("DRAWING_EXTENT_ARC_REQUIRED");
      double sx=0,sy=0,mx=0,my=0,ex=0,ey=0;
      arc.GetThreePoints(ref sx,ref sy,ref mx,ref my,ref ex,ref ey);
      Func<double,double,double> angle=(x,y)=>Math.Atan2(y-arc.CenterY,x-arc.CenterX);
      double start=angle(sx,sy),end=angle(ex,ey),mid=angle(mx,my);
      double side=S(anchor,"side")=="min"?-1:1;
      double target=axis=="x"?(side<0?Math.PI:0):side*Math.PI/2;
      double sweep=Turn(end-start);
      bool forward=Turn(mid-start)<=sweep;
      if((forward?Turn(target-start):Turn(start-target))>(forward?sweep:Turn(start-end))+1e-8)
        throw new InvalidOperationException("DRAWING_EXTENT_OUTSIDE_ARC");
      return new[]{arc.CenterX+(axis=="x"?side*arc.Radius:0),arc.CenterY+(axis=="y"?side*arc.Radius:0)};
    }
    static TFlex.Model.Model2D.Node ExtentNode(Document document,ProjectionOutline outline,Dictionary<string,object> anchor,string axis) {
      // TFlexAPI.xml: ObjectNode(Document,Object2D,UInt32), CircleConstruction.SetCenterAndNode,
      // LineConstruction.SetHorizontalThroughNode / SetVerticalThroughNode, IntersectionNode(Document,Construction,Construction,Double,Double).
      if(S(anchor,"kind")=="point")return new TFlex.Model.Model2D.ObjectNode(document,outline,(uint)N(anchor,"point_id")){Page=outline.Page};
      var p=ExtentPoint(outline,anchor,axis);
      var arc=(TFlex.Model.Model2D.CircleArcGeometry)outline.Geometry;
      var nodes=Enumerable.Range(0,outline.GetPointCount()).Select(i=>outline.GetPointID(i)).Select(id=>new{Id=id,Point=outline.GetPoint(id)}).ToArray();
      var centerId=nodes.Single(n=>SamePoint(n.Point.X,n.Point.Y,arc.CenterX,arc.CenterY)).Id;
      var endId=nodes.Single(n=>SamePoint(n.Point.X,n.Point.Y,arc.StartX,arc.StartY)).Id;
      var center=new TFlex.Model.Model2D.ObjectNode(document,outline,centerId){Page=outline.Page};
      var edge=new TFlex.Model.Model2D.ObjectNode(document,outline,endId){Page=outline.Page};
      center=(TFlex.Model.Model2D.ObjectNode)center.CreateObject();
      edge=(TFlex.Model.Model2D.ObjectNode)edge.CreateObject();
      var circle=new TFlex.Model.Model2D.CircleConstruction(document){Page=outline.Page};circle.SetCenterAndNode(center,edge);
      var line=new TFlex.Model.Model2D.LineConstruction(document){Page=outline.Page};
      if(axis=="x")line.SetHorizontalThroughNode(center);else line.SetVerticalThroughNode(center);
      circle=(TFlex.Model.Model2D.CircleConstruction)circle.CreateObject();
      line=(TFlex.Model.Model2D.LineConstruction)line.CreateObject();
      if(document.ApplyChanges(true).ToString()!="OK")throw new InvalidOperationException("DRAWING_EXTENT_CONSTRUCTION_INVALID");
      return new TFlex.Model.Model2D.IntersectionNode(document,circle,line,p[0],p[1]){Page=outline.Page};
    }
    static void AddContourExtent(Document document,Projection view,Dictionary<string,object> settings,ProjectionOutline first,ProjectionOutline second) {
      string axis=S(settings,"axis");
      var a=ExtentNode(document,first,Obj(settings,"first"),axis);
      var b=ExtentNode(document,second,Obj(settings,"second"),axis);
      var dimension=new TFlex.Model.Model2D.LinearDimension(document){Page=view.Page};
      // TFlexAPI.xml: LinearDimension.SetTwoNodes(Node,Node,DimensionAlignType).
      dimension.SetTwoNodes(a,b,axis=="x"?TFlex.Model.Model2D.DimensionAlignType.Horizontal:TFlex.Model.Model2D.DimensionAlignType.Vertical);
      dimension.SetOffsets(null,N(settings,"offset_mm"),null,0,null,0);
      dimension.Units=TFlex.Model.Model2D.DimensionLinearUnits.MetricComma;
      // TFlexAPI.xml: LinearDimensionBase.PrefixSymbol.
      if(S(settings,"prefix")=="diameter")dimension.PrefixSymbol=TFlex.Model.Model2D.DimensionPrefixSymbol.Diameter;
      dimension=dimension.CreateObject() as TFlex.Model.Model2D.LinearDimension;
      if(dimension==null||document.ApplyChanges(true).ToString()!="OK"||!dimension.DependsOn(first)||!dimension.DependsOn(second)||!HasSectionPrefix(dimension,settings)||
          Math.Abs(dimension.Value.Value-Positive(settings,"expected_mm"))>=0.001)
        throw new InvalidOperationException("DRAWING_EXTENT_UNCONFIRMED");
    }
    TFlex.Model.Model2D.LinearDimension DrawingLinearAdjustmentTarget(Document document,Dictionary<string,object> args) {
      var sheet=document.GetPages().Single(page=>page.Name==FlangeSheetName);
      var pages=document.GetDrawingViews().Where(view=>view.Page!=null&&view.Page.ObjectId.Equals(sheet.ObjectId)&&
        view.ShowPage!=null&&view.Visible&&!view.Clipping).Select(view=>view.ShowPage.ObjectId).ToArray();
      string id=S(args,"object_id");
      var matches=document.GetDimensions().OfType<TFlex.Model.Model2D.LinearDimension>().Where(item=>
        item.Page!=null&&(item.Page.ObjectId.Equals(sheet.ObjectId)||pages.Contains(item.Page.ObjectId))&&
        item.ObjectId.ToString()==id).ToArray();
      if(matches.Length!=1)throw new InvalidOperationException("DRAWING_OFFSET_OBJECT_NOT_ON_SHEET");
      return matches[0];
    }
    void AdjustDrawingLinearOffset(Document document,TFlex.Model.Model2D.LinearDimension dimension,
      Dictionary<string,object> args,Dictionary<string,object> row) {
      double expected=Positive(args,"expected_mm"),offset=N(args,"offset_mm",double.NaN);
      if(!(Math.Abs(offset)<=200)||Math.Abs(dimension.Value.Value-expected)>=0.001)
        throw new InvalidOperationException("DRAWING_OFFSET_INPUT_MISMATCH");
      var outlines=FlangeProjections(document).SelectMany(view=>new ProjectionOutlineArray(view).Cast<ProjectionOutline>()).ToArray();
      var attached=outlines.Where(outline=>dimension.DependsOn(outline)).ToArray();
      if(attached.Length==0)throw new InvalidOperationException("DRAWING_OFFSET_SUPPORT_UNKNOWN");
      // TFlexAPI.xml: P:TFlex.Model.Model2D.Dimension.Offset1, ModelObject.MarkChanged and Regenerate.
      var before=dimension.BoundRect;
      var originalOffset=dimension.Offset1;
      dimension.Offset1=offset;
      dimension.MarkChanged();
      dimension.Regenerate(false);
      if(document.ApplyChanges(true).ToString()!="OK"||Math.Abs(dimension.Value.Value-expected)>=0.001||
        Math.Abs(dimension.Offset1-offset)>=0.001||attached.Any(outline=>!dimension.DependsOn(outline)))
        throw new InvalidOperationException("DRAWING_OFFSET_UNCONFIRMED");
      var after=dimension.BoundRect;
      var changed=Math.Abs(before.Left-after.Left)+Math.Abs(before.Bottom-after.Bottom)+
        Math.Abs(before.Right-after.Right)+Math.Abs(before.Top-after.Top)>0.001;
      row["drawing_offset_evidence"]=D("object_id",dimension.ObjectId.ToString(),"value",dimension.Value.Value,"linked_outline_count",attached.Length,"offset_mm",offset,"offset_before",originalOffset,
        "offset_after",dimension.Offset1,"bounds_changed",changed);
    }
    static void AddSectionBetween(Document document,Projection view,Dictionary<string,object> settings,ProjectionOutline firstTarget=null,ProjectionOutline secondTarget=null) {
      var first=Obj(settings,"first");var second=Obj(settings,"second");
      var firstLine=firstTarget??FindSectionLine(view,first);var secondLine=secondTarget??FindSectionLine(view,second);
      if(firstLine.ID==secondLine.ID)throw new ArgumentException("Distinct lines required");
      var dimension=new TFlex.Model.Model2D.LinearDimension(document){Page=view.Page};
      dimension.SetTwoOutlines(firstLine,Convert.ToBoolean(first["end"]),secondLine,Convert.ToBoolean(second["end"]),false);
      dimension.SetOffsets(null,N(settings,"offset_mm"),null,0,null,0);
      // TFlexAPI.xml: DimensionLinearUnits.MetricComma selects a comma as the decimal separator.
      dimension.Units=TFlex.Model.Model2D.DimensionLinearUnits.MetricComma;
      // TFlexAPI.xml: P:TFlex.Model.Model2D.LinearDimensionBase.PrefixSymbol.
      if(S(settings,"prefix")=="diameter")dimension.PrefixSymbol=TFlex.Model.Model2D.DimensionPrefixSymbol.Diameter;
      dimension=dimension.CreateObject() as TFlex.Model.Model2D.LinearDimension;
      if(dimension==null||document.ApplyChanges(true).ToString()!="OK"||
         !dimension.DependsOn(firstLine)||!dimension.DependsOn(secondLine)||!HasSectionPrefix(dimension,settings)||
         Math.Abs(dimension.Value.Value-Positive(settings,"expected_mm"))>=0.001)
        throw new InvalidOperationException("SECTION_BETWEEN_UNCONFIRMED");
    }
    static bool HasSectionPrefix(TFlex.Model.Model2D.LinearDimension dimension,Dictionary<string,object> settings) {
      return S(settings,"prefix")!="diameter"||dimension.PrefixSymbol==TFlex.Model.Model2D.DimensionPrefixSymbol.Diameter;
    }
    static TFlex.Model.Model2D.LinearDimension AddSectionLinear(Document document,Projection view,Dictionary<string,object> settings,ProjectionOutline target=null) {
      double length=Positive(settings,"length_mm");
      if(target==null)target=FindSectionLine(view,settings,"SECTION_LINEAR_OUTLINE_NOT_UNIQUE");
      var dimension=new TFlex.Model.Model2D.LinearDimension(document){Page=view.Page};
      // TFlexAPI.xml: LinearDimension.SetSegment(Outline,DimensionAlignType) and SetOffsets(Node,Double,Node,Double,Node,Double).
      dimension.SetSegment(target,TFlex.Model.Model2D.DimensionAlignType.Distance);
      dimension.SetOffsets(null,N(settings,"offset_mm"),null,0,null,0);
      dimension.Units=TFlex.Model.Model2D.DimensionLinearUnits.MetricComma;
      dimension=dimension.CreateObject() as TFlex.Model.Model2D.LinearDimension;
      if(dimension==null||document.ApplyChanges(true).ToString()!="OK"||
         !dimension.DependsOn(target)||Math.Abs(dimension.Value.Value-length)>=0.001)
        throw new InvalidOperationException("SECTION_LINEAR_UNCONFIRMED");
      return dimension;
    }
    static ProjectionOutline[] PitchCircleOutlines(Projection view,Dictionary<string,object> settings) {
      var ids=((IEnumerable)settings["outlines"]).Cast<object>().Select(value=>Convert.ToString(value,CultureInfo.InvariantCulture)).ToArray();
      if(ids.Length!=3||ids.Distinct().Count()!=3)throw new ArgumentException("PITCH_CIRCLE_REQUIRES_THREE_OUTLINES");
      double scale=view.Scale.Value;
      double cx=N(settings,"center_x_mm")*scale,cy=N(settings,"center_y_mm")*scale,radius=Positive(settings,"diameter_mm")*scale/2;
      var outlines=ids.Select(id=>AnnotationOutlineMatches(view,item=>item.ObjectId.ToString()==id&&item.Geometry is TFlex.Model.Model2D.CircleGeometry).Single()).ToArray();
      var points=outlines.Select(outline=>(TFlex.Model.Model2D.CircleGeometry)outline.Geometry).ToArray();
      if(points.Any(p=>Math.Abs(Math.Sqrt((p.CenterX-cx)*(p.CenterX-cx)+(p.CenterY-cy)*(p.CenterY-cy))-radius)>=0.001)||
        Math.Abs((points[1].CenterX-points[0].CenterX)*(points[2].CenterY-points[0].CenterY)-
                 (points[1].CenterY-points[0].CenterY)*(points[2].CenterX-points[0].CenterX))<0.001)
        throw new InvalidOperationException("PITCH_CIRCLE_GEOMETRY_UNCONFIRMED");
      foreach(var outline in outlines)PitchCircleCenterId(outline);
      return outlines;
    }
    static uint PitchCircleCenterId(ProjectionOutline outline) {
      var circle=(TFlex.Model.Model2D.CircleGeometry)outline.Geometry;
      return Enumerable.Range(0,outline.GetPointCount()).Select(i=>outline.GetPointID(i)).Single(id=>{
        var p=outline.GetPoint(id);return SamePoint(p.X,p.Y,circle.CenterX,circle.CenterY);
      });
    }
    static void AttachAngleToSectionRays(Document document,Projection view,
      TFlex.Model.Model2D.AngularDimension dimension,ProjectionOutline[] outlines,bool[] useEnd) {
      // Keep direction anchored to section endpoints. CAD can reverse direct outline rays when committing a section dimension.
      var nodes=outlines.Select(outline=>{
        var geometry=(TFlex.Model.Model2D.LineGeometry)outline.Geometry;
        return new[]{new[]{geometry.X1,geometry.Y1},new[]{geometry.X2,geometry.Y2}}.Select(point=>{
          var pointId=Enumerable.Range(0,outline.GetPointCount()).Select(i=>outline.GetPointID(i)).Single(candidate=>{
            var measured=outline.GetPoint(candidate);
            return SamePoint(measured.X,measured.Y,point[0],point[1]);
          });
          return (TFlex.Model.Model2D.Node)new TFlex.Model.Model2D.ObjectNode(document,outline,pointId){Page=view.SourcePage}.CreateObject();
        }).ToArray();
      }).ToArray();
      var supports=nodes.Select(pair=>CreateLineThroughNodes(document,view,pair[0],pair[1])).ToArray();
      var apex=(TFlex.Model.Model2D.Node)new TFlex.Model.Model2D.IntersectionNode(document,supports[0],supports[1]){Page=view.SourcePage}.CreateObject();
      var targets=nodes.Select((pair,index)=>pair[useEnd[index]?1:0]).ToArray();
      var rays=targets.Select(target=>CreateLineThroughNodes(document,view,apex,target)).ToArray();
      dimension.SetTwoConstructions(rays[0],targets[0],rays[1],targets[1],TFlex.Model.Model2D.AnglePosition.BetweenHeadAndHead);
    }
    static TFlex.Model.Model2D.LineConstruction CreateLineThroughNodes(Document document,Projection view,
      TFlex.Model.Model2D.Node start,TFlex.Model.Model2D.Node end) {
      var line=new TFlex.Model.Model2D.LineConstruction(document){Page=view.SourcePage};
      line.SetThroughNodes(start,end);
      return (TFlex.Model.Model2D.LineConstruction)line.CreateObject();
    }
    static void VerifyPitchStep(Projection view,Dictionary<string,object> settings,ProjectionOutline[] outlines) {
      var first=(TFlex.Model.Model2D.CircleGeometry)outlines[0].Geometry;
      var second=(TFlex.Model.Model2D.CircleGeometry)outlines[1].Geometry;
      double x=N(settings,"center_x_mm")*view.Scale.Value,y=N(settings,"center_y_mm")*view.Scale.Value;
      double ax=first.CenterX-x,ay=first.CenterY-y,bx=second.CenterX-x,by=second.CenterY-y;
      double angle=Math.Atan2(ax*by-ay*bx,ax*bx+ay*by)*180/Math.PI;
      if(angle<=0||angle>=180||Math.Abs(angle-Positive(settings,"expected_deg"))>=0.001)
        throw new InvalidOperationException("PITCH_STEP_SECTOR_UNCONFIRMED");
    }
    static TFlex.Model.Model2D.AngularDimension AddPitchStepDimension(Document document,Projection view,
      Dictionary<string,object> settings,ProjectionOutline[] outlines) {
      // TFlexAPI.xml: ObjectNode, LineConstruction.SetDividingNodes/SetThroughNodes,
      // IntersectionNode(Document,Construction,Construction), AngularDimension.SetTwoConstructions/SetOffsets.
      var nodes=outlines.Select(outline=>(TFlex.Model.Model2D.Node)
        new TFlex.Model.Model2D.ObjectNode(document,outline,PitchCircleCenterId(outline)){Page=view.SourcePage}.CreateObject()).ToArray();
      var firstBisector=new TFlex.Model.Model2D.LineConstruction(document){Page=view.SourcePage};
      firstBisector.SetDividingNodes(nodes[0],nodes[1],new Parameter(0.5));
      firstBisector=(TFlex.Model.Model2D.LineConstruction)firstBisector.CreateObject();
      var secondBisector=new TFlex.Model.Model2D.LineConstruction(document){Page=view.SourcePage};
      secondBisector.SetDividingNodes(nodes[0],nodes[2],new Parameter(0.5));
      secondBisector=(TFlex.Model.Model2D.LineConstruction)secondBisector.CreateObject();
      var center=(TFlex.Model.Model2D.Node)new TFlex.Model.Model2D.IntersectionNode(document,firstBisector,secondBisector){Page=view.SourcePage}.CreateObject();
      var rays=nodes.Take(2).Select(node=>{
        var line=new TFlex.Model.Model2D.LineConstruction(document){Page=view.SourcePage};
        line.SetThroughNodes(center,node);
        return (TFlex.Model.Model2D.LineConstruction)line.CreateObject();
      }).ToArray();
      var dimension=new TFlex.Model.Model2D.AngularDimension(document){Page=view.Page};
      dimension.SetTwoConstructions(rays[0],nodes[0],rays[1],nodes[1],TFlex.Model.Model2D.AnglePosition.BetweenHeadAndHead);
      dimension.SetOffsets(null,Positive(settings,"offset_mm"),null,0,null,0);
      dimension=(TFlex.Model.Model2D.AngularDimension)dimension.CreateObject();
      if(document.ApplyChanges(true).ToString()!="OK"||outlines.Any(outline=>!dimension.DependsOn(outline))||
        Math.Abs(dimension.Value.Value-Positive(settings,"expected_deg"))>=0.001)
        throw new InvalidOperationException("PITCH_STEP_DIMENSION_UNCONFIRMED: "+dimension.Value.Value.ToString(CultureInfo.InvariantCulture));
      return dimension;
    }
    const string PitchCenterlinePattern="DASHDOT";
    static readonly Regex PitchQuantity=new Regex(@"^([0-9]{1,4}) × Ø([0-9]{1,9}(?:\.[0-9]{1,3})?)$",RegexOptions.CultureInvariant);
    static Dictionary<string,object> ReadPitchCenterline(TFlex.Model.Model2D.ConstructionOutline line,Projection view,
      ProjectionOutline[] supports,TFlex.Model.Model2D.LeaderNote[] notes) {
      var circle=(TFlex.Model.Model2D.CircleGeometry)line.Geometry;
      double scale=view.Scale.Value,tolerance=0.001*scale;
      var row=D("object_id",line.ObjectId.ToString(),"pattern",line.PatternName,
        "diameter_mm",2*circle.Radius/scale,"center_mm",new[]{circle.CenterX/scale,circle.CenterY/scale},
        "outline_ids",supports.Select(outline=>outline.ObjectId.ToString()).ToArray());
      if(notes==null||supports.Any(support=>!(support.Geometry is TFlex.Model.Model2D.CircleGeometry)))return row;
      double holeRadius=((TFlex.Model.Model2D.CircleGeometry)supports[0].Geometry).Radius;
      if(supports.Any(support=>Math.Abs(((TFlex.Model.Model2D.CircleGeometry)support.Geometry).Radius-holeRadius)>tolerance))return row;
      var candidates=AnnotationOutlineMatches(view,outline=>{
        var hole=outline.Geometry as TFlex.Model.Model2D.CircleGeometry;
        return hole!=null&&Math.Abs(hole.Radius-holeRadius)<tolerance;
      });
      var matchedNotes=notes.Where(note=>note.Page.ObjectId.Equals(view.SourcePage.ObjectId)&&candidates.Any(candidate=>note.DependsOn(candidate)))
        .Select(note=>PitchQuantity.Match(note.TextOnLeader??"")).Where(match=>match.Success&&
          Math.Abs(Double.Parse(match.Groups[2].Value,CultureInfo.InvariantCulture)-2*holeRadius/scale)<0.001).ToArray();
      int expected;
      if(matchedNotes.Length!=1||!Int32.TryParse(matchedNotes[0].Groups[1].Value,out expected))return row;
      var centers=new List<double[]>();
      foreach(var candidate in candidates) {
        var hole=(TFlex.Model.Model2D.CircleGeometry)candidate.Geometry;
        double dx=hole.CenterX-circle.CenterX,dy=hole.CenterY-circle.CenterY;
        if(Math.Abs(Math.Sqrt(dx*dx+dy*dy)-circle.Radius)<tolerance&&
          !centers.Any(center=>SamePoint(center[0],center[1],hole.CenterX,hole.CenterY)))
          centers.Add(new[]{hole.CenterX,hole.CenterY});
      }
      row["quantity_check"]=D("status",centers.Count==expected?"matches":"group_remeasure_required",
        "declared_count",expected,"holes_on_circle",centers.Count);
      return row;
    }
    static ProjectionOutline[] PitchConstructionSupports(TFlex.Model.Model2D.Construction construction,
      ProjectionOutline[] outlines) {
      var circle=construction as TFlex.Model.Model2D.CircleConstruction;
      if(circle==null)return new ProjectionOutline[0];
      // DependsOn can drop projection edges from its transitive result after another annotation
      // regenerates. The three ObjectNodes retain the actual construction links.
      var parents=circle.Parents.Select(parent=>parent.Object).OfType<TFlex.Model.Model2D.ObjectNode>()
        .Select(node=>node.ParentObject as ProjectionOutline).ToArray();
      if(parents.Length!=3||parents.Any(parent=>parent==null)||parents.Select(parent=>parent.ObjectId).Distinct().Count()!=3||
        parents.Any(parent=>!outlines.Any(outline=>outline.ObjectId.Equals(parent.ObjectId))))
        return new ProjectionOutline[0];
      return parents;
    }

    static bool IsPitchCenterline(TFlex.Model.Model2D.ConstructionOutline outline) {
      return outline!=null&&outline.Style==TFlex.Model.Model2D.OutlineStyle.Dashed&&
        outline.PatternName==PitchCenterlinePattern&&outline.Geometry is TFlex.Model.Model2D.CircleGeometry;
    }
    static bool VerifyPitchCenterlineGeometry(TFlex.Model.Model2D.ConstructionOutline outline,Projection view,
      Dictionary<string,object> settings) {
      if(!IsPitchCenterline(outline)||outline.Page==null||!outline.Page.ObjectId.Equals(view.SourcePage.ObjectId))return false;
      var circle=(TFlex.Model.Model2D.CircleGeometry)outline.Geometry;
      double scale=view.Scale.Value;
      return SamePoint(circle.CenterX,circle.CenterY,N(settings,"center_x_mm")*scale,N(settings,"center_y_mm")*scale)&&
        Math.Abs(circle.Radius*2/scale-Positive(settings,"diameter_mm"))<0.001;
    }
    static TFlex.Model.Model2D.CircularDimension AddPitchCircleDimension(Document document,Projection view,
      Dictionary<string,object> settings,ProjectionOutline[] outlines,out TFlex.Model.Model2D.ConstructionOutline centerline) {
      // TFlexAPI.xml: Object2D.GetPoint/GetPointID, ObjectNode, CircleConstruction.SetThreeNodes,
      // CircularDimension.SetDiametral(Object2D,DiametralDimensionType,Node,Double,Double).
      var nodes=outlines.Select(outline=>(TFlex.Model.Model2D.Node)
        new TFlex.Model.Model2D.ObjectNode(document,outline,PitchCircleCenterId(outline)){Page=view.SourcePage}.CreateObject()).ToArray();
      var construction=new TFlex.Model.Model2D.CircleConstruction(document){Page=view.SourcePage};
      construction.SetThreeNodes(nodes[0],nodes[1],nodes[2]);
      construction=(TFlex.Model.Model2D.CircleConstruction)construction.CreateObject();
      if(document.ApplyChanges(true).ToString()!="OK")throw new InvalidOperationException("PITCH_CIRCLE_CONSTRUCTION_UNCONFIRMED");
      centerline=null;
      if(settings.ContainsKey("show_centerline")&&Object.Equals(settings["show_centerline"],true)) {
        // TFlexAPI.xml: ConstructionOutline(Document,Construction), Outline.Style/PatternName/LineWidth.
        // The installed tcad.lin defines DASHDOT as the dash-dot pattern.
        var graphic=new TFlex.Model.Model2D.ConstructionOutline(document,construction){Page=view.SourcePage,
          Style=TFlex.Model.Model2D.OutlineStyle.Dashed,PatternName=PitchCenterlinePattern,LineWidth=0.25};
        graphic=(TFlex.Model.Model2D.ConstructionOutline)graphic.CreateObject();
        if(document.ApplyChanges(true).ToString()!="OK"||!VerifyPitchCenterlineGeometry(graphic,view,settings)||
          outlines.Any(support=>!graphic.DependsOn(support)))
          throw new InvalidOperationException("PITCH_CENTERLINE_UNCONFIRMED");
        centerline=graphic;
      }
      var dimension=new TFlex.Model.Model2D.CircularDimension(document){Page=view.Page};
      dimension.SetDiametral(construction,TFlex.Model.Model2D.DiametralDimensionType.ExternalArrows,null,
        N(settings,"angle_deg")*Math.PI/180,Positive(settings,"offset_mm"));
      dimension.PrefixSymbol=TFlex.Model.Model2D.DimensionPrefixSymbol.Diameter;
      dimension=(TFlex.Model.Model2D.CircularDimension)dimension.CreateObject();
      if(document.ApplyChanges(true).ToString()!="OK"||outlines.Any(outline=>!dimension.DependsOn(outline))||
        Math.Abs(dimension.Value.Value-Positive(settings,"diameter_mm"))>=0.001)
        throw new InvalidOperationException("PITCH_CIRCLE_DIMENSION_UNCONFIRMED");
      return dimension;
    }
    static ProjectionOutline FindUnannotatedEndCircle(Document document,Projection view,Dictionary<string,object> settings) {
      double diameter=Positive(settings,"diameter_mm");
      double scale=view.Scale.Value;
      double x=N(settings,"center_x_mm")*scale,y=N(settings,"center_y_mm")*scale;
      const double tolerance=0.001;
      var matches=AnnotationOutlineMatches(view,outline=>{
        var circle=outline.Geometry as TFlex.Model.Model2D.CircleGeometry;
        return circle!=null&&Math.Abs(circle.CenterX-x)<tolerance&&Math.Abs(circle.CenterY-y)<tolerance&&
          Math.Abs(2*circle.Radius-diameter*scale)<tolerance;
      });
      if(matches.Length!=1) {
        var outlines=new ProjectionOutlineArray(view).Cast<ProjectionOutline>().Select(outline=>{
          var geometry=outline.Geometry;
          var circle=geometry as TFlex.Model.Model2D.CircleGeometry;
          return String.Format(CultureInfo.InvariantCulture,"type={0},service={1},circle={2}",
            outline.GeometryType,outline.IsService,circle==null?"none":
            String.Format(CultureInfo.InvariantCulture,"({0},{1},r={2})",circle.CenterX,circle.CenterY,circle.Radius));
        }).ToArray();
        throw new InvalidOperationException((matches.Length==0?"DRAWING_DIAMETER_CIRCLE_NOT_FOUND":
          "DRAWING_DIAMETER_CIRCLE_AMBIGUOUS")+String.Format(CultureInfo.InvariantCulture,
          " expected=({0},{1},d={2}); outlines: {3}",x,y,diameter,String.Join("; ",outlines)));
      }
      if(document.GetDimensions().OfType<TFlex.Model.Model2D.CircularDimension>().Any(dim=>dim.DependsOn(matches[0])))
        throw new InvalidOperationException("DRAWING_DIAMETER_ALREADY_REFERENCES_CIRCLE");
      return matches[0];
    }
    static void AddEndDiameter(Document document,Projection view,double viewCenterX,double viewCenterY,
      Dictionary<string,object> settings) {
      var outline=FindUnannotatedEndCircle(document,view,settings);
      double diameter=Positive(settings,"diameter_mm");
      const double tolerance=0.001;
      var dimension=new TFlex.Model.Model2D.CircularDimension(document){Page=view.Page};
      dimension.SetDiametral(outline,TFlex.Model.Model2D.DiametralDimensionType.ExternalArrows,
        null,N(settings,"angle_deg")*Math.PI/180,Positive(settings,"offset_mm"));
      dimension.PrefixSymbol=TFlex.Model.Model2D.DimensionPrefixSymbol.Diameter;
      dimension=dimension.CreateObject() as TFlex.Model.Model2D.CircularDimension;
      if(dimension==null)throw new InvalidOperationException("DRAWING_DIAMETER_CREATION_FAILED");
      if(document.ApplyChanges(true).ToString()!="OK"||
         !dimension.DependsOn(outline)||dimension.PrefixSymbol!=TFlex.Model.Model2D.DimensionPrefixSymbol.Diameter||Math.Abs(dimension.Value.Value-diameter)>=tolerance||
         !document.GetDimensions().Cast<TFlex.Model.Model2D.Dimension>().Any(item=>item.ID==dimension.ID))
        throw new InvalidOperationException("DRAWING_DIAMETER_ASSOCIATION_UNCONFIRMED");
    }
    Projection FindDrawingView(Document document,Dictionary<string,object> args,bool sectionByDefault) {
      string selector=S(args,"view");
      var views=FlangeProjections(document).Where(view=>selector!=null||
        !(view.Name??"").StartsWith("side-",StringComparison.Ordinal));
      var candidates=views.Where(view=>selector==null
        ? (view is ProjectionWithSection)==sectionByDefault
        : view.ObjectId.ToString()==selector||view.Name==selector).ToArray();
      if(candidates.Length!=1)
        throw new InvalidOperationException(candidates.Length==0?"DRAWING_VIEW_NOT_FOUND":"DRAWING_VIEW_NOT_UNIQUE: specify view");
      return candidates[0];
    }
    Projection[] FlangeProjections(Document document) {
      var views=Document3D.GetProjections(document).Cast<Projection>()
        .Where(view=>view.Page!=null&&view.Page.Name==FlangeSheetName).ToArray();
      var sections=views.OfType<ProjectionWithSection>().ToArray();
      var sideNames=new[]{"side-x-positive","side-x-negative","side-y-positive","side-y-negative"};
      var plain=views.Where(view=>!(view is ProjectionWithSection)).ToArray();
      var sides=plain.Where(view=>sideNames.Contains(view.Name)).ToArray();
      if(sections.Length<1||sections.Length>3||plain.Length-sides.Length!=1||
        sides.Select(view=>view.Name).Distinct().Count()!=sides.Length||
        (sides.Length>0&&(sections.Length<2||!plain.Any(view=>view.Name=="base-view")))||
        (sections.Length==3&&sections.Count(view=>view.Name=="channel-junction")!=1))
        throw new InvalidOperationException("EXPECTED_BASE_PROJECTION_AND_DRAWING_SECTIONS");
      return views;
    }
    ModelObject Build(Document d,string id,Dictionary<string,object> a,out Operation generatedTool) {
      generatedTool=null;
      if(id=="test_move_pattern_cutter") {
        string creator;
        if(!ownedDocuments.TryGetValue(d,out creator)||creator!=owner||
          !Object.ReferenceEquals(TFlex.Application.ActiveDocument,d)||TFlex.Application.Documents.Cast<Document>().Count()!=1)
          throw new InvalidOperationException("TEST_PATTERN_REQUIRES_ISOLATED_OWNED_DOCUMENT");
        var boolean=Resolve(Obj(a,"target_ref")) as BooleanOperation;
        var cutter=Resolve(Obj(a,"tool_ref")) as Cylinder;
        if(boolean==null||cutter==null||!boolean.TopLevel||cutter.TopLevel||!cutter.Symmetry||
          boolean.Function!=BooleanOperation.FunctionType.Subtract||boolean.FirstOperands.Count!=1||
          !(boolean.FirstOperands[0].Operation is Block)||boolean.SecondOperands.Count!=4||
          Enumerable.Range(0,4).Any(i=>!(boolean.SecondOperands[i].Operation is Cylinder))||
          Enumerable.Range(0,4).Count(i=>boolean.SecondOperands[i].Operation.ObjectId.Equals(cutter.ObjectId))!=1||
          Document3D.GetOperations(d).Count()!=6)
          throw new InvalidOperationException("TEST_PATTERN_REQUIRES_FOUR_CYLINDRICAL_CUTTERS");
        var shift=Vec(a,"translation_mm");
        var distance=Math.Sqrt(shift[0]*shift[0]+shift[1]*shift[1]);
        if(!(distance>0.001&&distance<=5)||shift[2]!=0)throw new ArgumentException("TEST_PATTERN_REQUIRES_SMALL_PLANAR_TRANSLATION");
        // TFlexAPI3D.xml: Object3D.Transformations, TransformationGroupContainer.AddBaseTransfGroup,
        // TransformationGroupBase.AddMoveTransf and BooleanOperation.SecondOperands.
        Place(cutter,shift,"Z");
        return boolean;
      }
      if(id=="test_resize_fillet") {
        string creator;
        if(!ownedDocuments.TryGetValue(d,out creator)||creator!=owner)throw new InvalidOperationException("TEST_DOCUMENT_NOT_OWNED");
        var blend=Resolve(Obj(a,"target_ref")) as EdgeBlending;
        if(blend==null||!blend.TopLevel||!(blend.CommonAttrib is EdgeBlending.ConstantBlendAttribute))throw new ArgumentException("A top-level constant-radius fillet reference is required");
        blend.CommonAttrib=new EdgeBlending.ConstantBlendAttribute(new Parameter(Positive(a,"radius_mm")));
        return blend;
      }
      if(id=="test_resize_cylinder") {
        string creator;
        if(!ownedDocuments.TryGetValue(d,out creator)||creator!=owner)throw new InvalidOperationException("TEST_DOCUMENT_NOT_OWNED");
        var cylinder=Resolve(Obj(a,"target_ref")) as Cylinder;
        if(cylinder==null||!cylinder.TopLevel)throw new ArgumentException("A top-level cylinder reference is required");
        var diameter=Positive(a,"diameter_mm");
        bool changeDiameter=Math.Abs(cylinder.Diameter.Value-diameter)>1e-9;
        if(changeDiameter&&cylinder.Diameter.Variable!=null)throw new ArgumentException("Driven cylinder diameter cannot be replaced");
        double? height=null;
        if(a.ContainsKey("height_mm")){
          if(!cylinder.Symmetry)throw new ArgumentException("Symmetric cylinder required for height change");
          if(cylinder.Height.Variable!=null)throw new ArgumentException("Driven cylinder height cannot be replaced");
          height=Positive(a,"height_mm")/2;
        }
        if(changeDiameter)cylinder.Diameter=diameter;
        if(height.HasValue)cylinder.Height=height.Value;
        return cylinder;
      }
      if(id=="circular_array")return BuildCircularArray(d,a,S(a,"name","Круговой массив резцов"));
      if(id=="linear_array") {
        var source=SolidSourceForFamily4(a);string arrayAxis=S(a,"axis");double step=Positive(a,"step_mm"),rawCount=N(a,"count",0);
        if(!new[]{"X","Y","Z"}.Contains(arrayAxis)||rawCount<2||rawCount>128||rawCount!=Math.Floor(rawCount)||!a.ContainsKey("include_source")||!(a["include_source"] is bool))throw new ArgumentException("Explicit axis, count2..128, positive step and boolean include_source required");
        bool include=(bool)a["include_source"];var direction=new[]{arrayAxis=="X"?1.0:0.0,arrayAxis=="Y"?1.0:0.0,arrayAxis=="Z"?1.0:0.0};
        var first=PointNode(d,new[]{0.0,0.0,0.0});var second=PointNode(d,direction);
        if(d.ApplyChanges(true).ToString()!="OK")throw new InvalidOperationException("ARRAY_DIRECTION_REGEN_FAILED");
        GeometrySafety.RequireHealthyRegeneratedInput(MeasureSelected(d,source,Ref(source,"operation"),"source_after_internal_regeneration"));
        var array=new LinearArrayOperation(d);array.Name=S(a,"name","array_"+Guid.NewGuid().ToString("N"));array.Operations.Add(source);array.IncludeBase=include;array.Separated=!a.ContainsKey("separated")||Object.Equals(a["separated"],true);
        array.Direction1Point1=first.Geometry.Point;array.Direction1Point2=second.Geometry.Point;array.Direction1Type=ArrayDirectionType.NumberAndStep;array.Direction1Number=(int)rawCount;array.Direction1Step=step;array.Direction1StepFromVector=false;array.Direction2Number=1;return array;
      }
      if(id=="mirror_operation") {
        var source=SolidSourceForFamily4(a);var plane=Resolve(Obj(a,"plane_ref")) as Workplane;string mode=S(a,"mode");
        if(plane==null||(mode!="Copy"&&mode!="Move"))throw new ArgumentException("Workplane and explicit Copy or Move required");
        var geometryPlane=plane.Geometry.Plane;var mirror=new SymmetryOperation2(d);mirror.Name=S(a,"name","mirror_"+Guid.NewGuid().ToString("N"));mirror.Operations.Add(source);mirror.Plane=geometryPlane;mirror.CopyMode=mode=="Copy"?CopyBaseOperation2.Mode.Copy:CopyBaseOperation2.Mode.Move;return mirror;
      }
      if(id=="shell_body") {
        var source=SolidSourceForFamily4(a);double thickness=Positive(a,"thickness_mm");string side=S(a,"side");
        if(side!="inward"&&side!="outward")throw new ArgumentException("Explicit shell side required");
        var faces=new List<ModelFace>();if(a.ContainsKey("remove_face_refs"))foreach(Dictionary<string,object> r in (IEnumerable)a["remove_face_refs"])faces.Add(ResolveFaceForFamily4(r,source));
        if(faces.Count>1)throw new ArgumentException("Only zero or one removed face supported");
        var shell=new Shell(d);shell.Name=S(a,"name","shell_"+Guid.NewGuid().ToString("N"));shell.SourceOperation=source;
        shell.Offset=side=="inward"?-thickness:thickness;shell.Outside=false;shell.StoreSourceBody=false;foreach(var face in faces)shell.PierceFaces.Add(face);return shell;
      }
      if(id=="cut_by_plane") {
        var source=SolidSourceForFamily4(a);var plane=Resolve(Obj(a,"plane_ref")) as Workplane;string side=S(a,"keep_side");
        if(plane==null||(side!="positive_normal"&&side!="negative_normal"))throw new ArgumentException("Workplane and explicit cut side required");
        var cut=new CutOperation(d);cut.Name=S(a,"name","cut_"+Guid.NewGuid().ToString("N"));cut.Operation=source;cut.Workplane=plane;cut.Orientation=side=="positive_normal";cut.Offset=0;return cut;
      }
      if(id=="taper_face") {
        var source=SolidSourceForFamily4(a);var neutralRef=Obj(a,"reference_face_ref");var draftRef=Obj(a,"draft_face_ref");
        if(N(neutralRef,"body_index",-1)!=N(draftRef,"body_index",-2))throw new ArgumentException("Faces must belong to the same solid body");
        var neutral=ResolveFaceForFamily4(neutralRef,source);var draft=ResolveFaceForFamily4(draftRef,source);var plane=Resolve(Obj(a,"fixed_plane_ref")) as Workplane;
        double angle=Positive(a,"angle_deg");if(angle>=89||plane==null)throw new ArgumentException("Valid fixed plane and 0<angle<89deg required");
        var direction=plane.Geometry.Direction;bool reverse=Convert.ToBoolean(a["reverse_angle"]);
        var taper=new Taper(d);taper.Name=S(a,"name","taper_"+Guid.NewGuid().ToString("N"));taper.Method=Taper.TaperMethod.IsoclineMethod;taper.FixedPlane=plane;taper.Direction=direction;taper.Angle=angle;taper.ReverseFlag=reverse;taper.AddFace(neutral,draft);return taper;
      }
      if(id=="create_helical_sweep")return HelicalGeometry.BuildCanonical(d,HelicalGeometry.PrepareArguments(a));
      string name=S(a,"name",id+"_"+Guid.NewGuid().ToString("N").Substring(0,8));var center=Vec(a,"center_mm");string axis=S(a,"axis","Z");
if(id=="create_polyline_path") {
  var points=((System.Collections.IEnumerable)a["points_mm"]).Cast<object>().Select(x=>((System.Collections.IEnumerable)x).Cast<object>().Select(Convert.ToDouble).ToArray()).ToArray();
  if(points.Length<2||points.Any(p=>p.Length!=3||p.Any(v=>double.IsNaN(v)||double.IsInfinity(v))))throw new ArgumentException("Finite 3D points required");
  for(int i=1;i<points.Length;i++)if(points[i].Zip(points[i-1],(x,y)=>(x-y)*(x-y)).Sum()<1e-12)throw new ArgumentException("Nonzero segments required");
  if(points[0].Zip(points[points.Length-1],(x,y)=>(x-y)*(x-y)).Sum()<1e-12)throw new ArgumentException("Open polyline required");
  var nodes=points.Select(p=>PointNode(d,p)).ToArray();
  if(d.ApplyChanges(true).ToString()!="OK")throw new InvalidOperationException("PATH_NODES_REGEN_FAILED");
  var path=new PolylineSplinePath3D(d);path.Name=name;path.Periodic=false;foreach(var node in nodes)path.Points.Add(node.Geometry.Point);return path;
}
if(id=="create_lcs_plane") {
  var lcs=Resolve(Obj(a,"lcs_ref")) as LCS;if(lcs==null)throw new ArgumentException("LCS required");
  if(S(a,"orientation","XY")!="XY")throw new ArgumentException("Only XY native verified");
  double offset=N(a,"offset_mm");if(double.IsNaN(offset)||double.IsInfinity(offset))throw new ArgumentException("Finite offset required");
  var plane=new LCSWorkplane(d);plane.Name=name;plane.LCS=lcs;plane.Orientation=LCSWorkplane.OrientationType.XY;plane.AddOffset=offset;return plane;
}
if(id=="extrude_curve_surface") {
  var path=Resolve(Obj(a,"path_ref")) as Path3D;if(path==null)throw new ArgumentException("Path3D required");
  var sourceWires=path.Geometry.Wire.Cast<BaseBody>().ToList();if(sourceWires.Count==0||sourceWires.Any(b=>b.IsClosedIfWire))throw new ArgumentException("Open path required for surface extrusion");
  var contour=path.Geometry.Contour;var start=Vec(a,"axis_start_mm");var end=Vec(a,"axis_end_mm");double depth=Positive(a,"depth_mm");
  if(start.Zip(end,(x,y)=>(x-y)*(x-y)).Sum()<1e-12)throw new ArgumentException("Distinct direction points required");
  var first=PointNode(d,start);var second=PointNode(d,end);if(d.ApplyChanges(true).ToString()!="OK")throw new InvalidOperationException("SURFACE_DIRECTION_REGEN_FAILED");
  var surface=new ThickenExtrusion(d);surface.Name=name;surface.Thickness1=0;surface.LengthType=ThickenExtrusion.LengthValue.ValueNo;surface.ForwardLength=depth;surface.FirstPoint=first.Geometry.Point;surface.SecondPoint=second.Geometry.Point;surface.Profile.Add(contour);return surface;
}
      if(id=="create_sphere") {double diameter=Positive(a,"diameter_mm");var sphere=new Sphere(d);sphere.Name=name;sphere.Diameter=diameter;Place(sphere,center,"Z");return sphere;}
      if(id=="create_torus") {double major=Positive(a,"major_diameter_mm"),minor=Positive(a,"minor_diameter_mm");if(major<=minor)throw new ArgumentException("Require major > minor");var torus=new Torus(d);torus.Name=name;torus.MajorDiameter=major;torus.MinorDiameter=minor;Place(torus,center,"Z");return torus;}
      if(id=="revolve_profile") {
        var profile=Resolve(Obj(a,"profile_ref")) as AreaProfile;if(profile==null)throw new ArgumentException("AreaProfile required");
        var first=Vec(a,"axis_start_mm");var second=Vec(a,"axis_end_mm");if(first.Zip(second,(x,y)=>(x-y)*(x-y)).Sum()<1e-12)throw new ArgumentException("Distinct axis points required");
        if(N(a,"angle_deg",360)!=360)throw new ArgumentException("Only full rotation accepted");
        var contour=profile.Geometry.SheetContour;var p1=PointNode(d,first);var p2=PointNode(d,second);
        if(d.ApplyChanges(true).ToString()!="OK")throw new InvalidOperationException("ROTATION_AXIS_REGEN_FAILED");
        var rotation=new Rotation(d);rotation.Name=name;rotation.Thickness1=0;rotation.Angle=360;rotation.StartAngle=0;rotation.Profile.Add(contour);rotation.FirstAxisPoint=p1.Geometry.Point;rotation.SecondAxisPoint=p2.Geometry.Point;return rotation;
      }
      if(id=="sweep_profile") {
        var profile=Resolve(Obj(a,"profile_ref")) as AreaProfile;if(profile==null)throw new ArgumentException("AreaProfile required");var contour=profile.Geometry.SheetContour;Path3D path=null;
        if(a.ContainsKey("path_ref")) {if(a.ContainsKey("path_points_mm"))throw new ArgumentException("Choose path_ref OR path_points_mm");path=Resolve(Obj(a,"path_ref")) as Path3D;if(path==null)throw new ArgumentException("Path3D required");}
        else {
          var points=((System.Collections.IEnumerable)a["path_points_mm"]).Cast<object>().Select(x=>((System.Collections.IEnumerable)x).Cast<object>().Select(Convert.ToDouble).ToArray()).ToArray();
          if(points.Length!=2||points.Any(x=>x.Length!=3||x.Any(v=>double.IsNaN(v)||double.IsInfinity(v))))throw new ArgumentException("Two finite 3D points required");
          if(Math.Abs(points[0][0]-points[1][0])>1e-9||Math.Abs(points[0][1]-points[1][1])>1e-9||points[1][2]<=points[0][2])throw new ArgumentException("Internal path supports straight +Z only");
          var p1=PointNode(d,points[0]);var p2=PointNode(d,points[1]);if(d.ApplyChanges(true).ToString()!="OK")throw new InvalidOperationException("SWEEP_POINTS_REGEN_FAILED");
          var polyline=new PolylineSplinePath3D(d);polyline.Periodic=false;polyline.Points.Add(p1.Geometry.Point);polyline.Points.Add(p2.Geometry.Point);path=polyline;
          if(d.ApplyChanges(true).ToString()!="OK")throw new InvalidOperationException("SWEEP_PATH_REGEN_FAILED");
        }
        var wire=path.Geometry.Wire;var swept=new Swept(d);swept.Name=name;swept.Thickness1=0;swept.Profile.Add(contour);swept.GuidePath.Add(wire);return swept;
      }
      if(id=="loft_profiles") {
        var refs=((System.Collections.IEnumerable)a["profile_refs"]).Cast<object>().Select(x=>(Dictionary<string,object>)x).ToArray();if(refs.Length<2||refs.Length>3)throw new ArgumentException("Two or three profiles required");
        var contours=refs.Select(r=>{var p=Resolve(r) as AreaProfile;if(p==null)throw new ArgumentException("AreaProfile required");return p.Geometry.SheetContour;}).ToArray();
        var loft=new LoftOperation(d);
        loft.Name=name;
        loft.Linear=true;
        loft.ThinWall=false;
        if(contours.Length==3) {
          // TFlexAPI3D.xml: LoftOperation.Tolerance and Simplify.
          // Additional Parameters of Loft documents 1e-8 as the lower tolerance limit.
          loft.Tolerance=new Parameter(1e-8);
          loft.Simplify=true;
          // TFlexAPI3D.xml: LoftOperation.Faces and LoftOperation.FacesType.Grid.
          loft.Faces=LoftOperation.FacesType.Grid;
        }
        foreach(var contour in contours)loft.AddSection(contour);
        return loft;
      }
      if(id=="create_cone") {
        if(!a.ContainsKey("diameter1_mm")||!a.ContainsKey("base_mm"))throw new ArgumentException("diameter1_mm and base_mm required");
        double first=N(a,"diameter1_mm"),second=Positive(a,"diameter2_mm"),height=Positive(a,"height_mm");
        if(first<0||first>=second)throw new ArgumentException("Require 0 <= diameter1_mm < diameter2_mm; native positive-height cone narrows toward +Z");
        var cone=new Cone(d);cone.Name=name;cone.PrimaryParameters=ConePrimaryParameters.DiameterAndHeight;cone.Symmetry=false;
        // MEASURED: set the larger second diameter before the first; reversed constraints silently change values in CAD 17.
        cone.Diameter2=second;cone.Diameter=first;cone.Height=height;Place(cone,Vec(a,"base_mm"),"Z");return cone;
      }
      if(id=="create_node") {
        if(!a.ContainsKey("position_mm"))throw new ArgumentException("position_mm required");
        var node=PointNode(d,Vec(a,"position_mm"));node.Name=name;return node;
      }
      if(id=="create_standard_plane") {
        string type=S(a,"plane");if(!new[]{"Front","Back","Top","Bottom","Left","Right"}.Contains(type))throw new ArgumentException("plane must be a named standard plane");
        var plane=new StandardWorkplane(d,(StandardWorkplane.StandardType)Enum.Parse(typeof(StandardWorkplane.StandardType),type));plane.Name=name;return plane;
      }
      if(id=="create_points_lcs") {
        if(!a.ContainsKey("origin_mm")||!a.ContainsKey("x_point_mm")||!a.ContainsKey("y_point_mm"))throw new ArgumentException("origin_mm, x_point_mm and y_point_mm required");
        var o=Vec(a,"origin_mm");var x=Vec(a,"x_point_mm");var y=Vec(a,"y_point_mm");
        var u=Enumerable.Range(0,3).Select(i=>x[i]-o[i]).ToArray();var v=Enumerable.Range(0,3).Select(i=>y[i]-o[i]).ToArray();
        var cross=new[]{u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]};
        if(u.Sum(t=>t*t)<1e-12||v.Sum(t=>t*t)<1e-12||cross.Sum(t=>t*t)<1e-12)throw new ArgumentException("LCS points must be distinct and non-collinear");
        var on=PointNode(d,o);var xn=PointNode(d,x);var yn=PointNode(d,y);
        if(d.ApplyChanges(true).ToString()!="OK")throw new InvalidOperationException("LCS_POINTS_REGEN_FAILED");
        var lcs=new PointsLCS(d);lcs.Name=name;lcs.PointToOrigin=on.Geometry.Point;lcs.PointToAxisX=xn.Geometry.Point;lcs.PointToAxisY=yn.Geometry.Point;return lcs;
      }
      if(id=="fillet_edges"||id=="chamfer_edges") {
        var references=((System.Collections.IEnumerable)a["edge_refs"]).Cast<object>().Select(x=>(Dictionary<string,object>)x).ToArray();
        if(references.Length==0)throw new ArgumentException("edge_refs required");var source=Resolve(references[0]) as Operation;
        if(source==null||!source.TopLevel)throw new ArgumentException("TopLevel source required");
        // Resolve every external revision-bound reference before creating any CAD object:
        // ObjectCreatedEvent advances the document revision during this mutation.
        var edges=new List<ModelEdge>();
        foreach(var reference in references){if(S(reference,"kind")!="edge"||Resolve(reference).ID!=source.ID)throw new ArgumentException("Edges must belong to same source");var body=source.Geometry.Solid.Cast<ModelBody>().ElementAt((int)N(reference,"body_index"));edges.Add((ModelEdge)body.Edges[(int)N(reference,"edge_index")]);}
        double size=id=="fillet_edges"?Positive(a,"radius_mm"):Positive(a,"width_mm");
        double angle=id=="chamfer_edges"?Positive(a,"angle_deg"):0;
        var blend=new EdgeBlending(d);blend.Name=name;
        if(id=="fillet_edges")blend.CommonAttrib=new EdgeBlending.ConstantBlendAttribute(new Parameter(size));
        else blend.CommonAttrib=new EdgeBlending.ChamferLengthAttribute(new Parameter(size),new Parameter(angle));
        foreach(var edge in edges)blend.AddTopol(edge);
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
      if(id=="create_cylinder" && (a.ContainsKey("flange_ref")||a.ContainsKey("flange_span_mm")))
        return CreateFlangeCutter(d,a,name);
      if(id=="create_cylinder" && (a.ContainsKey("stock_opening")||a.ContainsKey("stock_ref")))
        return CreateStockBoreCylinder(d,a,name);
      if(id=="create_cylinder" && (DatumFaceKeys.Any(a.ContainsKey)||a.ContainsKey("datum_offsets_mm"))) return CreateDatumCylinder(d,a,name);
      if(id=="create_cylinder")return Cylinder(d,Positive(a,"diameter_mm"),Positive(a,"height_mm"),center,axis,name);
      if(id=="extrude") {
        var profile=Resolve(Obj(a,"profile_ref")) as AreaProfile;
        if(profile==null)throw new ArgumentException("AreaProfile required");
        double depth=Positive(a,"depth_mm");
        Parameter forwardLength=new Parameter(depth);
        if(Object.Equals(a.ContainsKey("bind_capsule_thickness")?a["bind_capsule_thickness"]:null,true)) {
          RequireParametricSketch(!a.ContainsKey("start_mm")&&d.FindVariable("CapsuleThickness")==null&&
            d.FindVariable("CapsuleRadius")!=null&&d.FindVariable("CapsuleStraightLength")!=null&&
            !Document3D.GetOperations(d).Any(),"CAPSULE_EXTRUSION_REQUIRES_NATIVE_PROFILE_AT_ZERO");
          forwardLength=new Parameter(new Variable(d,"CapsuleThickness",depth));
        }
        var operation=new ThickenExtrusion(d){Name=name,Thickness1=0,
          LengthType=ThickenExtrusion.LengthValue.ValueNo,ForwardLength=forwardLength};
        operation.Profile.Add(profile.Geometry.SheetContour);
        if(a.ContainsKey("start_mm"))Place(operation,new[]{0.0,0.0,Convert.ToDouble(a["start_mm"])},"Z");
        return operation;
      }
      if(id=="boolean"||id=="hole") {
        var target=Resolve(Obj(a,"target_ref")) as Operation;if(target==null)throw new ArgumentException("Operation required");Operation tool;var tools=new List<Operation>();
        if(id=="hole") {
          var box=Box(target);int dim=axis=="X"?0:axis=="Y"?1:axis=="Z"?2:-1;if(dim<0)throw new ArgumentException("axis must be X/Y/Z");
          center=Enumerable.Range(0,3).Select(i=>(box[i]+box[i+3])/2).ToArray();string mode=S(a,"mode","through");double length;
          if(mode=="through")length=box[dim+3]-box[dim]+2;
          else if(mode=="blind"){length=Positive(a,"depth_mm");if(length>=box[dim+3]-box[dim])throw new ArgumentException("Blind depth must be less than body span");center[dim]=box[dim+3]-length/2;}
          else throw new ArgumentException("mode must be through/blind");
          ThickenExtrusion orthogonalStock=null;
          if(a.ContainsKey("center_xy_mm")) {
            var xy=CheckOrthogonalBoreCenter(d,a,out orthogonalStock);
            center[0]=xy[0];center[1]=xy[1];
          }
          double diameter=Positive(a,"diameter_mm");
          if(a.ContainsKey("entry_face_ref")) {
            if(mode!="blind")throw new ArgumentException("A selected entry face requires a blind hole");
            var reference=Obj(a,"entry_face_ref");
            double entry=ResolveCenteredBoreEntry(target,reference,box,dim,diameter,length);
            int sign=SideBoreNear(entry,box[dim])?1:-1;
            double overrun=Math.Min(1,length);
            center[dim]=entry+sign*(length-overrun)/2;
            length+=overrun;
          }
          tool=orthogonalStock!=null?CreateOrthogonalCutter(d,orthogonalStock,diameter,center,
            name+"_tool"+(target is BooleanOperation?"_"+target.ObjectId:"")):
            Cylinder(d,diameter,length,center,axis,name+"_tool");generatedTool=tool;
          var applied=d.ApplyChanges(true);if(applied.ToString()!="OK")throw new InvalidOperationException("APPLY_CHANGES_"+applied);
        } else if(a.ContainsKey("tool_refs")) {
          if(a.ContainsKey("tool_ref")||S(a,"type")!="Subtract")throw new ArgumentException("Choose tool_ref OR Subtract tool_refs");
          foreach(Dictionary<string,object> reference in (IEnumerable)a["tool_refs"]){var selected=Resolve(reference) as Operation;if(selected==null||S(reference,"kind")!="operation")throw new ArgumentException("Operation tool reference required");tools.Add(selected);}
          if(tools.Count<1||tools.Count>16||tools.Any(selected=>selected.ID==target.ID)||tools.Select(selected=>selected.ID).Distinct().Count()!=tools.Count)throw new ArgumentException("Invalid or duplicate Boolean tools");
          tool=null;
        } else {tool=Resolve(Obj(a,"tool_ref")) as Operation;if(tool==null)throw new ArgumentException("tool_ref required");}
        if(tool!=null)tools.Add(tool);
        var o=new BooleanOperation(d);
        o.Name=id=="hole"&&a.ContainsKey("center_xy_mm")&&target is BooleanOperation?name+"_"+target.ObjectId:name;
        string type=id=="hole"?"Subtract":S(a,"type","Subtract");
        o.Function=(BooleanOperation.FunctionType)Enum.Parse(typeof(BooleanOperation.FunctionType),type,true);
        o.FirstOperands.Add(new BooleanOperation.OperandsArray.Operand(target,false));foreach(var selected in tools)o.SecondOperands.Add(new BooleanOperation.OperandsArray.Operand(selected,false));return o;
      }
      if(id=="create_polygon_profile") {
        var selectedPlane=ProfilePlane(d,a);
        var raw=a["points_mm"] as System.Collections.IEnumerable;if(raw==null)throw new ArgumentException("points_mm required");
        var pts=new List<TFlex.Drawing.Point>();
        foreach(var row in raw){var values=((System.Collections.IEnumerable)row).Cast<object>().Select(Convert.ToDouble).ToArray();if(values.Length!=2)throw new ArgumentException("Each point needs X,Y");pts.Add(new TFlex.Drawing.Point(values[0],values[1]));}
        if(pts.Count<3)throw new ArgumentException("At least three points required");
        if(Object.Equals(a.ContainsKey("bind_planar_coordinates")?a["bind_planar_coordinates"]:null,true)) {
          RequireParametricSketch(S(a,"plane","Top")=="Top"&&!a.ContainsKey("profile_translation_mm")&&
            !a.ContainsKey("plane_ref")&&!Object.Equals(a.ContainsKey("bind_section_coordinates")?a["bind_section_coordinates"]:null,true),
            "ORTHOGONAL_PROFILE_REQUIRES_TOP_AT_ORIGIN");
          bool diagonal=Object.Equals(a.ContainsKey("allow_diagonal_edges")?a["allow_diagonal_edges"]:null,true);
          return BuildNamedOrthogonalProfile(d,name,pts,diagonal);
        }
        bool tapered=Object.Equals(a.ContainsKey("bind_taper_coordinates")?a["bind_taper_coordinates"]:null,true);
        if(tapered)RequireParametricSketch(S(a,"plane")=="Front"&&!a.ContainsKey("plane_ref")&&
          !Object.Equals(a.ContainsKey("bind_section_coordinates")?a["bind_section_coordinates"]:null,true),
          "TAPERED_PROFILE_REQUIRES_FRONT");
        if(tapered||Object.Equals(a.ContainsKey("bind_section_coordinates")?a["bind_section_coordinates"]:null,true))
          return BuildNamedAxialProfile(d,name,selectedPlane,pts,
            a.ContainsKey("profile_translation_mm")?Vec(a,"profile_translation_mm"):new double[3],tapered);
        pts.Add(pts[0]);
        var area=new TFlex.Model.Model2D.Area(d);var outline=new TFlex.Model.Model2D.PolylineOutline(d,new TFlex.Model.Model2D.PolylineGeometry(pts));outline.IsService=true;
        var seg=new TFlex.Model.Model2D.OutlineContourSegment(area.AppendContour());seg.Outline=outline;seg.Direction=true;
        var profile=new AreaProfile(d);profile.Name=name;profile.Area=area;profile.WorkSurface=selectedPlane;if(a.ContainsKey("profile_translation_mm"))Place(profile,Vec(a,"profile_translation_mm"),"Z");return profile;
      }
      if(id=="create_sheet_metal_stock"||id=="bend_sheet_metal")return BuildSheetMetal(d,id,a,name);
      if(id=="create_arc_line_profile")return BuildArcLineProfile(d,a,name);
      if(id=="create_scalloped_profile")return BuildScallopedProfile(d,a,name);
      if(id=="create_capsule_profile")return BuildCapsuleProfile(d,a,name);
      if(id=="create_parametric_plate_profile")return BuildParametricPlateProfile(d,a,name);
      if(id=="create_rectangle_profile") {
        var selectedPlane=ProfilePlane(d,a);
        double x=Positive(a,"x_mm")/2,y=Positive(a,"y_mm")/2;var pts=new List<TFlex.Drawing.Point>{new TFlex.Drawing.Point(-x,-y),new TFlex.Drawing.Point(x,-y),new TFlex.Drawing.Point(x,y),new TFlex.Drawing.Point(-x,y),new TFlex.Drawing.Point(-x,-y)};
        var area=new TFlex.Model.Model2D.Area(d);var outline=new TFlex.Model.Model2D.PolylineOutline(d,new TFlex.Model.Model2D.PolylineGeometry(pts));outline.IsService=true;var seg=new TFlex.Model.Model2D.OutlineContourSegment(area.AppendContour());seg.Outline=outline;seg.Direction=true;
        var profile=new AreaProfile(d);profile.Name=name;profile.Area=area;profile.WorkSurface=selectedPlane;if(a.ContainsKey("profile_translation_mm"))Place(profile,Vec(a,"profile_translation_mm"),"Z");return profile;
      }
      if(id=="create_circle_profile") {
        var selectedPlane=ProfilePlane(d,a);
        var area=new TFlex.Model.Model2D.Area(d);var node=new TFlex.Model.Model2D.FreeNode(d,new Parameter(center[0]),new Parameter(center[1]));
        var outline=new TFlex.Model.Model2D.CircleOutline(d,node,Positive(a,"diameter_mm")/2);outline.IsService=true;
        var seg=new TFlex.Model.Model2D.OutlineContourSegment(area.AppendContour());seg.Outline=outline;seg.Direction=true;
        var profile=new AreaProfile(d);profile.Name=name;profile.Area=area;profile.WorkSurface=selectedPlane;if(a.ContainsKey("profile_translation_mm"))Place(profile,Vec(a,"profile_translation_mm"),"Z");return profile;
      }
      throw new ArgumentException("Unsupported operation: "+id);
    }
  }
}



