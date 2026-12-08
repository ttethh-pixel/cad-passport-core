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

    static void ImportDwgVectors(Document document,string path,bool explode) {
      var importer=document.ImportFromACAD;
      importer.CreateNewDocument=false;
      importer.ExplodeBlocks=explode;
      importer.ImportGeometryMode=ImportACADGeometryMode.Ignore;
      importer.ImportBodiesAndSurfaces=false;
      importer.ImportMeshes3DToPictures3D=false;
      importer.ImportLines3DToPaths3D=false;
      importer.ImportPoints3DToNodes3D=false;
      if(!importer.Import(path))throw new InvalidDataException("DWG_NATIVE_IMPORT_FAILED");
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
        ImportDwgVectors(scratch,staging,true);
        var evidence=DwgVectorEvidence(scratch);
        evidence["source"]="tflex_native_acad_import";
        evidence["block_handling"]="native_explode";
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

    static Dictionary<string,object> DwgAreaEvidence(Area area,Page page) {
      var style=area.FillStyle;
      bool supported=area.Page!=null&&area.Page.ObjectId.Equals(page.ObjectId)&&
        (style==AreaFillStyle.Hatch||style==AreaFillStyle.Pattern)&&area.ContourCount==1;
      var lines=new List<double[]>();
      var outlineIds=new List<string>();
      if(supported) {
        var contour=area.GetContour(0);
        supported=contour.SegmentCount>=4&&contour.SegmentCount<=72;
        for(int index=0;supported&&index<contour.SegmentCount;index++) {
          var segment=contour.GetSegment(index);
          var line=segment.Geometry as LineGeometry;
          supported=line!=null;
          if(supported) {
            lines.Add(new[]{line.X1,line.Y1,line.X2,line.Y2});
            var reference=segment as OutlineContourSegment;
            if(reference!=null&&reference.Outline!=null)outlineIds.Add(reference.Outline.ObjectId.ToString());
          }
        }
      }
      return D("object_id",area.ObjectId.ToString(),"fill_style",style.ToString(),
        "line_boundary",supported?lines.ToArray():null,"outline_ids",outlineIds.ToArray());
    }

    static Dictionary<string,object> DwgArcEvidence(CircleArcGeometry arc) {
      double x1=0,y1=0,x2=0,y2=0,x3=0,y3=0;
      arc.GetThreePoints(ref x1,ref y1,ref x2,ref y2,ref x3,ref y3);
      var coordinates=new[]{x1,y1,x2,y2,x3,y3,arc.CenterX,arc.CenterY,arc.Radius};
      if(coordinates.Any(value=>Double.IsNaN(value)||Double.IsInfinity(value)))
        throw new InvalidDataException("DWG_NON_FINITE_COORDINATES");
      return D("start",new[]{x1,y1},"mid",new[]{x2,y2},"end",new[]{x3,y3},
        "center",new[]{arc.CenterX,arc.CenterY},"radius",arc.Radius);
    }

    static Dictionary<string,object> DwgVectorEvidence(Document document) {
      // TFlexAPI.xml: Document.GetObjects, Document.GetDimensions, Outline.ModelGeometry,
      // Outline.Page, Layer, Style, LineGeometry.X1/Y1/X2/Y2,
      // CircleGeometry.CenterX/CenterY/Radius and Dimension.Value/ValueText.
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
      var circles=geometry.Where(item=>item.Outline.GeometryType==ObjectGeometryType.Circle&&item.Geometry is CircleGeometry)
        .Select(item=>new {item.Outline,Circle=(CircleGeometry)item.Geometry}).ToArray();
      var lineCoordinates=lines.Select(l=>new[]{l.X1,l.Y1,l.X2,l.Y2}).ToArray();
      var circleCoordinates=circles.Select(item=>new[]{item.Circle.CenterX,item.Circle.CenterY,item.Circle.Radius}).ToArray();
      if(lineCoordinates.Concat(circleCoordinates).SelectMany(row=>row).Any(n=>Double.IsInfinity(n)||Double.IsNaN(n))||
         circles.Any(item=>Double.IsInfinity(2*item.Circle.Radius)))
        throw new InvalidDataException("DWG_NON_FINITE_COORDINATES");
      int unsupported=outlines.Length-lines.Length-circles.Length;
      int curvedOutlines=geometry.Count(item=>item.Geometry is CircleArcGeometry);
      // TFlexAPI.xml: Layer.Hidden/VisibleOnlyOnFragment, Area, Fragment and Picture.
      bool visible=outlines.All(o=>o.Layer==null||(!o.Layer.Hidden&&!o.Layer.VisibleOnlyOnFragment));
      bool visibleSolidOutlines=visible&&outlines.All(o=>o.Style==OutlineStyle.Thick||o.Style==OutlineStyle.Thin);
      bool nonVectorGeometry=objects.Any(o=>o is Fragment||o is Picture);
      var areas=objects.OfType<Area>().ToArray();
      bool additionalGeometry=nonVectorGeometry||areas.Length!=0;
      bool axialVectorBasis=unsupported==0&&visible&&!nonVectorGeometry&&Math.Abs(pageInfo.Scale.Value-1)<=DwgTolerance;
      bool solidVectorsOnly=axialVectorBasis&&visibleSolidOutlines&&!additionalGeometry;
      bool curvedVectorBasis=unsupported==curvedOutlines&&curvedOutlines>0&&visibleSolidOutlines&&
        !additionalGeometry&&Math.Abs(pageInfo.Scale.Value-1)<=DwgTolerance;
      var rectangle=solidVectorsOnly?DwgRectangle(lineCoordinates):null;
      var plate=solidVectorsOnly?DwgOrthographicPlate(lineCoordinates):null;
      var face=plate==null?rectangle:(Dictionary<string,object>)plate["face"];
      var circleStatus=circles.Length==0?"none":additionalGeometry?"additional_geometry":
        DwgCircleLayoutStatus(face,circleCoordinates,visibleSolidOutlines,unsupported);
      if(circleStatus!="none"&&circleStatus!="qualified")plate=null;
      var visibleCircles=circles.Length<=18?circles.Select(item=>item.Outline).ToArray():new Outline[0];
      return D("status","succeeded","coordinate_space","tflex_unscaled_model","solid_vectors_only",solidVectorsOnly,
        "page",D("name",pageInfo.Name,"scale",pageInfo.Scale.Value),
        "axial_vector_basis",axialVectorBasis,"curved_vector_basis",curvedVectorBasis,"area_candidates",areas.Select(area=>DwgAreaEvidence(area,pageInfo)).ToArray(),
        "object_types",objects.GroupBy(obj=>obj.GetType().Name).ToDictionary(group=>group.Key,group=>group.Count()),
        "outlines",geometry.Select(item=>{
          var line=item.Geometry as LineGeometry;
          var circle=item.Outline.GeometryType==ObjectGeometryType.Circle?item.Geometry as CircleGeometry:null;
          return D("object_id",item.Outline.ObjectId.ToString(),"layer",item.Outline.Layer==null?null:item.Outline.Layer.Name,
            "style",item.Outline.Style.ToString(),"line_pattern",item.Outline.PatternName,
            "geometry_type",item.Outline.GeometryType.ToString(),
            "arc",item.Geometry is CircleArcGeometry?DwgArcEvidence((CircleArcGeometry)item.Geometry):null,
            "start",line==null?null:new[]{line.X1,line.Y1},"end",line==null?null:new[]{line.X2,line.Y2},
            "center",circle==null?null:new[]{circle.CenterX,circle.CenterY},
            "diameter",circle==null?(double?)null:2*circle.Radius);
        }).ToArray(),
        "unsupported_outline_count",unsupported,
        "dimensions",dimensions.Select(dimension=>DwgDimensionEvidence(dimension,visibleCircles)).ToArray(),
        "rectangular_contour",circleStatus=="none"||circleStatus=="qualified"?rectangle:null,
        "orthographic_plate",plate,
        "circular_contour_status",circleStatus,
        "circular_contours",circleStatus=="qualified"?circles.Select(item=>D(
          "object_id",item.Outline.ObjectId.ToString(),"center",new[]{item.Circle.CenterX,item.Circle.CenterY},
          "diameter",2*item.Circle.Radius,"axial_geometry",plate==null?"undetermined_from_single_view":"undetermined_from_views")).ToArray():
          new Dictionary<string,object>[0]);
    }

    static string DwgCircleLayoutStatus(Dictionary<string,object> rectangle,double[][] circles,bool solidStyles,int unsupported) {
      if(unsupported!=0)return "unsupported_outlines";
      if(rectangle==null)return "rectangle_unconfirmed";
      if(!solidStyles)return "non_solid_outline_style";
      var min=(double[])rectangle["min"];
      var max=(double[])rectangle["max"];
      for(int i=0;i<circles.Length;i++) {
        var circle=circles[i];
        double x=circle[0],y=circle[1],radius=circle[2];
        if(radius<=DwgTolerance)return "degenerate_circle";
        double reach=radius+DwgTolerance;
        if(x-min[0]<=reach||max[0]-x<=reach||y-min[1]<=reach||max[1]-y<=reach)
          return "circle_not_strictly_interior";
        for(int j=0;j<i;j++) {
          var previous=circles[j];
          double limit=reach+previous[2];
          double dx=(x-previous[0])/limit,dy=(y-previous[1])/limit;
          if(dx*dx+dy*dy<=1)return "circles_touch_or_overlap";
        }
      }
      return "qualified";
    }


    static Dictionary<string,object> DwgOrthographicPlate(double[][] lines) {
      if(lines.Length!=8)return null;
      var connected=new HashSet<int>{0};
      var remaining=new HashSet<int>(Enumerable.Range(1,7));
      for(bool added=true;added;) {
        var adjacent=remaining.Where(index=>connected.Any(other=>DwgLinesShareEndpoint(lines[index],lines[other]))).ToArray();
        added=adjacent.Length!=0;
        foreach(int index in adjacent) { connected.Add(index);remaining.Remove(index); }
      }
      var first=DwgRectangle(connected.Select(i=>lines[i]).ToArray());
      var second=DwgRectangle(remaining.Select(i=>lines[i]).ToArray());
      if(first==null||second==null)return null;
      var firstMin=(double[])first["min"];
      var firstMax=(double[])first["max"];
      var secondMin=(double[])second["min"];
      var secondMax=(double[])second["max"];
      for(int shared=0;shared<2;shared++) {
        int separate=1-shared;
        if(Math.Abs(firstMin[shared]-secondMin[shared])>DwgTolerance||
           Math.Abs(firstMax[shared]-secondMax[shared])>DwgTolerance||
           Math.Max(firstMin[separate],secondMin[separate])-Math.Min(firstMax[separate],secondMax[separate])<=DwgTolerance)
          continue;
        double firstSpan=firstMax[separate]-firstMin[separate];
        double secondSpan=secondMax[separate]-secondMin[separate];
        if(Math.Abs(firstSpan-secondSpan)<=DwgTolerance)return null;
        return D("status","aligned_rectangular_views","shared_axis",shared==0?"X":"Y",
          "face",firstSpan>secondSpan?first:second,"profile",firstSpan>secondSpan?second:first,
          "thickness",Math.Min(firstSpan,secondSpan),"axial_geometry","undetermined_from_views");
      }
      return null;
    }

    static bool DwgLinesShareEndpoint(double[] first,double[] second) {
      for(int a=0;a<4;a+=2)for(int b=0;b<4;b+=2)
        if(Math.Abs(first[a]-second[b])<=DwgTolerance&&Math.Abs(first[a+1]-second[b+1])<=DwgTolerance)return true;
      return false;
    }

    static Dictionary<string,object> DwgRectangle(double[][] lines) {
      if(lines.Length!=4)return null;
      double left=lines.Min(l=>Math.Min(l[0],l[2])), right=lines.Max(l=>Math.Max(l[0],l[2]));
      double bottom=lines.Min(l=>Math.Min(l[1],l[3])), top=lines.Max(l=>Math.Max(l[1],l[3]));
      if(right-left<=DwgTolerance||top-bottom<=DwgTolerance||
         Double.IsInfinity(right-left)||Double.IsInfinity(top-bottom))return null;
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

    static Dictionary<string,object> DwgDimensionEvidence(Dimension dimension,Outline[] circles) {
      // TFlexAPI.xml: LinearDimension.LinkedStart/LinkedEnd and ScaleFactor/ScaleFactorType.
      var evidence=D("native_type",dimension.GetType().Name,"object_id",dimension.ObjectId.ToString(),
        "value",dimension.Value.Value,"value_text",Convert.ToString(dimension.ValueText),
        "nominal_text",Convert.ToString(dimension.NominalOnlyText),"value_type",dimension.ValueType.ToString());
      var linear=dimension as LinearDimension;
      if(linear!=null) {
        evidence["scale_factor"]=linear.ScaleFactor.Value;
        evidence["scale_factor_type"]=linear.ScaleFactorType.ToString();
        // LinearDimensionBase.AlignType is unavailable in the T-FLEX 17.1.20 API.
        var alignment=typeof(LinearDimension).GetProperty("AlignType");
        if(alignment!=null)evidence["alignment"]=Convert.ToString(alignment.GetValue(linear,null));
        var first=linear.LinkedStart;
        var last=linear.LinkedEnd;
        var start=first==null?null:first.Node;
        var end=last==null?null:last.Node;
        if(start!=null&&end!=null)
          evidence["witness_points"]=new[]{new[]{start.AbsX,start.AbsY},new[]{end.AbsX,end.AbsY}};
      }
      var circular=dimension as CircularDimension;
      if(circular!=null) {
        evidence["scale_factor"]=circular.ScaleFactor.Value;
        evidence["scale_factor_type"]=circular.ScaleFactorType.ToString();
        evidence["circular_type"]=circular.CircularDimType.ToString();
        evidence["linked_circle_ids"]=circles.Where(circle=>circular.DependsOn(circle))
          .Select(circle=>circle.ObjectId.ToString()).ToArray();
      }
      return evidence;
    }

    static void DrawDwgScaledAxialFixture(Document document,Page page,string profile) {
      DrawDwgAxialFixture(document,page,profile);
      var start=new FreeNode(document,150,73-9.5){Page=page};
      var end=new FreeNode(document,168,73-9.5){Page=page};
      var length=new LinearDimension(document){Page=page,Units=DimensionLinearUnits.MetricComma,
        ScaleFactorType=DimensionScaleFactorType.Custom,ScaleFactor=2};
      length.SetTwoNodes(start,end,DimensionAlignType.Horizontal);
      length.SetOffsets(null,-8,null,0,null,0);
      if(length.CreateObject()==null)throw new InvalidOperationException("DWG_FIXTURE_SCALED_DIMENSION_FAILED");
      if(profile=="axial_scaled_diameter") {
        var outer=document.GetObjects().OfType<CircleOutline>().First();
        var nominal=new CircularDimension(document){Page=page,Units=DimensionLinearUnits.MetricComma,
          ScaleFactorType=DimensionScaleFactorType.Custom,ScaleFactor=0.5};
        nominal.SetDiametral(outer,DiametralDimensionType.ExternalArrows,null,0.6,18);
        nominal.PrefixSymbol=DimensionPrefixSymbol.Diameter;
        if(nominal.CreateObject()==null)throw new InvalidOperationException("DWG_FIXTURE_SCALED_DIMENSION_FAILED");
        return;
      }
      var diameter=new LinearDimension(document){Page=page,Units=DimensionLinearUnits.MetricComma,
        ScaleFactorType=DimensionScaleFactorType.Custom,ScaleFactor=profile=="axial_scaled_conflict"?0.6:0.5};
      diameter.SetTwoNodes(new FreeNode(document,65,9){Page=page},new FreeNode(document,65,137){Page=page},
        DimensionAlignType.Vertical);
      diameter.SetOffsets(null,12,null,0,null,0);
      if(diameter.CreateObject()==null)throw new InvalidOperationException("DWG_FIXTURE_SCALED_DIMENSION_FAILED");
    }

    static void DrawDwgScaledPlateFixture(Document document,Page page,string profile,bool includeCircles) {
      bool vertical=profile=="plate_scaled_vertical";
      Func<double,double,Node> node=(x,y)=>new FreeNode(document,vertical?y:x,vertical?x:y){Page=page};
      Func<double,double,double,double,Node[]> rectangle=(x,y,width,height)=>{
        var corners=new[]{node(x,y),node(x+width,y),node(x+width,y+height),node(x,y+height)};
        for(int i=0;i<4;i++)new SegmentOutline(document,corners[i],corners[(i+1)%4]){
          Page=page,Style=OutlineStyle.Thick}.CreateObject();
        return corners;
      };
      var face=rectangle(89,60,22,15);
      var side=rectangle(56,25,88,16);
      var shared=vertical?DimensionAlignType.Vertical:DimensionAlignType.Horizontal;
      var separate=vertical?DimensionAlignType.Horizontal:DimensionAlignType.Vertical;
      Action<Node,Node,DimensionAlignType,double,double> dimension=(start,end,alignment,scale,offset)=>{
        var value=new LinearDimension(document){Page=page,Units=DimensionLinearUnits.MetricComma,
          ScaleFactorType=DimensionScaleFactorType.Custom,ScaleFactor=scale};
        value.SetTwoNodes(start,end,alignment);
        value.SetOffsets(null,offset,null,0,null,0);
        if(value.CreateObject()==null)throw new InvalidOperationException("DWG_FIXTURE_SCALED_DIMENSION_FAILED");
      };
      dimension(face[3],face[2],shared,2,8);
      double sideScale=profile=="plate_scaled_conflict"?0.625:0.5;
      dimension(side[0],side[1],shared,sideScale,-8);
      dimension(side[1],side[2],separate,sideScale,8);
      if(includeCircles) {
        var first=(CircleOutline)new CircleOutline(document,node(94.5,64.5),1.5){Page=page,Style=OutlineStyle.Thick}.CreateObject();
        new CircleOutline(document,node(105,70),2){Page=page,Style=OutlineStyle.Thick}.CreateObject();
        var diameter=new CircularDimension(document){Page=page,Units=DimensionLinearUnits.MetricComma,
          ScaleFactorType=DimensionScaleFactorType.Custom,ScaleFactor=2};
        diameter.SetDiametral(first,DiametralDimensionType.ExternalArrows,null,0.6,12);
        diameter.PrefixSymbol=DimensionPrefixSymbol.Diameter;
        if(diameter.CreateObject()==null)throw new InvalidOperationException("DWG_FIXTURE_SCALED_DIMENSION_FAILED");
      }
    }

    static void DrawDwgAxialFixture(Document document,Page page,string variant) {
      bool vertical=variant=="axial_vertical"||variant=="axial_tapered_vertical";
      bool tapered=variant=="axial_tapered"||variant=="axial_tapered_vertical";
      bool scaled=variant=="axial_scaled"||variant=="axial_scaled_conflict"||variant=="axial_scaled_diameter";
      bool detailed=variant=="axial_detailed"||variant=="axial_hatch_mismatch";
      var points=tapered?
        new[]{new[]{0.0,30.0},new[]{9.0,30.0},new[]{9.0,25.0},new[]{36.0,18.0},
          new[]{36.0,12.0},new[]{0.0,8.0}}:vertical?
        new[]{new[]{0.0,27.5},new[]{11.0,27.5},new[]{11.0,17.5},new[]{44.0,17.5},
          new[]{44.0,10.0},new[]{36.0,10.0},new[]{36.0,7.0},new[]{0.0,7.0}}:
        new[]{new[]{0.0,32.0},new[]{9.0,32.0},new[]{9.0,19.0},new[]{36.0,19.0},
          new[]{36.0,12.5},new[]{29.0,12.5},new[]{29.0,8.5},new[]{0.0,8.5}};
      foreach(int side in new[]{-1,1}) {
        var nodes=points.Select(point=>new FreeNode(document,vertical?73+side*point[1]:150+point[0]*(scaled?0.5:1),
          vertical?150+point[0]:73+side*point[1]*(scaled?0.5:1)){Page=page}).ToArray();
        var sides=Enumerable.Range(0,nodes.Length).Select(index=>
          (SegmentOutline)new SegmentOutline(document,nodes[index],nodes[(index+1)%nodes.Length]){
            Page=page,Style=OutlineStyle.Thick}.CreateObject()).ToArray();
        if(detailed) {
          var hatch=new Area(document){Page=page,FillStyle=AreaFillStyle.Hatch,HatchStep1=3,HatchAngle1=45};
          var contour=hatch.AppendContour();
          var boundary=sides;
          if(variant=="axial_hatch_mismatch"&&side>0) {
            var shifted=points.Select(point=>new FreeNode(document,152+point[0],73+point[1]){Page=page}).ToArray();
            boundary=Enumerable.Range(0,shifted.Length).Select(index=>
              (SegmentOutline)new SegmentOutline(document,shifted[index],shifted[(index+1)%shifted.Length]){
                Page=page,IsService=true}.CreateObject()).ToArray();
          }
          foreach(var sideOutline in boundary) {
            var segment=new OutlineContourSegment(contour);
            segment.Outline=sideOutline;segment.Direction=true;
          }
          hatch.CreateObject();
        }
      }
      if(detailed) {
        var a=new FreeNode(document,140,73){Page=page};
        var b=new FreeNode(document,196,73){Page=page};
        new SegmentOutline(document,a,b){Page=page,Style=OutlineStyle.Dashed,PatternName="DASHDOT"}.CreateObject();
      }
      var axis=new FreeNode(document,vertical?73:65,vertical?65:73){Page=page};
      var radii=tapered?new[]{30.0,25.0,18.0,12.0,8.0}:vertical?new[]{27.5,17.5,10.0,7.0}:new[]{variant=="axial_mismatch"?33:32,19.0,12.5,8.5};
      foreach(double radius in radii)
        new CircleOutline(document,axis,radius*(scaled?2:1)){Page=page,Style=OutlineStyle.Thick}.CreateObject();
    }

    static void SaveDwgBlockFixture(string path,string variant,string child) {
      var document=TFlex.Application.NewDocument(false,false);
      if(document==null)throw new InvalidOperationException("DWG_FIXTURE_BLOCK_DOCUMENT_FAILED");
      try {
        var page=document.GetPages().First();
        document.BeginChanges("DWG block fixture");
        if(child==null)DrawDwgAxialFixture(document,page,variant);
        else InsertDwgBlockFixture(document,page,child,38,27,1.25);
        if(document.EndChanges().ToString()!="OK"||!document.SaveAs(path))
          throw new IOException("DWG_FIXTURE_BLOCK_SAVE_FAILED");
      } finally {
        if(!document.IsDisposed)document.Close();
      }
    }

    static void InsertDwgBlockFixture(Document document,Page page,string child,double x,double y,double scale,double angle=0) {
      var fragment=new Fragment(new FileLink(document,child,true)){Page=page,StartX=x,StartY=y,Scale=scale,Angle=angle};
      if(fragment.CreateObject()==null)throw new InvalidOperationException("DWG_FIXTURE_BLOCK_INSERT_FAILED");
    }

    static int EmbeddedDwgBlockDepth(IEnumerable<Fragment> fragments,int remaining) {
      if(remaining==0)return 0;
      int depth=0;
      foreach(var fragment in fragments) {
        if(fragment.FileLink==null||!fragment.FileLink.IsEmbedded)
          throw new InvalidDataException("DWG_FIXTURE_BLOCK_IS_NOT_EMBEDDED");
        var definition=fragment.GetFragmentDocument(false);
        if(definition==null)throw new InvalidDataException("DWG_FIXTURE_BLOCK_DEFINITION_MISSING");
        var objects=definition.GetObjects().Take(DwgMaxObjects+1).ToArray();
        if(objects.Length>DwgMaxObjects)throw new InvalidDataException("DWG_OBJECT_LIMIT");
        depth=Math.Max(depth,1+EmbeddedDwgBlockDepth(objects.OfType<Fragment>(),remaining-1));
      }
      return depth;
    }

    static Dictionary<string,object> ReadUnexplodedDwgFixture(string path) {
      var document=TFlex.Application.NewDocument(false,false);
      if(document==null)throw new InvalidOperationException("DWG_FIXTURE_BLOCK_INSPECTION_FAILED");
      try {
        ImportDwgVectors(document,path,false);
        var objects=document.GetObjects().Take(DwgMaxObjects+1).ToArray();
        if(objects.Length>DwgMaxObjects)throw new InvalidDataException("DWG_OBJECT_LIMIT");
        var fragments=objects.OfType<Fragment>().ToArray();
        return D("fragments",fragments.Length,"embedded_depth",EmbeddedDwgBlockDepth(fragments,8),
          "object_types",objects.GroupBy(item=>item.GetType().Name).ToDictionary(group=>group.Key,group=>group.Count()));
      } finally {
        if(!document.IsDisposed)document.Close();
      }
    }

    static void DrawDwgCapsuleFixture(Document document,Page page,bool vertical,bool open,bool circles,bool touching) {
      Func<double,double,Node> point=(x,y)=>new FreeNode(document,vertical?y+40:x+100,vertical?x+150:y+50){Page=page};
      var leftLow=point(-19,-11);
      var rightLow=point(19,-11);
      var rightHigh=point(19,11);
      var leftHigh=point(-19,11);
      new SegmentOutline(document,leftLow,rightLow){Page=page}.CreateObject();
      new ThreePointArcOutline(document,rightLow,point(30,0),rightHigh){Page=page}.CreateObject();
      new SegmentOutline(document,rightHigh,open?point(-18,11):leftHigh){Page=page}.CreateObject();
      new ThreePointArcOutline(document,leftHigh,point(-30,0),leftLow){Page=page}.CreateObject();
      if(circles) {
        new CircleOutline(document,point(-18,0),3){Page=page,Style=OutlineStyle.Thick}.CreateObject();
        new CircleOutline(document,point(touching?26:17,0),4){Page=page,Style=OutlineStyle.Thick}.CreateObject();
      }
    }

    static double[][] DwgBracketPoints(string profile) {
      if(profile=="bracket_notch")return new[]{new[]{0.0,0},new[]{31.0,0},new[]{62.0,0},new[]{62.0,48},
        new[]{44.0,48},new[]{44.0,19},new[]{20.0,19},new[]{20.0,48},new[]{0.0,48}};
      if(profile=="bracket_crossing")return new[]{new[]{0.0,0},new[]{60.0,0},new[]{60.0,30},new[]{15.0,30},
        new[]{15.0,-10},new[]{45.0,-10},new[]{45.0,45},new[]{0.0,45}};
      return new[]{new[]{0.0,0},new[]{75.0,0},new[]{75.0,18},new[]{31.0,18},new[]{31.0,52},new[]{0.0,52}};
    }

    Dictionary<string,object> ExportDwgFixture(Dictionary<string,object> args) {
      string path=DwgPath(S(args,"path"));
      object circleOption;
      if(args.TryGetValue("include_circles",out circleOption)&&!(circleOption is bool))
        throw new ArgumentException("DWG_FIXTURE_CIRCLE_OPTION_BOOLEAN_REQUIRED");
      bool includeCircles=Object.Equals(circleOption,true);
      string profile=args.ContainsKey("profile")?S(args,"profile"):null;
      bool rotated=profile=="axial_nested_rotated";
      bool blocks=profile=="axial_nested_block"||rotated;
      bool scaled=profile=="axial_scaled"||profile=="axial_scaled_conflict"||profile=="axial_scaled_diameter";
      bool axial=blocks||scaled||new[]{"axial_section","axial_mismatch","axial_vertical","axial_detailed","axial_hatch_mismatch",
        "axial_tapered","axial_tapered_vertical"}.Contains(profile);
      bool bracketScaled=profile=="bracket_scaled_x"||profile=="bracket_scaled_y";
      bool bracketSide=bracketScaled||profile=="bracket_side_x"||profile=="bracket_side_y";
      bool bracketX=profile=="bracket_side_x"||profile=="bracket_scaled_x";
      var bracket=bracketSide?DwgBracketPoints(bracketX?"bracket_angle":"bracket_notch"):
        new[]{"bracket_angle","bracket_notch","bracket_crossing"}.Contains(profile)?DwgBracketPoints(profile):null;
      bool scaledPlate=profile=="plate_scaled"||profile=="plate_scaled_vertical"||profile=="plate_scaled_conflict";
      bool hiddenBlind=profile=="plate_hidden_blind"||profile=="plate_hidden_blind_reverse";
      bool hiddenPlate=hiddenBlind||profile=="plate_hidden"||profile=="plate_hidden_partial";
      bool dimensionFixture=profile=="dimension_match"||profile=="dimension_override";
      bool capsule=profile=="capsule"||profile=="capsule_vertical"||profile=="capsule_open"||profile=="capsule_touching";
      if(profile!=null&&!axial&&!dimensionFixture&&!capsule&&!scaledPlate&&!hiddenPlate&&bracket==null&&profile!="aligned"&&profile!="shifted")
        throw new ArgumentException("DWG_FIXTURE_PROFILE_INVALID");
      if(File.Exists(path)||Directory.Exists(path))throw new IOException("DWG_FIXTURE_OUTPUT_EXISTS");
      string staging=Path.Combine(Path.GetDirectoryName(path),Guid.NewGuid().ToString("N")+".dwg");
      // TFlexAPI.xml: Application.NewDocument(Boolean,Boolean), FreeNode, SegmentOutline, CircleOutline,
      // ExportToACAD.Page/ExportAllPages/NotCreateBlocksForPages/ConvertToLines/AutocadExportFileVersion,
      // ExportToDWG.Export(String) and Document.Close.
      Document scratch=null;
      string leaf=Path.Combine(Folder,Guid.NewGuid().ToString("N")+".grb");
      string nested=Path.Combine(Folder,Guid.NewGuid().ToString("N")+".grb");
      try {
        if(blocks) {
          SaveDwgBlockFixture(leaf,"axial_detailed",null);
          SaveDwgBlockFixture(nested,null,leaf);
        }
        scratch=TFlex.Application.NewDocument(false,false);
        if(scratch==null)throw new InvalidOperationException("DWG_SCRATCH_DOCUMENT_FAILED");
        var page=scratch.GetPages().First();
        scratch.BeginChanges("DWG acceptance fixture");
        page.Scale=1;
        if(blocks)InsertDwgBlockFixture(scratch,page,nested,23,17,1,rotated?90:0);
        else if(scaled)DrawDwgScaledAxialFixture(scratch,page,profile);
        else if(axial)DrawDwgAxialFixture(scratch,page,profile);
        else if(scaledPlate)DrawDwgScaledPlateFixture(scratch,page,profile,includeCircles);
        else if(capsule)DrawDwgCapsuleFixture(scratch,page,profile=="capsule_vertical",profile=="capsule_open",includeCircles,profile=="capsule_touching");
        else if(bracket!=null) {
          double faceScale=bracketScaled?.5:1;
          var nodes=bracket.Select(point=>new FreeNode(scratch,point[0]*faceScale+42,point[1]*faceScale+81){Page=page}).ToArray();
          for(int index=nodes.Length-1;index>=0;index--)
            new SegmentOutline(scratch,nodes[(index+1)%nodes.Length],nodes[index]){Page=page}.CreateObject();
          if(bracketSide) {
            double sideScale=bracketScaled?2:1;
            Func<double,double,FreeNode> node=(along,depth)=>new FreeNode(scratch,
              bracketX?42+along*sideScale:123+depth*sideScale,
              bracketX?42+depth*sideScale:81+along*sideScale){Page=page};
            double length=bracketX?75:48,thickness=bracketX?12:16;
            var side=new[]{node(0,0),node(length,0),node(length,thickness),node(0,thickness)};
            for(int index=0;index<side.Length;index++)
              new SegmentOutline(scratch,side[index],side[(index+1)%side.Length]){Page=page}.CreateObject();
            double station=bracketX?31:19;
            new SegmentOutline(scratch,node(station,0),node(station,thickness)){Page=page}.CreateObject();
            if(bracketScaled) {
              Action<Node,Node,DimensionAlignType,double> dimension=(start,end,alignment,factor)=>{
                var value=new LinearDimension(scratch){Page=page,Units=DimensionLinearUnits.MetricComma,
                  ScaleFactorType=DimensionScaleFactorType.Custom,ScaleFactor=factor};
                value.SetTwoNodes(start,end,alignment);
                value.SetOffsets(null,8,null,0,null,0);
                if(value.CreateObject()==null)throw new InvalidOperationException("DWG_FIXTURE_SCALED_DIMENSION_FAILED");
              };
              var shared=bracketX?DimensionAlignType.Horizontal:DimensionAlignType.Vertical;
              var separate=bracketX?DimensionAlignType.Vertical:DimensionAlignType.Horizontal;
              dimension(nodes[0],nodes[bracketX?1:nodes.Length-1],shared,2);
              dimension(side[0],side[3],separate,.5);
            }
          }
        }
        else {
          var vertices=new[]{
            new FreeNode(scratch,10,20){Page=page},new FreeNode(scratch,50,20){Page=page},
            new FreeNode(scratch,50,45){Page=page},new FreeNode(scratch,10,45){Page=page}
          };
          for(int index=0;index<vertices.Length;index++)
            new SegmentOutline(scratch,vertices[index],vertices[(index+1)%vertices.Length]){Page=page}.CreateObject();
          if(dimensionFixture) {
            var dimension=new LinearDimension(scratch){Page=page,Units=DimensionLinearUnits.MetricComma};
            dimension.SetTwoNodes(vertices[0],vertices[1],DimensionAlignType.Horizontal);
            dimension.SetOffsets(null,-7,null,0,null,0);
            if(profile=="dimension_override") {
              dimension.ValueType=DimensionValueType.Manual;
              dimension.Value=41;
            }
            if(dimension.CreateObject()==null)throw new InvalidOperationException("DWG_FIXTURE_DIMENSION_FAILED");
          } else if(profile!=null) {
            int x=profile=="shifted"?11:10;
            var side=new[]{
              new FreeNode(scratch,x,0){Page=page},new FreeNode(scratch,x+40,0){Page=page},
              new FreeNode(scratch,x+40,8){Page=page},new FreeNode(scratch,x,8){Page=page}
            };
            for(int index=0;index<side.Length;index++)
              new SegmentOutline(scratch,side[index],side[(index+1)%side.Length]){Page=page}.CreateObject();
          }
          if(includeCircles) {
            var first=new FreeNode(scratch,20,30){Page=page};
            var second=new FreeNode(scratch,40,35){Page=page};
            new CircleOutline(scratch,first,3){Page=page,Style=OutlineStyle.Thick}.CreateObject();
            new CircleOutline(scratch,second,4){Page=page,Style=OutlineStyle.Thick}.CreateObject();
            if(hiddenPlate) {
              bool reverse=profile=="plate_hidden_blind_reverse";
              double floor=reverse?5:3;
              Action<double,double,double,double> hidden=(x0,y0,x1,y1)=>{
                var start=new FreeNode(scratch,x0,y0){Page=page};
                var end=new FreeNode(scratch,x1,y1){Page=page};
                new SegmentOutline(scratch,start,end){Page=page,Style=OutlineStyle.Dashed,PatternName="HIDDEN"}.CreateObject();
              };
              hidden(17,0,17,8);
              hidden(23,0,23,8);
              hidden(36,hiddenBlind&&!reverse?floor:0,36,hiddenBlind&&reverse?floor:8);
              hidden(44,hiddenBlind&&!reverse?floor:0,44,hiddenBlind&&reverse?floor:profile=="plate_hidden_partial"?5:8);
              if(hiddenBlind)hidden(36,floor,44,floor);
            }
          }
        }
        if(scratch.EndChanges().ToString()!="OK")throw new InvalidOperationException("DWG_FIXTURE_EDIT_FAILED");
        var exporter=scratch.ExportToDWG;
        exporter.ExportAllPages=false;
        exporter.Page=page;
        exporter.NotCreateBlocksForPages=!blocks;
        exporter.ConvertToLines=!dimensionFixture&&!scaled&&!scaledPlate;
        exporter.AutocadExportFileVersion=AutocadExportFileVersionType.efACAD2013;
        if(!exporter.Export(staging)||!File.Exists(staging))throw new IOException("DWG_FIXTURE_EXPORT_FAILED");
        string version=DwgVersion(staging), sha256=FileSha256(staging);
        var retainedBlocks=blocks?ReadUnexplodedDwgFixture(staging):null;
        File.Move(staging,path);
        return D("status","succeeded","path",path,"dwg_version",version,"sha256",sha256,
           "unexploded_probe",retainedBlocks,
          "expected_width",blocks?(rotated?80:45):profile=="axial_vertical"?55:scaled?18:axial?36:scaledPlate?(profile=="plate_scaled_vertical"?15:22):capsule?(profile=="capsule_vertical"?22:60):bracket!=null?bracket.Max(point=>point[0]):40,
          "expected_height",blocks?(rotated?45:80):profile=="axial_vertical"?44:scaled?32:axial?64:scaledPlate?(profile=="plate_scaled_vertical"?22:15):capsule?(profile=="capsule_vertical"?60:22):bracket!=null?bracket.Max(point=>point[1])-bracket.Min(point=>point[1]):25,
          "expected_line_count",hiddenPlate&&includeCircles?(hiddenBlind?13:12):axial?(blocks||profile=="axial_detailed"||profile=="axial_hatch_mismatch"?17:16):capsule?2:bracket!=null?bracket.Length:profile==null||dimensionFixture?4:8,
          "expected_arc_count",capsule?2:0,
          "expected_circle_count",axial?4:includeCircles&&bracket==null?2:0,
          "expected_circular_contours",includeCircles&&scaledPlate?
            new[]{D("center",profile=="plate_scaled_vertical"?new[]{64.5,94.5}:new[]{94.5,64.5},"diameter",3),
              D("center",profile=="plate_scaled_vertical"?new[]{70.0,105}:new[]{105.0,70},"diameter",4)}:
            includeCircles&&!axial&&!capsule&&bracket==null?
            new[]{D("center",new[]{20,30},"diameter",6),D("center",new[]{40,35},"diameter",8)}:
            new Dictionary<string,object>[0]);
      } finally {
        try { if(scratch!=null&&!scratch.IsDisposed)scratch.Close(); }
        finally {
          foreach(string temporary in new[]{staging,nested,leaf})if(File.Exists(temporary))File.Delete(temporary);
        }
      }
    }
  }
}
