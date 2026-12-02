using System;
using System.Collections.Generic;
using System.Linq;
using TFlex.Model;
using TFlex.Model.Model3D;
using TFlex.Model.Model3D.Geometry;

namespace TflexCodexBridge {
  public sealed partial class Engineering {
    // TFlexAPI3D.xml: SheetMetalPart.Profiles/Thickness/Type, Bend.Face/BendAxisPoint1/2,
    // Bend.Radius/Angle/Position/NLF.
    ModelObject BuildSheetMetal(Document document,string id,Dictionary<string,object> args,string name) {
      string creator;
      if(!ownedDocuments.TryGetValue(document,out creator)||creator!=owner||
        !Object.ReferenceEquals(TFlex.Application.ActiveDocument,document)||
        TFlex.Application.Documents.Cast<Document>().Count()!=1)
        throw new InvalidOperationException("SHEET_METAL_REQUIRES_ISOLATED_OWNED_DOCUMENT");
      if(id=="create_sheet_metal_stock") {
        var profile=Resolve(Obj(args,"profile_ref")) as AreaProfile;
        if(profile==null)throw new ArgumentException("SHEET_METAL_AREA_PROFILE_REQUIRED");
        double thickness=Positive(args,"thickness_mm");
        var contour=profile.Geometry.SheetContour;
        var stock=new SheetMetalPart(document);
        stock.Name=name;
        stock.Thickness=thickness;
        stock.Type=SheetMetalPart.ExtrusionType.Up;
        stock.Profiles.Add(contour);
        return stock;
      }
      var source=Resolve(Obj(args,"target_ref")) as Operation;
      if(source==null||!source.TopLevel)throw new ArgumentException("SHEET_METAL_TOP_LEVEL_BODY_REQUIRED");
      var selected=MeasureSelected(document,source,Ref(source,"operation"),"sheet_metal_source");
      if(!Object.Equals(selected["valid"],true)||N(selected,"body_count")!=1)
        throw new ArgumentException("SHEET_METAL_SINGLE_VALID_SOLID_REQUIRED");
      var face=ResolveFaceForFamily4(Obj(args,"face_ref"),source);
      if(!(face.Surface is BasePlaneSurface))throw new ArgumentException("SHEET_METAL_PLANAR_FACE_REQUIRED");
      double factor=N(args,"k_factor",-1);
      if(!(factor>=0&&factor<=1))throw new ArgumentException("SHEET_METAL_INVALID_K_FACTOR");
      var first=Resolve(Obj(args,"first_node_ref")) as Node3D;
      var second=Resolve(Obj(args,"second_node_ref")) as Node3D;
      if(first==null||second==null||first.ObjectId.Equals(second.ObjectId))
        throw new ArgumentException("SHEET_METAL_DISTINCT_AXIS_NODES_REQUIRED");
      double angle=Positive(args,"angle_deg"),radius=Positive(args,"radius_mm");
      if(angle>=180)throw new ArgumentException("SHEET_METAL_ANGLE_MUST_BE_LESS_THAN_180");
      var firstPoint=first.Geometry.Point;
      var secondPoint=second.Geometry.Point;
      var bend=new Bend(document);
      bend.Name=name;
      bend.Type=Bend.OperationType.Bending;
      bend.Face=face;
      bend.BendAxisPoint1=firstPoint;
      bend.BendAxisPoint2=secondPoint;
      bend.Radius=radius;
      bend.Angle=angle;
      bend.AutoNLF=false;
      bend.NLF=factor;
      bend.Position=Bend.PositionType.Center;
      bend.ReverseAngle=Object.Equals(args["reverse_angle"],true);
      return bend;

    }
  }
}
