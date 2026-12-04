using System;
using System.Collections.Generic;
using System.Linq;
using TFlex.Model;
using TFlex.Model.Model2D;

namespace TflexCodexBridge {
  public sealed partial class Engineering {
    const double SectionCaptionGap = 3;

    sealed class ScaledDrawingReflow {
      internal Document Document;
      internal string ViewId, FrameId, CaptionId, CaptionText, Bindings;
      internal Fragment Frame;
      internal LineText Caption;
      internal double CaptionX, TargetY;
    }

    ScaledDrawingReflow PrepareScaledDrawingReflow(Document document, Dictionary<string,object> args,
      Dictionary<string,object> row) {
      string creator;
      if (!ownedDocuments.TryGetValue(document,out creator) || creator != owner)
        throw new InvalidOperationException("DRAWING_REFLOW_REQUIRES_OWNED_DOCUMENT");
      var source = ReadBushingDrawingScale(document,S(args,"view_id"),BushingDrawingScale,row);
      var sheet = source.Fixture.BaseView.Page;
      var frame = ReadReflowFrame(document,sheet);
      row["drawing_reflow_stage"]="read_stamp";
      var beforeScale = ReadReflowScaleVariable(frame).TextValue;
      if (beforeScale != "1:1" && beforeScale != "1:2")
        throw new InvalidOperationException("DRAWING_REFLOW_STOCK_SCALE_VALUE_UNSUPPORTED");
      row["drawing_reflow_stage"]="read_caption";
      var label = ReadReflowCaption(document,source.Fixture.SectionView.SourcePage);
      var bounds = ReflowCaptionBounds(label,source.SectionPosition);
      row["drawing_reflow_stage"]="measure_obstacles";
      var obstacles = ReflowObstacles(document,source);
      double shift = ReflowCaptionShift(bounds,obstacles);
      var predicted = new[]{bounds[0],bounds[1]+shift,bounds[2],bounds[3]+shift};
      if (shift>30 || !ReflowCaptionInsideFrame(document,sheet,predicted))
        throw new InvalidOperationException("DRAWING_REFLOW_NO_FREE_CAPTION_POSITION");
      if (shift<=0.001 && beforeScale=="1:2")
        throw new InvalidOperationException("DRAWING_REFLOW_ALREADY_TIDY");

      var edit = new ScaledDrawingReflow {
        Document=document, ViewId=source.Fixture.BaseView.ObjectId.ToString(), Frame=frame, Caption=label,
        FrameId=frame.ObjectId.ToString(), CaptionId=label.ObjectId.ToString(), CaptionText=label.TextValue,
        Bindings=json.Serialize(Sort(source.Bindings)), CaptionX=label.AbsX, TargetY=label.AbsY
      };
      row["scaled_drawing_reflow_evidence"]=D("verified",false,"scale_label_before",beforeScale,
        "frame_id",edit.FrameId,"caption_id",edit.CaptionId,"caption_before_mm",bounds,"predicted_caption_mm",predicted);
      return edit;
    }

    static Fragment ReadReflowFrame(Document document,Page sheet) {
      var frame=document.GetFragments().SingleOrDefault(item=>item.Page!=null&&item.Page.ObjectId.Equals(sheet.ObjectId));
      if (frame==null || !frame.Visible || !DrawingFrameTemplate.IsStockFirstSheet(PhysicalFramePath(frame)))
        throw new InvalidOperationException("DRAWING_REFLOW_REQUIRES_VISIBLE_STOCK_FRAME");
      return frame;
    }

    // TFlexAPI.xml: Fragment.GetVariableValue(String,Boolean), Variable.IsText/IsExternal/TextValue.
    static FragmentVariableValue ReadReflowScaleVariable(Fragment frame) {
      var variable=frame.GetVariables(true).SingleOrDefault(item=>item.Name=="$maschtab");
      if (variable==null || !variable.IsText || !CadApiCompatibility.IsExternal(frame,variable))
        throw new InvalidOperationException("DRAWING_REFLOW_STOCK_SCALE_VARIABLE_UNAVAILABLE");
      return variable;
    }

    static LineText ReadReflowCaption(Document document,Page projectionPage) {
      // TFlexAPI.xml: Document.GetObjects, LineText.TextValue, X, Y and Parameter.Variable.
      var labels=document.GetObjects().OfType<LineText>().Where(item=>item.Page!=null&&
        item.Page.ObjectId.Equals(projectionPage.ObjectId)).ToArray();
      if (labels.Length!=1 || !new[]{"А-А","А–А","A-A","A–A"}.Contains(labels[0].TextValue) ||
          labels[0].X.Variable!=null || labels[0].Y.Variable!=null)
        throw new InvalidOperationException("DRAWING_REFLOW_REQUIRES_SINGLE_CONSTANT_SECTION_CAPTION");
      return labels[0];
    }

    static double[] ReflowCaptionBounds(LineText label,double[] origin) {
      var rect=label.BoundRect;
      var bounds=new[]{rect.Left+origin[0],rect.Bottom+origin[1],rect.Right+origin[0],rect.Top+origin[1]};
      if (!DrawingLayoutGeometry.IsUsableRectangle(bounds))
        throw new InvalidOperationException("DRAWING_REFLOW_CAPTION_BOUNDS_UNAVAILABLE");
      return bounds;
    }

    static List<double[]> ReflowObstacles(Document document,DrawingViewScale source) {
      var sheet=source.Fixture.BaseView.Page;
      var bounds=new List<double[]>{source.Fixture.BaseBounds,source.Fixture.SectionBounds};
      foreach (var dimension in document.GetDimensions()) {
        object candidate;
        if (!AnnotationBoundsCandidate(document,sheet,dimension,true).TryGetValue("bounds_mm",out candidate) ||
            !DrawingLayoutGeometry.IsUsableRectangle(candidate as double[]))
          throw new InvalidOperationException("DRAWING_REFLOW_DIMENSION_BOUNDS_UNAVAILABLE");
        bounds.Add((double[])candidate);
      }
      return bounds;
    }

    static bool ReflowSameColumn(double[] caption,double[] other) {
      return caption[0]<other[2]+SectionCaptionGap && caption[2]>other[0]-SectionCaptionGap;
    }

    static bool ReflowCaptionInsideFrame(Document document,Page sheet,double[] bounds) {
      object frame;
      if (!FlangeFrameBoundsCandidate(document,sheet,PageBounds(sheet)).TryGetValue("bounds_mm",out frame)) return false;
      var field=frame as double[];
      return DrawingLayoutGeometry.IsUsableRectangle(field)&&bounds[0]>=field[0]&&bounds[1]>=field[1]&&
        bounds[2]<=field[2]&&bounds[3]<=field[3]&&
        DrawingLayoutGeometry.TitleBlockPlacement(DrawingLayoutGeometry.NominalTitleBlock(field),bounds)=="candidate_clear";
    }

    static double ReflowCaptionShift(double[] bounds,IEnumerable<double[]> obstacles) {
      double desiredBottom=obstacles.Where(rect=>ReflowSameColumn(bounds,rect))
        .Select(rect=>rect[3]+SectionCaptionGap).DefaultIfEmpty(bounds[1]).Max();
      return Math.Max(0,desiredBottom-bounds[1]);
    }

    void ApplyScaledDrawingReflow(ScaledDrawingReflow edit,Dictionary<string,object> row) {
      row["drawing_reflow_stage"]="update_stamp";
      edit.Frame.GetVariableValue("$maschtab",true).TextValue="1:2";
      // TFlexAPI.xml: LineText.Y, ModelObject.MarkChanged and Regenerate, Page.Scale.
      // Moving a stale label in its scaled projection page requires a fresh native text rectangle first.
      edit.Caption.MarkChanged();
      edit.Caption.Regenerate(false);
      if (edit.Document.ApplyChanges(true).ToString()!="OK")
        throw new InvalidOperationException("DRAWING_REFLOW_REGENERATION_FAILED");

      var source=ReadBushingDrawingScale(edit.Document,edit.ViewId,BushingDrawingScale,row);
      var bounds=ReflowCaptionBounds(edit.Caption,source.SectionPosition);
      double shift=ReflowCaptionShift(bounds,ReflowObstacles(edit.Document,source));
      var predicted=new[]{bounds[0],bounds[1]+shift,bounds[2],bounds[3]+shift};
      var evidence=(Dictionary<string,object>)row["scaled_drawing_reflow_evidence"];
      evidence["caption_after_native_regenerate_mm"]=bounds;
      evidence["predicted_caption_after_regenerate_mm"]=predicted;
      if (shift>30 || !ReflowCaptionInsideFrame(edit.Document,source.Fixture.BaseView.Page,predicted))
        throw new InvalidOperationException("DRAWING_REFLOW_NO_FREE_CAPTION_POSITION");
      edit.CaptionX=edit.Caption.AbsX;
      edit.TargetY=edit.Caption.AbsY+shift;
      if (shift>0.001) {
        double pageScale=edit.Caption.Page.Scale.Value;
        evidence["caption_page_scale"]=pageScale;
        if (Math.Abs(pageScale-BushingDrawingScale)>0.000001)
          throw new InvalidOperationException("DRAWING_REFLOW_CAPTION_PAGE_SCALE_UNCONFIRMED");
        evidence["requested_caption_absolute_y_mm"]=edit.TargetY;
        edit.Caption.Y=new Parameter(edit.TargetY/pageScale);
        edit.Caption.MarkChanged();
        edit.Caption.Regenerate(false);
        if (edit.Document.ApplyChanges(true).ToString()!="OK")
          throw new InvalidOperationException("DRAWING_REFLOW_APPLY_FAILED");
      }
      VerifyScaledDrawingReflow(edit,row,false);
      Record(row);
    }

    void VerifyScaledDrawingReflow(ScaledDrawingReflow edit,Dictionary<string,object> row,bool committed) {
      var source=ReadBushingDrawingScale(edit.Document,edit.ViewId,BushingDrawingScale,row);
      var sheet=source.Fixture.BaseView.Page;
      var label=ReadReflowCaption(edit.Document,source.Fixture.SectionView.SourcePage);
      var frame=ReadReflowFrame(edit.Document,sheet);
      var bounds=ReflowCaptionBounds(label,source.SectionPosition);
      var obstacles=ReflowObstacles(edit.Document,source);
      bool clear=ReflowCaptionInsideFrame(edit.Document,sheet,bounds) &&
        obstacles.Where(rect=>ReflowSameColumn(bounds,rect)).All(rect=>bounds[1]>=rect[3]+SectionCaptionGap-0.01);
      var annotations=edit.Document.GetDimensions().Cast<Object2D>().Concat(new Object2D[]{label,source.Fixture.Trace}).ToList();
      var ink=InspectAnnotationInk(edit.Document,sheet,PageBounds(sheet),annotations,new HashSet<string>());
      var labelContacts=((IEnumerable<object>)ink["overlaps"]).Cast<Dictionary<string,object>>()
        .Where(overlap=>((string[])overlap["object_ids"]).Contains(edit.CaptionId)).ToArray();
      var labelVerified=((IEnumerable<object>)ink["assessed"]).Cast<Dictionary<string,object>>().Any(item=>S(item,"object_id")==edit.CaptionId) &&
        ((IEnumerable<object>)ink["assessed"]).Count()==annotations.Count && labelContacts.Length==0;
      var scale=ReadReflowScaleVariable(frame).TextValue;
      var evidence=(Dictionary<string,object>)row["scaled_drawing_reflow_evidence"];
      evidence["scale_label_after"]=scale;
      evidence["caption_after_mm"]=bounds;
      evidence["caption_ink_contacts"]=labelContacts;
      evidence["ink_status"]=ink["status"];
      bool verified=scale=="1:2" && frame.ObjectId.ToString()==edit.FrameId && label.ObjectId.ToString()==edit.CaptionId &&
        label.TextValue==edit.CaptionText && SameMoveCoordinates(new[]{label.AbsX,label.AbsY},new[]{edit.CaptionX,edit.TargetY}) &&
        clear && labelVerified && edit.Bindings==json.Serialize(Sort(source.Bindings));
      evidence[committed?"verified":"verified_before_commit"]=verified;
      if (!verified) throw new InvalidOperationException("DRAWING_REFLOW_STAMP_CAPTION_OR_ASSOCIATION_UNCONFIRMED");
    }
  }
}
