using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using TFlex.Model;
using TFlex.Model.Model3D;
using TFlex.Model.Model3D.Geometry;

namespace TflexCodexBridge {
  public sealed partial class Engineering {
    const double DevelopmentToleranceMm=0.001;

    static void RequireDevelopment(bool condition,string reason) {
      if(!condition)throw new InvalidOperationException("SHEET_DEVELOPMENT_"+reason);
    }
    static bool DevelopmentNear(double a,double b) {return Math.Abs(a-b)<=DevelopmentToleranceMm;}
    static double[] DevelopmentPoint(BasePoint3D p) {return new[]{1000*p.X,1000*p.Y,1000*p.Z};}
    static int DevelopmentAxis(BaseDirection direction) {
      var values=DirectionValues(direction);
      for(int i=0;i<3;i++)if(Math.Abs(values[i])>0.999999999)return i;
      throw new ArgumentException("SHEET_DEVELOPMENT_PRINCIPAL_AXES_REQUIRED");
    }

    sealed class DevelopmentBounds {
      public readonly double[] Low,High;
      public DevelopmentBounds(BaseBox box) {
        RequireDevelopment(box.Valid,"INVALID_BOUNDS");
        Low=DevelopmentPoint(box.Minimum);High=DevelopmentPoint(box.Maximum);
      }
      public double Size(int i) {return High[i]-Low[i];}
      public double Mid(int i) {return (Low[i]+High[i])/2;}
    }
    sealed class DevelopmentCircle {
      public double[] Center;
      public double Radius;
    }
    static List<DevelopmentCircle> DevelopmentHoles(ModelFace face) {
      var loops=face.Loops.Cast<BaseLoop>().Select(x=>x).ToList();
      RequireDevelopment(loops.Count==3&&loops.Count(l=>l.LoopType==LoopType.Outer)==1&&
        loops.Count(l=>l.LoopType==LoopType.Inner)==2,"TWO_CENTRAL_HOLES_REQUIRED");
      var holes=new List<DevelopmentCircle>();
      foreach(var loop in loops.Where(l=>l.LoopType==LoopType.Inner)){
        var edges=loop.Edges.Cast<BaseEdge>().Select(e=>e.Curve as BaseCircleCurve).ToList();
        RequireDevelopment(edges.Count>0&&edges.All(e=>e!=null),"CIRCULAR_HOLES_REQUIRED");
        var first=edges[0];var center=DevelopmentPoint(first.Center);double radius=1000*first.Radius;
        RequireDevelopment(radius>0&&edges.All(e=>DevelopmentNear(1000*e.Radius,radius)&&
          DevelopmentPoint(e.Center).Zip(center,DevelopmentNear).All(v=>v)),"INVALID_CIRCULAR_LOOP");
        holes.Add(new DevelopmentCircle{Center=center,Radius=radius});
      }
      return holes;
    }
    static bool DevelopmentSharesEdge(ModelFace a,ModelFace b) {
      var ids=new HashSet<int>(a.Edges.Cast<ModelEdge>().Select(e=>e.Entity));
      return b.Edges.Cast<ModelEdge>().Any(e=>ids.Contains(e.Entity));
    }

    sealed class DevelopmentChain {
      public ModelFace Center;
      public ModelFace[] Faces;
      public int Normal,WidthAxis,LengthAxis;
      public double Width,StraightLength,RadiusSum,Side;
      public DevelopmentBounds CenterBounds;
      public List<DevelopmentCircle> Holes;
      public double Length {get{return StraightLength+Math.PI/2*RadiusSum;}}
    }
    // TFlexAPI3D.xml: ModelFace.Surface/Edges/Loops, BasePlaneSurface.Plane, BaseCylinderSurface.Axis/Radius.
    static DevelopmentChain ReadDevelopmentChain(ModelFace[] faces) {
      var bends=faces.Where(f=>f.Surface is BaseCylinderSurface).ToList();
      var flats=faces.Where(f=>f.Surface is BasePlaneSurface).ToList();
      RequireDevelopment(faces.Length==5&&faces.Select(f=>f.Entity).Distinct().Count()==5&&
        flats.Count==3&&bends.Count==2,"THREE_PLANES_AND_TWO_BENDS_REQUIRED");
      var centers=flats.Where(f=>bends.All(b=>DevelopmentSharesEdge(b,f))).ToList();
      RequireDevelopment(centers.Count==1,"MIDDLE_FACE_MISSING");
      var center=centers[0];var cb=new DevelopmentBounds(center.FindBoundBox());
      int width=DevelopmentAxis(((BaseCylinderSurface)bends[0].Surface).Axis.Direction);
      int normal=DevelopmentAxis(((BasePlaneSurface)center.Surface).Plane.Normal);
      RequireDevelopment(width!=normal,"BEND_AXIS_NOT_IN_CENTER_PLANE");
      int length=3-width-normal;var sides=flats.Where(f=>f.Entity!=center.Entity).ToList();
      var chain=new DevelopmentChain{Faces=faces,Center=center,CenterBounds=cb,WidthAxis=width,Normal=normal,
        LengthAxis=length,Width=cb.Size(width),StraightLength=cb.Size(length),Holes=DevelopmentHoles(center)};
      RequireDevelopment(chain.Width>0&&chain.StraightLength>0,"DEGENERATE_CENTER");
      var used=new HashSet<int>();
      foreach(var bend in bends){
        var cylinder=(BaseCylinderSurface)bend.Surface;var box=new DevelopmentBounds(bend.FindBoundBox());
        double r=1000*cylinder.Radius;
        RequireDevelopment(r>0&&DevelopmentAxis(cylinder.Axis.Direction)==width&&
          DevelopmentNear(box.Size(normal),r)&&DevelopmentNear(box.Size(length),r),"QUARTER_CYLINDER_REQUIRED");
        var adjacent=sides.Where(f=>DevelopmentSharesEdge(bend,f)).ToList();
        RequireDevelopment(adjacent.Count==1&&used.Add(adjacent[0].Entity),"OPEN_U_CHAIN_REQUIRED");
        var side=adjacent[0];var sb=new DevelopmentBounds(side.FindBoundBox());
        RequireDevelopment(DevelopmentAxis(((BasePlaneSurface)side.Surface).Plane.Normal)==length&&
          side.Loops.Length==1&&sb.Size(normal)>0,"RECTANGULAR_FLANGE_REQUIRED");
        double sign=Math.Sign(sb.Mid(normal)-cb.Mid(normal));
        RequireDevelopment(sign!=0&&(chain.Side==0||sign==chain.Side),"FLANGES_MUST_FACE_SAME_SIDE");
        chain.Side=sign;chain.StraightLength+=sb.Size(normal);chain.RadiusSum+=r;
      }
      foreach(var face in faces){
        var box=new DevelopmentBounds(face.FindBoundBox());
        RequireDevelopment(DevelopmentNear(box.Low[width],cb.Low[width])&&DevelopmentNear(box.High[width],cb.High[width]),
          "CONSTANT_WIDTH_REQUIRED");
      }
      return chain;
    }

    sealed class FoldedDevelopment {
      public Bend Source;
      public DevelopmentChain Chain;
      public double Thickness;
    }
    static bool DevelopmentCoaxial(BaseCylinderSurface a,BaseCylinderSurface b) {
      int axis=DevelopmentAxis(a.Axis.Direction);
      if(axis!=DevelopmentAxis(b.Axis.Direction))return false;
      var p=DevelopmentPoint(a.Axis.Origin);var q=DevelopmentPoint(b.Axis.Origin);
      return Enumerable.Range(0,3).Where(i=>i!=axis).All(i=>DevelopmentNear(p[i],q[i]));
    }
    FoldedDevelopment ReadDevelopmentSource(Document d,Bend source) {
      RequireDevelopment(source!=null&&source.TopLevel,"TOP_LEVEL_NATIVE_BEND_REQUIRED");
      var measure=MeasureSelected(d,source,Ref(source,"operation"),"folded_source");
      RequireDevelopment(Object.Equals(measure["valid"],true)&&N(measure,"body_count")==1,"INVALID_FOLDED_SOLID");
      var stock=Document3D.GetOperations(d).OfType<SheetMetalPart>().Where(s=>source.DependsOn(s)).ToList();
      RequireDevelopment(stock.Count==1,"NATIVE_SHEET_STOCK_REQUIRED");double thickness=stock[0].Thickness.Value;
      RequireDevelopment(thickness>DevelopmentToleranceMm,"INVALID_STOCK_THICKNESS");
      var all=source.Geometry.Solid.Cast<ModelBody>().Single().Faces.Cast<ModelFace>().Select(f=>f).ToList();
      var curves=all.Where(f=>f.Surface is BaseCylinderSurface).ToList();
      RequireDevelopment(curves.Count==6&&all.All(f=>f.Surface is BasePlaneSurface||f.Surface is BaseCylinderSurface),"UNSUPPORTED_SOURCE_FACES");
      var inner=curves.Where(f=>{
        var c=(BaseCylinderSurface)f.Surface;
        return curves.Count(other=>{
          var paired=(BaseCylinderSurface)other.Surface;
          return DevelopmentNear(1000*(paired.Radius-c.Radius),thickness)&&DevelopmentCoaxial(c,paired);
        })==1;
      }).ToList();
      RequireDevelopment(inner.Count==2,"TWO_INNER_BEND_PAIRS_REQUIRED");
      int width=DevelopmentAxis(((BaseCylinderSurface)inner[0].Surface).Axis.Direction);
      var flats=all.Where(f=>f.Surface is BasePlaneSurface&&
        DevelopmentAxis(((BasePlaneSurface)f.Surface).Plane.Normal)!=width&&inner.Any(b=>DevelopmentSharesEdge(b,f)));
      var chain=ReadDevelopmentChain(inner.Concat(flats).ToArray());
      var holeWalls=curves.Where(f=>DevelopmentAxis(((BaseCylinderSurface)f.Surface).Axis.Direction)==chain.Normal).ToList();
      RequireDevelopment(holeWalls.Count==2&&chain.Holes.All(h=>holeWalls.Count(f=>{
        var c=(BaseCylinderSurface)f.Surface;var p=DevelopmentPoint(c.Axis.Origin);
        return DevelopmentNear(1000*c.Radius,h.Radius)&&DevelopmentNear(p[width],h.Center[width])&&
          DevelopmentNear(p[chain.LengthAxis],h.Center[chain.LengthAxis])&&
          DevelopmentNear(new DevelopmentBounds(f.FindBoundBox()).Size(chain.Normal),thickness);
      })==1),"TWO_THROUGH_HOLES_REQUIRED");
      // Two quarter-annuli join the three straight portions of a prismatic U-channel.
      double bendSection=inner.Sum(face=>{
        double radius=1000*((BaseCylinderSurface)face.Surface).Radius;
        return Math.PI/4*thickness*(2*radius+thickness);
      });
      double holeArea=chain.Holes.Sum(h=>Math.PI*h.Radius*h.Radius);
      double predictedVolume=(chain.StraightLength*thickness+bendSection)*chain.Width-holeArea*thickness;
      RequireDevelopment(Math.Abs(N(measure,"volume_mm3")-predictedVolume)<=.01*thickness,"FOLDED_VOLUME_MISMATCH");
      return new FoldedDevelopment{Source=source,Thickness=thickness,Chain=chain};
    }
    sealed class NeutralDevelopment {
      public FoldedDevelopment Folded;
      public DevelopmentChain Chain;
      public OffsetSurf Surface;
    }
    NeutralDevelopment ReadNeutralDevelopment(Document d,OffsetSurf surface) {
      RequireDevelopment(surface!=null&&surface.StoreSourceBody,"RETAINED_SOURCE_REQUIRED");
      var folded=ReadDevelopmentSource(d,surface.SourceOperation as Bend);
      RequireDevelopment(surface.DependsOn(folded.Source),"FOLDED_DEPENDENCY_MISSING");
      var sheets=surface.Geometry.Sheet.Cast<ModelBody>().Select(b=>b).ToList();
      RequireDevelopment(sheets.Count==1,"ONE_NEUTRAL_SHEET_REQUIRED");
      var neutral=ReadDevelopmentChain(sheets[0].Faces.Cast<ModelFace>().Select(f=>f).ToArray());
      var input=folded.Chain;double delta=-surface.Value.Value;
      RequireDevelopment(delta>=0&&delta<=folded.Thickness&&neutral.Normal==input.Normal&&neutral.WidthAxis==input.WidthAxis&&
        DevelopmentNear(neutral.Width,input.Width)&&DevelopmentNear(neutral.StraightLength,input.StraightLength)&&
        DevelopmentNear(neutral.CenterBounds.Mid(input.Normal),input.CenterBounds.Mid(input.Normal)-input.Side*delta),
        "NEUTRAL_PLANE_OR_LENGTH_MISMATCH");
      foreach(var f in input.Faces.Where(f=>f.Surface is BaseCylinderSurface)){
        var c=(BaseCylinderSurface)f.Surface;
        RequireDevelopment(neutral.Faces.Select(n=>n.Surface as BaseCylinderSurface).Count(n=>n!=null&&
          DevelopmentCoaxial(n,c)&&DevelopmentNear(1000*(n.Radius-c.Radius),delta))==1,"NEUTRAL_RADIUS_MISMATCH");
      }
      RequireHolePositions(input,neutral.Holes);
      return new NeutralDevelopment{Surface=surface,Folded=folded,Chain=neutral};
    }
    static void RequireHolePositions(DevelopmentChain chain,List<DevelopmentCircle> actual) {
      RequireDevelopment(actual.Count==2&&chain.Holes.All(h=>actual.Count(a=>DevelopmentNear(h.Radius,a.Radius)&&
        DevelopmentNear(h.Center[chain.LengthAxis],a.Center[chain.LengthAxis])&&
        DevelopmentNear(h.Center[chain.WidthAxis],a.Center[chain.WidthAxis]))==1),"HOLE_POSITION_OR_RADIUS_MISMATCH");
    }
    NeutralDevelopment ReadDevelopedProfile(Document d,SurfaceSetDevelopmentProfile profile) {
      RequireDevelopment(profile!=null,"DEVELOPED_PROFILE_REQUIRED");
      var surfaces=Document3D.GetOperations(d).OfType<OffsetSurf>().Where(s=>profile.DependsOn(s)).ToList();
      RequireDevelopment(surfaces.Count==1,"NEUTRAL_DEPENDENCY_MISSING");
      var neutral=ReadNeutralDevelopment(d,surfaces[0]);var c=neutral.Chain;
      var sheets=profile.Geometry.Sheet.Cast<ModelBody>().Select(b=>b).ToList();
      RequireDevelopment(sheets.Count==1&&sheets[0].Faces.Length==1,"ONE_DEVELOPED_FACE_REQUIRED");
      var face=(ModelFace)sheets[0].Faces[0];var box=new DevelopmentBounds(face.FindBoundBox());
      RequireDevelopment(face.Surface is BasePlaneSurface&&DevelopmentNear(box.Size(c.Normal),0)&&
        DevelopmentNear(box.Mid(c.Normal),c.CenterBounds.Mid(c.Normal))&&
        DevelopmentNear(box.Size(c.LengthAxis),c.Length)&&DevelopmentNear(box.Size(c.WidthAxis),c.Width),"FLAT_PROFILE_BOUNDS_MISMATCH");
      RequireHolePositions(c,DevelopmentHoles(face));
      return neutral;
    }

    // TFlexAPI.chm P_TFlex_Model_Model3D_OffsetSurf_SourceOperation.htm; TFlexAPI3D.xml
    // OffsetSurf.AddOffsetFace/Outside/StoreSourceBody/Value, SurfaceSetDevelopmentProfile.DevelopmentFaces/
    // PointOnFace/DeleteRedundant, ThickenExtrusion.Profile/ForwardLength, Profile.GeometryData.SheetContour.
    static bool ValidDevelopmentAnchor(DevelopmentChain c,double[] p) {
      return DevelopmentNear(p[c.Normal],c.CenterBounds.Mid(c.Normal))&&
        new[]{c.WidthAxis,c.LengthAxis}.All(i=>p[i]>c.CenterBounds.Low[i]&&p[i]<c.CenterBounds.High[i])&&
        c.Holes.All(h=>Math.Pow(p[c.WidthAxis]-h.Center[c.WidthAxis],2)+Math.Pow(p[c.LengthAxis]-h.Center[c.LengthAxis],2)>
          Math.Pow(h.Radius+DevelopmentToleranceMm,2));
    }
    static double[] FindDevelopmentAnchor(DevelopmentChain c) {
      var fractions=new[]{0.5,0.2,0.8};
      foreach(double length in fractions)foreach(double width in fractions) {
        var p=new double[3];p[c.Normal]=c.CenterBounds.Mid(c.Normal);
        p[c.LengthAxis]=c.CenterBounds.Low[c.LengthAxis]+length*c.CenterBounds.Size(c.LengthAxis);
        p[c.WidthAxis]=c.CenterBounds.Low[c.WidthAxis]+width*c.CenterBounds.Size(c.WidthAxis);
        if(ValidDevelopmentAnchor(c,p))return p;
      }
      throw new InvalidOperationException("SHEET_DEVELOPMENT_ANCHOR_NOT_FOUND");
    }
    Func<ModelObject> PrepareSheetDevelopment(Document d,string id,Dictionary<string,object> args,string name,Dictionary<string,object> row) {
      if(id=="create_sheet_neutral_surface"){
        var folded=ReadDevelopmentSource(d,Resolve(Obj(args,"target_ref")) as Bend);
        var faces=folded.Chain.Faces.ToList();
        if(args.ContainsKey("face_refs")) {
          var references=(IEnumerable)args["face_refs"];
          faces=references.Cast<Dictionary<string,object>>().Select(r=>ResolveFaceForFamily4(r,folded.Source)).ToList();
          var selectedIds=new HashSet<int>(faces.Select(f=>f.Entity));
          RequireDevelopment(faces.Count==5&&selectedIds.SetEquals(folded.Chain.Faces.Select(f=>f.Entity)),"EXACT_INNER_FACE_CHAIN_REQUIRED");
        }
        double t=Positive(args,"thickness_mm"),k=N(args,"k_factor",-1);
        RequireDevelopment(DevelopmentNear(t,folded.Thickness)&&k>=0&&k<=1,"INVALID_THICKNESS_OR_K_FACTOR");
        double signedOffset=-t*k;
        return ()=>{
          var result=new OffsetSurf(d);result.Name=name;result.SourceOperation=folded.Source;result.StoreSourceBody=true;
          result.Outside=false;result.Value=signedOffset;
          foreach(var f in faces)result.AddOffsetFace(f,new Parameter(signedOffset));
          return result;
        };
      }
      if(id=="create_sheet_development_profile"){
        var surface=Resolve(Obj(args,"target_ref")) as OffsetSurf;
        var c=ReadNeutralDevelopment(d,surface).Chain;
        Node3D node=null;
        if(args.ContainsKey("node_ref")) {
          node=Resolve(Obj(args,"node_ref")) as Node3D;
          RequireDevelopment(node!=null&&node.Geometry.Point.Valid&&
            ValidDevelopmentAnchor(c,DevelopmentPoint(node.Geometry.Point)),"ANCHOR_OUTSIDE_CENTER_PATCH");
        }
        var p=node==null?FindDevelopmentAnchor(c):null;
        return ()=>{
          var anchor=node??PointNode(d,p);
          if(node==null)RequireDevelopment(d.ApplyChanges(true).ToString()=="OK","ANCHOR_APPLY_FAILED");
          RequireDevelopment(anchor.Geometry.Point.Valid,"VALID_ANCHOR_NODE_REQUIRED");
          row["sheet_anchor_id"]=anchor.ID;
          var result=new SurfaceSetDevelopmentProfile(d);result.Name=name;result.DeleteRedundant=true;
          foreach(var face in c.Faces)result.DevelopmentFaces.Add(face);
          result.PointOnFace=anchor.Geometry.Point;return result;
        };
      }
      if(id=="create_sheet_flat_body"){
        var profile=Resolve(Obj(args,"profile_ref")) as SurfaceSetDevelopmentProfile;
        var neutral=ReadDevelopedProfile(d,profile);double thickness=Positive(args,"thickness_mm");
        RequireDevelopment(DevelopmentNear(thickness,neutral.Folded.Thickness),"FLAT_THICKNESS_MISMATCH");
        var section=profile.Geometry.SheetContour;
        return ()=>{
          var result=new ThickenExtrusion(d);result.Name=name;result.Thickness1=0;
          result.LengthType=ThickenExtrusion.LengthValue.ValueNo;result.ForwardLength=thickness;result.Profile.Add(section);return result;
        };
      }
      throw new ArgumentException("Unsupported sheet development operation: "+id);
    }

    void VerifySheetDevelopment(Document d,string id,ModelObject created,Dictionary<string,object> args,Dictionary<string,object> row) {
      NeutralDevelopment neutral;
      if(id=="create_sheet_neutral_surface"){
        neutral=ReadNeutralDevelopment(d,created as OffsetSurf);
        RequireDevelopment(neutral.Folded.Source.ID==Convert.ToUInt32(Obj(args,"target_ref")["id"])&&
          DevelopmentNear(-neutral.Surface.Value.Value,N(args,"thickness_mm")*N(args,"k_factor")),"NEUTRAL_SOURCE_OR_OFFSET_MISMATCH");
      }else if(id=="create_sheet_development_profile"){
        var profile=(SurfaceSetDevelopmentProfile)created;neutral=ReadDevelopedProfile(d,profile);
        uint nodeId=Convert.ToUInt32(row["sheet_anchor_id"]);
        var anchor=Document3D.GetNodes3D(d).FirstOrDefault(n=>n.ID==nodeId);
        RequireDevelopment(neutral.Surface.ID==Convert.ToUInt32(Obj(args,"target_ref")["id"])&&
          anchor!=null&&profile.DependsOn(anchor),"PROFILE_SOURCE_OR_ANCHOR_MISMATCH");
      }else if(id=="create_sheet_flat_body"){
        var flat=(ThickenExtrusion)created;uint profileId=Convert.ToUInt32(Obj(args,"profile_ref")["id"]);
        var profile=Document3D.GetProfiles(d).OfType<SurfaceSetDevelopmentProfile>().Single(p=>p.ID==profileId);
        neutral=ReadDevelopedProfile(d,profile);var shape=neutral.Chain;double t=neutral.Folded.Thickness;
        var measurement=MeasureSelected(d,flat,Ref(flat,"operation"),"flat_body");
        var size=measurement.ContainsKey("size_mm")?measurement["size_mm"] as double[]:null;
        double area=shape.Length*shape.Width-shape.Holes.Sum(h=>Math.PI*h.Radius*h.Radius);
        RequireDevelopment(flat.TopLevel&&flat.DependsOn(profile)&&Object.Equals(measurement["valid"],true)&&N(measurement,"body_count")==1&&
          size!=null&&DevelopmentNear(size[shape.LengthAxis],shape.Length)&&DevelopmentNear(size[shape.WidthAxis],shape.Width)&&
          DevelopmentNear(size[shape.Normal],t)&&Math.Abs(N(measurement,"volume_mm3")/t-area)<=0.01,"FLAT_SOLID_VERIFICATION_FAILED");
        var walls=flat.Geometry.Solid.Cast<ModelBody>().Single().Faces.Cast<ModelFace>().Where(f=>f.Surface is BaseCylinderSurface).ToList();
        RequireDevelopment(walls.Count==2,"FLAT_TWO_HOLES_REQUIRED");
        var holes=new List<DevelopmentCircle>();
        foreach(var wall in walls){
          var cylinder=(BaseCylinderSurface)wall.Surface;
          RequireDevelopment(DevelopmentAxis(cylinder.Axis.Direction)==shape.Normal&&
            DevelopmentNear(new DevelopmentBounds(wall.FindBoundBox()).Size(shape.Normal),t),"FLAT_THROUGH_HOLE_REQUIRED");
          holes.Add(new DevelopmentCircle{Center=DevelopmentPoint(cylinder.Axis.Origin),Radius=1000*cylinder.Radius});
        }
        RequireHolePositions(shape,holes);
        row["sheet_flat_measurement"]=measurement;
      }else throw new ArgumentException("Unsupported sheet development verification: "+id);
      row["sheet_development"]=D("folded_source",Ref(neutral.Folded.Source,"operation"),"neutral_surface",Ref(neutral.Surface,"operation"),
        "folded_source_top_level",neutral.Folded.Source.TopLevel,"sheet_thickness_mm",neutral.Folded.Thickness,
        "developed_length_mm",neutral.Chain.Length,"width_mm",neutral.Chain.Width,"hole_count",neutral.Chain.Holes.Count);
    }
  }
}
