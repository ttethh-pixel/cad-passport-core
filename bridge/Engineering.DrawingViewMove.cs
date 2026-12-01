using System;
using System.Collections.Generic;
using System.Linq;
using TFlex.Model;
using TFlex.Model.Model2D;
using TFlex.Model.Model3D;

namespace TflexCodexBridge {
  public sealed partial class Engineering {
    sealed class DrawingViewMove {
      internal Document Document;
      internal SimpleDrawingProjection BaseView;
      internal ProjectionWithSection SectionView;
      internal Section2DSection Section;
      internal SectionViewSymbol Trace;
      internal FreeNode[] Nodes;
      internal double[][] NodePositions;
      internal double[] Delta, SectionDelta, BasePosition, BaseBounds, SectionBounds;
      internal string BeforeBindings;
    }

    // TFlexAPI3D.xml: Projection.Bind, Projection.SourcePage, Projection.BoundRect,
    // ProjectionWithSection.ViewSection, Model2DSection.Projection and Section2DSection.Section2D.
    // TFlexAPI.xml: DrawingView.ShowPage, ViewFixingMode, X1, Y1, OriginX/Y and Transformation.
    static double[] MoveViewPosition(Document document, Projection projection) {
      var drawing = document.GetDrawingViews().SingleOrDefault(view => view.Page != null &&
        view.ShowPage != null && view.Page.ObjectId.Equals(projection.Page.ObjectId) &&
        view.ShowPage.ObjectId.Equals(projection.SourcePage.ObjectId));
      if (drawing == null || !drawing.Visible || drawing.Clipping ||
        drawing.ViewFixingMode != DrawingView.FixingMode.PointAndAngle ||
        drawing.Node1 != null || drawing.Node2 != null)
        throw new InvalidOperationException("DRAWING_MOVE_REQUIRES_FREE_POINT_PLACEMENT");
      double originX = drawing.OriginX, originY = drawing.OriginY;
      using (var map = drawing.Transformation) map.ToWCS(ref originX, ref originY);
      var position = new[] { drawing.X1, drawing.Y1 };
      if (!SameMoveCoordinates(position, new[] { originX, originY }))
        throw new InvalidOperationException("DRAWING_MOVE_TIE_POINT_UNCONFIRMED");
      return position;
    }

    static double[] MoveViewBounds(Projection projection) {
      var rect = projection.BoundRect;
      return new[] { rect.Left, rect.Bottom, rect.Right, rect.Top };
    }

    static bool SameMoveCoordinates(double[] actual, double[] expected) {
      return actual.Length == expected.Length &&
        !actual.Where((value, index) => !(Math.Abs(value - expected[index]) <= 0.001)).Any();
    }

    static double[] TranslateMoveCoordinates(double[] coordinates, double[] delta) {
      return coordinates.Select((value, index) => value + delta[index % 2]).ToArray();
    }

    // TFlexAPI3D.xml: ProjectionOutlineArray and ProjectionOutline.GetBodyObjectID.
    // TFlexAPI.xml: Document.GetDimensions, Dimension.Value, ModelObject.DependsOn.
    string MoveViewBindings(DrawingViewMove move, Projection[] views, Dictionary<string,object> row) {
      row["drawing_view_move_snapshot_stage"] = "outlines";
      var outlines = views.SelectMany(view => new ProjectionOutlineArray(view).Cast<ProjectionOutline>())
        .OrderBy(outline => outline.ObjectId.ToString(), StringComparer.Ordinal).ToArray();
      if (!outlines.Any(outline => outline.GetBodyObjectID().IsValid))
        throw new InvalidOperationException("DRAWING_MOVE_MODEL_LINK_UNCONFIRMED");
      row["drawing_view_move_snapshot_stage"] = "dimensions";
      // Enumerate vendor model collections before sorting: their ICollection.CopyTo is unsupported.
      var dimensions = move.Document.GetDimensions().Where(dimension => dimension != null).OrderBy(dimension => dimension.ObjectId.ToString(), StringComparer.Ordinal)
        .Select(dimension => D("id",dimension.ObjectId.ToString(),"value",Math.Round(dimension.Value.Value,6),
          "supports",outlines.Where(outline => dimension.DependsOn(outline)).Select(outline => outline.ObjectId.ToString()).ToArray())).ToArray();
      row["drawing_view_move_snapshot_stage"] = "native_ids";
      return json.Serialize(D("projections",views.Select(view => D("id",view.ObjectId.ToString(),
        "page",view.Page.ObjectId.ToString(),"source_page",view.SourcePage.ObjectId.ToString(),"scale",view.Scale.Value)).ToArray(),
        "section",move.Section.ObjectId.ToString(),"trace",move.Trace.ObjectId.ToString(),
        "nodes",move.Nodes.Select(node => node.ObjectId.ToString()).ToArray(),"dimensions",dimensions,
        "outlines",outlines.Select(outline => {
          var body=outline.GetBodyObjectID();
          return D("id",outline.ObjectId.ToString(),"body",body.IsValid?body.ToString():null,"type",outline.GeometryType.ToString());
        }).ToArray()));
    }

    DrawingViewMove PrepareDrawingViewMove(Document document, Dictionary<string,object> args, Dictionary<string,object> row) {
      string creator;
      if (!ownedDocuments.TryGetValue(document, out creator) || creator != owner)
        throw new InvalidOperationException("DRAWING_MOVE_REQUIRES_OWNED_DOCUMENT");
      var rawDelta = args.ContainsKey("delta_mm") ? args["delta_mm"] as System.Collections.IList : null;
      if (rawDelta == null || rawDelta.Count != 2 || rawDelta.Cast<object>().Any(value => !IsJsonNumber(value)))
        throw new ArgumentException("DRAWING_MOVE_REQUIRES_TWO_COORDINATES");
      var delta = rawDelta.Cast<object>().Select(value => Convert.ToDouble(value, System.Globalization.CultureInfo.InvariantCulture)).ToArray();
      if (delta.Any(value => !(Math.Abs(value) <= 100)) || delta.All(value => Math.Abs(value) <= 0.001))
        throw new ArgumentException("DRAWING_MOVE_REQUIRES_NONZERO_DELTA_WITHIN_100_MM");
      row["drawing_view_move_stage"] = "preflight_projections";
      var views = FlangeProjections(document);
      if (views.Length != 2) throw new InvalidOperationException("DRAWING_MOVE_REQUIRES_EXACTLY_TWO_PROJECTIONS");
      var source = views.SingleOrDefault(view => view.GetType() == typeof(SimpleDrawingProjection)) as SimpleDrawingProjection;
      var cut = views.OfType<ProjectionWithSection>().SingleOrDefault();
      row["drawing_view_move_stage"] = "preflight_binding";
      if (source == null || cut == null || source.ObjectId.ToString() != S(args,"view_id") ||
        source.SourcePage == null || cut.SourcePage == null || cut.TypeOfSection != SectionType.Section ||
        source.Bind != null || cut.Bind != null ||
        source.FileLink != null && !source.FileLink.IsEmpty)
        throw new InvalidOperationException("DRAWING_MOVE_REQUIRES_BASE_VIEW_WITH_ONE_SUPPORTED_SECTION");
      row["drawing_view_move_stage"] = "preflight_section_link";
      var unsupported = Document3D.GetProjections(document).Any(view =>
        !views.Any(candidate => candidate.ObjectId.Equals(view.ObjectId)) && (view.DependsOn(source) || view.DependsOn(cut)));
      var section = cut.ViewSection as Section2DSection;
      var trace = section == null ? null : section.Section2D;
      if (unsupported || section == null || section.Projection == null ||
        !section.Projection.ObjectId.Equals(source.ObjectId) || trace == null ||
        trace.Page == null || !trace.Page.ObjectId.Equals(source.Page.ObjectId))
        throw new InvalidOperationException("DRAWING_MOVE_SECTION_LINK_UNCONFIRMED");
      // TFlexAPI.xml: SectionViewSymbol.Nodes, FreeNode.X/Y and Parameter.Variable.
      row["drawing_view_move_stage"] = "preflight_trace_nodes";
      var nodes = trace.Nodes.OfType<FreeNode>().ToArray();
      if (nodes.Length != 2 || trace.Nodes.Length != 2 || nodes[0].ObjectId.Equals(nodes[1].ObjectId) ||
        nodes.Any(node => node.Page == null || !node.Page.ObjectId.Equals(source.Page.ObjectId) ||
          node.X.Variable != null || node.Y.Variable != null) ||
        document.GetViewSymbols().OfType<SectionViewSymbol>().Any(other =>
          !other.ObjectId.Equals(trace.ObjectId) && other.Nodes.Any(node => nodes.Any(current => current.ObjectId.Equals(node.ObjectId)))))
        throw new InvalidOperationException("DRAWING_MOVE_REQUIRES_TWO_UNSHARED_FREE_TRACE_NODES");
      row["drawing_view_move_stage"] = "preflight_position";
      var move = new DrawingViewMove {Document=document, BaseView=source, SectionView=cut, Section=section, Trace=trace,
        Nodes=nodes, NodePositions=nodes.Select(node => new[] {node.X.Value,node.Y.Value}).ToArray(),
        Delta=delta, SectionDelta=new[]{0.0,delta[1]}, BasePosition=MoveViewPosition(document,source), BaseBounds=MoveViewBounds(source), SectionBounds=MoveViewBounds(cut)};
      // The natively linked cut follows the base view along the vertical trace axis.
      if (Math.Abs(move.NodePositions[0][0]-move.NodePositions[1][0])>0.001 ||
          Math.Abs((move.BaseBounds[1]+move.BaseBounds[3]-move.SectionBounds[1]-move.SectionBounds[3])/2)>0.001)
        throw new InvalidOperationException("DRAWING_MOVE_REQUIRES_VERTICALLY_ALIGNED_AXIAL_SECTION");
      row["drawing_view_move_stage"] = "preflight_associations";
      move.BeforeBindings = MoveViewBindings(move,new Projection[]{source,cut},row);
      row["drawing_view_move_evidence"] = D("verified",false,"view_id",source.ObjectId.ToString(),
        "section_view_id",cut.ObjectId.ToString(),"trace_id",trace.ObjectId.ToString(),
        "before_position_mm",move.BasePosition,"requested_delta_mm",delta,"before_bounds_mm",move.BaseBounds,
        "expected_section_delta_mm",move.SectionDelta,
        "section_bounds_mm",move.SectionBounds,"before_trace_points_mm",move.NodePositions,
        "before_bindings",json.DeserializeObject(move.BeforeBindings));
      row["drawing_view_move_stage"] = "preflight_layout";
      CheckDrawingViewPlacement(document,source.Page,new Projection[]{source,cut},row,view => {
        var shift = view.ObjectId.Equals(source.ObjectId) ? delta : move.SectionDelta;
        var future = TranslateMoveCoordinates(MoveViewBounds(view),shift);
        return new TFlex.Drawing.Rectangle(future[0],future[1],future[2],future[3]);
      });
      return move;
    }

    void ApplyDrawingViewMove(DrawingViewMove move, Dictionary<string,object> row) {
      row["drawing_view_move_stage"] = "apply";
      var position = TranslateMoveCoordinates(move.BasePosition,move.Delta);
      // TFlexAPI3D.xml: Projection.SetTiePoint(Double,Double) edits the existing projection.
      // The section trace lives on the sheet and must follow the translated base view.
      move.BaseView.SetTiePoint(position[0],position[1]);
      for (int i = 0; i < move.Nodes.Length; i++) {
        var point = TranslateMoveCoordinates(move.NodePositions[i],move.Delta);
        move.Nodes[i].X = new Parameter(point[0]);
        move.Nodes[i].Y = new Parameter(point[1]);
      }
      if (move.Document.ApplyChanges(true).ToString() != "OK")
        throw new InvalidOperationException("DRAWING_MOVE_APPLY_FAILED");
      VerifyDrawingViewMove(move,row,false);
      Record(row);
    }

    void VerifyDrawingViewMove(DrawingViewMove move, Dictionary<string,object> row, bool committed) {
      row["drawing_view_move_stage"] = committed ? "verify_after_commit" : "verify_before_commit";
      var views = FlangeProjections(move.Document);
      var source = (SimpleDrawingProjection)views.Single(view => view.GetType() == typeof(SimpleDrawingProjection));
      var cut = views.OfType<ProjectionWithSection>().Single();
      var section = cut.ViewSection as Section2DSection;
      var trace = section == null ? null : section.Section2D;
      var evidence = (Dictionary<string,object>)row["drawing_view_move_evidence"];
      var position = MoveViewPosition(move.Document,source);
      var tracePoints = trace == null ? new double[0][] : trace.Nodes.OfType<FreeNode>()
        .Select(node => new[] {node.X.Value,node.Y.Value}).ToArray();
      evidence["after_position_mm"] = position;
      evidence["after_bounds_mm"] = MoveViewBounds(source);
      evidence["after_section_bounds_mm"] = MoveViewBounds(cut);
      evidence["after_trace_points_mm"] = tracePoints;
      bool linked = source.ObjectId.Equals(move.BaseView.ObjectId) && cut.ObjectId.Equals(move.SectionView.ObjectId) &&
        source.Bind == null && cut.Bind == null && cut.TypeOfSection == SectionType.Section &&
        section != null && section.ObjectId.Equals(move.Section.ObjectId) && section.Projection != null &&
        section.Projection.ObjectId.Equals(source.ObjectId) && trace != null && trace.ObjectId.Equals(move.Trace.ObjectId) &&
        trace.Nodes.Select(node => node.ObjectId).SequenceEqual(move.Nodes.Select(node => node.ObjectId));
      bool endMoved = SameMoveCoordinates(position,TranslateMoveCoordinates(move.BasePosition,move.Delta)) &&
        SameMoveCoordinates(MoveViewBounds(source),TranslateMoveCoordinates(move.BaseBounds,move.Delta));
      bool sectionMoved = SameMoveCoordinates(MoveViewBounds(cut),TranslateMoveCoordinates(move.SectionBounds,move.SectionDelta));
      bool traceMoved = tracePoints.Length == move.Nodes.Length &&
        tracePoints.Select((point,index) => SameMoveCoordinates(point,TranslateMoveCoordinates(move.NodePositions[index],move.Delta))).All(ok => ok);
      bool bindingsPreserved = MoveViewBindings(move,new Projection[]{source,cut},row) == move.BeforeBindings;
      evidence["checks"] = D("linked_projections_and_trace",linked,"end_position",endMoved,
        "dependent_section_alignment",sectionMoved,"trace_position",traceMoved,"dimension_and_model_bindings",bindingsPreserved);
      bool verified = linked && endMoved && sectionMoved && traceMoved && bindingsPreserved;
      evidence[committed ? "verified" : "verified_before_commit"] = verified;
      if (!verified) throw new InvalidOperationException("DRAWING_MOVE_ASSOCIATION_OR_POSITION_UNCONFIRMED");
      CheckDrawingViewPlacement(move.Document,source.Page,new Projection[]{source,cut},row);
      row.Remove("drawing_view_move_snapshot_stage");
    }
  }
}
