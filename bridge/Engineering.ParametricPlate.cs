using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using TFlex.Model;
using TFlex.Model.Model2D;
using TFlex.Model.Model3D;

namespace TflexCodexBridge {
  public sealed partial class Engineering {
    static void RequireParametricSketch(bool condition, string reason) {
      if (!condition) throw new InvalidOperationException("PARAMETRIC_SKETCH_" + reason);
    }

    void RequireOwnedParametricSketch(Document document) {
      string creator;
      RequireParametricSketch(ownedDocuments.TryGetValue(document, out creator) && creator == owner &&
        Object.ReferenceEquals(TFlex.Application.ActiveDocument, document) &&
        TFlex.Application.Documents.Cast<Document>().Count() == 1, "REQUIRES_ISOLATED_OWNED_DOCUMENT");
    }

    static void AddParametricOutline(Contour contour, Outline outline) {
      outline.IsService = true;
      var segment = new OutlineContourSegment(contour);
      segment.Outline = outline;
      segment.Direction = true;
    }

    // TFlexAPI.xml: Variable constructors, Parameter(Variable), FreeNode.X/Y,
    // SegmentOutline(Document,Node,Node), CircleOutline(Document,Node,Double), Area.AppendContour.
    AreaProfile BuildParametricPlateProfile(Document document, Dictionary<string,object> args, string name) {
      RequireOwnedParametricSketch(document);
      double width = Positive(args,"width_mm"), length = Positive(args,"length_mm");
      double diameter = Positive(args,"diameter_mm"), offset = Positive(args,"right_offset_mm");
      RequireParametricSketch(length > diameter && width > offset + diameter / 2 &&
        offset > diameter / 2, "HOLE_NOT_INSIDE_PROFILE");
      string prefix = "tflexplate" + Guid.NewGuid().ToString("N").Substring(0,12);
      var widthVariable = new Variable(document, prefix + "w", width);
      var rightVariable = new Variable(document, prefix + "r", "-" + widthVariable.Name);
      var centerVariable = new Variable(document, prefix + "x", rightVariable.Name + "+" +
        offset.ToString("R",CultureInfo.InvariantCulture));
      // Standard Top maps its local coordinates to negative world X and Y.
      var right = new Parameter(rightVariable);
      var nodes = new[] {new FreeNode(document,0,0),new FreeNode(document,right,0),
        new FreeNode(document,right,-length),new FreeNode(document,0,-length)};
      var area = new Area(document);
      var perimeter = area.AppendContour();
      for (int i=0;i<nodes.Length;i++)
        AddParametricOutline(perimeter,new SegmentOutline(document,nodes[i],nodes[(i+1)%nodes.Length]));
      AddParametricOutline(area.AppendContour(),new CircleOutline(document,
        new FreeNode(document,new Parameter(centerVariable),-length/2),diameter/2));
      var profile = new AreaProfile(document);
      profile.Name = name;
      profile.Area = area;
      profile.WorkSurface = new StandardWorkplane(document,StandardWorkplane.StandardType.Top);
      return profile;
    }

    // The STEP recognizer supplies an axis-aligned half-section on Front.
    AreaProfile BuildNamedAxialProfile(Document document,string name,Workplane plane,
      List<TFlex.Drawing.Point> points,double[] translation) {
      RequireParametricSketch(!Document3D.GetOperations(document).Any()&&!Document3D.GetProfiles(document).Any(),
        "AXIAL_PROFILE_REQUIRES_EMPTY_DOCUMENT");
      RequireParametricSketch(points.Count>=4&&points.Count<=36&&points.All(point=>point.X>0)&&
        points.Zip(points.Skip(1).Concat(points.Take(1)),(a,b)=>(a.X==b.X) != (a.Y==b.Y)).All(valid=>valid),
        "ORTHOGONAL_AXIAL_PROFILE_REQUIRED");
      Func<IEnumerable<double>,string,Dictionary<double,Variable>> bind=(values,prefix)=>
        values.Distinct().OrderBy(value=>value).Select((value,index)=>new {value,name=prefix+(index+1)})
          .ToDictionary(item=>item.value,item=>{
            RequireParametricSketch(document.FindVariable(item.name)==null,"AXIAL_VARIABLE_ALREADY_IN_USE");
            return new Variable(document,item.name,item.value);
          });
      var radial=bind(points.Select(point=>point.X),"SectionRadius");
      var axial=bind(points.Select(point=>point.Y),"SectionZ");
      RequireParametricSketch(document.ApplyChanges(false).ToString()=="OK","AXIAL_VARIABLE_REGENERATION_FAILED");
      var nodes=points.Select(point=>new FreeNode(document,new Parameter(radial[point.X]),new Parameter(axial[point.Y]))).ToArray();
      var area=new Area(document);
      var contour=area.AppendContour();
      for(int i=0;i<nodes.Length;i++)
        AddParametricOutline(contour,new SegmentOutline(document,nodes[i],nodes[(i+1)%nodes.Length]));
      var profile=new AreaProfile(document){Name=name,Area=area,WorkSurface=plane};
      if(translation.Any(value=>value!=0))Place(profile,translation,"Z");
      return profile;
    }

    sealed class ParametricPlate {
      public Variable Width, Center;
      public AreaProfile Profile;
      public ThickenExtrusion Extrusion;
      public double Offset, Length, Diameter, Depth;
    }

    static ParametricPlate ReadParametricPlate(AreaProfile profile, ThickenExtrusion extrusion) {
      RequireParametricSketch(profile != null && extrusion != null && extrusion.TopLevel &&
        extrusion.DependsOn(profile), "PROFILE_DEPENDENCY_MISSING");
      var area = profile.Area;
      RequireParametricSketch(area != null && area.ContourCount == 2 &&
        area.GetContour(0).SegmentCount == 4 && area.GetContour(1).SegmentCount == 1, "UNSUPPORTED_CONTOURS");
      var lines = Enumerable.Range(0,4).Select(index =>
        ((OutlineContourSegment)area.GetContour(0).GetSegment(index)).Outline as SegmentOutline).ToArray();
      var circle = ((OutlineContourSegment)area.GetContour(1).GetSegment(0)).Outline as CircleOutline;
      RequireParametricSketch(lines.All(line=>line!=null) && circle!=null, "UNSUPPORTED_OUTLINES");
      var nodes = lines.Select(line=>line.StartNode as FreeNode).ToArray();
      RequireParametricSketch(nodes.All(node=>node!=null) &&
        lines.Select((line,index)=>line.EndNode.ObjectId.Equals(nodes[(index+1)%4].ObjectId)).All(closed=>closed),
        "DISCONNECTED_OUTLINES");
      var centerNode = circle.CenterNode as FreeNode;
      var right = nodes[1].X.Variable;
      var width = right==null || !right.Name.EndsWith("r",StringComparison.Ordinal) ? null :
        profile.Document.FindVariable(right.Name.Substring(0,right.Name.Length-1)+"w");
      var center = centerNode==null ? null : centerNode.X.Variable;
      RequireParametricSketch(width!=null && center!=null && width.IsConstant && right.Expression=="-"+width.Name &&
        width.Name.StartsWith("tflexplate",StringComparison.Ordinal) &&
        nodes[2].X.Variable!=null && nodes[2].X.Variable.ObjectId.Equals(right.ObjectId) &&
        nodes[0].X.Variable==null && nodes[3].X.Variable==null &&
        nodes.All(node=>node.Y.Variable==null) && centerNode.Y.Variable==null, "WIDTH_BINDING_MISSING");
      double offset = width.RealValue + center.RealValue;
      double expressionOffset;
      string prefix = right.Name + "+";
      bool validOffset = center.Expression.StartsWith(prefix,StringComparison.OrdinalIgnoreCase) &&
        Double.TryParse(center.Expression.Substring(prefix.Length),NumberStyles.Float,CultureInfo.InvariantCulture,out expressionOffset) &&
        PocketDepthNear(expressionOffset,offset);
      double length = -nodes[2].Y.Value;
      RequireParametricSketch(validOffset && PocketDepthNear(right.RealValue,-width.RealValue) &&
        PocketDepthNear(nodes[0].X.Value,0) && PocketDepthNear(nodes[3].X.Value,0) &&
        PocketDepthNear(nodes[0].Y.Value,0) && PocketDepthNear(nodes[1].Y.Value,0) &&
        PocketDepthNear(nodes[3].Y.Value,-length) && PocketDepthNear(centerNode.Y.Value,-length/2),
        "RIGHT_EDGE_FORMULA_MISSING");
      return new ParametricPlate {Profile=profile,Extrusion=extrusion,Width=width,Center=center,
        Offset=offset,Length=length,Diameter=2*circle.Radius,Depth=extrusion.ForwardLength.Value};
    }

    static Dictionary<string,object> ParametricPlateFacts(ParametricPlate plate) {
      return D("profile_id",plate.Profile.ObjectId.ToString(),"extrusion_id",plate.Extrusion.ObjectId.ToString(),
        "width_variable_id",plate.Width.ObjectId.ToString(),"center_variable_id",plate.Center.ObjectId.ToString(),
        "width_variable",plate.Width.Name,"width_mm",plate.Width.RealValue,"right_offset_mm",plate.Offset,
        "hole_center_x_mm",-plate.Center.RealValue,"hole_center_expression",plate.Center.Expression);
    }

    ParametricPlate PrepareParametricPlateEdit(Document document,Dictionary<string,object> args) {
      RequireOwnedParametricSketch(document);
      RequireParametricSketch(Document3D.GetOperations(document).Cast<Operation>().Count()==1 &&
        Document3D.GetProfiles(document).Count()==1 && !Document3D.GetProjections(document).Any(),
        "UNSUPPORTED_DEPENDENTS");
      var plate=ReadParametricPlate(Resolve(Obj(args,"profile_ref")) as AreaProfile,
        Resolve(Obj(args,"target_ref")) as ThickenExtrusion);
      VerifyParametricPlate(document,plate);
      double width=Positive(args,"width_mm");
      RequireParametricSketch(PocketDepthNear(Positive(args,"expected_width_mm"),plate.Width.RealValue),
        "EXPECTED_WIDTH_MISMATCH");
      RequireParametricSketch(!PocketDepthNear(width,plate.Width.RealValue),"WIDTH_UNCHANGED");
      RequireParametricSketch(width>plate.Offset+plate.Diameter/2,"HOLE_NOT_INSIDE_PROFILE");
      return plate;
    }

    ParametricPlate VerifyParametricPlateEdit(Document document, ParametricPlate previous, double width) {
      var current=ReadParametricPlate(previous.Profile,previous.Extrusion);
      RequireParametricSketch(current.Width.ObjectId.Equals(previous.Width.ObjectId) &&
        current.Center.ObjectId.Equals(previous.Center.ObjectId) && PocketDepthNear(current.Width.RealValue,width) &&
        PocketDepthNear(current.Offset,previous.Offset),"EDITED_DEPENDENCY_MISMATCH");
      VerifyParametricPlate(document,current);
      return current;
    }

    void VerifyParametricPlate(Document document, ParametricPlate plate) {
      double volume;
      double width=plate.Width.RealValue, r=plate.Diameter/2;
      var bounds=PocketDepthSolid(document,plate.Extrusion,out volume);
      RequireParametricSketch(PocketDepthSame(bounds,new[]{0.0,0.0,0.0,width,plate.Length,plate.Depth}) &&
        PocketDepthNear(volume,(width*plate.Length-Math.PI*r*r)*plate.Depth),"GEOMETRY_MISMATCH");
      var faces=((IEnumerable<object>)Faces(Ref(plate.Extrusion,"operation"),true)["faces"])
        .Cast<Dictionary<string,object>>().Where(face=>face.ContainsKey("cylinder_diameter_mm")).ToArray();
      RequireParametricSketch(faces.Length==1 && PocketDepthNear(N(faces[0],"cylinder_diameter_mm"),plate.Diameter) &&
        faces[0].ContainsKey("bore_axial_span_mm") &&
        PocketDepthSame((double[])faces[0]["bore_axial_span_mm"],new[]{0.0,plate.Depth}) &&
        PocketDepthSame(((double[])faces[0]["cylinder_axis_origin_mm"]).Take(2).ToArray(),
          new[]{-plate.Center.RealValue,plate.Length/2}) &&
        Object.Equals(faces[0]["bore_axis_void_below"],true) && Object.Equals(faces[0]["bore_axis_void_above"],true),
        "THROUGH_HOLE_MISMATCH");
    }
  }
}
