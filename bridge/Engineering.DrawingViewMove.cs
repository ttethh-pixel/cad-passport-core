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
      internal Page Page;
      internal Dictionary<string,double[]> NeighborBounds;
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
      return json.Serialize(D("projections",views.OrderBy(view=>view.ObjectId.ToString(),StringComparer.Ordinal).Select(view => D("id",view.ObjectId.ToString(),
        "page",view.Page.ObjectId.ToString(),"source_page",view.SourcePage.ObjectId.ToString(),"scale",view.Scale.Value)).ToArray(),
        "section",move.Section==null?null:move.Section.ObjectId.ToString(),
        "trace",move.Trace==null?null:move.Trace.ObjectId.ToString(),
        "nodes",move.Nodes.Select(node => node.ObjectId.ToString()).ToArray(),"dimensions",dimensions,
        "outlines",outlines.Select(outline => {
          var body=outline.GetBodyObjectID();
          return D("id",outline.ObjectId.ToString(),"body",body.IsValid?body.ToString():null,"type",outline.GeometryType.ToString());
        }).ToArray()));
    }

    DrawingViewMove PrepareDrawingViewMove(Document document, Dictionary<string,object> args, Dictionary<string,object> row) {
      var rawDelta = args.ContainsKey("delta_mm") ? args["delta_mm"] as System.Collections.IList : null;
      if (rawDelta == null || rawDelta.Count != 2 || rawDelta.Cast<object>().Any(value => !IsJsonNumber(value)))
        throw new ArgumentException("DRAWING_MOVE_REQUIRES_TWO_COORDINATES");
      var delta = rawDelta.Cast<object>().Select(value => Convert.ToDouble(value, System.Globalization.CultureInfo.InvariantCulture)).ToArray();
      if (delta.Any(value => !(Math.Abs(value) <= 100)) || delta.All(value => Math.Abs(value) <= 0.001))
        throw new ArgumentException("DRAWING_MOVE_REQUIRES_NONZERO_DELTA_WITHIN_100_MM");
      row["drawing_view_move_stage"] = "preflight_projections";
      // Enumerate the native collection because its ICollection.CopyTo is unsupported.
      var all = Document3D.GetProjections(document).Cast<Projection>().Where(view=>view!=null).ToArray();
      string selectedId = S(args,"view_id");
      var drawing = document.GetDrawingViews().SingleOrDefault(view => view.ObjectId.ToString() == selectedId);
      var source = all.Where(view => view.Page != null && view.GetType() == typeof(SimpleDrawingProjection) &&
        (view.ObjectId.ToString() == selectedId || drawing != null && drawing.Page != null &&
         drawing.ShowPage != null && view.SourcePage != null &&
         drawing.Page.ObjectId.Equals(view.Page.ObjectId) &&
         drawing.ShowPage.ObjectId.Equals(view.SourcePage.ObjectId))).SingleOrDefault() as SimpleDrawingProjection;
      if (source == null || source.SourcePage == null || source.Bind != null ||
          source.FileLink != null && !source.FileLink.IsEmpty)
        throw new InvalidOperationException("DRAWING_MOVE_REQUIRES_FREE_BASE_PROJECTION");
      var views = all.Where(view => view.Page != null && view.Page.ObjectId.Equals(source.Page.ObjectId)).ToArray();
      var cuts = all.OfType<ProjectionWithSection>().Where(view => {
        var link = view.ViewSection as Section2DSection;
        return link != null && link.Projection != null && link.Projection.ObjectId.Equals(source.ObjectId);
      }).ToArray();
      if (cuts.Length > 1) throw new InvalidOperationException("DRAWING_MOVE_MULTIPLE_LINKED_SECTIONS");
      var cut = cuts.SingleOrDefault();
      var section = cut == null ? null : cut.ViewSection as Section2DSection;
      var trace = section == null ? null : section.Section2D;
      var neighbors = views.Where(view => !view.ObjectId.Equals(source.ObjectId) &&
        (cut == null || !view.ObjectId.Equals(cut.ObjectId))).ToArray();
      if (all.Any(view => !view.ObjectId.Equals(source.ObjectId) &&
          (cut == null || !view.ObjectId.Equals(cut.ObjectId)) &&
          (view.DependsOn(source) || cut != null && view.DependsOn(cut))))
        throw new InvalidOperationException("DRAWING_MOVE_UNSUPPORTED_PROJECTION_DEPENDENCY");
      if (cut != null && (cut.Page == null || !cut.Page.ObjectId.Equals(source.Page.ObjectId) || cut.SourcePage == null ||
          cut.TypeOfSection != SectionType.Section || cut.Bind != null || trace == null || trace.Page == null ||
          !trace.Page.ObjectId.Equals(source.Page.ObjectId)))
        throw new InvalidOperationException("DRAWING_MOVE_SECTION_LINK_UNCONFIRMED");
      row["drawing_view_move_stage"] = "preflight_trace_nodes";
      var nodes = trace == null ? new FreeNode[0] : trace.Nodes.OfType<FreeNode>().ToArray();
      if (trace != null && (nodes.Length != 2 || trace.Nodes.Length != 2 || nodes[0].ObjectId.Equals(nodes[1].ObjectId) ||
        nodes.Any(node => node.Page == null || !node.Page.ObjectId.Equals(source.Page.ObjectId) ||
          node.X.Variable != null || node.Y.Variable != null) ||
        document.GetViewSymbols().OfType<SectionViewSymbol>().Any(other =>
          !other.ObjectId.Equals(trace.ObjectId) && other.Nodes.Any(node => nodes.Any(current => current.ObjectId.Equals(node.ObjectId))))))
        throw new InvalidOperationException("DRAWING_MOVE_REQUIRES_TWO_UNSHARED_FREE_TRACE_NODES");
      row["drawing_view_move_stage"] = "preflight_position";
      var move = new DrawingViewMove {Document=document,Page=source.Page,BaseView=source,SectionView=cut,Section=section,Trace=trace,
        NeighborBounds=neighbors.ToDictionary(view=>view.ObjectId.ToString(),MoveViewBounds),
        Nodes=nodes, NodePositions=nodes.Select(node => new[] {node.X.Value,node.Y.Value}).ToArray(),
        Delta=delta, SectionDelta=new[]{0.0,delta[1]}, BasePosition=MoveViewPosition(document,source), BaseBounds=MoveViewBounds(source), SectionBounds=cut==null?null:MoveViewBounds(cut)};
      // The natively linked cut follows the base view along the vertical trace axis.
      if (cut != null && (Math.Abs(move.NodePositions[0][0]-move.NodePositions[1][0])>0.001 ||
          Math.Abs((move.BaseBounds[1]+move.BaseBounds[3]-move.SectionBounds[1]-move.SectionBounds[3])/2)>0.001))
        throw new InvalidOperationException("DRAWING_MOVE_REQUIRES_VERTICALLY_ALIGNED_AXIAL_SECTION");
      row["drawing_view_move_stage"] = "preflight_associations";
      move.BeforeBindings = MoveViewBindings(move,views,row);
      row["drawing_view_move_evidence"] = D("verified",false,"view_id",source.ObjectId.ToString(),
        "selected_view_id",selectedId,"section_view_id",cut==null?null:cut.ObjectId.ToString(),
        "trace_id",trace==null?null:trace.ObjectId.ToString(),
        "before_position_mm",move.BasePosition,"requested_delta_mm",delta,"before_bounds_mm",move.BaseBounds,
        "expected_section_delta_mm",move.SectionDelta,
        "section_bounds_mm",move.SectionBounds,"before_trace_points_mm",move.NodePositions,
        "before_bindings",json.DeserializeObject(move.BeforeBindings));
      row["drawing_view_move_stage"] = "preflight_layout";
      CheckDrawingViewPlacement(document,source.Page,views,row,view => {
        var bounds = MoveViewBounds(view);
        if (view.ObjectId.Equals(source.ObjectId)) bounds=TranslateMoveCoordinates(bounds,delta);
        else if (cut!=null && view.ObjectId.Equals(cut.ObjectId)) bounds=TranslateMoveCoordinates(bounds,move.SectionDelta);
        return new TFlex.Drawing.Rectangle(bounds[0],bounds[1],bounds[2],bounds[3]);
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
      var views = Document3D.GetProjections(move.Document).Cast<Projection>()
        .Where(view => view.Page != null && view.Page.ObjectId.Equals(move.Page.ObjectId)).ToArray();
      var source = (SimpleDrawingProjection)views.Single(view => view.ObjectId.Equals(move.BaseView.ObjectId));
      var cut = move.SectionView==null?null:views.OfType<ProjectionWithSection>()
        .Single(view => view.ObjectId.Equals(move.SectionView.ObjectId));
      var section = cut==null?null:cut.ViewSection as Section2DSection;
      var trace = section == null ? null : section.Section2D;
      var evidence = (Dictionary<string,object>)row["drawing_view_move_evidence"];
      var position = MoveViewPosition(move.Document,source);
      var tracePoints = trace == null ? new double[0][] : trace.Nodes.OfType<FreeNode>()
        .Select(node => new[] {node.X.Value,node.Y.Value}).ToArray();
      evidence["after_position_mm"] = position;
      evidence["after_bounds_mm"] = MoveViewBounds(source);
      evidence["after_section_bounds_mm"] = cut==null?null:MoveViewBounds(cut);
      evidence["after_trace_points_mm"] = tracePoints;
      bool linked = source.Bind == null && (cut == null ||
        cut.Bind == null && cut.TypeOfSection == SectionType.Section &&
        section != null && section.ObjectId.Equals(move.Section.ObjectId) && section.Projection != null &&
        section.Projection.ObjectId.Equals(source.ObjectId) && trace != null && trace.ObjectId.Equals(move.Trace.ObjectId) &&
        trace.Nodes.Select(node => node.ObjectId).SequenceEqual(move.Nodes.Select(node => node.ObjectId)));
      bool endMoved = SameMoveCoordinates(position,TranslateMoveCoordinates(move.BasePosition,move.Delta)) &&
        SameMoveCoordinates(MoveViewBounds(source),TranslateMoveCoordinates(move.BaseBounds,move.Delta));
      bool sectionMoved = cut == null || SameMoveCoordinates(MoveViewBounds(cut),TranslateMoveCoordinates(move.SectionBounds,move.SectionDelta));
      bool neighborsStayed = move.NeighborBounds.Count == views.Length-(cut==null?1:2) &&
        views.Where(view => move.NeighborBounds.ContainsKey(view.ObjectId.ToString())).Count(view =>
          SameMoveCoordinates(MoveViewBounds(view),move.NeighborBounds[view.ObjectId.ToString()])) == move.NeighborBounds.Count;
      bool traceMoved = tracePoints.Length == move.Nodes.Length &&
        tracePoints.Select((point,index) => SameMoveCoordinates(point,TranslateMoveCoordinates(move.NodePositions[index],move.Delta))).All(ok => ok);
      bool bindingsPreserved = MoveViewBindings(move,views,row) == move.BeforeBindings;
      evidence["checks"] = D("linked_projections_and_trace",linked,"end_position",endMoved,
        "dependent_section_alignment",sectionMoved,"trace_position",traceMoved,"dimension_and_model_bindings",bindingsPreserved,
        "other_views_unchanged",neighborsStayed);
      bool verified = linked && endMoved && sectionMoved && traceMoved && bindingsPreserved && neighborsStayed;
      evidence[committed ? "verified" : "verified_before_commit"] = verified;
      if (!verified) throw new InvalidOperationException("DRAWING_MOVE_ASSOCIATION_OR_POSITION_UNCONFIRMED");
      CheckDrawingViewPlacement(move.Document,move.Page,views,row);
      row.Remove("drawing_view_move_snapshot_stage");
    }
  }
}
