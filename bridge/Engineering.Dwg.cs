using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using TFlex.Model;
using TFlex.Model.Model2D;

namespace TflexCodexBridge {
  public sealed partial class Engineering {
    const int DwgMaxObjects=2048, DwgMaxBytes=16*1024*1024;
    const double DwgTolerance=0.0001;

    static string DwgPath(string value) {
      if(String.IsNullOrWhiteSpace(value)||value.Length<4||value[1]!=':'||
         !Char.IsLetter(value[0])||(value[2]!='\\'&&value[2]!='/')||
         !String.Equals(Path.GetExtension(value),".dwg",StringComparison.OrdinalIgnoreCase))
        throw new ArgumentException("DWG_ABSOLUTE_PATH_REQUIRED");
      return Path.GetFullPath(value);
    }

    static string DwgVersion(string path) {
      var signature=new byte[6];
      using(var stream=File.OpenRead(path))
        if(stream.Read(signature,0,signature.Length)!=signature.Length)
          throw new InvalidDataException("DWG_SIGNATURE_INVALID");
      var version=Encoding.ASCII.GetString(signature);
      if(!version.StartsWith("AC",StringComparison.Ordinal)||version.Skip(2).Any(ch=>ch<'0'||ch>'9'))
        throw new InvalidDataException("DWG_SIGNATURE_INVALID");
      return version;
    }

    Dictionary<string,object> InspectDwgSource(Dictionary<string,object> args) {
      string path=DwgPath(S(args,"path"));
      string staging=Path.Combine(Folder,Guid.NewGuid().ToString("N")+".dwg");
      Document scratch=null;
      try {
        // Keep the original open read-only and import a private copy of exactly these bytes.
        using(var input=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read)) {
          if(input.Length>DwgMaxBytes)throw new InvalidDataException("DWG_SIZE_LIMIT");
          using(var output=new FileStream(staging,FileMode.CreateNew,FileAccess.Write,FileShare.None))
            input.CopyTo(output);
        }
        string version=DwgVersion(staging), sha256=FileSha256(staging);
        // TFlexAPI.xml: Application.NewDocument(Boolean,Boolean), Document.ImportFromACAD,
        // ImportFromACAD.CreateNewDocument, ExplodeBlocks, ImportGeometryMode and Import(String).
        scratch=TFlex.Application.NewDocument(false,false);
        if(scratch==null)throw new InvalidOperationException("DWG_SCRATCH_DOCUMENT_FAILED");
        var importer=scratch.ImportFromACAD;
        importer.CreateNewDocument=false;
        importer.ExplodeBlocks=true;
        importer.ImportGeometryMode=ImportACADGeometryMode.Ignore;
        importer.ImportBodiesAndSurfaces=false;
        importer.ImportMeshes3DToPictures3D=false;
        importer.ImportLines3DToPaths3D=false;
        importer.ImportPoints3DToNodes3D=false;
        if(!importer.Import(staging))throw new InvalidDataException("DWG_NATIVE_IMPORT_FAILED");
        var evidence=DwgVectorEvidence(scratch);
        evidence["source"]="tflex_native_acad_import";
        evidence["path"]=path;
        evidence["dwg_version"]=version;
        evidence["sha256"]=sha256;
        return evidence;
      } finally {
        try { if(scratch!=null&&!scratch.IsDisposed)scratch.Close(); }
        finally { if(File.Exists(staging))File.Delete(staging); }
      }
    }

    Dictionary<string,object> InspectBoundVectorDocument(Dictionary<string,object> args) {
      Document document=Require();
      string documentId=Register(document);
      long revision=revisions[document];
      if(S(args,"document_id")!=documentId||N(args,"expected_revision",-1)!=revision)
        throw new InvalidOperationException("DWG_VECTOR_REVISION_MISMATCH");
      if(TFlex.Model.Model3D.Document3D.GetOperations(document).Any())
        throw new InvalidOperationException("DWG_REQUIRES_2D_VECTOR_DOCUMENT");
      var evidence=DwgVectorEvidence(document);
      if(revisions[document]!=revision)
        throw new InvalidOperationException("DWG_VECTOR_REVISION_MISMATCH");
      evidence["source"]="tflex_bound_vector_document";
      evidence["document_id"]=documentId;
      evidence["revision"]=revision;
      return evidence;
    }

    static Dictionary<string,object> DwgVectorEvidence(Document document) {
      // TFlexAPI.xml: Document.GetObjects, Document.GetDimensions, Outline.ModelGeometry,
      // Outline.Page, Layer, Style, LineGeometry.X1/Y1/X2/Y2 and Dimension.Value/ValueText.
      var objects=document.GetObjects().Take(DwgMaxObjects+1).ToArray();
      if(objects.Length>DwgMaxObjects)throw new InvalidDataException("DWG_OBJECT_LIMIT");
      var outlines=objects.OfType<Outline>().Where(outline=>!outline.IsService).ToArray();
      var dimensions=document.GetDimensions().Take(DwgMaxObjects+1).ToArray();
      if(dimensions.Length>DwgMaxObjects)throw new InvalidDataException("DWG_OBJECT_LIMIT");
      var pages=outlines.Select(o=>o.Page).Concat(dimensions.Select(d=>d.Page))
        .GroupBy(page=>page==null?"":page.ObjectId.ToString()).Select(group=>group.First()).ToArray();
      if(pages.Length!=1||pages[0]==null)throw new InvalidDataException("DWG_REQUIRES_ONE_VECTOR_SHEET");
      var pageInfo=pages[0];
      var geometry=outlines.Select(o=>new { Outline=o, Geometry=o.ModelGeometry }).ToArray();
      var lines=geometry.Select(item=>item.Geometry).OfType<LineGeometry>().ToArray();
      var lineCoordinates=lines.Select(l=>new[]{l.X1,l.Y1,l.X2,l.Y2}).ToArray();
      if(lineCoordinates.SelectMany(line=>line).Any(n=>Double.IsInfinity(n)||Double.IsNaN(n)))
        throw new InvalidDataException("DWG_NON_FINITE_COORDINATES");
      return D("status","succeeded","coordinate_space","tflex_unscaled_model",
        "page",D("name",pageInfo.Name,"scale",pageInfo.Scale.Value),
        "object_types",objects.GroupBy(obj=>obj.GetType().Name).ToDictionary(group=>group.Key,group=>group.Count()),
        "outlines",geometry.Select(item=>{
          var line=item.Geometry as LineGeometry;
          return D("object_id",item.Outline.ObjectId.ToString(),"layer",item.Outline.Layer==null?null:item.Outline.Layer.Name,
            "style",item.Outline.Style.ToString(),"geometry_type",item.Outline.GeometryType.ToString(),
            "start",line==null?null:new[]{line.X1,line.Y1},"end",line==null?null:new[]{line.X2,line.Y2});
        }).ToArray(),
        "unsupported_outline_count",outlines.Length-lines.Length,
        "dimensions",dimensions.Select(d=>D("native_type",d.GetType().Name,
          "object_id",d.ObjectId.ToString(),"value",d.Value.Value,"value_text",Convert.ToString(d.ValueText))).ToArray(),
        "rectangular_contour",outlines.Length==lines.Length?DwgRectangle(lineCoordinates):null);
    }

    static Dictionary<string,object> DwgRectangle(double[][] lines) {
      if(lines.Length!=4)return null;
      double left=lines.Min(l=>Math.Min(l[0],l[2])), right=lines.Max(l=>Math.Max(l[0],l[2]));
      double bottom=lines.Min(l=>Math.Min(l[1],l[3])), top=lines.Max(l=>Math.Max(l[1],l[3]));
      if(right-left<=DwgTolerance||top-bottom<=DwgTolerance)return null;
      var corners=new[]{new[]{left,bottom},new[]{right,bottom},new[]{right,top},new[]{left,top}};
      var remaining=new HashSet<int>{0,1,2,3};
      foreach(var line in lines) {
        int first=DwgCorner(corners,line[0],line[1]), second=DwgCorner(corners,line[2],line[3]);
        if(first<0||second<0)return null;
        int edge=(first+1)%4==second?first:(second+1)%4==first?second:-1;
        if(!remaining.Remove(edge))return null;
      }
      return D("min",corners[0],"max",corners[2],"width",right-left,"height",top-bottom,
        "evidence","four_distinct_straight_boundary_edges");
    }

    static int DwgCorner(double[][] corners,double x,double y) {
      return Array.FindIndex(corners,corner=>Math.Abs(x-corner[0])<=DwgTolerance&&Math.Abs(y-corner[1])<=DwgTolerance);
    }

    Dictionary<string,object> ExportDwgFixture(Dictionary<string,object> args) {
      string path=DwgPath(S(args,"path"));
      if(File.Exists(path)||Directory.Exists(path))throw new IOException("DWG_FIXTURE_OUTPUT_EXISTS");
      string staging=Path.Combine(Path.GetDirectoryName(path),Guid.NewGuid().ToString("N")+".dwg");
      // TFlexAPI.xml: Application.NewDocument(Boolean,Boolean), FreeNode, SegmentOutline,
      // ExportToACAD.Page/ExportAllPages/NotCreateBlocksForPages/ConvertToLines/AutocadExportFileVersion,
      // ExportToDWG.Export(String) and Document.Close.
      Document scratch=TFlex.Application.NewDocument(false,false);
      if(scratch==null)throw new InvalidOperationException("DWG_SCRATCH_DOCUMENT_FAILED");
      try {
        var page=scratch.GetPages().First();
        scratch.BeginChanges("DWG acceptance fixture");
        page.Scale=1;
        var vertices=new[]{
          new FreeNode(scratch,10,20){Page=page},new FreeNode(scratch,50,20){Page=page},
          new FreeNode(scratch,50,45){Page=page},new FreeNode(scratch,10,45){Page=page}
        };
        for(int index=0;index<vertices.Length;index++)
          new SegmentOutline(scratch,vertices[index],vertices[(index+1)%vertices.Length]){Page=page}.CreateObject();
        if(scratch.EndChanges().ToString()!="OK")throw new InvalidOperationException("DWG_FIXTURE_EDIT_FAILED");
        var exporter=scratch.ExportToDWG;
        exporter.ExportAllPages=false;
        exporter.Page=page;
        exporter.NotCreateBlocksForPages=true;
        exporter.ConvertToLines=true;
        exporter.AutocadExportFileVersion=AutocadExportFileVersionType.efACAD2013;
        if(!exporter.Export(staging)||!File.Exists(staging))throw new IOException("DWG_FIXTURE_EXPORT_FAILED");
        string version=DwgVersion(staging), sha256=FileSha256(staging);
        File.Move(staging,path);
        return D("status","succeeded","path",path,"dwg_version",version,"sha256",sha256,
          "expected_width",40,"expected_height",25,"expected_line_count",4);
      } finally {
        try { if(!scratch.IsDisposed)scratch.Close(); }
        finally { if(File.Exists(staging))File.Delete(staging); }
      }
    }
  }
}
