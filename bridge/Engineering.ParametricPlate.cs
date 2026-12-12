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

    // Deterministic empty/isolated-document preconditions for the parametric-sketch
    // family, evaluated before BeginChanges so the dispatcher can return
    // PREFLIGHT_REJECTED (terminal failed) instead of committing a "running" row and
    // converting a clean rejection into a journal-latching outcome_unknown.
    void PrevalidateParametricSketch(string operation,Document document) {
      if(document==null)return;
      if(operation=="create_capsule_profile")
        RequireParametricSketch(!Document3D.GetOperations(document).Any()&&!Document3D.GetProfiles(document).Any()&&
          new[]{"CapsuleStraightLength","CapsuleHalfLength","CapsuleRadius","CapsuleEndReach"}.All(
            parameter=>document.FindVariable(parameter)==null),"CAPSULE_REQUIRES_EMPTY_DOCUMENT");
      else if(operation=="create_parametric_plate_profile")
        RequireOwnedParametricSketch(document);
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

    // TFlexAPI.xml: FreeNode(Document,Parameter,Parameter), SegmentOutline(Document,Node,Node),
    // ThreePointArcOutline(Document,Node,Node,Node), Area.AppendContour, OutlineContourSegment.Direction.
    // TFlexAPI3D.xml: AreaProfile.Area, AreaProfile.WorkSurface and StandardWorkplane.StandardType.Top.
    AreaProfile BuildArcLineProfile(Document document,Dictionary<string,object> args,string name) {
      var raw=args.ContainsKey("segments")?args["segments"] as System.Collections.IList:null;
      if(raw==null||raw.Count<2||raw.Count>64)throw new ArgumentException("ARC_LINE_PROFILE_REQUIRES_2_TO_64_SEGMENTS");
      var starts=new List<double[]>();var vias=new List<double[]>();
      foreach(var row in raw) {
        var segment=row as Dictionary<string,object>;
        if(segment==null||!segment.ContainsKey("start_mm")||segment.Keys.Any(k=>k!="start_mm"&&k!="via_mm"))
          throw new ArgumentException("ARC_LINE_PROFILE_INVALID_SEGMENT");
        starts.Add(ArcLinePoint(segment,"start_mm"));
        vias.Add(segment.ContainsKey("via_mm")?ArcLinePoint(segment,"via_mm"):null);
      }
      for(int i=0;i<starts.Count;i++) {
        var start=starts[i];var finish=starts[(i+1)%starts.Count];var mid=vias[i];
        double dx=finish[0]-start[0],dy=finish[1]-start[1],span=Math.Sqrt(dx*dx+dy*dy);
        if(span<=.001)throw new ArgumentException("ARC_LINE_PROFILE_DUPLICATE_VERTEX");
        if(mid!=null){
          double turn=Math.Abs(dx*(mid[1]-start[1])-dy*(mid[0]-start[0]));
          if(turn<=.001*span)throw new ArgumentException("ARC_LINE_PROFILE_COLLINEAR_ARC");
        }
      }
      if(vias.All(point=>point==null))throw new ArgumentException("ARC_LINE_PROFILE_REQUIRES_ARC");
      // Top local XY is the 180-degree rotation of world XY.
      Func<double[],FreeNode> node=point=>new FreeNode(document,-point[0],-point[1]);
      var endpoints=starts.Select(node).ToArray();
      var area=new Area(document);var contour=area.AppendContour();
      for(int i=0;i<endpoints.Length;i++){
        var finish=endpoints[(i+1)%endpoints.Length];
        Outline segment=vias[i]==null?(Outline)new SegmentOutline(document,endpoints[i],finish):
          new ThreePointArcOutline(document,endpoints[i],node(vias[i]),finish);
        AddParametricOutline(contour,segment);
      }
      return new AreaProfile(document){Name=name,Area=area,
        WorkSurface=new StandardWorkplane(document,StandardWorkplane.StandardType.Top)};
    }

    static bool ArcLineSheetValid(AreaProfile profile) {
      return profile!=null&&profile.Geometry.SheetContour!=null&&
        profile.Geometry.SheetBox!=null&&profile.Geometry.SheetBox.Valid;
    }

    static double[] ArcLinePoint(Dictionary<string,object> segment,string key) {
      var point=segment[key] as System.Collections.IList;
      if(point==null||point.Count!=2||!point.Cast<object>().All(IsJsonNumber))
        throw new ArgumentException("ARC_LINE_PROFILE_REQUIRES_NUMERIC_XY");
      var xy=point.Cast<object>().Select(value=>Convert.ToDouble(value,CultureInfo.InvariantCulture)).ToArray();
      if(xy.Any(value=>Double.IsNaN(value)||Double.IsInfinity(value)||Math.Abs(value)>100000))
        throw new ArgumentException("ARC_LINE_PROFILE_XY_OUT_OF_RANGE");
      return xy;
    }

    // Non-parametric scalloped/lobed closed profile: a dense polygon whose radius follows
    // r(theta)=rootR+amp*(0.5+0.5*cos(lobe_count*theta)). Works on any document (unlike the
    // parametric capsule/plate sketches) and always yields a valid, closed, non-self-intersecting
    // loop, so it is safe to extrude and union as a lobed flange rim (benchmark drawing R30 lobes).
    AreaProfile BuildScallopedProfile(Document document, Dictionary<string,object> args, string name) {
      int lobes = (int)Positive(args, "lobe_count");
      if (lobes < 3 || lobes > 60) throw new ArgumentException("SCALLOPED_LOBE_COUNT_RANGE");
      object modeObj;
      if (args.TryGetValue("mode", out modeObj) && (modeObj as string) == "tangent")
        return BuildTangentScallopedProfile(document, args, name, lobes);
      double root = Positive(args, "root_diameter_mm") / 2.0;
      double amp = Positive(args, "lobe_amplitude_mm");
      int seg = args.ContainsKey("segments_per_lobe") ? (int)Positive(args, "segments_per_lobe") : 16;
      if (seg < 4 || seg > 240) seg = 16;
      double cx = args.ContainsKey("center_x_mm") ? N(args, "center_x_mm", 0) : 0;
      double cy = args.ContainsKey("center_y_mm") ? N(args, "center_y_mm", 0) : 0;
      int total = lobes * seg;
      var pts = new List<TFlex.Drawing.Point>();
      for (int i = 0; i < total; i++) {
        double th = 2 * Math.PI * i / total;
        double r = root + amp * (0.5 + 0.5 * Math.Cos(lobes * th));
        pts.Add(new TFlex.Drawing.Point(cx + r * Math.Cos(th), cy + r * Math.Sin(th)));
      }
      pts.Add(pts[0]);
      var area = new TFlex.Model.Model2D.Area(document);
      var outline = new TFlex.Model.Model2D.PolylineOutline(document, new TFlex.Model.Model2D.PolylineGeometry(pts));
      outline.IsService = true;
      var contour = new TFlex.Model.Model2D.OutlineContourSegment(area.AppendContour()); contour.Outline = outline; contour.Direction = true;
      return new AreaProfile(document) { Name = name, Area = area,
        WorkSurface = new StandardWorkplane(document, StandardWorkplane.StandardType.Top) };
    }

    // True tangential-arc scalloped rim. Each lobe is a circular tip arc (tip_radius_mm, e.g. R10)
    // whose center lies on the lobe-center circle of radius C = crest_diameter_mm/2 - tip_radius_mm,
    // so the crest sits exactly on the pitch circle. Between consecutive lobes a root arc
    // (root_radius_mm, e.g. R30) sits with its center on the outward bisector at radius D chosen so the
    // tip and root circles are externally tangent (|Ti-Bi| = tip+root). Junctions are exact tangency
    // points, giving a smooth closed loop that is safe to extrude and union. The resulting root-floor
    // diameter (2*(D-root)) is returned for verification against the drawing. This is a plain outline
    // profile (like the cosine variant), NOT a parametric sketch, so it works on a non-empty document.
    AreaProfile BuildTangentScallopedProfile(Document document, Dictionary<string,object> args, string name, int lobes) {
      double tip = Positive(args, "tip_radius_mm");
      double rootArc = Positive(args, "root_radius_mm");
      double crest = Positive(args, "crest_diameter_mm") / 2.0;
      if (tip <= 0.001 || tip > 10000 || rootArc <= 0.001 || rootArc > 10000 || crest <= tip)
        throw new ArgumentException("TANGENT_SCALLOP_RADIUS_INVALID");
      double cx = args.ContainsKey("center_x_mm") ? N(args, "center_x_mm", 0) : 0;
      double cy = args.ContainsKey("center_y_mm") ? N(args, "center_y_mm", 0) : 0;
      double C = crest - tip;                       // lobe-center radius
      double psi = Math.PI / lobes;                 // half sector
      double s = C * Math.Sin(psi);
      if (tip + rootArc <= s) throw new ArgumentException("TANGENT_SCALLOP_NOT_CLOSABLE");
      double D = C * Math.Cos(psi) + Math.Sqrt((tip + rootArc) * (tip + rootArc) - s * s); // root-center radius
      double rootFloor = D - rootArc;
      if (rootFloor <= 0.001 || rootFloor >= C + tip) throw new ArgumentException("TANGENT_SCALLOP_GEOMETRY_INVALID");
      // World (x,y) -> Top local node: local XY is the 180-degree rotation of world XY (see BuildArcLineProfile).
      Func<double,double,FreeNode> node = (x, y) => new FreeNode(document, -(cx + x), -(cy + y));
      var area = new Area(document);
      var contour = area.AppendContour();
      Func<double,double,double[]> Polar = delegate(double r, double a) {
        return new double[] { r * Math.Cos(a), r * Math.Sin(a) };
      };
      // Tangency junction on the tip circle toward the root circle centred on bisector tB.
      Func<int,double,double[]> Junction = delegate(int i, double tB) {
        double tA = 2 * Math.PI * i / lobes;
        double[] T = Polar(C, tA); double[] B = Polar(D, tB);
        double vx = B[0] - T[0], vy = B[1] - T[1]; double len = Math.Sqrt(vx * vx + vy * vy);
        return new double[] { T[0] + tip * vx / len, T[1] + tip * vy / len };
      };
      Action<double[],double[],double[]> AddArc = delegate(double[] p1, double[] pm, double[] p2) {
        AddParametricOutline(contour,
          new ThreePointArcOutline(document, node(p1[0], p1[1]), node(pm[0], pm[1]), node(p2[0], p2[1])));
      };
      for (int i = 0; i < lobes; i++) {
        double tA = 2 * Math.PI * i / lobes;
        double bisR = psi * (2 * i + 1);   // outward bisector between lobe i and i+1 (right root arc)
        double bisL = psi * (2 * i - 1);   // outward bisector between lobe i-1 and i (left root arc)
        double[] left = Junction(i, bisL);
        double[] right = Junction(i, bisR);
        double[] crestPt = Polar(crest, tA);          // tip arc midpoint on the crest circle
        AddArc(left, crestPt, right);
        double[] floorPt = Polar(rootFloor, bisR);     // root arc midpoint at the floor on the bisector
        double[] nextLeft = Junction(i + 1, psi * (2 * (i + 1) - 1));
        AddArc(right, floorPt, nextLeft);
      }
      return new AreaProfile(document) { Name = name, Area = area,
        WorkSurface = new StandardWorkplane(document, StandardWorkplane.StandardType.Top) };
    }

    // Parametric-sketch guards and builders (capsule, parametric plate) require an empty,
    // isolated, owned document and use Variable-driven FreeNodes.
    AreaProfile BuildCapsuleProfile(Document document,Dictionary<string,object> args,string name) {
      double length=Positive(args,"straight_length_mm"), radius=Positive(args,"radius_mm");
      string axis=S(args,"axis");
      RequireParametricSketch((axis=="X"||axis=="Y")&&length>.001&&length<=100000&&radius>.001&&radius<=100000,
        "CAPSULE_DIMENSIONS_INVALID");
      RequireParametricSketch(!Document3D.GetOperations(document).Any()&&!Document3D.GetProfiles(document).Any()&&
        new[]{"CapsuleStraightLength","CapsuleHalfLength","CapsuleRadius","CapsuleEndReach"}.All(
          parameter=>document.FindVariable(parameter)==null),"CAPSULE_REQUIRES_EMPTY_DOCUMENT");
      new Variable(document,"CapsuleStraightLength",length);
      var half=new Variable(document,"CapsuleHalfLength","CapsuleStraightLength/2");
      var r=new Variable(document,"CapsuleRadius",radius);
      var tip=new Variable(document,"CapsuleEndReach","CapsuleHalfLength+CapsuleRadius");
      var negHalf=new Variable(document,"CapsuleNegativeHalfLength","-CapsuleHalfLength");
      var negRadius=new Variable(document,"CapsuleNegativeRadius","-CapsuleRadius");
      var negTip=new Variable(document,"CapsuleNegativeEndReach","-CapsuleEndReach");
      RequireParametricSketch(document.ApplyChanges(false).ToString()=="OK","CAPSULE_VARIABLE_REGENERATION_FAILED");
      Func<Parameter,Parameter,FreeNode> node=(u,v)=>axis=="X"?new FreeNode(document,u,v):new FreeNode(document,v,u);
      var lowerLeft=node(new Parameter(negHalf),new Parameter(negRadius));
      var lowerRight=node(new Parameter(half),new Parameter(negRadius));
      var upperRight=node(new Parameter(half),new Parameter(r));
      var upperLeft=node(new Parameter(negHalf),new Parameter(r));
      var right=node(new Parameter(tip),0);
      var left=node(new Parameter(negTip),0);
      var area=new Area(document);
      var contour=area.AppendContour();
      AddParametricOutline(contour,new SegmentOutline(document,lowerLeft,lowerRight));
      AddParametricOutline(contour,new ThreePointArcOutline(document,lowerRight,right,upperRight));
      AddParametricOutline(contour,new SegmentOutline(document,upperRight,upperLeft));
      AddParametricOutline(contour,new ThreePointArcOutline(document,upperLeft,left,lowerLeft));
      return new AreaProfile(document){Name=name,Area=area,
        WorkSurface=new StandardWorkplane(document,StandardWorkplane.StandardType.Top)};
    }

    sealed class CapsuleStockEdit {
      public AreaProfile Profile;
      public ThickenExtrusion Extrusion;
      public Operation Result;
      public Cylinder[] Cutters;
      public StockBore[] Bores;
      public Variable Radius,Length,Thickness;
      public int Axis;
      public string Parameter;
      public double Value;
      public Projection[] Views;
      public Dictionary<string,string> Layout,Bindings;
      public Dictionary<string,object> Evidence;
    }

    CapsuleStockEdit ReadCapsuleBindings(Document document,ThickenExtrusion extrusion) {
      var profiles=Document3D.GetProfiles(document).OfType<AreaProfile>().ToArray();
      var profile=profiles.Length==1&&Document3D.GetProfiles(document).Count()==1?profiles[0]:null;
      RequireParametricSketch(profile!=null&&extrusion!=null&&extrusion.DependsOn(profile),"CAPSULE_PROFILE_DEPENDENCY_MISSING");
      var area=profile.Area;
      RequireParametricSketch(area!=null&&area.ContourCount==1&&area.GetContour(0).SegmentCount==4,
        "CAPSULE_OUTLINE_UNCONFIRMED");
      var outlines=Enumerable.Range(0,4).Select(i=>area.GetContour(0).GetSegment(i) as OutlineContourSegment)
        .Select(segment=>segment==null?null:segment.Outline).ToArray();
      var lines=outlines.OfType<SegmentOutline>().ToArray();
      var arcs=outlines.OfType<ThreePointArcOutline>().ToArray();
      RequireParametricSketch(lines.Length==2&&arcs.Length==2,"CAPSULE_OUTLINE_UNCONFIRMED");
      var radius=document.FindVariable("CapsuleRadius");
      var length=document.FindVariable("CapsuleStraightLength");
      RequireParametricSketch(radius!=null&&radius.IsConstant&&length!=null&&length.IsConstant,
        "CAPSULE_VARIABLES_MISSING");
      var endpoints=lines.SelectMany(line=>new[]{line.StartNode,line.EndNode}).OfType<FreeNode>().ToArray();
      RequireParametricSketch(endpoints.Length==4,"CAPSULE_NODE_BINDINGS_MISSING");
      var radiusAxes=endpoints.Select(node=>node.Y.Variable!=null&&node.Y.Variable.ObjectId.Equals(radius.ObjectId)?0:
        node.X.Variable!=null&&node.X.Variable.ObjectId.Equals(radius.ObjectId)?1:-1).Where(axis=>axis>=0).ToArray();
      RequireParametricSketch(radiusAxes.Length==2&&radiusAxes[0]==radiusAxes[1],"CAPSULE_NODE_BINDINGS_MISSING");
      var thickness=extrusion.ForwardLength.Variable;
      RequireParametricSketch(thickness==null||thickness.Name=="CapsuleThickness"&&thickness.IsConstant,
        "CAPSULE_THICKNESS_FORMULA_UNCONFIRMED");
      return new CapsuleStockEdit{Profile=profile,Extrusion=extrusion,Axis=radiusAxes[0],Radius=radius,Length=length,Thickness=thickness};
    }

    static void RequireCapsuleClearance(StockBore[] bores,int axis,double length,double radius) {
      RequireParametricSketch(bores.All(bore=>{
        double longitudinal=axis==0?bore.X:bore.Y, transverse=axis==0?bore.Y:bore.X;
        double endDistance=Math.Max(0,Math.Abs(longitudinal)-length/2);
        return Math.Sqrt(endDistance*endDistance+transverse*transverse)+bore.Diameter/2<radius-.001;
      }),"CAPSULE_RESIZE_WOULD_INTERSECT_BORE");
    }

    Cylinder CreateCapsuleBoreCylinder(Document document,ThickenExtrusion extrusion,Dictionary<string,object> args,string name) {
      var shape=ReadCapsuleBindings(document,extrusion);
      var opening=S(args,"stock_opening");
      var center=Vec(args,"center_mm");
      double diameter=Positive(args,"diameter_mm"),height=Positive(args,"height_mm");
      double low=center[2]-height/2,high=center[2]+height/2,thickness=extrusion.ForwardLength.Value;
      bool through=opening=="through";
      RequireParametricSketch(shape.Thickness!=null&&(through||opening=="top")&&
        PocketDepthNear(high,thickness+1)&&(through?PocketDepthNear(low,-1):low>.001&&low<thickness-.001),
        "CAPSULE_BORE_BINDING_NEEDS_THICKNESS_DATUM");
      RequireCapsuleClearance(new[]{new StockBore{X=center[0],Y=center[1],Diameter=diameter}},shape.Axis,
        shape.Length.RealValue,shape.Radius.RealValue);
      string suffix=Guid.NewGuid().ToString("N").Substring(0,12);
      string offset=(center[2]-thickness).ToString("R",CultureInfo.InvariantCulture);
      var level=new Variable(document,"CapsuleBoreCenter_"+suffix,through?"CapsuleThickness/2":"CapsuleThickness+("+offset+")");
      Variable halfHeight=through?new Variable(document,"CapsuleBoreHalfHeight_"+suffix,"CapsuleThickness/2+1"):null;
      RequireParametricSketch(document.ApplyChanges(false).ToString()=="OK"&&PocketDepthNear(level.RealValue,center[2])&&
        (halfHeight==null||PocketDepthNear(halfHeight.RealValue,height/2)),"CAPSULE_BORE_FORMULAS_UNCONFIRMED");
      var cutter=new Cylinder(document){Name=name,Diameter=diameter,Symmetry=true,
        Height=halfHeight==null?new Parameter(height/2):new Parameter(halfHeight)};
      var transform=cutter.Transformations.AddBaseTransfGroup();
      transform.Name="CapsuleBore_"+opening;
      transform.AddMoveTransf(TransformationCoordinate.X,new Parameter(center[0]));
      transform.AddMoveTransf(TransformationCoordinate.Y,new Parameter(center[1]));
      transform.AddMoveTransf(TransformationCoordinate.Z,new Parameter(level));
      return cutter;
    }

    CapsuleStockEdit PrepareCapsuleStockEdit(Document document,Dictionary<string,object> args,Dictionary<string,object> row) {
      var result=Resolve(Obj(args,"target_ref")) as Operation;
      var operations=Document3D.GetOperations(document).Where(operation=>operation!=null).ToArray();
      RequireParametricSketch(result!=null&&result.TopLevel&&operations.Count(operation=>operation.TopLevel)==1,
        "CAPSULE_SINGLE_RESULT_REQUIRED");
      Cylinder[] cutters;
      var extrusion=StockFromBoreChain(result,operations,out cutters) as ThickenExtrusion;
      var plan=ReadCapsuleBindings(document,extrusion);
      plan.Result=result;plan.Cutters=cutters;
      double depth=extrusion.ForwardLength.Value;
      plan.Bores=ReadStockBores(result,cutters.Length,Box(result),plan.Axis);
      double expected=Positive(args,"expected_mm"), value=Positive(args,"value_mm");
      string parameter=S(args,"parameter");
      RequireParametricSketch((parameter=="radius"||parameter=="straight_length"||parameter=="thickness")&&
        value>.001&&value<=100000,"CAPSULE_EDIT_VALUE_INVALID");
      double before=parameter=="radius"?plan.Radius.RealValue:parameter=="straight_length"?plan.Length.RealValue:depth;
      RequireParametricSketch(PocketDepthNear(before,expected),"CAPSULE_EDIT_NOMINAL_CHANGED");
      if(parameter=="thickness"&&cutters.Length!=0) {
        RequireParametricSketch(plan.Thickness!=null,"CAPSULE_BORE_THICKNESS_BINDINGS_MISSING");
        RequireParametricSketch(plan.Bores.All(bore=>bore.Below||value>bore.High-bore.Low+.001),
          "CAPSULE_THICKNESS_WOULD_OPEN_BLIND_BORE");
      }
      RequireCapsuleClearance(plan.Bores,plan.Axis,parameter=="straight_length"?value:plan.Length.RealValue,
        parameter=="radius"?value:plan.Radius.RealValue);
      var views=Document3D.GetProjections(document).Where(view=>view!=null).ToArray();
      RequireParametricSketch(views.All(view=>view.Page!=null&&view.Page.PageType==PageType.Normal&&
        HasOwnProjectionSource(document,view)&&new ProjectionOutlineArray(view).Length>0),"CAPSULE_OWN_PROJECTIONS_REQUIRED");
      plan.Parameter=parameter;plan.Value=value;plan.Views=views;
      plan.Layout=views.ToDictionary(view=>view.ObjectId.ToString(),ProjectionLayoutKey);
      plan.Bindings=ProjectionBindings(document,views);
      plan.Evidence=D("verified",false,"parameter",parameter,"before_mm",before,"after_mm",value);
      plan.Evidence["before"]=VerifyCapsuleStockEdit(document,plan);
      if(parameter=="thickness")
        foreach(var bore in plan.Bores) {
          if(!bore.Below)bore.Low+=value-depth;
          bore.High+=value-depth;
        }
      row["capsule_stock_edit"]=plan.Evidence;
      return plan;
    }

    Dictionary<string,object> VerifyCapsuleStockEdit(Document document,CapsuleStockEdit plan) {
      double radius=plan.Radius.RealValue,length=plan.Length.RealValue,depth=plan.Extrusion.ForwardLength.Value;
      var half=plan.Axis==0?new[]{length/2+radius,radius}:new[]{radius,length/2+radius};
      var size=new[]{2*half[0],2*half[1],depth};
      var low=new[]{-half[0],-half[1],0.0};
      var high=new[]{half[0],half[1],depth};
      var walls=ReadStockBores(plan.Result,plan.Bores.Length,low.Concat(high).ToArray(),plan.Axis);
      RequireParametricSketch(walls.Zip(plan.Bores,(a,b)=>PocketDepthNear(a.X,b.X)&&PocketDepthNear(a.Y,b.Y)&&
        PocketDepthNear(a.Diameter,b.Diameter)&&PocketDepthNear(a.Low,b.Low)&&PocketDepthNear(a.High,b.High)&&
        a.Above==b.Above&&a.Below==b.Below).All(same=>same),"CAPSULE_BORE_GEOMETRY_CHANGED");
      var removed=plan.Bores.Sum(bore=>Math.PI*bore.Diameter*bore.Diameter/4*(bore.High-bore.Low));
      double volume=(2*radius*length+Math.PI*radius*radius)*depth-removed;
      var actual=MeasureSelected(document,plan.Result,Ref(plan.Result,"operation"),"capsule_result");
      RequireParametricSketch(Object.Equals(actual["valid"],true)&&N(actual,"body_count")==1&&
        PocketDepthSame(actual["min_mm"] as double[],low)&&PocketDepthSame(actual["max_mm"] as double[],high)&&
        Math.Abs(N(actual,"volume_mm3")-volume)<=Math.Max(.001,volume*1e-6),"CAPSULE_EDIT_GEOMETRY_MISMATCH");
      var live=Document3D.GetProjections(document).ToDictionary(view=>view.ObjectId.ToString(),view=>view);
      RequireParametricSketch(live.Count==plan.Views.Length&&plan.Layout.All(pair=>live.ContainsKey(pair.Key)&&
        ProjectionLayoutKey(live[pair.Key])==pair.Value&&HasOwnProjectionSource(document,live[pair.Key])&&
        new ProjectionOutlineArray(live[pair.Key]).Length>0),"CAPSULE_PROJECTIONS_CHANGED");
      var bindings=ProjectionBindings(document,live.Values);
      RequireParametricSketch(bindings.Count==plan.Bindings.Count&&plan.Bindings.All(pair=>
        bindings.ContainsKey(pair.Key)&&bindings[pair.Key]==pair.Value),"CAPSULE_PROJECTION_BINDINGS_CHANGED");
      var dimensions=document.GetDimensions().Where(dimension=>bindings.ContainsKey(dimension.ObjectId.ToString()))
        .OrderBy(dimension=>dimension.Value.Value).ToArray();
      if (live.Count>0)
        RequireParametricSketch(size.All(expected=>dimensions.Any(dimension=>dimension is LinearDimension&&
          PocketDepthNear(expected,dimension.Value.Value)))&&plan.Bores.All(bore=>
          dimensions.Any(dimension=>dimension is CircularDimension&&PocketDepthNear(dimension.Value.Value,bore.Diameter))&&
          (bore.Below||dimensions.Any(dimension=>dimension is LinearDimension&&PocketDepthNear(dimension.Value.Value,bore.High-bore.Low)))),
          "CAPSULE_DRAWING_NOMINAL_MISMATCH");
      return D("profile_id",plan.Profile.ObjectId.ToString(),"extrusion_id",plan.Extrusion.ObjectId.ToString(),
        "size_mm",size,"volume_mm3",volume,"verified_bore_count",walls.Length,"projection_ids",live.Keys.ToArray(),
        "dimensions",dimensions.Select(dimension=>D("id",dimension.ObjectId.ToString(),"value_mm",dimension.Value.Value)).ToArray());
    }

    ModelObject ApplyCapsuleStockEdit(Document document,CapsuleStockEdit plan,Dictionary<string,object> row) {
      if(plan.Parameter=="thickness") {
        // The native transformation getter requires the undo transaction to be open.
        RequireParametricSketch(plan.Cutters.All(cutter=>cutter.Symmetry&&cutter.Transformations.GetBaseTransfCount()==1&&
          new[]{"CapsuleBore_through","CapsuleBore_top"}.Contains(cutter.Transformations.GetBaseTransfGroupAt(0).Name)),
          "CAPSULE_BORE_THICKNESS_BINDINGS_MISSING");
        if(plan.Thickness==null)plan.Extrusion.ForwardLength=plan.Value;
        else plan.Thickness.RealValue=plan.Value;
        plan.Extrusion.MarkChanged();
        foreach(var cutter in plan.Cutters)cutter.MarkChanged();
      } else {
        (plan.Parameter=="radius"?plan.Radius:plan.Length).RealValue=plan.Value;
        plan.Profile.MarkChanged();
      }
      RequireParametricSketch(document.ApplyChanges(true).ToString()=="OK","CAPSULE_EDIT_REGENERATION_FAILED");
      foreach(var view in plan.Views)view.Regenerate(true);
      if(plan.Views.Length>0)
        RequireParametricSketch(document.ApplyChanges(true).ToString()=="OK","CAPSULE_DRAWING_REGENERATION_FAILED");
      plan.Evidence["after"]=VerifyCapsuleStockEdit(document,plan);
      foreach(var sheet in plan.Views.GroupBy(view=>view.Page.ObjectId))
        CheckDrawingViewPlacement(document,sheet.First().Page,sheet.ToArray(),row);
      return plan.Result;
    }

    AreaProfile BuildNamedOrthogonalProfile(Document document,string name,List<TFlex.Drawing.Point> points,bool diagonal) {
      RequireParametricSketch(!Document3D.GetOperations(document).Any()&&!Document3D.GetProfiles(document).Any(),
        "ORTHOGONAL_PROFILE_REQUIRES_EMPTY_DOCUMENT");
      RequireParametricSketch(points.Count>=6&&points.Count<=32&&
        points.All(point=>point.X<=0&&point.X>=-100000&&point.Y<=0&&point.Y>=-100000)&&
        points.Min(point=>Math.Abs(point.X))==0&&points.Min(point=>Math.Abs(point.Y))==0,
        "ORTHOGONAL_PROFILE_REQUIRES_COORDINATES_FROM_ORIGIN");
      int count=points.Count;
      for(int i=0;i<count;i++) {
        var a=points[i];var b=points[(i+1)%count];
        RequireParametricSketch(a.X!=b.X||a.Y!=b.Y,"PLANAR_PROFILE_ZERO_EDGE");
        RequireParametricSketch(diagonal||((a.X==b.X)!=(a.Y==b.Y)),"ORTHOGONAL_PROFILE_REQUIRES_RIGHT_ANGLES");
      }
      RequireParametricSketch(SimpleLinearLoop(points),"PLANAR_PROFILE_SELF_INTERSECTION");
      Func<IEnumerable<double>,string,Dictionary<double,Variable>> bind=(coordinates,axis)=>
        coordinates.Distinct().OrderByDescending(value=>value).Select((value,index)=>new {value,index}).ToDictionary(
          item=>item.value,item=>{
            string source="Contour"+axis+(item.index+1), local="Local"+source;
            RequireParametricSketch(document.FindVariable(source)==null&&document.FindVariable(local)==null,
              "ORTHOGONAL_VARIABLE_ALREADY_IN_USE");
            new Variable(document,source,-item.value);
            return new Variable(document,local,"-"+source);
          });
      var u=bind(points.Select(point=>point.X),"X");
      var v=bind(points.Select(point=>point.Y),"Y");
      RequireParametricSketch(document.ApplyChanges(false).ToString()=="OK","ORTHOGONAL_VARIABLE_REGENERATION_FAILED");
      var nodes=points.Select(point=>new FreeNode(document,new Parameter(u[point.X]),new Parameter(v[point.Y]))).ToArray();
      var area=new Area(document);
      var contour=area.AppendContour();
      for(int i=0;i<count;i++)AddParametricOutline(contour,new SegmentOutline(document,nodes[i],nodes[(i+1)%count]));
      return new AreaProfile(document){Name=name,Area=area,
        WorkSurface=new StandardWorkplane(document,StandardWorkplane.StandardType.Top)};
    }

    sealed class OrthogonalProfileEdit {
      public AreaProfile Profile;
      public ThickenExtrusion Extrusion;
      public Operation Result;
      public Cylinder[] Cutters;
      public StockBore[] Bores;
      public Variable Thickness;
      public Variable[][] VertexCoordinates;
      public Dictionary<Variable,double> Changes;
      public double Depth;
      public Projection[] Views;
      public Dictionary<string,string> Layout,Bindings;
      public Dictionary<string,object> Evidence;
      public double? RequiredDrawingNominal;
    }

    static double[][] OrthogonalPoints(OrthogonalProfileEdit plan) {
      return plan.VertexCoordinates.Select(pair=>pair.Select(variable=>variable.RealValue).ToArray()).ToArray();
    }

    static Variable[][] ReadOrthogonalCoordinates(Document document,ThickenExtrusion extrusion,out AreaProfile profile,bool standAlone=true) {
      var profiles=Document3D.GetProfiles(document).Where(item=>item!=null).ToArray();
      profile=profiles.Length==1?profiles[0] as AreaProfile:null;
      RequireParametricSketch(extrusion!=null&&(!standAlone||extrusion.TopLevel&&Document3D.GetOperations(document).Count()==1)&&
        profile!=null&&extrusion.DependsOn(profile),"ORTHOGONAL_EXTRUSION_REQUIRED");
      var area=profile.Area;
      RequireParametricSketch(area!=null&&area.ContourCount==1,"ORTHOGONAL_CONTOUR_REQUIRED");
      var contour=area.GetContour(0);
      RequireParametricSketch(contour.SegmentCount>=6&&contour.SegmentCount<=32,"ORTHOGONAL_CONTOUR_REQUIRED");
      var segments=Enumerable.Range(0,contour.SegmentCount).Select(index=>contour.GetSegment(index) as OutlineContourSegment)
        .Select(segment=>segment==null?null:segment.Outline as SegmentOutline).ToArray();
      RequireParametricSketch(segments.All(segment=>segment!=null),"ORTHOGONAL_SEGMENTS_REQUIRED");
      var vertices=segments.Select(segment=>segment.StartNode as FreeNode).ToArray();
      RequireParametricSketch(vertices.All(vertex=>vertex!=null)&&segments.Select((edge,index)=>
        edge.EndNode!=null&&edge.EndNode.ObjectId.Equals(vertices[(index+1)%vertices.Length].ObjectId)).All(matches=>matches),
        "ORTHOGONAL_CONTOUR_OPEN");
      return vertices.Select(vertex=>new[]{vertex.X.Variable,vertex.Y.Variable}).Select(pair=>
        pair.Select((local,axis)=>{
          string prefix="LocalContour"+"XY"[axis];
          RequireParametricSketch(local!=null&&local.Name.StartsWith(prefix,StringComparison.Ordinal),
            "ORTHOGONAL_COORDINATE_BINDING_MISSING");
          var variable=document.FindVariable(local.Name.Substring(5));
          RequireParametricSketch(variable!=null&&variable.IsConstant&&NormalizedStockExpression(local)=="-"+variable.Name,
            "ORTHOGONAL_COORDINATE_BINDING_MISSING");
          return variable;
        }).ToArray()).ToArray();
    }

    double[] CheckOrthogonalBoreCenter(Document document,Dictionary<string,object> args,out ThickenExtrusion extrusion) {
      var coordinateList=args["center_xy_mm"] as System.Collections.IEnumerable;
      var center=coordinateList==null?new double[0]:coordinateList.Cast<object>().Select(Convert.ToDouble).ToArray();
      RequireParametricSketch(center.Length==2&&center.All(value=>!Double.IsNaN(value)&&!Double.IsInfinity(value))&&
        S(args,"axis","Z")=="Z"&&S(args,"mode")=="through"&&!args.ContainsKey("entry_face_ref"),
        "ORTHOGONAL_BORE_REQUIRES_XY_AND_THROUGH_Z");
      var result=Resolve(Obj(args,"target_ref")) as Operation;
      Cylinder[] cutters;
      Variable thickness;
      extrusion=ReadOrthogonalStock(document,result,out cutters,out thickness);
      RequireParametricSketch(cutters.Length<16,"ORTHOGONAL_BORE_COUNT_LIMIT");
      AreaProfile profile;
      var points=ReadOrthogonalCoordinates(document,extrusion,out profile,cutters.Length==0)
        .Select(pair=>pair.Select(variable=>variable.RealValue).ToArray()).ToArray();
      RequireParametricSketch(IsOrthogonalLoop(points),"DIAGONAL_PROFILE_BORE_NOT_SUPPORTED");
      double diameter=Positive(args,"diameter_mm");
      RequireOrthogonalBoreClearance(points,center,diameter);
      if(cutters.Length>0) {
        var existing=ReadOrthogonalThroughBores(result,extrusion.ForwardLength.Value,cutters.Length);
        RequireParametricSketch(existing.All(bore=>Math.Sqrt(Math.Pow(center[0]-bore.X,2)+Math.Pow(center[1]-bore.Y,2))>
          (bore.Diameter+diameter)/2+.001),"ORTHOGONAL_BORE_INTERSECTS_EXISTING_BORE");
      }
      return center;
    }

    static void RequireOrthogonalBoreClearance(double[][] points,double[] center,double diameter) {
      int crossings=0;
      double clearance=diameter/2+.001;
      for(int i=0;i<points.Length;i++) {
        var a=points[i];var b=points[(i+1)%points.Length];
        if(a[0]==b[0]&&a[0]>center[0]&&(a[1]>center[1])!=(b[1]>center[1]))crossings++;
        double dx=Math.Max(0,Math.Max(Math.Min(a[0],b[0])-center[0],center[0]-Math.Max(a[0],b[0])));
        double dy=Math.Max(0,Math.Max(Math.Min(a[1],b[1])-center[1],center[1]-Math.Max(a[1],b[1])));
        RequireParametricSketch(dx*dx+dy*dy>clearance*clearance,"ORTHOGONAL_BORE_INTERSECTS_PROFILE");
      }
      RequireParametricSketch(crossings%2==1,"ORTHOGONAL_BORE_OUTSIDE_PROFILE");
    }

    const string OrthogonalThickness="OrthogonalThickness";
    const string OrthogonalBoreCenter="OrthogonalBoreCenterZ";
    const string OrthogonalBoreHalfHeight="OrthogonalBoreHalfHeight";

    Cylinder CreateOrthogonalCutter(Document document,ThickenExtrusion extrusion,double diameter,
      double[] center,string name) {
      double depth=extrusion.ForwardLength.Value;
      RequireParametricSketch(PocketDepthNear(center[2],depth/2),"ORTHOGONAL_BORE_DATUM_CONFLICT");
      var level=document.FindVariable(OrthogonalBoreCenter);
      var half=document.FindVariable(OrthogonalBoreHalfHeight);
      if(extrusion.ForwardLength.Variable==null) {
        RequireParametricSketch(level==null&&half==null&&document.FindVariable(OrthogonalThickness)==null,
          "ORTHOGONAL_BORE_DATUM_CONFLICT");
        var thickness=new Variable(document,OrthogonalThickness,depth);
        level=new Variable(document,OrthogonalBoreCenter,OrthogonalThickness+"/2");
        half=new Variable(document,OrthogonalBoreHalfHeight,OrthogonalThickness+"/2+1");
        extrusion.ForwardLength=new Parameter(thickness);
      }
      RequireParametricSketch(level!=null&&half!=null,"ORTHOGONAL_BORE_DATUM_UNCONFIRMED");
      RequireParametricSketch(document.ApplyChanges(false).ToString()=="OK"&&
        PocketDepthNear(level.RealValue,center[2])&&PocketDepthNear(half.RealValue,depth/2+1),
        "ORTHOGONAL_BORE_DATUM_UNCONFIRMED");
      var tool=new Cylinder(document){Name=name,Diameter=diameter,Symmetry=true,Height=new Parameter(half)};
      var move=tool.Transformations.AddBaseTransfGroup();
      move.AddMoveTransf(TransformationCoordinate.X,new Parameter(center[0]));
      move.AddMoveTransf(TransformationCoordinate.Y,new Parameter(center[1]));
      move.AddMoveTransf(TransformationCoordinate.Z,new Parameter(level));
      return tool;
    }

    static bool ReadOrthogonalBoreDatum(Document document,ThickenExtrusion extrusion,Cylinder cutter,out Variable thickness) {
      thickness=extrusion==null?null:extrusion.ForwardLength.Variable;
      var level=document.FindVariable(OrthogonalBoreCenter);
      var half=cutter.Height.Variable;
      return thickness!=null&&thickness.Name==OrthogonalThickness&&thickness.IsConstant&&
        level!=null&&NormalizedStockExpression(level)==OrthogonalThickness+"/2"&&
        half!=null&&half.Name==OrthogonalBoreHalfHeight&&NormalizedStockExpression(half)==OrthogonalThickness+"/2+1"&&
        cutter.Symmetry&&cutter.DependsOn(level);
    }

    static ThickenExtrusion ReadOrthogonalStock(Document document,Operation result,out Cylinder[] cutters,out Variable thickness) {
      RequireParametricSketch(result!=null&&result.TopLevel,"ORTHOGONAL_EXTRUSION_REQUIRED");
      var operations=Document3D.GetOperations(document).Where(item=>item!=null).ToArray();
      var extrusion=StockFromBoreChain(result,operations,out cutters) as ThickenExtrusion;
      RequireParametricSketch(extrusion!=null,"ORTHOGONAL_EXTRUSION_REQUIRED");
      thickness=null;
      foreach(var cutter in cutters)
        RequireParametricSketch(ReadOrthogonalBoreDatum(document,extrusion,cutter,out thickness),"ORTHOGONAL_BORE_DATUM_UNCONFIRMED");
      return extrusion;
    }

    StockBore[] ReadOrthogonalThroughBores(Operation result,double depth,int count) {
      var faces=((IEnumerable<object>)Faces(Ref(result,"operation"),true)["faces"]).Cast<Dictionary<string,object>>()
        .Where(face=>S(face,"surface_type")=="CylinderSurface").ToArray();
      RequireParametricSketch(faces.Length==count,"ORTHOGONAL_BORE_COUNT_MISMATCH");
      return faces.Select(face=>{
        RequireParametricSketch(S(face,"bore_axial_axis")=="Z"&&
          PocketDepthSame(face["bore_axial_span_mm"] as double[],new[]{0.0,depth})&&
          Object.Equals(face["bore_axis_void_below"],true)&&Object.Equals(face["bore_axis_void_above"],true),
          "ORTHOGONAL_THROUGH_BORE_UNCONFIRMED");
        var center=(double[])face["cylinder_axis_origin_mm"];
        return new StockBore{X=center[0],Y=center[1],Diameter=N(face,"cylinder_diameter_mm")};
      }).OrderBy(bore=>bore.X).ThenBy(bore=>bore.Y).ToArray();
    }

    sealed class OrthogonalBoreSheet {
      public SimpleDrawingProjection[] Views;
      public Dictionary<string,string> Layout,Bindings;
      public double Radius;
      public Dictionary<string,int> EndCircleCounts;
    }

    static int OrthogonalCircleCount(Projection view,double radius) {
      return new ProjectionOutlineArray(view).Cast<ProjectionOutline>().Count(outline=>
        outline.Geometry is TFlex.Model.Model2D.CircleGeometry&&
        PocketDepthNear(((TFlex.Model.Model2D.CircleGeometry)outline.Geometry).Radius,radius*view.Scale.Value));
    }

    OrthogonalBoreSheet ReadOrthogonalBoreSheet(Document document,Dictionary<string,object> args) {
      var target=(Operation)Resolve(Obj(args,"target_ref"));
      var views=Document3D.GetProjections(document).OfType<SimpleDrawingProjection>()
        .Where(view=>HasOwnProjectionSource(document,view)&&view.DependsOn(target)).ToArray();
      if(views.Length==0)return null;
      RequireParametricSketch(views.All(view=>view.Page!=null&&view.Page.PageType==PageType.Normal&&
        new ProjectionOutlineArray(view).Length>0),"ORTHOGONAL_BORE_DRAWING_SOURCE_UNCONFIRMED");
      double radius=Positive(args,"diameter_mm")/2;
      return new OrthogonalBoreSheet{Views=views,Layout=views.ToDictionary(view=>view.ObjectId.ToString(),ProjectionLayoutKey),
        Bindings=ProjectionBindings(document,views),Radius=radius,
        EndCircleCounts=views.Where(view=>!(view is ProjectionWithSection)&&view.Name=="base-view")
          .ToDictionary(view=>view.ObjectId.ToString(),view=>OrthogonalCircleCount(view,radius))};
    }

    void RefreshOrthogonalBoreSheet(Document document,OrthogonalBoreSheet sheet,Operation cut,Dictionary<string,object> row) {
      // TFlexAPI3D.xml: SimpleDrawingProjection.RemoveAllOperations, AddBody and Projection.Regenerate.
      RequireParametricSketch(cut!=null&&document.ApplyChanges(true).ToString()=="OK",
        "ORTHOGONAL_BORE_DRAWING_BODY_UNCONFIRMED");
      foreach(var view in sheet.Views) {
        view.RemoveAllOperations();
        view.AddBody(cut);
        view.Regenerate(true);
      }
      RequireParametricSketch(document.ApplyChanges(true).ToString()=="OK","ORTHOGONAL_BORE_DRAWING_REGENERATION_FAILED");
      var live=Document3D.GetProjections(document).Where(view=>sheet.Layout.ContainsKey(view.ObjectId.ToString())).ToArray();
      RequireParametricSketch(live.Length==sheet.Views.Length&&live.All(view=>HasOwnProjectionSource(document,view)&&
        view.DependsOn(cut)&&ProjectionLayoutKey(view)==sheet.Layout[view.ObjectId.ToString()]),
        "ORTHOGONAL_BORE_DRAWING_VIEWS_CHANGED");
      var bindings=ProjectionBindings(document,live);
      RequireParametricSketch(bindings.Count==sheet.Bindings.Count&&sheet.Bindings.All(pair=>
        bindings.ContainsKey(pair.Key)&&bindings[pair.Key]==pair.Value),"ORTHOGONAL_BORE_DRAWING_BINDINGS_CHANGED");
      RequireParametricSketch(live.Where(view=>sheet.EndCircleCounts.ContainsKey(view.ObjectId.ToString())).All(view=>
        OrthogonalCircleCount(view,sheet.Radius)==sheet.EndCircleCounts[view.ObjectId.ToString()]+1),
        "ORTHOGONAL_BORE_DRAWING_CONTOUR_UNCONFIRMED");
      row["orthogonal_bore_drawing_refresh"]=D("verified",true,"projection_ids",sheet.Layout.Keys.ToArray());
    }

    static void AddNamedOrthogonalParameters(Operation result,Dictionary<string,object> info) {
      var document=result.Document;
      if(!result.TopLevel||document.FindVariable("ContourX1")==null)return;
      try {
        Cylinder[] cutters;
        Variable thickness;
        var extrusion=ReadOrthogonalStock(document,result,out cutters,out thickness);
        AreaProfile profile;
        var coordinates=ReadOrthogonalCoordinates(document,extrusion,out profile,cutters.Length==0);
        info["orthogonal_parameters"]=coordinates.SelectMany(pair=>pair).GroupBy(variable=>variable.Name)
          .ToDictionary(group=>group.Key,group=>group.First().RealValue);
      } catch(InvalidOperationException) {
        // Ordinary extrusions have no named orthogonal parameter contract.
      }
    }

    OrthogonalProfileEdit PrepareOrthogonalProfileEdit(Document document,Dictionary<string,object> args,Dictionary<string,object> row) {
      var result=Resolve(Obj(args,"target_ref")) as Operation;
      Cylinder[] cutters;
      Variable thickness;
      var extrusion=ReadOrthogonalStock(document,result,out cutters,out thickness);
      AreaProfile profile;
      var bindings=ReadOrthogonalCoordinates(document,extrusion,out profile,cutters.Length==0);
      var views=Document3D.GetProjections(document).Where(view=>view!=null).ToArray();
      RequireParametricSketch(views.All(view=>view.Page!=null&&view.Page.PageType==PageType.Normal&&
        HasOwnProjectionSource(document,view)&&new ProjectionOutlineArray(view).Length>0),"ORTHOGONAL_OWN_PROJECTIONS_REQUIRED");
      double oldDepth=extrusion.ForwardLength.Value;
      double value=Positive(args,"value_mm");
      string role=S(args,"parameter");
      RequireParametricSketch(value>=.002&&value<=100000,"ORTHOGONAL_EDIT_VALUE_OUT_OF_RANGE");
      var plan=new OrthogonalProfileEdit{Profile=profile,Extrusion=extrusion,Result=result,Thickness=thickness,
        Cutters=cutters,Bores=cutters.Length==0?new StockBore[0]:ReadOrthogonalThroughBores(result,oldDepth,cutters.Length),
        VertexCoordinates=bindings,
        Changes=new Dictionary<Variable,double>(),Views=views,Depth=oldDepth,
        Layout=views.ToDictionary(view=>view.ObjectId.ToString(),ProjectionLayoutKey),Bindings=ProjectionBindings(document,views),
        Evidence=D("verified",false,"parameter",role,"after_mm",value)};
      double previous=ConfigureOrthogonalEdit(plan,role,value);
      RequireParametricSketch(!PocketDepthNear(previous,value),"ORTHOGONAL_VALUE_UNCHANGED");
      plan.Evidence["before_mm"]=previous;
      plan.Evidence["before"]=VerifyOrthogonalEdit(document,plan,false);
      var dimensions=document.GetDimensions().Where(dimension=>dimension is LinearDimension&&
        plan.Bindings.ContainsKey(dimension.ObjectId.ToString())).ToArray();
      if(views.Length>0&&(role=="extent_x"||role=="extent_y"||role=="thickness"||
          dimensions.Any(dimension=>PocketDepthNear(dimension.Value.Value,previous))))
        plan.RequiredDrawingNominal=value;
      row["orthogonal_profile_edit"]=plan.Evidence;
      return plan;
    }

    static bool IsOrthogonalLoop(double[][] points) {
      return points.Select((a,index)=>{
        var b=points[(index+1)%points.Length];
        return (a[0]==b[0])!=(a[1]==b[1]);
      }).All(rightAngle=>rightAngle);
    }

    static double ConfigureOrthogonalEdit(OrthogonalProfileEdit plan,string role,double value) {
      var stations=Enumerable.Range(0,2).Select(axis=>plan.VertexCoordinates.Select(pair=>pair[axis])
        .GroupBy(variable=>variable.ObjectId).Select(group=>group.First()).OrderBy(variable=>variable.RealValue).ToArray()).ToArray();
      double previous;
      if(role=="thickness") {
        RequireParametricSketch(plan.Thickness!=null||plan.Extrusion.ForwardLength.Variable==null,
          "ORTHOGONAL_THICKNESS_FORMULA_PRESENT");
        previous=plan.Depth;plan.Depth=value;
        return previous;
      }
      RequireParametricSketch(IsOrthogonalLoop(OrthogonalPoints(plan)),"DIAGONAL_PROFILE_ONLY_THICKNESS_EDIT");
      if(role=="extent_x"||role=="extent_y"||role=="ledge_x"||role=="ledge_y") {
        int axis=role.EndsWith("_x",StringComparison.Ordinal)?0:1;
        bool ledge=role.StartsWith("ledge_",StringComparison.Ordinal);
        RequireParametricSketch(!ledge||stations[axis].Length==3,"ORTHOGONAL_LEDGE_AMBIGUOUS");
        var variable=ledge?stations[axis][1]:stations[axis].Last();
        previous=variable.RealValue;
        plan.Changes.Add(variable,value);
      } else {
        RequireParametricSketch((role=="notch_width"||role=="notch_depth")&&plan.VertexCoordinates.Length==8,
          "ORTHOGONAL_SINGLE_NOTCH_REQUIRED");
        var points=OrthogonalPoints(plan);
        double orientation=Math.Sign(Enumerable.Range(0,points.Length).Sum(index=>
          points[index][0]*points[(index+1)%points.Length][1]-points[(index+1)%points.Length][0]*points[index][1]));
        var inner=Enumerable.Range(0,points.Length).Where(index=>{
          var a=points[(index+points.Length-1)%points.Length];var b=points[index];var c=points[(index+1)%points.Length];
          return orientation*((b[0]-a[0])*(c[1]-b[1])-(b[1]-a[1])*(c[0]-b[0]))<0;
        }).ToArray();
        RequireParametricSketch(inner.Length==2&&((inner[0]+1)%points.Length==inner[1]||
          (inner[1]+1)%points.Length==inner[0]),"ORTHOGONAL_SINGLE_NOTCH_REQUIRED");
        var first=points[inner[0]];var second=points[inner[1]];
        int width=PocketDepthNear(first[1],second[1])?0:1, depth=1-width;
        var floor=plan.VertexCoordinates[inner[0]][depth];
        double start=stations[depth][0].RealValue,end=stations[depth].Last().RealValue;
        var lips=inner.Select(index=>{
          int before=(index+points.Length-1)%points.Length, after=(index+1)%points.Length;
          return points[inner[0]==before||inner[1]==before?after:before][depth];
        }).ToArray();
        RequireParametricSketch(PocketDepthNear(lips[0],lips[1])&&
          (PocketDepthNear(lips[0],start)||PocketDepthNear(lips[0],end)),"ORTHOGONAL_NOTCH_OPENING_AMBIGUOUS");
        if(role=="notch_width") {
          previous=Math.Abs(first[width]-second[width]);
          double midpoint=(first[width]+second[width])/2;
          foreach(int index in inner)
            plan.Changes.Add(plan.VertexCoordinates[index][width],midpoint+Math.Sign(points[index][width]-midpoint)*value/2);
        } else {
          previous=Math.Abs(lips[0]-floor.RealValue);
          plan.Changes.Add(floor,lips[0]+Math.Sign(floor.RealValue-lips[0])*value);
        }
      }
      foreach(var axis in stations) {
        var changed=axis.Select(variable=>plan.Changes.ContainsKey(variable)?plan.Changes[variable]:variable.RealValue).ToArray();
        RequireParametricSketch(PocketDepthNear(changed[0],0)&&changed.Zip(changed.Skip(1),(a,b)=>b-a>.001).All(valid=>valid),
          "ORTHOGONAL_EDIT_WOULD_COLLAPSE_PROFILE");
      }
      return previous;
    }

    Dictionary<string,object> VerifyOrthogonalEdit(Document document,OrthogonalProfileEdit plan,bool after) {
      var points=OrthogonalPoints(plan);
      double depth=after?plan.Depth:plan.Extrusion.ForwardLength.Value;
      var high=new[]{points.Max(point=>point[0]),points.Max(point=>point[1]),depth};
      double area=Math.Abs(Enumerable.Range(0,points.Length).Sum(index=>
        points[index][0]*points[(index+1)%points.Length][1]-points[(index+1)%points.Length][0]*points[index][1]))/2;
      if(plan.Bores.Length>0) {
        var liveBores=ReadOrthogonalThroughBores(plan.Result,depth,plan.Bores.Length);
        RequireParametricSketch(plan.Bores.All(bore=>liveBores.Count(observed=>PocketDepthSame(
          new[]{observed.X,observed.Y,observed.Diameter},new[]{bore.X,bore.Y,bore.Diameter}))==1),"ORTHOGONAL_BORE_MOVED");
        foreach(var bore in liveBores) {
          RequireOrthogonalBoreClearance(points,new[]{bore.X,bore.Y},bore.Diameter);
          area-=Math.PI*bore.Diameter*bore.Diameter/4;
        }
      }
      var measured=MeasureSelected(document,plan.Result,Ref(plan.Result,"operation"),"orthogonal_extrusion");
      RequireParametricSketch(Object.Equals(measured["valid"],true)&&N(measured,"body_count")==1&&
        PocketDepthSame(measured["min_mm"] as double[],new[]{0.0,0.0,0.0})&&PocketDepthSame(measured["max_mm"] as double[],high)&&
        Math.Abs(N(measured,"volume_mm3")-area*depth)<=Math.Max(.001,area*depth*1e-6),"ORTHOGONAL_GEOMETRY_MISMATCH");
      var live=Document3D.GetProjections(document).ToDictionary(view=>view.ObjectId.ToString(),view=>view);
      RequireParametricSketch(live.Count==plan.Views.Length&&plan.Layout.All(pair=>live.ContainsKey(pair.Key)&&
        ProjectionLayoutKey(live[pair.Key])==pair.Value&&HasOwnProjectionSource(document,live[pair.Key])&&
        new ProjectionOutlineArray(live[pair.Key]).Length>0),"ORTHOGONAL_PROJECTIONS_CHANGED");
      var bindings=ProjectionBindings(document,live.Values);
      RequireParametricSketch(bindings.Count==plan.Bindings.Count&&plan.Bindings.All(pair=>
        bindings.ContainsKey(pair.Key)&&bindings[pair.Key]==pair.Value),"ORTHOGONAL_PROJECTION_BINDINGS_CHANGED");
      var dimensions=document.GetDimensions().OfType<LinearDimension>().Where(dimension=>
        bindings.ContainsKey(dimension.ObjectId.ToString())).ToArray();
      if(live.Count>0)
        RequireParametricSketch(high.All(value=>dimensions.Any(dimension=>PocketDepthNear(dimension.Value.Value,value)))&&
          (!after||!plan.RequiredDrawingNominal.HasValue||dimensions.Any(dimension=>
            PocketDepthNear(dimension.Value.Value,plan.RequiredDrawingNominal.Value))),"ORTHOGONAL_DRAWING_NOMINAL_MISMATCH");
      return D("profile_id",plan.Profile.ObjectId.ToString(),"extrusion_id",plan.Extrusion.ObjectId.ToString(),
        "size_mm",high,"volume_mm3",area*depth,"projection_ids",live.Keys.ToArray(),
        "dimensions",dimensions.Select(dimension=>D("id",dimension.ObjectId.ToString(),"value_mm",dimension.Value.Value)).ToArray());
    }

    ModelObject ApplyOrthogonalEdit(Document document,OrthogonalProfileEdit plan,Dictionary<string,object> row) {
      if(plan.Changes.Count==0) {
        if(plan.Thickness==null)plan.Extrusion.ForwardLength=plan.Depth;
        else plan.Thickness.RealValue=plan.Depth;
        plan.Extrusion.MarkChanged();
      } else {
        foreach(var coordinate in plan.Changes)coordinate.Key.RealValue=coordinate.Value;
        plan.Profile.MarkChanged();
      }
      foreach(var cutter in plan.Cutters)cutter.MarkChanged();
      RequireParametricSketch(document.ApplyChanges(true).ToString()=="OK","ORTHOGONAL_EDIT_REGENERATION_FAILED");
      foreach(var view in plan.Views)view.Regenerate(true);
      if(plan.Views.Length>0)
        RequireParametricSketch(document.ApplyChanges(true).ToString()=="OK","ORTHOGONAL_DRAWING_REGENERATION_FAILED");
      plan.Evidence["after"]=VerifyOrthogonalEdit(document,plan,true);
      foreach(var sheet in plan.Views.GroupBy(view=>view.Page.ObjectId))
        CheckDrawingViewPlacement(document,sheet.First().Page,sheet.ToArray(),row);
      return plan.Result;
    }

    // The STEP recognizer supplies an axis-aligned half-section on Front.
    AreaProfile BuildNamedAxialProfile(Document document,string name,Workplane plane,
      List<TFlex.Drawing.Point> points,double[] translation,bool tapered=false) {
      RequireParametricSketch(!Document3D.GetOperations(document).Any()&&!Document3D.GetProfiles(document).Any(),
        "AXIAL_PROFILE_REQUIRES_EMPTY_DOCUMENT");
      RequireParametricSketch(points.Count>=4&&points.Count<=36&&points.All(point=>tapered?point.X>=0:point.X>0)&&
        points.Zip(points.Skip(1).Concat(points.Take(1)),(a,b)=>tapered?(a.X!=b.X||a.Y!=b.Y):
          (a.X==b.X)!=(a.Y==b.Y)).All(valid=>valid),"AXIAL_PROFILE_SEGMENTS_INVALID");
      if(tapered)RequireParametricSketch(SimpleTaperedSection(points),"TAPERED_SECTION_INVALID");
      Func<IEnumerable<double>,string,Dictionary<double,Variable>> bind=(values,prefix)=>
        values.Distinct().OrderBy(value=>value).Select((value,index)=>new {value,name=prefix+(index+1)})
          .ToDictionary(item=>item.value,item=>{
            RequireParametricSketch(document.FindVariable(item.name)==null,"AXIAL_VARIABLE_ALREADY_IN_USE");
            return new Variable(document,item.name,item.value);
          });
      var radial=bind(points.Select(point=>point.X),tapered?"TaperRadius":"SectionRadius");
      var axial=bind(points.Select(point=>point.Y),tapered?"TaperZ":"SectionZ");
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


    static bool SimpleTaperedSection(List<TFlex.Drawing.Point> points) {
      return points.Any(point=>point.X>0)&&SimpleLinearLoop(points);
    }

    static bool SimpleLinearLoop(List<TFlex.Drawing.Point> points) {
      Func<TFlex.Drawing.Point,TFlex.Drawing.Point,TFlex.Drawing.Point,double> turn=(a,b,c)=>
        (b.X-a.X)*(c.Y-a.Y)-(b.Y-a.Y)*(c.X-a.X);
      for(int i=0;i<points.Count;i++)for(int j=0;j<i-1;j++) {
        if(i==points.Count-1&&j==0)continue;
        var a=points[i];var b=points[(i+1)%points.Count];
        var c=points[j];var e=points[j+1];
        bool overlappingBounds=Math.Max(Math.Min(a.X,b.X),Math.Min(c.X,e.X))<=Math.Min(Math.Max(a.X,b.X),Math.Max(c.X,e.X))&&
          Math.Max(Math.Min(a.Y,b.Y),Math.Min(c.Y,e.Y))<=Math.Min(Math.Max(a.Y,b.Y),Math.Max(c.Y,e.Y));
        if(overlappingBounds&&turn(a,b,c)*turn(a,b,e)<=0&&turn(c,e,a)*turn(c,e,b)<=0)return false;
      }
      return true;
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

    const string FlangeCutterHalfHeight="FlangeCutterHalfHeight";
    const string FlangeCutterCenterZ="FlangeCutterCenterZ";

    static string FlangeSpanFormula(Variable low,Variable high) {
      return "("+high.Name+"-"+low.Name+")/2+1";
    }

    static string FlangeCenterFormula(Variable low,Variable high) {
      return "("+high.Name+"+"+low.Name+")/2";
    }

    static double[] FlangeSpan(Dictionary<string,object> args,string key) {
      var span=((System.Collections.IEnumerable)args[key]).Cast<object>()
        .Select(value=>Convert.ToDouble(value,CultureInfo.InvariantCulture)).ToArray();
      RequireParametricSketch(span.Length==2&&!span.Any(value=>Double.IsNaN(value)||Double.IsInfinity(value))&&
        span[1]>span[0]+.001,"FLANGE_SPAN_REQUIRED");
      return span;
    }

    static Variable[] FlangeStations(FreeNode[] nodes,double[] span) {
      var levels=NamedAxialVariables(nodes).Where(variable=>variable.Name.StartsWith("SectionZ",StringComparison.Ordinal)).ToArray();
      var stations=span.Select(level=>levels.SingleOrDefault(variable=>PocketDepthNear(variable.RealValue,level))).ToArray();
      RequireParametricSketch(stations.All(station=>station!=null),"FLANGE_STATIONS_MISSING");
      return stations;
    }

    Cylinder CreateFlangeCutter(Document document,Dictionary<string,object> args,string name) {
      var reference=Obj(args,"flange_ref");
      var rotation=Resolve(reference) as Rotation;
      var span=FlangeSpan(args,"flange_span_mm");
      RequireParametricSketch(rotation!=null&&S(args,"axis","Z")=="Z"&&args.ContainsKey("center_mm"),
        "FLANGE_CUTTER_REQUIRES_NAMED_ROTATION_AND_Z_AXIS");
      AreaProfile profile;
      bool independent=Object.Equals(args.ContainsKey("flange_independent")?args["flange_independent"]:null,true);
      if(independent) {
        var operations=Document3D.GetOperations(document).Where(operation=>operation!=null).ToArray();
        var result=operations.SingleOrDefault(operation=>operation.TopLevel);
        Cylinder[] cutters;
        RequireParametricSketch(result!=null&&StockFromBoreChain(result,operations,out cutters).ObjectId.Equals(rotation.ObjectId),
          "INDEPENDENT_FLANGE_REQUIRES_SOLE_AXIAL_CHAIN");
      }
      var nodes=NamedAxialNodes(rotation,out profile,!independent);
      var stations=FlangeStations(nodes,span);
      var center=Vec(args,"center_mm");
      double height=Positive(args,"height_mm");
      var halfHeight=document.FindVariable(FlangeCutterHalfHeight);
      var level=document.FindVariable(FlangeCutterCenterZ);
      RequireParametricSketch(PocketDepthNear(center[2],(span[0]+span[1])/2)&&
        PocketDepthNear(height,span[1]-span[0]+2)&&((halfHeight==null&&level==null)||
          independent&&halfHeight!=null&&level!=null&&
          halfHeight.Expression==FlangeSpanFormula(stations[0],stations[1])&&level.Expression==FlangeCenterFormula(stations[0],stations[1])),
        "FLANGE_CUTTER_DATUM_MISMATCH");
      if(halfHeight==null)halfHeight=new Variable(document,FlangeCutterHalfHeight,FlangeSpanFormula(stations[0],stations[1]));
      if(level==null)level=new Variable(document,FlangeCutterCenterZ,FlangeCenterFormula(stations[0],stations[1]));
      RequireParametricSketch(document.ApplyChanges(false).ToString()=="OK"&&PocketDepthNear(halfHeight.RealValue,height/2)&&
        PocketDepthNear(level.RealValue,center[2]),"FLANGE_CUTTER_VARIABLES_UNCONFIRMED");
      var cutter=new Cylinder(document){Name=name,Diameter=Positive(args,"diameter_mm"),Symmetry=true,
        Height=new Parameter(halfHeight)};
      var move=cutter.Transformations.AddBaseTransfGroup();
      move.AddMoveTransf(TransformationCoordinate.X,new Parameter(center[0]));
      move.AddMoveTransf(TransformationCoordinate.Y,new Parameter(center[1]));
      move.AddMoveTransf(TransformationCoordinate.Z,new Parameter(level));
      return cutter;
    }

    sealed class AxialSectionChange {
      public AreaProfile Profile;
      public Rotation Rotation;
      public Operation Result;
      public CircularBoreEdit Ring;
      public Cylinder[] IndependentCutters;
      public StockBore[] IndependentBores;
      public Variable[] FlangeDatums;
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

    static FreeNode[] NamedAxialNodes(Rotation rotation,out AreaProfile profile,bool standalone=true,bool tapered=false) {
      var document=rotation.Document;
      profile=Document3D.GetProfiles(document).OfType<AreaProfile>().FirstOrDefault();
      RequireParametricSketch((!standalone||rotation.TopLevel&&Document3D.GetOperations(document).Count()==1)&&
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
      RequireParametricSketch(nodes.All(node=>node!=null&&IsNamedAxialCoordinate(node.X.Variable,tapered?"TaperRadius":"SectionRadius")&&
        IsNamedAxialCoordinate(node.Y.Variable,tapered?"TaperZ":"SectionZ"))&&
        lines.Select((line,i)=>line.EndNode.ObjectId.Equals(nodes[(i+1)%nodes.Length].ObjectId)).All(closed=>closed),
        "AXIAL_PARAMETER_BINDINGS_MISSING");
      return nodes;
    }

    static IEnumerable<Variable> NamedAxialVariables(FreeNode[] nodes) {
      return nodes.SelectMany(node=>new[]{node.X.Variable,node.Y.Variable})
        .GroupBy(variable=>variable.ObjectId.ToString()).Select(group=>group.First());
    }

    static void AddNamedAxialParameters(Rotation rotation,Dictionary<string,object> info,bool standalone=true) {
      if(standalone&&!rotation.TopLevel)return;
      try {
        AreaProfile profile;
        bool tapered=standalone&&rotation.Document.FindVariable("TaperRadius1")!=null;
        var variables=NamedAxialVariables(NamedAxialNodes(rotation,out profile,standalone,tapered));
        info[tapered?"taper_parameters":"axial_parameters"]=variables.ToDictionary(variable=>variable.Name,variable=>variable.RealValue);
      } catch(InvalidOperationException) {
        // An ordinary rotation has no named STEP parameter contract.
      }
    }

    static bool HasIndependentFlangeCutterBinding(Cylinder cutter,Variable halfHeight) {
      return cutter.Symmetry&&cutter.Height.Variable!=null&&
        cutter.Height.Variable.ObjectId.Equals(halfHeight.ObjectId);
    }

    static void TryAddIndependentAxialParameters(BooleanOperation cut,Dictionary<string,object> info) {
      try {
        var operations=Document3D.GetOperations(cut.Document).Where(operation=>operation!=null).ToArray();
        Cylinder[] cutters;
        var rotation=StockFromBoreChain(cut,operations,out cutters) as Rotation;
        var halfHeight=cut.Document.FindVariable(FlangeCutterHalfHeight);
        if(rotation!=null&&halfHeight!=null&&cutters.Length>0&&cutters.All(cutter=>
          HasIndependentFlangeCutterBinding(cutter,halfHeight)))
          AddNamedAxialParameters(rotation,info,false);
      } catch(InvalidOperationException) {
        // Ordinary Boolean trees remain available with their ordinary operation references.
      }
    }

    AxialSectionChange PrepareAxialSectionChange(Document document,Dictionary<string,object> args,
      Dictionary<string,object> row) {
      var result=Resolve(Obj(args,"target_ref")) as Operation;
      var rotation=result as Rotation;
      CircularBoreEdit ring=null;
      var flange=Obj(args,"flange_band");
      var independent=Obj(args,"flange_independent_bores");
      Cylinder[] bores=null;
      RequireParametricSketch(flange==null||independent==null,"DISTINCT_FLANGE_BORE_MODES_REQUIRED");
      if(independent!=null) {
        var operations=Document3D.GetOperations(document).Where(operation=>operation!=null).ToArray();
        RequireParametricSketch(result!=null&&result.TopLevel&&operations.Count(operation=>operation.TopLevel)==1,
          "INDEPENDENT_FLANGE_REQUIRES_SOLE_AXIAL_CHAIN");
        rotation=StockFromBoreChain(result,operations,out bores) as Rotation;
      }
      if(flange!=null) {
        ring=ReadCircularBore(document,result as BooleanOperation,flange);
        rotation=(Rotation)ring.Cut.FirstOperands[0].Operation;
      }
      RequireParametricSketch(rotation!=null,"NAMED_AXIAL_ROTATION_REQUIRED");
      AreaProfile profile;
      string name=S(args,"parameter","")??"";
      bool tapered=name.StartsWith("Taper",StringComparison.Ordinal);
      RequireParametricSketch(!tapered||(ring==null&&independent==null),"TAPERED_FLANGE_REQUIRES_SEPARATE_EDIT");
      var nodes=NamedAxialNodes(rotation,out profile,ring==null&&independent==null,tapered);
      var variables=NamedAxialVariables(nodes).ToArray();
      var parameter=variables.SingleOrDefault(variable=>variable.Name==name);
      double expected=N(args,"expected_mm"),value=N(args,"value_mm");
      RequireParametricSketch(parameter!=null&&PocketDepthNear(parameter.RealValue,expected)&&
        !PocketDepthNear(expected,value),"AXIAL_PARAMETER_SNAPSHOT_MISMATCH");
      string radiusPrefix=tapered?"TaperRadius":"SectionRadius";
      string heightPrefix=tapered?"TaperZ":"SectionZ";
      bool radial=parameter.Name.StartsWith(radiusPrefix,StringComparison.Ordinal);
      RequireParametricSketch((!radial||value>.001)&&variables.Where(variable=>variable.Name!=parameter.Name&&
        variable.Name.StartsWith(radial?radiusPrefix:heightPrefix,StringComparison.Ordinal)).All(variable=>
        Math.Sign(expected-variable.RealValue)==Math.Sign(value-variable.RealValue)&&
        Math.Abs(value-variable.RealValue)>.001),"AXIAL_SECTION_EDIT_WOULD_COLLAPSE");
      if(tapered) {
        var proposed=nodes.Select(node=>new TFlex.Drawing.Point(
          node.X.Variable.ObjectId.Equals(parameter.ObjectId)?value:node.X.Variable.RealValue,
          node.Y.Variable.ObjectId.Equals(parameter.ObjectId)?value:node.Y.Variable.RealValue)).ToList();
        RequireParametricSketch(SimpleTaperedSection(proposed),"TAPERED_SECTION_EDIT_WOULD_INTERSECT");
      }

      Variable[] datums=null;
      if(ring!=null) {
        datums=FlangeStations(nodes,ring.Span);
        var half=ring.Seed.Height.Variable;
        var center=document.FindVariable(FlangeCutterCenterZ);
        RequireParametricSketch(ring.Seed.Symmetry&&half!=null&&half.Name==FlangeCutterHalfHeight&&center!=null&&
          half.Expression==FlangeSpanFormula(datums[0],datums[1])&&center.Expression==FlangeCenterFormula(datums[0],datums[1])&&
          PocketDepthNear(half.RealValue,(ring.Span[1]-ring.Span[0])/2+1)&&
          PocketDepthNear(center.RealValue,(ring.Span[0]+ring.Span[1])/2),
          "FLANGE_CUTTER_DATUM_BINDINGS_MISSING");
        RequireParametricSketch(datums[1].ObjectId.Equals(parameter.ObjectId)&&value>datums[0].RealValue+.001,
          "EDIT_FLANGE_UPPER_STATION_REQUIRED");
      }
      StockBore[] independentBores=null;
      if(independent!=null) {
        var span=FlangeSpan(independent,"span_mm");
        datums=FlangeStations(nodes,span);
        RequireParametricSketch(datums[1].ObjectId.Equals(parameter.ObjectId)&&value>datums[0].RealValue+.001,
          "EDIT_FLANGE_UPPER_STATION_REQUIRED");
        independentBores=ReadIndependentFlangeCutters(document,bores,datums,independent);
      }
      var measured=MeasureSelected(document,result,Ref(result,"operation"),"axial_rotation");
      RequireParametricSketch(Object.Equals(measured["valid"],true)&&N(measured,"body_count")==1,"HEALTHY_AXIAL_BODY_REQUIRED");
      var lo=(double[])measured["min_mm"];var hi=(double[])measured["max_mm"];
      var views=Document3D.GetProjections(document).Where(view=>view!=null).ToArray();
      RequireParametricSketch(views.All(view=>view.Page!=null&&view.Page.PageType==PageType.Normal&&
        HasOwnProjectionSource(document,view)&&new ProjectionOutlineArray(view).Length>0),"OWN_PROJECTIONS_REQUIRED");
      var plan=new AxialSectionChange{Profile=profile,Rotation=rotation,Result=result,Ring=ring,FlangeDatums=datums,
        IndependentCutters=bores,IndependentBores=independentBores,
        Nodes=nodes,Parameter=parameter,Value=value,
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

    static StockBore[] ReadIndependentFlangeCutters(Document document,Cylinder[] cutters,Variable[] datums,
      Dictionary<string,object> settings) {
      var entries=((System.Collections.IEnumerable)settings["bores"]).Cast<Dictionary<string,object>>().ToArray();
      RequireParametricSketch(entries.Length>=1&&entries.Length<=16&&entries.Length==cutters.Length,
        "INDEPENDENT_FLANGE_CUTTER_COUNT_MISMATCH");
      var level=document.FindVariable(FlangeCutterCenterZ);
      var half=document.FindVariable(FlangeCutterHalfHeight);
      RequireParametricSketch(level!=null&&half!=null&&level.Expression==FlangeCenterFormula(datums[0],datums[1])&&
        half.Expression==FlangeSpanFormula(datums[0],datums[1]),"FLANGE_CUTTER_DATUM_BINDINGS_MISSING");
      RequireParametricSketch(cutters.All(cutter=>HasIndependentFlangeCutterBinding(cutter,half)&&
        cutter.DependsOn(level)),"INDEPENDENT_FLANGE_CUTTER_BINDINGS_MISSING");
      var bores=entries.Select(entry=>{
        var center=((System.Collections.IEnumerable)entry["center_mm"]).Cast<object>()
          .Select(value=>Convert.ToDouble(value,CultureInfo.InvariantCulture)).ToArray();
        RequireParametricSketch(center.Length==2,"INDEPENDENT_FLANGE_CENTER_REQUIRED");
        return new StockBore{X=center[0],Y=center[1],Diameter=Positive(entry,"diameter_mm")};
      }).ToArray();
      // Consumed cutters do not expose valid body boxes after GRB reopen.
      // VerifyAxialSection checks actual bore centers and spans on the Boolean result.
      RequireParametricSketch(cutters.Select(cutter=>cutter.Diameter.Value).OrderBy(value=>value)
        .Zip(bores.Select(bore=>bore.Diameter).OrderBy(value=>value),PocketDepthNear).All(match=>match),
        "INDEPENDENT_FLANGE_CUTTER_DIAMETERS_MISMATCH");
      return bores;
    }

    static double AxialProfileVolume(double[][] coordinates) {
      return Math.Abs(coordinates.Zip(coordinates.Skip(1).Concat(coordinates.Take(1)),(a,b)=>
        Math.PI/3*(a[0]*a[0]+a[0]*b[0]+b[0]*b[0])*(b[1]-a[1])).Sum());
    }

    void RequireLegacyAxialFaces(Rotation rotation,double[][] profile,double[] center) {
      var faces=((IEnumerable<object>)Faces(Ref(rotation,"operation"),true)["faces"])
        .Cast<Dictionary<string,object>>().ToList();
      RequireParametricSketch(profile.All(point=>point[0]>=0),"AXIAL_LEGACY_SECTION_RADIUS_INVALID");
      for(int i=0;i<profile.Length;i++) {
        var a=profile[i];var b=profile[(i+1)%profile.Length];
        bool cap=PocketDepthNear(a[1],b[1]);
        double radius=Math.Max(a[0],b[0]),low=Math.Min(a[1],b[1]),high=Math.Max(a[1],b[1]);
        if(!cap&&PocketDepthNear(radius,0))continue; // An edge along the rotation axis creates no face.
        bool taper=!cap&&!PocketDepthNear(a[0],b[0]);
        double lowRadius=a[1]<b[1]?a[0]:b[0],highRadius=a[1]<b[1]?b[0]:a[0];
        var matched=faces.Where(face=>{
          if(!Object.Equals(face["bounds_valid"],true))return false;
          var first=face["min_mm"] as double[];var last=face["max_mm"] as double[];
          if(!PocketDepthSame(first,new[]{center[0]-radius,center[1]-radius,low})||
             !PocketDepthSame(last,new[]{center[0]+radius,center[1]+radius,high}))return false;
          if(cap) {
            var normal=S(face,"surface_type")=="PlaneSurface"?face["plane_normal"] as double[]:null;
            return normal!=null&&Math.Abs(normal[2])>.999999;
          }
          if(taper) {
            if(S(face,"surface_type")!="ConeSurface"||!face.ContainsKey("cone_end_rings_mm"))return false;
            var rings=face["cone_end_rings_mm"] as double[][];
            return rings!=null&&rings.Length==2&&PocketDepthSame(face["cone_axial_center_mm"] as double[],center)&&
              PocketDepthSame(rings[0],new[]{low,lowRadius})&&PocketDepthSame(rings[1],new[]{high,highRadius});
          }
          if(S(face,"surface_type")!="CylinderSurface")return false;
          var axis=face["cylinder_axis"] as double[];
          var origin=face["cylinder_axis_origin_mm"] as double[];
          return axis!=null&&Math.Abs(axis[2])>.999999&&origin!=null&&
            PocketDepthNear(origin[0],center[0])&&PocketDepthNear(origin[1],center[1])&&
            PocketDepthNear(N(face,"cylinder_diameter_mm"),2*radius);
        }).ToArray();
        RequireParametricSketch(matched.Length==1,"AXIAL_LEGACY_FACE_MISMATCH");
        faces.Remove(matched[0]);
      }
      RequireParametricSketch(faces.Count==0,"AXIAL_LEGACY_COMPLETE_SECTION_REQUIRED");
    }

    double? ReadLegacyAxialVolume(Document document,Dictionary<string,object> reference,
      Dictionary<string,object> measurement) {
      if(reference!=null&&S(reference,"kind")!="operation")return null;
      var operations=Document3D.GetOperations(document).Where(item=>item!=null).ToArray();
      var rotation=operations.Length==1?operations[0] as Rotation:null;
      if(rotation==null||reference!=null&&!Resolve(reference).ObjectId.Equals(rotation.ObjectId))return null;
      try {
        AreaProfile profile;
        bool tapered=document.FindVariable("TaperRadius1")!=null;
        var nodes=NamedAxialNodes(rotation,out profile,tapered:tapered);
        var coordinates=nodes.Select(node=>new[]{node.X.Variable.RealValue,node.Y.Variable.RealValue}).ToArray();
        var low=(double[])measurement["min_mm"];var high=(double[])measurement["max_mm"];
        RequireLegacyAxialFaces(rotation,coordinates,new[]{(low[0]+high[0])/2,(low[1]+high[1])/2});
        double volume=AxialProfileVolume(coordinates);
        return volume>0&&!Double.IsInfinity(volume)?(double?)volume:null;
      } catch(InvalidOperationException) {
        return null;
      }
    }

    Dictionary<string,object> VerifyAxialSection(Document document,AxialSectionChange plan) {
      var coordinates=plan.Nodes.Select(node=>new[]{node.X.Variable.RealValue,node.Y.Variable.RealValue}).ToArray();
      double radius=coordinates.Max(point=>point[0]);
      double minZ=coordinates.Min(point=>point[1]),maxZ=coordinates.Max(point=>point[1]);
      double volume=AxialProfileVolume(coordinates);
      if(plan.Ring!=null) {
        var ring=plan.Ring;
        ring.Span=plan.FlangeDatums.Select(variable=>variable.RealValue).ToArray();
        VerifyCircularBoreHoles(ring,ring.OldCount);
        volume-=ring.OldCount*Math.PI*ring.Diameter*ring.Diameter/4*(ring.Span[1]-ring.Span[0]);
        plan.Evidence["bolt_ring"]=D("count",ring.OldCount,"diameter_mm",ring.Diameter,
          "pitch_diameter_mm",2*ring.Radius,"span_mm",ring.Span);
      }
      if(plan.IndependentBores!=null) {
        var span=plan.FlangeDatums.Select(variable=>variable.RealValue).ToArray();
        var faces=((IEnumerable<object>)Faces(Ref(plan.Result,"operation"),true)["faces"]).Cast<Dictionary<string,object>>().ToArray();
        foreach(var bore in plan.IndependentBores) {
          int matches=faces.Count(face=>{
            var center=face.ContainsKey("cylinder_axis_origin_mm")?face["cylinder_axis_origin_mm"] as double[]:null;
            var observed=face.ContainsKey("bore_axial_span_mm")?face["bore_axial_span_mm"] as double[]:null;
            return S(face,"bore_axial_axis")=="Z"&&center!=null&&PocketDepthSame(observed,span)&&
              Object.Equals(face["bore_axis_void_below"],true)&&Object.Equals(face["bore_axis_void_above"],true)&&
              PocketDepthNear(center[0],bore.X)&&PocketDepthNear(center[1],bore.Y)&&
              PocketDepthNear(N(face,"cylinder_diameter_mm"),bore.Diameter);
          });
          RequireParametricSketch(matches==1,"INDEPENDENT_FLANGE_HOLE_UNCONFIRMED");
          volume-=Math.PI*bore.Diameter*bore.Diameter/4*(span[1]-span[0]);
        }
        plan.Evidence["independent_bores"]=D("count",plan.IndependentBores.Length,"span_mm",span);
      }
      var actual=MeasureSelected(document,plan.Result,Ref(plan.Result,"operation"),"axial_rotation");
      var actualMin=actual["min_mm"] as double[];var actualMax=actual["max_mm"] as double[];
      bool nativeVolume=actual["volume_mm3"]!=null;
      if(!nativeVolume) {
        RequireParametricSketch(plan.Result is Rotation,"AXIAL_LEGACY_NAMED_ROTATION_REQUIRED");
        RequireLegacyAxialFaces(plan.Rotation,coordinates,plan.Center);
      }
      RequireParametricSketch(Object.Equals(actual["valid"],true)&&N(actual,"body_count")==1&&
        actualMin!=null&&actualMax!=null&&(!nativeVolume||PocketDepthNear(N(actual,"volume_mm3"),volume))&&
        PocketDepthSame(actualMin,new[]{plan.Center[0]-radius,plan.Center[1]-radius,minZ})&&
        PocketDepthSame(actualMax,new[]{plan.Center[0]+radius,plan.Center[1]+radius,maxZ}),"AXIAL_EDIT_GEOMETRY_MISMATCH");
      return D("rotation_id",plan.Rotation.ObjectId.ToString(),"profile_id",plan.Profile.ObjectId.ToString(),
        "volume_mm3",volume,"volume_source",nativeVolume?"native_mass_properties":"verified_axial_topology",
        "bounds_mm",actualMin.Concat(actualMax).ToArray());
    }

    ModelObject ApplyAxialSectionChange(Document document,AxialSectionChange plan,Dictionary<string,object> row) {
      plan.Parameter.RealValue=plan.Value;
      plan.Profile.MarkChanged();
      if(plan.Ring!=null) {
        plan.Ring.Seed.MarkChanged();
        plan.Ring.Array.MarkChanged();
        plan.Ring.Cut.MarkChanged();
      }
      if(plan.IndependentCutters!=null)
        foreach(var cutter in plan.IndependentCutters)cutter.MarkChanged();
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
      return plan.Result;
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
