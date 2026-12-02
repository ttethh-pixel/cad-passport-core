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

    const string AddedSectionName = "section-perpendicular";

    sealed class PerpendicularDrawingSection {
      internal DrawingViewScale Baseline;
      internal Operation Body;
      internal double[] Position;
      internal string Label, OriginalLabel, AddedViewId;
      internal bool OriginalDirection;
    }

    PerpendicularDrawingSection PreparePerpendicularDrawingSection(Document document,Dictionary<string,object> args,Dictionary<string,object> row) {
      string creator;
      if(!ownedDocuments.TryGetValue(document,out creator)||creator!=owner||
        !Object.ReferenceEquals(TFlex.Application.ActiveDocument,document)||TFlex.Application.Documents.Cast<Document>().Count()!=1)
        throw new InvalidOperationException("DRAWING_SECTION_ADD_REQUIRES_ISOLATED_OWNED_DOCUMENT");
      var raw=args.ContainsKey("position_mm")?args["position_mm"] as System.Collections.IList:null;
      if(raw==null||raw.Count!=2||raw.Cast<object>().Any(value=>!IsJsonNumber(value)))
        throw new ArgumentException("DRAWING_SECTION_ADD_REQUIRES_NUMERIC_POSITION");
      var position=DrawingPosition(args,"position_mm",0,0);
      string label=args.ContainsKey("label")?S(args,"label"):"Б";
      if(label!="Б")throw new ArgumentException("DRAWING_SECTION_ADD_REQUIRES_LABEL_BE");

      row["drawing_section_add_stage"]="preflight_fixture";
      var views=FlangeProjections(document);
      var sections=views.OfType<ProjectionWithSection>().ToArray();
      if(sections.Length!=1)
        throw new InvalidOperationException("DRAWING_SECTION_ADD_REQUIRES_EXACTLY_ONE_EXISTING_SECTION");
      var source=views.Single(view=>!(view is ProjectionWithSection));
      var baseline=ReadBushingDrawingScale(document,source.ObjectId.ToString(),1,row);
      row.Remove("drawing_view_scale_stage");
      row.Remove("drawing_view_scale_readback");
      var fixture=baseline.Fixture;
      var traces=DrawingSectionTraces(document,source.Page);
      if(traces.Length!=1||!traces[0].ObjectId.Equals(fixture.Trace.ObjectId)||fixture.Trace.Note!="А"||
        views.Any(view=>view.Name==AddedSectionName))
        throw new InvalidOperationException("DRAWING_SECTION_ADD_REQUIRES_ONE_DISTINCT_PRIMARY_TRACE");
      var bodies=Document3D.GetOperations(document).Where(operation=>operation.TopLevel).ToArray();
      if(bodies.Length!=1||ShaftAxisSpan(source)>0.001)
        throw new InvalidOperationException("DRAWING_SECTION_ADD_REQUIRES_END_VIEW_OF_ONE_BODY");
      ReadBushingMaterialHatch(fixture.SectionView);

      var evidence=D("verified",false,"requested_position_mm",position,"base_view_id",source.ObjectId.ToString(),
        "original_section_view_id",fixture.SectionView.ObjectId.ToString(),"original_trace_id",fixture.Trace.ObjectId.ToString(),
        "original_trace_points_mm",fixture.NodePositions,"original_label",fixture.Trace.Note,"requested_label",label,
        "before_bindings",baseline.Bindings,"before_view_count",views.Length);
      row["drawing_section_add_evidence"]=evidence;
      row["drawing_section_add_stage"]="preflight_layout";
      // Both possible in-plane orientations of this 20 x 40 mm section fit in
      // the candidate envelope. Reserve additional space for the new caption.
      var predicted=new[]{position[0]-20,position[1]-20,position[0]+20,position[1]+32};
      CheckPerpendicularSectionClearance(document,source.Page,views,predicted,row);
      return new PerpendicularDrawingSection {Baseline=baseline,Body=bodies[0],Position=position,Label=label,
        OriginalLabel=fixture.Trace.Note,OriginalDirection=fixture.Trace.ViewDirection};
    }

    static SectionViewSymbol[] DrawingSectionTraces(Document document,Page page) {
      return document.GetViewSymbols().OfType<SectionViewSymbol>().Where(trace=>
        trace.Page!=null&&trace.Page.ObjectId.Equals(page.ObjectId)).ToArray();
    }

    static void CheckPerpendicularSectionClearance(Document document,Page sheet,Projection[] existing,double[] candidate,
      Dictionary<string,object> row,LineText ignoredCaption=null) {
      var placement=(Dictionary<string,object>)row["drawing_placement_diagnostic"];
      var field=((object[])placement["candidate_frame_bounds_mm"]).Select(Convert.ToDouble).ToArray();
      var titleBlock=(int)placement["frame_count"]==0?null:DrawingLayoutGeometry.NominalTitleBlock(field);
      row["drawing_section_candidate_bounds_mm"]=candidate;
      if(DrawingLayoutGeometry.ShaftDimensionPlacementError("sheet_page",candidate,field,titleBlock)!=null||
        existing.Any(view=>SectionPlacementOverlaps(MoveViewBounds(view),candidate,5)))
        throw new InvalidOperationException("DRAWING_SECTION_ADD_POSITION_NOT_CLEAR");
      var pageIds=existing.Select(view=>view.SourcePage.ObjectId).ToArray();
      foreach(var dimension in document.GetDimensions().Where(dimension=>dimension.Page!=null&&
        DrawingLayoutGeometry.IsDimensionPageInScope(dimension.Page.ObjectId,sheet.ObjectId,pageIds))) {
        var bounds=AnnotationBoundsCandidate(document,sheet,dimension,true);
        if(!bounds.ContainsKey("bounds_mm")||SectionPlacementOverlaps((double[])bounds["bounds_mm"],candidate,1))
          throw new InvalidOperationException("DRAWING_SECTION_ADD_POSITION_CONFLICTS_WITH_DIMENSION");
      }
      // TFlexAPI.xml: Object2D.BoundRect and LineText.Page.
      foreach(var text in document.GetObjects().OfType<LineText>().Where(text=>text.Page!=null&&text.Page.ObjectId.Equals(sheet.ObjectId)&&
        (ignoredCaption==null||!text.ObjectId.Equals(ignoredCaption.ObjectId)))) {
        if(text.TextValue=="Б–Б")throw new InvalidOperationException("DRAWING_SECTION_ADD_DUPLICATE_CAPTION");
        var rect=text.BoundRect;
        if(SectionPlacementOverlaps(new[]{rect.Left,rect.Bottom,rect.Right,rect.Top},candidate,1))
          throw new InvalidOperationException("DRAWING_SECTION_ADD_POSITION_CONFLICTS_WITH_TEXT");
      }
    }

    static bool SectionPlacementOverlaps(double[] a,double[] b,double margin) {
      return a[0]<b[2]+margin&&a[2]>b[0]-margin&&a[1]<b[3]+margin&&a[3]>b[1]-margin;
    }

    void ApplyPerpendicularDrawingSection(PerpendicularDrawingSection edit,Dictionary<string,object> row) {
      var fixture=edit.Baseline.Fixture;
      var source=fixture.BaseView;
      var center=fixture.BasePosition;
      row["drawing_section_add_stage"]="create";
      var cut=BuildDrawingSection(fixture.Document,source.Page,source,edit.Body,edit.Position,center[0],center[1],
        SectionTraceRadius(fixture.BaseBounds[2]-fixture.BaseBounds[0],fixture.BaseBounds[3]-fixture.BaseBounds[1],0),
        1,0,false,edit.Label,AddedSectionName,row);
      edit.AddedViewId=cut.ObjectId.ToString();
      AddSectionCaption(fixture.Document,cut,edit.Label,4);
      VerifyPerpendicularDrawingSection(edit,row,false);
      Record(row);
    }

    void VerifyPerpendicularDrawingSection(PerpendicularDrawingSection edit,Dictionary<string,object> row,bool committed) {
      row["drawing_section_add_stage"]=committed?"verify_after_commit":"verify_before_commit";
      var before=edit.Baseline.Fixture;
      var document=before.Document;
      var views=FlangeProjections(document);
      var source=views.Single(view=>view.ObjectId.Equals(before.BaseView.ObjectId)) as SimpleDrawingProjection;
      var original=views.OfType<ProjectionWithSection>().Single(view=>view.ObjectId.Equals(before.SectionView.ObjectId));
      var added=views.OfType<ProjectionWithSection>().Single(view=>view.Name==AddedSectionName&&view.ObjectId.ToString()==edit.AddedViewId);
      var section=original.ViewSection as Section2DSection;
      var addedSection=added.ViewSection as Section2DSection;
      var originalTrace=section==null?null:section.Section2D;
      var trace=addedSection==null?null:addedSection.Section2D;
      var evidence=(Dictionary<string,object>)row["drawing_section_add_evidence"];
      if(views.Length!=3||source==null||section==null||addedSection==null||originalTrace==null||trace==null||
        section.Projection==null||!section.Projection.ObjectId.Equals(source.ObjectId)||
        addedSection.Projection==null||!addedSection.Projection.ObjectId.Equals(source.ObjectId)||
        trace.ObjectId.Equals(originalTrace.ObjectId)||trace.Page==null||!trace.Page.ObjectId.Equals(source.Page.ObjectId)||
        original.TypeOfSection!=SectionType.Section||added.TypeOfSection!=SectionType.Section||
        !original.UseHatch||!added.UseHatch||added.Scale.Variable!=null||!SameMoveCoordinates(new[]{added.Scale.Value},new[]{1.0})||
        added.SourcePage==null||added.SourcePage.ObjectId.Equals(original.SourcePage.ObjectId)||added.SourcePage.ObjectId.Equals(source.SourcePage.ObjectId))
        throw new InvalidOperationException("DRAWING_SECTION_ADD_NATIVE_ASSOCIATION_UNCONFIRMED");

      var oldNodes=originalTrace.Nodes.OfType<FreeNode>().ToArray();
      var newNodes=trace.Nodes.OfType<FreeNode>().ToArray();
      if(oldNodes.Length!=2||newNodes.Length!=2||trace.Nodes.Length!=2||
        newNodes.Any(node=>node.Page==null||!node.Page.ObjectId.Equals(source.Page.ObjectId)||
          oldNodes.Any(oldNode=>oldNode.ObjectId.Equals(node.ObjectId)))||
        DrawingSectionTraces(document,source.Page).Length!=2||
        originalTrace.Note!=edit.OriginalLabel||originalTrace.ViewDirection!=edit.OriginalDirection||
        trace.Note!=edit.Label||!trace.ViewDirection)
        throw new InvalidOperationException("DRAWING_SECTION_ADD_TRACE_IDENTITIES_UNCONFIRMED");
      var current=new DrawingViewMove {Document=document,Section=section,Trace=originalTrace,Nodes=oldNodes};
      var bindings=MoveViewBindings(current,new Projection[]{source,original},row);
      row.Remove("drawing_view_move_snapshot_stage");
      evidence["after_bindings"]=json.DeserializeObject(bindings);
      if(json.Serialize(Sort(edit.Baseline.Bindings))!=json.Serialize(Sort(evidence["after_bindings"]))||
        !SameMoveCoordinates(before.BaseBounds,MoveViewBounds(source))||
        !SameMoveCoordinates(before.SectionBounds,MoveViewBounds(original))||
        !SameMoveCoordinates(before.NodePositions.SelectMany(point=>point).ToArray(),
          oldNodes.SelectMany(node=>new[]{node.X.Value,node.Y.Value}).ToArray()))
        throw new InvalidOperationException("DRAWING_SECTION_ADD_EXISTING_VIEW_OR_DIMENSION_CHANGED");

      var points=newNodes.Select(node=>new[]{node.X.Value,node.Y.Value}).ToArray();
      double oldX=before.NodePositions[1][0]-before.NodePositions[0][0],oldY=before.NodePositions[1][1]-before.NodePositions[0][1];
      double newX=points[1][0]-points[0][0],newY=points[1][1]-points[0][1];
      double angle=Math.Atan2(Math.Abs(oldX*newY-oldY*newX),Math.Abs(oldX*newX+oldY*newY))*180/Math.PI;
      double centerY=before.BasePosition[1];
      if(Math.Abs(angle-90)>0.001||points.Any(point=>Math.Abs(point[1]-centerY)>0.001)||
        points.Min(point=>point[0])>=before.BaseBounds[0]||points.Max(point=>point[0])<=before.BaseBounds[2])
        throw new InvalidOperationException("DRAWING_SECTION_ADD_NOT_PERPENDICULAR_AND_AXIAL");
      var actual=ScaleViewSheetCenter(document,added);
      if(!SameMoveCoordinates(actual,edit.Position))
        throw new InvalidOperationException("DRAWING_SECTION_ADD_REQUESTED_POSITION_UNCONFIRMED");
      CheckDrawingViewPlacement(document,source.Page,views,row);
      // TFlexAPI3D.xml: ProjectionOutline.GetBodyObjectID identifies the operation
      // that produced an outline. Section-generated edges can identify their own projection.
      var bodyIds=SectionProjectionBodyIds(added);
      var lineage=Document3D.GetOperations(document).Where(operation=>
        operation.ObjectId.Equals(edit.Body.ObjectId)||edit.Body.DependsOn(operation))
        .Select(operation=>operation.ObjectId.ToString()).ToArray();
      string sourceId=edit.Body.ObjectId.ToString(),addedId=added.ObjectId.ToString();
      bool nativeBodyDependency=added.DependsOn(edit.Body);
      evidence["new_contour_body_ids"]=bodyIds;
      evidence["selected_body_operation_id"]=sourceId;
      evidence["model_lineage_ids"]=lineage;
      evidence["projection_depends_on_selected_body"]=nativeBodyDependency;
      if(!bodyIds.Any(lineage.Contains)||bodyIds.Any(id=>id!=addedId&&!lineage.Contains(id)))
        throw new InvalidOperationException("DRAWING_SECTION_ADD_MODEL_OUTLINE_LINK_UNCONFIRMED");
      var hatch=ReadBushingMaterialHatch(added);
      var caption=document.GetObjects().OfType<LineText>().Single(text=>text.Page!=null&&
        text.Page.ObjectId.Equals(source.Page.ObjectId)&&text.TextValue==edit.Label+"–"+edit.Label);
      var captionRect=caption.BoundRect;
      var cutBounds=MoveViewBounds(added);
      var actualEnvelope=new[]{Math.Min(cutBounds[0],captionRect.Left),Math.Min(cutBounds[1],captionRect.Bottom),
        Math.Max(cutBounds[2],captionRect.Right),Math.Max(cutBounds[3],captionRect.Top)};
      CheckPerpendicularSectionClearance(document,source.Page,new Projection[]{source,original},actualEnvelope,row,caption);
      evidence["added_view_id"]=added.ObjectId.ToString();
      evidence["added_section_id"]=addedSection.ObjectId.ToString();
      evidence["added_trace_id"]=trace.ObjectId.ToString();
      evidence["added_trace_node_ids"]=newNodes.Select(node=>node.ObjectId.ToString()).ToArray();
      evidence["added_trace_points_mm"]=points;
      evidence["added_caption_id"]=caption.ObjectId.ToString();
      evidence["angle_between_traces_deg"]=angle;
      evidence["after_view_count"]=views.Length;
      evidence["actual_position_mm"]=actual;
      evidence["hatch"]=hatch;
      evidence["checks"]=D("existing_views_and_dimensions_preserved",true,"same_native_source_projection",true,
        "perpendicular_axial_trace",true,"new_view_clear_of_existing_views_and_dimensions",true,"open_bore_in_hatch",true);
      evidence[committed?"verified":"verified_before_commit"]=true;
    }

    static string[] SectionProjectionBodyIds(Projection view) {
      return new ProjectionOutlineArray(view).Cast<ProjectionOutline>().Where(outline=>!outline.IsService)
        .Select(outline=>outline.GetBodyObjectID()).Where(id=>id.IsValid).Select(id=>id.ToString())
        .Distinct().OrderBy(id=>id,StringComparer.Ordinal).ToArray();
    }

    static Dictionary<string,object> ReadBushingMaterialHatch(ProjectionWithSection cut) {
      // TFlexAPI3D.xml: ProjectionAreaArray and ProjectionWithSection.UseHatch.
      // TFlexAPI.xml: Area.GetContour, Contour.GetSegment and ContourSegment.Geometry.
      var contours=new List<double[][]>();
      foreach(var item in new ProjectionAreaArray(cut)) {
        var area=item as Area;
        if(area==null||area.ContourCount==0)throw new InvalidOperationException("DRAWING_SECTION_ADD_HATCH_CONTOUR_UNAVAILABLE");
        for(int i=0;i<area.ContourCount;i++) {
          var contour=area.GetContour(i);
          contours.Add(Enumerable.Range(0,contour.SegmentCount).Select(j=>
            ScaleLineSignature(contour.GetSegment(j).Geometry as LineGeometry)).ToArray());
        }
      }
      var walls=new[]{new[]{-10.0,-20.0,10.0,-10.0},new[]{-10.0,10.0,10.0,20.0}};
      if(contours.Count!=2||contours.Any(edges=>edges.Length!=4||edges.Any(edge=>edge==null)))
        throw new InvalidOperationException("DRAWING_SECTION_ADD_EXPECTED_TWO_RECTANGULAR_HATCH_WALLS");
      if(!walls.All(wall=>contours.Count(edges=>MatchesBushingHatchWall(edges,wall))==1)) {
        walls=walls.Select(rect=>new[]{rect[1],rect[0],rect[3],rect[2]}).ToArray();
        if(!walls.All(wall=>contours.Count(edges=>MatchesBushingHatchWall(edges,wall))==1))
          throw new InvalidOperationException("DRAWING_SECTION_ADD_HATCH_CONTOUR_COVERS_BORE_OR_MISSES_MATERIAL");
      }
      return D("verified",true,"material_area_mm2",walls.Sum(rect=>(rect[2]-rect[0])*(rect[3]-rect[1])),
        "material_wall_bounds_mm",walls,"open_bore_width_mm",20,"native_hatch_enabled",cut.UseHatch,"contour_segments_mm",contours.ToArray());
    }

    static bool MatchesBushingHatchWall(double[][] edges,double[] r) {
      var sides=new[]{new[]{r[0],r[1],r[2],r[1]},new[]{r[2],r[1],r[2],r[3]},
        new[]{r[0],r[3],r[2],r[3]},new[]{r[0],r[1],r[0],r[3]}};
      return sides.All(side=>edges.Count(edge=>SameMoveCoordinates(edge,side))==1);
    }
  }
}
