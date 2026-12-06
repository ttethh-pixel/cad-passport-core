using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using TFlex.Model;
using TFlex.Model.Model2D;
using TFlex.Model.Model3D;

namespace TflexCodexBridge {
  public sealed partial class Engineering {
    sealed class RectangleSheet {
      public Page Page;
      public Variable Width, Height;
      public SegmentOutline[] Edges;
      public LinearDimension[] Dimensions;
      public RectangleSheetCircle[] Circles;
    }

    sealed class RectangleSheetCircle {
      public double X,Y,Diameter;
      public CircleOutline Outline;
      public CircularDimension Dimension;
    }

    static RectangleSheetCircle[] RectangleSheetCircles(Dictionary<string,object> args,double width,double height) {
      if(!args.ContainsKey("circles"))return new RectangleSheetCircle[0];
      var list=args["circles"] as IList;
      if(list==null||list.Count>32)throw new ArgumentException("RECTANGLE_SHEET_CIRCLE_LIST_INVALID");
      var circles=new List<RectangleSheetCircle>();
      foreach(var value in list) {
        var item=value as Dictionary<string,object>;
        if(item==null||item.Count!=2||!item.ContainsKey("center_mm")||!item.ContainsKey("diameter_mm"))
          throw new ArgumentException("RECTANGLE_SHEET_CIRCLE_INVALID");
        var center=item["center_mm"] as IList;
        if(center==null||center.Count!=2||!IsJsonNumber(center[0])||!IsJsonNumber(center[1])||
           !IsJsonNumber(item["diameter_mm"]))
          throw new ArgumentException("RECTANGLE_SHEET_CIRCLE_INVALID");
        double x=Convert.ToDouble(center[0]),y=Convert.ToDouble(center[1]),diameter=Positive(item,"diameter_mm");
        if(Double.IsNaN(x)||Double.IsInfinity(x)||Double.IsNaN(y)||Double.IsInfinity(y))
          throw new ArgumentException("RECTANGLE_SHEET_CIRCLE_INVALID");
        circles.Add(new RectangleSheetCircle {X=x,Y=y,Diameter=diameter});
      }
      var bounds=D("min",new[]{0.0,0.0},"max",new[]{width,height});
      string status=DwgCircleLayoutStatus(bounds,circles.Select(c=>new[]{c.X,c.Y,c.Diameter/2}).ToArray(),true,0);
      if(status!="qualified")throw new ArgumentException("RECTANGLE_SHEET_CIRCLES_INVALID: "+status);
      return circles.ToArray();
    }

    static void ValidateRectangleSheet(Document document,Dictionary<string,object> args) {
      string name=S(args,"page_name");
      if(String.IsNullOrWhiteSpace(name)||name.Length>80||
         document.GetPages().Any(page=>String.Equals(page.Name,name,StringComparison.OrdinalIgnoreCase)))
        throw new ArgumentException("RECTANGLE_SHEET_NEW_PAGE_NAME_REQUIRED");
      double width=Positive(args,"width_mm"),height=Positive(args,"height_mm");
      if(width<0.01||height<0.01||width>100000||height>100000)
        throw new ArgumentException("RECTANGLE_SHEET_DIMENSIONS_OUT_OF_RANGE");
      RectangleSheetCircles(args,width,height);
      if(Document3D.GetOperations(document).Any())
        throw new InvalidOperationException("RECTANGLE_SHEET_REQUIRES_2D_DOCUMENT");
      if(!String.IsNullOrEmpty(document.FileName))
        throw new InvalidOperationException("RECTANGLE_SHEET_REQUIRES_UNSAVED_2D_DOCUMENT");
    }

    static RectangleSheet BuildRectangleSheet(Document document,Dictionary<string,object> args) {
      // TFlexAPI.xml: Page.#ctor(Document,PageType), Variable.#ctor(Document,String,Double),
      // Document.FindVariable, Parameter(Variable), FreeNode.#ctor, SegmentOutline.#ctor,
      // LinearDimension.SetSegment/SetOffsets.
      double width=Positive(args,"width_mm"),height=Positive(args,"height_mm");
      string prefix="Rect"+Guid.NewGuid().ToString("N").Substring(0,12);
      string widthName=prefix+"Width",heightName=prefix+"Height";
      if(document.FindVariable(widthName)!=null||document.FindVariable(heightName)!=null)
        throw new InvalidOperationException("RECTANGLE_SHEET_VARIABLE_NAME_IN_USE");
      var page=new Page(document,PageType.Normal) {
        Name=S(args,"page_name"),Scale=1,Left=-20,Bottom=-20,Right=Math.Max(190,width+20),Top=Math.Max(277,height+20)
      };
      var widthVariable=new Variable(document,widthName,width);
      var heightVariable=new Variable(document,heightName,height);
      var x=new Parameter(widthVariable);
      var y=new Parameter(heightVariable);
      var nodes=new[]{
        new FreeNode(document,0,0){Page=page},new FreeNode(document,x,0){Page=page},
        new FreeNode(document,x,y){Page=page},new FreeNode(document,0,y){Page=page},
      };
      var edges=new SegmentOutline[4];
      for(int i=0;i<edges.Length;i++)
        edges[i]=new SegmentOutline(document,nodes[i],nodes[(i+1)%nodes.Length]) {
          Page=page,Style=OutlineStyle.Thick
        }.CreateObject() as SegmentOutline;
      if(edges.Any(edge=>edge==null))throw new InvalidOperationException("RECTANGLE_SHEET_EDGE_CREATE_FAILED");
      var dimensions=new[]{
        RectangleSheetDimension(document,page,edges[0],DimensionAlignType.Horizontal,-8),
        RectangleSheetDimension(document,page,edges[1],DimensionAlignType.Vertical,8),
      };
      var circles=RectangleSheetCircles(args,width,height);
      for(int i=0;i<circles.Length;i++)
        BuildRectangleSheetCircle(document,page,circles[i],i);
      if(document.ApplyChanges(true).ToString()!="OK")
        throw new InvalidOperationException("RECTANGLE_SHEET_APPLY_FAILED");
      return new RectangleSheet {Page=page,Width=widthVariable,Height=heightVariable,
        Edges=edges,Dimensions=dimensions,Circles=circles};
    }

    static void BuildRectangleSheetCircle(Document document,Page page,RectangleSheetCircle circle,int index) {
      // TFlexAPI.xml: CircleOutline.#ctor(Document,Node,Double), CircularDimension.SetDiametral.
      var center=new FreeNode(document,circle.X,circle.Y){Page=page};
      circle.Outline=new CircleOutline(document,center,circle.Diameter/2) {
        Page=page,Style=OutlineStyle.Thick
      }.CreateObject() as CircleOutline;
      if(circle.Outline==null)throw new InvalidOperationException("RECTANGLE_SHEET_CIRCLE_CREATE_FAILED");
      var dimension=new CircularDimension(document){Page=page};
      double angle=index%2==0?Math.PI/4:3*Math.PI/4;
      dimension.SetDiametral(circle.Outline,DiametralDimensionType.ExternalArrows,null,angle,8);
      dimension.PrefixSymbol=DimensionPrefixSymbol.Diameter;
      circle.Dimension=dimension.CreateObject() as CircularDimension;
      if(circle.Dimension==null)throw new InvalidOperationException("RECTANGLE_SHEET_DIAMETER_CREATE_FAILED");
    }

    static LinearDimension RectangleSheetDimension(Document document,Page page,SegmentOutline edge,
                                                     DimensionAlignType alignment,double offset) {
      var dimension=new LinearDimension(document){Page=page,Units=DimensionLinearUnits.MetricComma};
      dimension.SetSegment(edge,alignment);
      dimension.SetOffsets(null,offset,null,0,null,0);
      return dimension.CreateObject() as LinearDimension;
    }

    static Dictionary<string,object> VerifyRectangleSheet(RectangleSheet sheet) {
      double width=sheet.Width.RealValue,height=sheet.Height.RealValue;
      var lines=sheet.Edges.Select(edge=>edge.ModelGeometry as LineGeometry).ToArray();
      if(lines.Any(line=>line==null))throw new InvalidOperationException("RECTANGLE_SHEET_GEOMETRY_UNCONFIRMED");
      var rectangle=DwgRectangle(lines.Select(line=>new[]{line.X1,line.Y1,line.X2,line.Y2}).ToArray());
      if(rectangle==null||Math.Abs(N(rectangle,"width")-width)>DwgTolerance||
         Math.Abs(N(rectangle,"height")-height)>DwgTolerance||
         sheet.Dimensions.Any(d=>d==null)||!sheet.Dimensions[0].DependsOn(sheet.Edges[0])||
         !sheet.Dimensions[1].DependsOn(sheet.Edges[1])||
         Math.Abs(sheet.Dimensions[0].Value.Value-width)>DwgTolerance||
         Math.Abs(sheet.Dimensions[1].Value.Value-height)>DwgTolerance)
        throw new InvalidOperationException("RECTANGLE_SHEET_ASSOCIATIVITY_UNCONFIRMED");
      return D("verified",true,"page_name",sheet.Page.Name,"closed_outline",rectangle,
        "variables",new[]{D("name",sheet.Width.Name,"value_mm",width),D("name",sheet.Height.Name,"value_mm",height)},
        "edges",sheet.Edges.Select(edge=>edge.ObjectId.ToString()).ToArray(),
        "dimensions",sheet.Dimensions.Select((dimension,index)=>D("object_id",dimension.ObjectId.ToString(),
          "value_mm",dimension.Value.Value,"linked_edge",sheet.Edges[index].ObjectId.ToString())).ToArray(),
        "circular_contours",sheet.Circles.Select(VerifyRectangleSheetCircle).ToArray());
    }

    static Dictionary<string,object> VerifyRectangleSheetCircle(RectangleSheetCircle circle) {
      var geometry=circle.Outline.ModelGeometry as CircleGeometry;
      var dimension=circle.Dimension;
      if(geometry==null||circle.Outline.GeometryType!=ObjectGeometryType.Circle||
         !(Math.Abs(geometry.CenterX-circle.X)<=DwgTolerance&&Math.Abs(geometry.CenterY-circle.Y)<=DwgTolerance&&
           Math.Abs(2*geometry.Radius-circle.Diameter)<=DwgTolerance)||
         dimension.CircularDimType!=CircularDimensionType.Diametral||dimension.PrefixSymbol!=DimensionPrefixSymbol.Diameter||
         !dimension.DependsOn(circle.Outline)||!(Math.Abs(dimension.Value.Value-circle.Diameter)<=DwgTolerance))
        throw new InvalidOperationException("RECTANGLE_SHEET_CIRCLE_ASSOCIATIVITY_UNCONFIRMED");
      return D("object_id",circle.Outline.ObjectId.ToString(),"center_mm",new[]{geometry.CenterX,geometry.CenterY},
        "diameter_mm",2*geometry.Radius,"diameter_dimension_id",dimension.ObjectId.ToString(),
        "dimension_value_mm",dimension.Value.Value);
    }
  }
}
