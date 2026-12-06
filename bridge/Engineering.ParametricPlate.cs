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


    CircularArrayOperation BuildCircularArray(Document document,Dictionary<string,object> args,string name) {
      var source=SolidSourceForFamily4(args) as Cylinder;
      var axis=Vec(args,"axis_origin_mm");
      int count=Convert.ToInt32(N(args,"count"));
      RequireParametricSketch(source!=null&&count>=3&&count<=16&&count==N(args,"count"),
        "CIRCULAR_ARRAY_REQUIRES_CYLINDER_AND_COUNT");
      var center=Box(source);
      double startZ=axis[2],diameter=source.Diameter.Value;
      double x=(center[0]+center[3])/2-axis[0],y=(center[1]+center[4])/2-axis[1];
      double pitch=Math.Sqrt(x*x+y*y);
      RequireParametricSketch(diameter>0&&source.Symmetry&&
        PocketDepthNear(center[3]-center[0],diameter)&&PocketDepthNear(center[4]-center[1],diameter)&&
        PocketDepthNear(center[5]-center[2],2*source.Height.Value)&&
        2*pitch*Math.Sin(Math.PI/count)>diameter+.001,"COAXIAL_ARRAY_REQUIRES_DISJOINT_VERTICAL_CUTTERS");
      var first=PointNode(document,new[]{axis[0],axis[1],startZ});
      var second=PointNode(document,new[]{axis[0],axis[1],startZ+1});
      string suffix=Guid.NewGuid().ToString("N").Substring(0,12);
      var number=new Variable(document,"RingCount_"+suffix,count);
      // Persist the seed phase for later count changes. The smallest polar
      // angle among all instances can change when the count changes.
      new Variable(document,"RingSeedX_"+suffix,(center[0]+center[3])/2);
      new Variable(document,"RingSeedY_"+suffix,(center[1]+center[4])/2);
      var step=new Variable(document,"RingStep_"+suffix,"360/"+number.Name);
      var sweep=new Variable(document,"RingSweep_"+suffix,"360-"+step.Name);
      RequireParametricSketch(document.ApplyChanges(true).ToString()=="OK"&&
        PocketDepthNear(step.RealValue,360.0/count)&&PocketDepthNear(sweep.RealValue,360.0-360.0/count),
        "CIRCULAR_ARRAY_PARAMETERS_UNCONFIRMED");
      var array=new CircularArrayOperation(document){Name=name,IncludeBase=true,Separated=false,
        RotatePoint1=first.Geometry.Point,RotatePoint2=second.Geometry.Point,RotateType=ArrayDirectionType.AngleAndStep,
        RotateStepFromVector=false,RotateAngleFromVector=false,ParallelTransfer=false,
        RotateStep=new Parameter(step),RotateAngle=new Parameter(sweep)};
      array.Operations.Add(source);
      return array;
    }

    sealed class AxialSectionChange {
      public AreaProfile Profile;
      public Rotation Rotation;
      public FreeNode[] Nodes;
      public Variable Parameter;
      public double Value;
      public double[] Center;
      public Projection[] Views;
      public Dictionary<string,string> Placements,Bindings;
      public string[] AffectedDimensions;
      public double DimensionValue;
      public Dictionary<string,object> Evidence;
    }

    static bool IsNamedAxialCoordinate(Variable variable,string prefix) {
      int index;
      return variable!=null&&variable.IsConstant&&variable.Name.StartsWith(prefix,StringComparison.Ordinal)&&
        Int32.TryParse(variable.Name.Substring(prefix.Length),out index)&&index>0&&index<=36&&
        !Double.IsNaN(variable.RealValue)&&!Double.IsInfinity(variable.RealValue);
    }

    static FreeNode[] NamedAxialNodes(Rotation rotation,out AreaProfile profile) {
      var document=rotation.Document;
      profile=Document3D.GetProfiles(document).OfType<AreaProfile>().FirstOrDefault();
      RequireParametricSketch(rotation.TopLevel&&Document3D.GetOperations(document).Count()==1&&
        Document3D.GetProfiles(document).Count()==1&&profile!=null&&rotation.DependsOn(profile)&&
        PocketDepthNear(rotation.Angle.Value,360),"NAMED_AXIAL_ROTATION_REQUIRED");
      var area=profile.Area;
      RequireParametricSketch(area!=null&&area.ContourCount==1,"NAMED_AXIAL_PROFILE_REQUIRED");
      var contour=area.GetContour(0);
      RequireParametricSketch(contour.SegmentCount>=4&&contour.SegmentCount<=36,"NAMED_AXIAL_PROFILE_REQUIRED");
      var lines=Enumerable.Range(0,contour.SegmentCount).Select(i=>contour.GetSegment(i) as OutlineContourSegment)
        .Select(segment=>segment==null?null:segment.Outline as SegmentOutline).ToArray();
      RequireParametricSketch(lines.All(line=>line!=null),"NAMED_AXIAL_PROFILE_REQUIRED");
      var nodes=lines.Select(line=>line.StartNode as FreeNode).ToArray();
      RequireParametricSketch(nodes.All(node=>node!=null&&IsNamedAxialCoordinate(node.X.Variable,"SectionRadius")&&
        IsNamedAxialCoordinate(node.Y.Variable,"SectionZ"))&&
        lines.Select((line,i)=>line.EndNode.ObjectId.Equals(nodes[(i+1)%nodes.Length].ObjectId)).All(closed=>closed),
        "AXIAL_PARAMETER_BINDINGS_MISSING");
      return nodes;
    }

    static IEnumerable<Variable> NamedAxialVariables(FreeNode[] nodes) {
      return nodes.SelectMany(node=>new[]{node.X.Variable,node.Y.Variable})
        .GroupBy(variable=>variable.ObjectId.ToString()).Select(group=>group.First());
    }

    static void AddNamedAxialParameters(Rotation rotation,Dictionary<string,object> info) {
      if(!rotation.TopLevel)return;
      try {
        AreaProfile profile;
        var variables=NamedAxialVariables(NamedAxialNodes(rotation,out profile));
        info["axial_parameters"]=variables.ToDictionary(variable=>variable.Name,variable=>variable.RealValue);
      } catch(InvalidOperationException) {
        // An ordinary rotation has no named STEP parameter contract.
      }
    }

    AxialSectionChange PrepareAxialSectionChange(Document document,Dictionary<string,object> args,
      Dictionary<string,object> row) {
      var rotation=Resolve(Obj(args,"target_ref")) as Rotation;
      RequireParametricSketch(rotation!=null,"NAMED_AXIAL_ROTATION_REQUIRED");
      AreaProfile profile;
      var nodes=NamedAxialNodes(rotation,out profile);
      var variables=NamedAxialVariables(nodes).ToArray();
      var parameter=variables.SingleOrDefault(variable=>variable.Name==S(args,"parameter"));
      double expected=N(args,"expected_mm"),value=N(args,"value_mm");
      RequireParametricSketch(parameter!=null&&PocketDepthNear(parameter.RealValue,expected)&&
        !PocketDepthNear(expected,value),"AXIAL_PARAMETER_SNAPSHOT_MISMATCH");
      bool radial=parameter.Name.StartsWith("SectionRadius",StringComparison.Ordinal);
      RequireParametricSketch((!radial||value>.001)&&variables.Where(variable=>variable.Name!=parameter.Name&&
        variable.Name.StartsWith(radial?"SectionRadius":"SectionZ",StringComparison.Ordinal)).All(variable=>
        Math.Sign(expected-variable.RealValue)==Math.Sign(value-variable.RealValue)&&
        Math.Abs(value-variable.RealValue)>.001),"AXIAL_SECTION_EDIT_WOULD_COLLAPSE");

      var measured=MeasureSelected(document,rotation,Ref(rotation,"operation"),"axial_rotation");
      RequireParametricSketch(Object.Equals(measured["valid"],true)&&N(measured,"body_count")==1,"HEALTHY_AXIAL_BODY_REQUIRED");
      var lo=(double[])measured["min_mm"];var hi=(double[])measured["max_mm"];
      var views=Document3D.GetProjections(document).Where(view=>view!=null).ToArray();
      RequireParametricSketch(views.All(view=>view.Page!=null&&view.Page.PageType==PageType.Normal&&
        HasOwnProjectionSource(document,view)&&new ProjectionOutlineArray(view).Length>0),"OWN_PROJECTIONS_REQUIRED");
      var plan=new AxialSectionChange{Profile=profile,Rotation=rotation,Nodes=nodes,Parameter=parameter,Value=value,
        Center=new[]{(lo[0]+hi[0])/2,(lo[1]+hi[1])/2},Views=views,
        Placements=views.ToDictionary(view=>view.ObjectId.ToString(),ProjectionLayoutKey),
        Bindings=ProjectionBindings(document,views),AffectedDimensions=new string[0],
        Evidence=D("verified",false,"parameter",parameter.Name,"before_mm",expected,"after_mm",value)};
      plan.Evidence["before"]=VerifyAxialSection(document,plan);
      if(views.Length>0) {
        var target=Obj(args,"drawing_nominal");
        if(target!=null) {
          var before=Positive(target,"expected_mm");
          plan.DimensionValue=Positive(target,"value_mm");
          plan.AffectedDimensions=document.GetDimensions().Where(dimension=>
            (radial?dimension is CircularDimension:dimension is LinearDimension)&&
            plan.Bindings.ContainsKey(dimension.ObjectId.ToString())&&PocketDepthNear(dimension.Value.Value,before))
            .Select(dimension=>dimension.ObjectId.ToString()).ToArray();
          RequireParametricSketch(plan.AffectedDimensions.Length>0,"AXIAL_DRAWING_NOMINAL_UNCONFIRMED");
        }
      }
      row["axial_section_edit"]=plan.Evidence;
      return plan;
    }

    Dictionary<string,object> VerifyAxialSection(Document document,AxialSectionChange plan) {
      var coordinates=plan.Nodes.Select(node=>new[]{node.X.Variable.RealValue,node.Y.Variable.RealValue}).ToArray();
      double radius=coordinates.Max(point=>point[0]);
      double minZ=coordinates.Min(point=>point[1]),maxZ=coordinates.Max(point=>point[1]);
      // The oriented integral of πr² dz around the orthogonal half-section is its solid volume.
      double volume=Math.Abs(coordinates.Zip(coordinates.Skip(1).Concat(coordinates.Take(1)),(a,b)=>
        Math.PI*a[0]*a[0]*(b[1]-a[1])).Sum());
      var actual=MeasureSelected(document,plan.Rotation,Ref(plan.Rotation,"operation"),"axial_rotation");
      var actualMin=actual["min_mm"] as double[];var actualMax=actual["max_mm"] as double[];
      RequireParametricSketch(Object.Equals(actual["valid"],true)&&N(actual,"body_count")==1&&
        actualMin!=null&&actualMax!=null&&PocketDepthNear(N(actual,"volume_mm3"),volume)&&
        PocketDepthSame(actualMin,new[]{plan.Center[0]-radius,plan.Center[1]-radius,minZ})&&
        PocketDepthSame(actualMax,new[]{plan.Center[0]+radius,plan.Center[1]+radius,maxZ}),"AXIAL_EDIT_GEOMETRY_MISMATCH");
      return D("rotation_id",plan.Rotation.ObjectId.ToString(),"profile_id",plan.Profile.ObjectId.ToString(),
        "volume_mm3",volume,"bounds_mm",actualMin.Concat(actualMax).ToArray());
    }

    ModelObject ApplyAxialSectionChange(Document document,AxialSectionChange plan,Dictionary<string,object> row) {
      plan.Parameter.RealValue=plan.Value;
      plan.Profile.MarkChanged();
      RequireParametricSketch(document.ApplyChanges(true).ToString()=="OK","AXIAL_EDIT_REGENERATION_FAILED");
      plan.Evidence["after"]=VerifyAxialSection(document,plan);
      if(plan.Views.Length>0) {
        foreach(var view in plan.Views)view.Regenerate(true);
        RequireParametricSketch(document.ApplyChanges(true).ToString()=="OK","AXIAL_PROJECTION_REGENERATION_FAILED");
        var live=Document3D.GetProjections(document).ToDictionary(view=>view.ObjectId.ToString(),view=>view);
        RequireParametricSketch(live.Count==plan.Views.Length&&plan.Placements.All(pair=>live.ContainsKey(pair.Key)&&
          ProjectionLayoutKey(live[pair.Key])==pair.Value&&HasOwnProjectionSource(document,live[pair.Key])&&
          new ProjectionOutlineArray(live[pair.Key]).Length>0),"AXIAL_PROJECTIONS_CHANGED");
        var bindings=ProjectionBindings(document,live.Values);
        RequireParametricSketch(bindings.Count==plan.Bindings.Count&&plan.Bindings.All(pair=>
          bindings.ContainsKey(pair.Key)&&bindings[pair.Key]==pair.Value),"AXIAL_PROJECTION_BINDINGS_CHANGED");
        var dimensions=document.GetDimensions().Where(dimension=>plan.AffectedDimensions.Contains(dimension.ObjectId.ToString())).ToArray();
        RequireParametricSketch(dimensions.Length==plan.AffectedDimensions.Length&&
          dimensions.All(dimension=>PocketDepthNear(dimension.Value.Value,plan.DimensionValue)),"AXIAL_DRAWING_NOMINAL_MISMATCH");
        foreach(var sheet in live.Values.GroupBy(view=>view.Page.ObjectId))
          CheckDrawingViewPlacement(document,sheet.First().Page,sheet.ToArray(),row);
        plan.Evidence["projection_ids"]=live.Keys.ToArray();
        plan.Evidence["updated_dimensions"]=dimensions.Select(dimension=>D("id",dimension.ObjectId.ToString(),
          "value_mm",dimension.Value.Value)).ToArray();
      }
      plan.Evidence["verified"]=true;
      return plan.Rotation;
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
