using System;
using System.Collections.Generic;
using System.Linq;
using TFlex.Model;
using TFlex.Model.Model2D;
using TFlex.Model.Model3D;

namespace TflexCodexBridge {
  public sealed partial class Engineering {
    const double BushingDrawingScale = 0.5;

    sealed class DrawingViewScale {
      internal DrawingViewMove Fixture;
      internal Dictionary<string,double[]> AxialLines;
      internal Dictionary<string,object> Bindings;
      internal double[] CircleDiameters, SectionPosition;
    }

    DrawingViewScale PrepareDrawingViewScale(Document document, Dictionary<string,object> args, Dictionary<string,object> row) {
      string creator;
      if (!ownedDocuments.TryGetValue(document,out creator) || creator != owner)
        throw new InvalidOperationException("DRAWING_SCALE_REQUIRES_OWNED_DOCUMENT");
      object targetScale;
      if (!args.TryGetValue("scale",out targetScale) || !IsJsonNumber(targetScale) || N(args,"scale") != BushingDrawingScale)
        throw new ArgumentException("DRAWING_SCALE_REQUIRES_ONE_TO_TWO");
      object scaleLinkedSection;
      if (!args.TryGetValue("scale_linked_section",out scaleLinkedSection) || !Object.Equals(scaleLinkedSection,true))
        throw new ArgumentException("DRAWING_SCALE_REQUIRES_EXPLICIT_LINKED_SECTION_SCOPE");
      var baseline = ReadBushingDrawingScale(document,S(args,"view_id"),1,row);
      row["drawing_view_scale_evidence"] = D("verified",false,
        "view_id",baseline.Fixture.BaseView.ObjectId.ToString(),"section_view_id",baseline.Fixture.SectionView.ObjectId.ToString(),
        "before_scale",1,"requested_scale",BushingDrawingScale,"scale_linked_section",true,
        "before_position_mm",baseline.Fixture.BasePosition,"before_section_position_mm",baseline.SectionPosition,
        "before_bounds_mm",baseline.Fixture.BaseBounds,"before_section_bounds_mm",baseline.Fixture.SectionBounds,
        "before_trace_points_mm",baseline.Fixture.NodePositions,"before_circle_diameters_mm",baseline.CircleDiameters,
        "before_bindings",baseline.Bindings,"scale_label_verified",false);
      return baseline;
    }

    DrawingViewScale ReadBushingDrawingScale(Document document, string viewId, double scale, Dictionary<string,object> row) {
      row["drawing_view_scale_stage"] = "read_fixture";
      var model = Measure(document,null);
      if (!(bool)model["valid"] || (int)model["body_count"] != 1 ||
          !SameMoveCoordinates((double[])model["size_mm"],new[]{40.0,40.0,20.0}) ||
          Math.Abs((double)model["volume_mm3"] - 6000*Math.PI) > 0.001)
        throw new InvalidOperationException("DRAWING_SCALE_REQUIRES_STOCK_BUSHING");

      var views = FlangeProjections(document);
      if (views.Length != 2) throw new InvalidOperationException("DRAWING_SCALE_REQUIRES_EXACTLY_TWO_PROJECTIONS");
      var source = views.SingleOrDefault(view => view.GetType() == typeof(SimpleDrawingProjection)) as SimpleDrawingProjection;
      var cut = views.OfType<ProjectionWithSection>().SingleOrDefault();
      if (source == null || cut == null || source.ObjectId.ToString() != viewId ||
          source.SourcePage == null || cut.SourcePage == null ||
          source.Bind != null || cut.Bind != null || cut.TypeOfSection != SectionType.Section ||
          (source.FileLink != null && !source.FileLink.IsEmpty))
        throw new InvalidOperationException("DRAWING_SCALE_REQUIRES_BASE_VIEW_WITH_ONE_SUPPORTED_SECTION");
      // TFlexAPI3D.xml: Projection.Scale; TFlexAPI.xml: Parameter.Value and Parameter.Variable.
      row["drawing_view_scale_stage"] = "read_scale";
      var sourceScale=source.Scale;
      var sectionScale=cut.Scale;
      row["drawing_view_scale_readback"] = D("source_actual",DrawingCoordinate(sourceScale.Value),"section_actual",DrawingCoordinate(sectionScale.Value),
        "source_expected",scale,"section_expected",scale,"source_variable_backed",sourceScale.Variable!=null,
        "section_variable_backed",sectionScale.Variable!=null);
      if (sourceScale.Variable != null || !(Math.Abs(sourceScale.Value-scale) <= 0.000001) ||
          sectionScale.Variable != null || !(Math.Abs(sectionScale.Value-scale) <= 0.000001))
        throw new InvalidOperationException("DRAWING_SCALE_SOURCE_OR_SECTION_SCALE_UNCONFIRMED");
      if (Document3D.GetProjections(document).Any(view => !views.Any(item => item.ObjectId.Equals(view.ObjectId)) &&
          (view.DependsOn(source) || view.DependsOn(cut))))
        throw new InvalidOperationException("DRAWING_SCALE_UNSUPPORTED_DEPENDENT_VIEW");

      row["drawing_view_scale_stage"] = "read_trace";
      var section = cut.ViewSection as Section2DSection;
      var trace = section == null ? null : section.Section2D;
      if (section == null || section.Projection == null || !section.Projection.ObjectId.Equals(source.ObjectId) ||
          trace == null || trace.Page == null || !trace.Page.ObjectId.Equals(source.Page.ObjectId))
        throw new InvalidOperationException("DRAWING_SCALE_SECTION_LINK_UNCONFIRMED");
      var allNodes = trace.Nodes;
      var nodes = allNodes.OfType<FreeNode>().ToArray();
      if (allNodes.Length != 2 || nodes.Length != 2 || nodes[0].ObjectId.Equals(nodes[1].ObjectId) ||
          nodes.Any(node => node.X.Variable != null || node.Y.Variable != null ||
            node.Page == null || !node.Page.ObjectId.Equals(source.Page.ObjectId)))
        throw new InvalidOperationException("DRAWING_SCALE_REQUIRES_TWO_FREE_TRACE_NODES");

      var fixture = new DrawingViewMove {
        Document=document, BaseView=source, SectionView=cut, Section=section, Trace=trace, Nodes=nodes,
        NodePositions=nodes.Select(node => new[]{node.X.Value,node.Y.Value}).ToArray(),
        BasePosition=MoveViewPosition(document,source), BaseBounds=MoveViewBounds(source), SectionBounds=MoveViewBounds(cut)
      };
      var sheetCenter = ScaleViewSheetCenter(document,source);
      var tracePoints = fixture.NodePositions;
      if (!SameMoveCoordinates(fixture.BasePosition,sheetCenter) ||
          !SameMoveCoordinates(new[]{tracePoints[0][0],tracePoints[1][0]},new[]{sheetCenter[0],sheetCenter[0]}) ||
          tracePoints.Min(point => point[1]) >= sheetCenter[1]-20 ||
          tracePoints.Max(point => point[1]) <= sheetCenter[1]+20 ||
          Math.Abs((fixture.SectionBounds[1]+fixture.SectionBounds[3])/2-sheetCenter[1]) > 0.001)
        throw new InvalidOperationException("DRAWING_SCALE_REQUIRES_CENTERED_VERTICAL_AXIAL_SECTION");

      if (document.GetLeaderNotes().Any(note => note.Page != null &&
        (note.Page.ObjectId.Equals(source.Page.ObjectId) || note.Page.ObjectId.Equals(source.SourcePage.ObjectId) ||
         note.Page.ObjectId.Equals(cut.SourcePage.ObjectId))))
        throw new InvalidOperationException("DRAWING_SCALE_LEADERS_OUTSIDE_SUPPORTED_FIXTURE");
      row["drawing_view_scale_stage"] = "read_geometry_and_dimensions";
      var circles = ReadScaleBoreCircles(source);
      if (!ScaleBoreCirclesMatch(circles,scale))
        throw new InvalidOperationException("DRAWING_SCALE_PROJECTED_BORE_CIRCLES_UNCONFIRMED");
      var lines = ReadScaleAxialLines(cut,scale);
      VerifyScaleDimensions(document,circles,cut,lines,scale);
      CheckDrawingViewPlacement(document,source.Page,new Projection[]{source,cut},row);
      var bindingSnapshot = (Dictionary<string,object>)json.DeserializeObject(MoveViewBindings(fixture,new Projection[]{source,cut},row));
      row.Remove("drawing_view_move_snapshot_stage");
      return new DrawingViewScale {
        Fixture=fixture, AxialLines=lines, Bindings=bindingSnapshot,SectionPosition=ScaleViewSheetCenter(document,cut),
        CircleDiameters=circles.Select(outline => 2*((CircleGeometry)outline.Geometry).Radius).ToArray()
      };
    }

    // The local outlines already carry projection scale. The sheet mapping must remain a translation.
    static double[] ScaleViewSheetCenter(Document document, Projection source) {
      var drawing = document.GetDrawingViews().Single(view => view.Page != null &&
        view.ShowPage != null && view.Page.ObjectId.Equals(source.Page.ObjectId) &&
        view.ShowPage.ObjectId.Equals(source.SourcePage.ObjectId));
      double x0=0,y0=0,x1=1,y1=0,x2=0,y2=1;
      // TFlexAPI.xml: DrawingView.Transformation and AffineMap.ToWCS.
      using (var map = drawing.Transformation) {
        map.ToWCS(ref x0,ref y0);
        map.ToWCS(ref x1,ref y1);
        map.ToWCS(ref x2,ref y2);
      }
      if (!SameMoveCoordinates(new[]{x1-x0,y1-y0,x2-x0,y2-y0},new[]{1.0,0.0,0.0,1.0}))
        throw new InvalidOperationException("DRAWING_SCALE_REQUIRES_UNROTATED_VIEW_MAPPING");
      return new[]{x0,y0};
    }

    // TFlexAPI3D.xml: ProjectionOutlineArray and ProjectionOutline.GetBodyObjectID.
    // TFlexAPI.xml: CircleGeometry.CenterX, CenterY and Radius.
    static ProjectionOutline[] ReadScaleBoreCircles(Projection view) {
      return new ProjectionOutlineArray(view).Cast<ProjectionOutline>().Where(outline =>
        !outline.IsService && outline.GetBodyObjectID().IsValid && outline.Geometry is CircleGeometry)
        .OrderBy(outline => ((CircleGeometry)outline.Geometry).Radius).ToArray();
    }

    static bool ScaleBoreCirclesMatch(ProjectionOutline[] outlines, double scale) {
      var circles = outlines.Select(outline => (CircleGeometry)outline.Geometry).ToArray();
      return circles.Length == 2 &&
        circles.All(circle => SameMoveCoordinates(new[]{circle.CenterX,circle.CenterY},new[]{0.0,0.0})) &&
        SameMoveCoordinates(circles.Select(circle => 2*circle.Radius).ToArray(),new[]{20*scale,40*scale});
    }

    static Dictionary<string,double[]> ReadScaleAxialLines(Projection cut, double scale) {
      var lines = new ProjectionOutlineArray(cut).Cast<ProjectionOutline>()
        .Where(outline => !outline.IsService && outline.GetBodyObjectID().IsValid)
        .ToDictionary(outline => outline.ObjectId.ToString(),outline => ScaleLineSignature(outline.Geometry as LineGeometry));
      if (lines.Count == 0 || lines.Values.Any(line => line == null) ||
          !new[]{-20.0,-10.0,10.0,20.0}.All(y => lines.Values.Count(line =>
            SameMoveCoordinates(line,new[]{-10*scale,y*scale,10*scale,y*scale})) == 1))
        throw new InvalidOperationException("DRAWING_SCALE_AXIAL_SECTION_GEOMETRY_UNCONFIRMED");
      return lines;
    }

    static double[] ScaleLineSignature(LineGeometry line) {
      if (line == null) return null;
      double x1=Math.Round(line.X1,6), y1=Math.Round(line.Y1,6);
      double x2=Math.Round(line.X2,6), y2=Math.Round(line.Y2,6);
      return x1<x2 || (x1==x2 && y1<=y2) ? new[]{x1,y1,x2,y2} : new[]{x2,y2,x1,y1};
    }

    static void VerifyScaleDimensions(Document document, ProjectionOutline[] circles, ProjectionWithSection section, Dictionary<string,double[]> lines, double scale) {
      // TFlexAPI.xml: Document.GetDimensions, ModelObject.DependsOn, Dimension.Value and ValueType.
      var dimensions = document.GetDimensions().Where(dimension => dimension != null).ToArray();
      var diameters = dimensions.OfType<CircularDimension>().ToArray();
      var axial = dimensions.OfType<LinearDimension>().SingleOrDefault();
      if (dimensions.Length != 3 || diameters.Length != 2 || axial == null ||
          dimensions.Any(dimension => dimension.ValueType == DimensionValueType.Manual) ||
          !(Math.Abs(axial.Value.Value-20) <= 0.001))
        throw new InvalidOperationException("DRAWING_SCALE_REQUIRES_THREE_NATIVE_BUSHING_DIMENSIONS");
      for (int i=0; i<circles.Length; i++) {
        double value=20*(i+1);
        if (diameters.Count(diameter => diameter.PrefixSymbol == DimensionPrefixSymbol.Diameter &&
            Math.Abs(diameter.Value.Value-value) <= 0.001 && diameter.DependsOn(circles[i])) != 1)
          throw new InvalidOperationException("DRAWING_SCALE_PHYSICAL_DIAMETER_OR_SUPPORT_UNCONFIRMED");
      }
      var axialSupports = lines.Where(line => SameMoveCoordinates(line.Value,new[]{-10*scale,20*scale,10*scale,20*scale}) ||
        SameMoveCoordinates(line.Value,new[]{-10*scale,-20*scale,10*scale,-20*scale})).Select(line => line.Key).ToArray();
      if (new ProjectionOutlineArray(section).Cast<ProjectionOutline>().Count(outline =>
          axialSupports.Contains(outline.ObjectId.ToString()) && axial.DependsOn(outline)) != 1)
        throw new InvalidOperationException("DRAWING_SCALE_AXIAL_DIMENSION_SUPPORT_UNCONFIRMED");
    }

    void ApplyDrawingViewScale(DrawingViewScale baseline, Dictionary<string,object> row) {
      row["drawing_view_scale_stage"] = "apply";
      // TFlexAPI3D.xml: Projection.Scale. TFlexAPI.xml: Document.ApplyChanges(Boolean).
      baseline.Fixture.BaseView.Scale = new Parameter(BushingDrawingScale);
      var document=baseline.Fixture.Document;
      if (document.ApplyChanges(true).ToString() != "OK")
        throw new InvalidOperationException("DRAWING_SCALE_APPLY_FAILED");
      var sourceScale=baseline.Fixture.BaseView.Scale.Value;
      var sectionScale=baseline.Fixture.SectionView.Scale.Value;
      row["drawing_view_scale_after_apply"] = D("source_actual",DrawingCoordinate(sourceScale),"section_actual",DrawingCoordinate(sectionScale));
      // TFlexAPI3D.xml: Projection.Regenerate(Boolean). Refresh only if the scale
      // readback is already correct for both views and the old source contours still exist.
      if (Math.Abs(sourceScale-BushingDrawingScale) <= 0.000001 && Math.Abs(sectionScale-BushingDrawingScale) <= 0.000001 &&
          ScaleBoreCirclesMatch(ReadScaleBoreCircles(baseline.Fixture.BaseView),1)) {
        row["drawing_view_scale_stage"] = "regenerate_stale_source_contours";
        baseline.Fixture.BaseView.Regenerate(true);
        if (document.ApplyChanges(true).ToString() != "OK")
          throw new InvalidOperationException("DRAWING_SCALE_REGENERATE_FAILED");
        row["drawing_view_scale_source_regenerated"] = true;
      }
      VerifyDrawingViewScale(baseline,row,false);
      Record(row);
    }

    void VerifyDrawingViewScale(DrawingViewScale baseline, Dictionary<string,object> row, bool committed) {
      var evidence = (Dictionary<string,object>)row["drawing_view_scale_evidence"];
      string phase=committed ? "after_commit" : "before_commit";
      evidence["verification_phase"] = phase;
      var current = ReadBushingDrawingScale(baseline.Fixture.Document,(string)evidence["view_id"],BushingDrawingScale,row);
      var after = current.Fixture;
      var before = baseline.Fixture;
      evidence["after_scale"] = after.BaseView.Scale.Value;
      evidence["after_section_scale"] = after.SectionView.Scale.Value;
      evidence["after_section_position_mm"] = current.SectionPosition;
      evidence["before_section_lines_mm"] = baseline.AxialLines;
      evidence["after_section_lines_mm"] = current.AxialLines;
      evidence["after_position_mm"] = after.BasePosition;
      evidence["after_bounds_mm"] = after.BaseBounds;
      evidence["after_section_bounds_mm"] = after.SectionBounds;
      evidence["after_trace_points_mm"] = after.NodePositions;
      evidence["after_circle_diameters_mm"] = current.CircleDiameters;
      evidence["after_bindings"] = current.Bindings;

      var expectedBindings = (Dictionary<string,object>)json.DeserializeObject(json.Serialize(baseline.Bindings));
      foreach (var projection in ((object[])expectedBindings["projections"]).Cast<Dictionary<string,object>>())
        projection["scale"] = BushingDrawingScale;
      bool sameBindings = json.Serialize(Sort(expectedBindings)) == json.Serialize(Sort(current.Bindings));
      bool stationaryTrace = after.NodePositions.Select((point,index) => SameMoveCoordinates(point,before.NodePositions[index])).All(ok => ok);
      bool sectionGeometryScaled = current.AxialLines.Count == baseline.AxialLines.Count && current.AxialLines.All(pair => {
        double[] was;
        return baseline.AxialLines.TryGetValue(pair.Key,out was) &&
          SameMoveCoordinates(pair.Value,was.Select(value => value*BushingDrawingScale).ToArray());
      });
      bool stationaryTies = SameMoveCoordinates(after.BasePosition,before.BasePosition) &&
        SameMoveCoordinates(current.SectionPosition,baseline.SectionPosition);
      bool drawingShrank = after.BaseBounds[2]-after.BaseBounds[0] < before.BaseBounds[2]-before.BaseBounds[0] &&
        after.BaseBounds[3]-after.BaseBounds[1] < before.BaseBounds[3]-before.BaseBounds[1] &&
        after.SectionBounds[2]-after.SectionBounds[0] < before.SectionBounds[2]-before.SectionBounds[0] &&
        after.SectionBounds[3]-after.SectionBounds[1] < before.SectionBounds[3]-before.SectionBounds[1];
      evidence["checks"] = D("native_identities_and_associations",sameBindings,"stationary_trace",stationaryTrace,
        "section_geometry_scaled",sectionGeometryScaled,"stationary_tie_points",stationaryTies,"projection_bounds_shrunk",drawingShrank);
      bool verified = sameBindings && stationaryTrace && sectionGeometryScaled && stationaryTies && drawingShrank;
      evidence[committed ? "verified" : "verified_before_commit"] = verified;
      row["drawing_view_scale_stage"] = "verify_"+phase;
      if (!verified) throw new InvalidOperationException("DRAWING_SCALE_IDENTITY_GEOMETRY_OR_PLACEMENT_UNCONFIRMED");
    }
  }
}
