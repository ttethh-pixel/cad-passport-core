using System;
using System.Collections.Generic;
using System.Linq;
using TFlex.Model;
using TFlex.Model.Model2D;
using TFlex.Model.Model3D;

namespace TflexCodexBridge {
  public sealed partial class Engineering {
    sealed class DrawingDiameterPlacement {
      internal Document Document;
      internal string ViewId, DimensionId, SupportId, Bindings, SubType;
      internal CircularDimension Dimension;
      internal ProjectionOutline Support;
      internal FreeNode Anchor;
      internal double AngleDegrees, Offset;
      internal double[] BeforeBounds;
    }

    DrawingDiameterPlacement PrepareDrawingDiameterPlacement(Document document,Dictionary<string,object> args,
      Dictionary<string,object> row) {
      CadApiCompatibility.RequireDiameterArrowAttachment();
      string creator;
      if (!ownedDocuments.TryGetValue(document,out creator) || creator!=owner)
        throw new InvalidOperationException("DRAWING_DIAMETER_PLACEMENT_REQUIRES_OWNED_DOCUMENT");
      var source=ReadBushingDrawingScale(document,S(args,"view_id"),BushingDrawingScale,row);
      if (ReadReflowScaleVariable(ReadReflowFrame(document,source.Fixture.BaseView.Page)).TextValue!="1:2")
        throw new InvalidOperationException("DRAWING_DIAMETER_PLACEMENT_REQUIRES_UPDATED_STAMP");
      double angle=N(args,"angle_deg",Double.NaN),offset=N(args,"offset_mm",Double.NaN);
      if (!(0<=angle && angle<360 && 5<=offset && offset<=60))
        throw new ArgumentException("DRAWING_DIAMETER_PLACEMENT_ARGUMENT_OUTSIDE_RANGE");
      ProjectionOutline support;
      var dimension=ReadDrawingOuterDiameter(document,source,S(args,"object_id"),out support);
      string supportId=support.ObjectId.ToString();
      var before=DrawingDiameterBounds(document,source.Fixture.BaseView.Page,dimension);
      var edit=new DrawingDiameterPlacement {
        Document=document, ViewId=source.Fixture.BaseView.ObjectId.ToString(), DimensionId=dimension.ObjectId.ToString(),
        Dimension=dimension, Support=support, SupportId=supportId, SubType=dimension.SubType.ToString(),
        BeforeBounds=before, Bindings=json.Serialize(Sort(source.Bindings)),
        AngleDegrees=angle, Offset=offset
      };
      row["drawing_diameter_placement_evidence"]=D("verified",false,"object_id",edit.DimensionId,"support_id",supportId,
        "before_bounds_mm",before,"requested_angle_deg",angle,"requested_offset_mm",offset);
      return edit;
    }

    static CircularDimension ReadDrawingOuterDiameter(Document document,DrawingViewScale source,string id,out ProjectionOutline support,FreeNode anchor=null) {
      var circle=ReadScaleBoreCircles(source.Fixture.BaseView)[1];
      var dimension=document.GetDimensions().OfType<CircularDimension>().SingleOrDefault(item=>
        item.ObjectId.ToString()==id && item.Page!=null && item.Page.ObjectId.Equals(source.Fixture.BaseView.SourcePage.ObjectId));
      if (dimension==null || dimension.PrefixSymbol!=DimensionPrefixSymbol.Diameter ||
          dimension.ValueType==DimensionValueType.Manual || Math.Abs(dimension.Value.Value-40)>0.001 ||
          !dimension.DependsOn(circle) ||
          document.GetObjects().OfType<FreeNode>().Any(node=>dimension.DependsOn(node) &&
            (anchor==null||!node.ObjectId.Equals(anchor.ObjectId))) ||
          anchor!=null&&!dimension.DependsOn(anchor))
        throw new InvalidOperationException("DRAWING_DIAMETER_PLACEMENT_REQUIRES_UNFIXED_ASSOCIATIVE_OUTER_DIAMETER");
      support=circle;
      return dimension;
    }

    static double[] DrawingDiameterBounds(Document document,Page sheet,CircularDimension dimension) {
      object result;
      var candidate=AnnotationBoundsCandidate(document,sheet,dimension,true);
      if (!candidate.TryGetValue("bounds_mm",out result) || !DrawingLayoutGeometry.IsUsableRectangle(result as double[]))
        throw new InvalidOperationException("DRAWING_DIAMETER_PLACEMENT_BOUNDS_UNAVAILABLE");
      return (double[])result;
    }

    void ApplyDrawingDiameterPlacement(DrawingDiameterPlacement edit,Dictionary<string,object> row) {
      // TFlexAPI.xml: Dimension.SetArrowNodeAttachObject and FreeNode(Document,Parameter,Parameter).
      var circle=(CircleGeometry)edit.Support.Geometry;
      double radians=edit.AngleDegrees*Math.PI/180;
      double nominalX=circle.CenterX+(circle.Radius+edit.Offset)*Math.Cos(radians);
      double nominalY=circle.CenterY+(circle.Radius+edit.Offset)*Math.Sin(radians);
      edit.Anchor=new FreeNode(edit.Document,new Parameter(nominalX),new Parameter(nominalY)){Page=edit.Dimension.Page};
      if(edit.Document.ApplyChanges(false).ToString()!="OK")
        throw new InvalidOperationException("DRAWING_DIAMETER_ANCHOR_APPLY_FAILED");
      CadApiCompatibility.AttachDiameterArrow(edit.Dimension,edit.Anchor);
      edit.Dimension.MarkChanged();
      edit.Dimension.Regenerate(false);
      if (edit.Document.ApplyChanges(true).ToString()!="OK")
        throw new InvalidOperationException("DRAWING_DIAMETER_PLACEMENT_APPLY_FAILED");
      VerifyDrawingDiameterPlacement(edit,row,false);
      Record(row);
    }

    void VerifyDrawingDiameterPlacement(DrawingDiameterPlacement edit,Dictionary<string,object> row,bool committed) {
      var source=ReadBushingDrawingScale(edit.Document,edit.ViewId,BushingDrawingScale,row);
      var sheet=source.Fixture.BaseView.Page;
      ProjectionOutline support;
      var dimension=ReadDrawingOuterDiameter(edit.Document,source,edit.DimensionId,out support,edit.Anchor);
      string supportId=support.ObjectId.ToString();
      var bounds=DrawingDiameterBounds(edit.Document,sheet,dimension);
      var contourCheck=CheckDiameterContourInk(edit.Document,source,dimension,support,edit.Anchor);
      var label=ReadReflowCaption(edit.Document,source.Fixture.SectionView.SourcePage);
      var annotations=edit.Document.GetDimensions().Cast<Object2D>().Concat(new Object2D[]{label,source.Fixture.Trace}).ToList();
      var ink=InspectAnnotationInk(edit.Document,sheet,PageBounds(sheet),annotations,new HashSet<string>());
      var allContacts=((IEnumerable<object>)ink["overlaps"]).Cast<Dictionary<string,object>>()
        .Where(item=>((string[])item["object_ids"]).Contains(edit.DimensionId)).ToArray();
      var innerId=annotations.OfType<CircularDimension>().Single(item=>item.ObjectId.ToString()!=edit.DimensionId)
        .ObjectId.ToString();
      var center=source.Fixture.BasePosition;
      var contacts=allContacts.Where(item=>{
        var overlap=(double[])item["bounds_mm"];
        return !((string[])item["object_ids"]).Contains(innerId) ||
          overlap.Where((value,index)=>Math.Abs(value-center[index%2])>1).Any();
      }).ToArray();
      bool inkChecked=Object.Equals(ink["status"],"checked");
      bool valid=edit.SupportId==supportId && edit.SubType==dimension.SubType.ToString() && edit.Bindings==json.Serialize(Sort(source.Bindings)) &&
        !SameMoveCoordinates(edit.BeforeBounds,bounds) && inkChecked && contacts.Length==0 &&
        Object.Equals(contourCheck["verified"],true) &&
        ReflowCaptionInsideFrame(edit.Document,sheet,bounds);
      var evidence=(Dictionary<string,object>)row["drawing_diameter_placement_evidence"];
      evidence["after_bounds_mm"]=bounds;
      evidence["value_mm"]=dimension.Value.Value;
      evidence["contacts"]=contacts;
      evidence["placement_anchor_id"]=edit.Anchor.ObjectId.ToString();
      evidence["placement_anchor_local_mm"]=new[]{edit.Anchor.X.Value,edit.Anchor.Y.Value};
      evidence["contour_ink_check"]=contourCheck;
      evidence["shared_center_strokes"]=allContacts.Length-contacts.Length;
      evidence["ink_status"]=ink["status"];
      evidence[committed?"verified":"verified_before_commit"]=valid;
      if (!valid) throw new InvalidOperationException("DRAWING_DIAMETER_PLACEMENT_OR_ASSOCIATION_UNCONFIRMED");
    }
    // Compare the isolated dimension ink to both physical contour masks. A narrow strip along
    // the intentional radial line admits its crossings, while text and other strokes must clear the contours.
    static Dictionary<string,object> CheckDiameterContourInk(Document document,DrawingViewScale source,
      CircularDimension dimension,ProjectionOutline support,FreeNode anchor) {
      var baseView=source.Fixture.BaseView;
      var mapping=document.GetDrawingViews().Single(view=>view.ShowPage!=null&&
        view.ShowPage.ObjectId.Equals(dimension.Page.ObjectId)&&view.Page.ObjectId.Equals(baseView.Page.ObjectId));
      if(!mapping.Visible||mapping.Clipping)throw new InvalidOperationException("DIAMETER_CONTOUR_VIEW_NOT_VISIBLE");
      var circle=(CircleGeometry)support.Geometry;
      double x=circle.CenterX,y=circle.CenterY,targetX=anchor.X.Value,targetY=anchor.Y.Value;
      using(var map=mapping.Transformation) {
        map.ToWCS(ref x,ref y);
        map.ToWCS(ref targetX,ref targetY);
      }
      double dx=targetX-x,dy=targetY-y,length=Math.Sqrt(dx*dx+dy*dy);
      if(!(length>0))throw new InvalidOperationException("DIAMETER_CONTOUR_ANCHOR_DIRECTION_UNAVAILABLE");
      const int density=10;

      var bounds=PageBounds(baseView.Page);
      int width=(int)Math.Ceiling((bounds[2]-bounds[0])*density);
      int height=(int)Math.Ceiling((bounds[3]-bounds[1])*density);
      var evidence=new List<object>();
      bool clean=true;
      using(var image=new System.Drawing.Bitmap(width,height,System.Drawing.Imaging.PixelFormat.Format32bppRgb)) {
        var annotation=DrawingAnnotationInk.Read(dimension,mapping,image,bounds);
        if(annotation.Pixels.Length<10)throw new InvalidOperationException("DIAMETER_DRAWN_INK_UNAVAILABLE");
        foreach(var outline in ReadScaleBoreCircles(baseView)) {
          var contour=DrawingAnnotationInk.Read(outline,mapping,image,bounds);
          if(contour.Pixels.Length<10)throw new InvalidOperationException("DIAMETER_CONTOUR_INK_UNAVAILABLE");
          var contacts=DrawingAnnotationInk.SharedPixels(annotation,contour);
          // The outer circle at the measured tip meets only the radial line. The stroke
          // traverses the inner circle next to the wider body of the filled arrowhead.
          double corridor=outline.ObjectId.Equals(support.ObjectId)?0.8:1.5;
          var unexpected=contacts.Count(pixel=>{
            double px=bounds[0]+(pixel%width+0.5)/density;
            double py=bounds[3]-(pixel/width+0.5)/density;
            return Math.Abs(dx*(py-y)-dy*(px-x))/length>corridor;
          });
          clean &= unexpected==0;
          evidence.Add(D("outline_id",outline.ObjectId.ToString(),"ink_pixels",contour.Pixels.Length,
            "radial_corridor_mm",corridor,"radial_contacts",contacts.Length-unexpected,"unexpected_contacts",unexpected));
        }
      }
      return D("verified",clean,"pixels_per_mm",density,
        "contours",evidence.ToArray());
    }
  }
}
