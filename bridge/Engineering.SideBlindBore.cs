using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using TFlex.Model;
using TFlex.Model.Model3D;
using TFlex.Model.Model3D.Geometry;

namespace TflexCodexBridge {
  public sealed partial class Engineering {
    const string SideBoreEvidenceKey = "side_blind_bore_evidence";
    const double SideBoreTolerance = 0.001;
    const double SideBoreClearance = 0.01;

    sealed class SideBlindBore {
      internal Document Document;
      internal Block Stock;
      internal Cylinder Cutter;
      internal BooleanOperation Result;
      internal double[] Entry, Floor, StockBounds, MaterialDirection;
      internal double Diameter, Depth, StockVolume;
      internal int AxisIndex, InwardSign;
      internal string Axis { get { return "XYZ"[AxisIndex].ToString(); } }
    }

    SideBlindBore PrepareSideBlindBore(Document document, Dictionary<string,object> args, Dictionary<string,object> row) {
      string creator;
      RequireSideBore(ownedDocuments.TryGetValue(document,out creator) && creator==owner &&
        Object.ReferenceEquals(TFlex.Application.ActiveDocument,document) &&
        TFlex.Application.Documents.Cast<Document>().Count()==1,"ISOLATED_OWNED_ACTIVE_DOCUMENT_REQUIRED");
      RequireSideBore(!Document3D.GetProjections(document).Any() && !Document3D.GetThreads(document).Any(),
        "DRAWING_OR_THREAD_UNSUPPORTED");

      var target=Obj(args,"target_ref");
      var faceRef=Obj(args,"face_ref");
      var stock=target!=null && S(target,"kind")=="operation"?Resolve(target) as Block:null;
      RequireSideBore(stock!=null && stock.TopLevel && Document3D.GetOperations(document).Count()==1,
        "SINGLE_RECTANGULAR_BLOCK_REQUIRED");
      RequireSideBore(faceRef!=null && ValidSideBoreOrdinal(faceRef,"body_index") &&
        ValidSideBoreOrdinal(faceRef,"face_index"),"FACE_REFERENCE_REQUIRED");
      var face=ResolveFaceForFamily4(faceRef,stock);

      var entryRaw=args.ContainsKey("entry_center_mm")?args["entry_center_mm"] as IList:null;
      RequireSideBore(entryRaw!=null && entryRaw.Count==3 && entryRaw.Cast<object>().All(IsJsonNumber) &&
        args.ContainsKey("diameter_mm") && IsJsonNumber(args["diameter_mm"]) &&
        args.ContainsKey("depth_mm") && IsJsonNumber(args["depth_mm"]),"NUMERIC_CENTER_DIAMETER_AND_DEPTH_REQUIRED");
      var bore=new SideBlindBore {
        Document=document,Stock=stock,Entry=Vec(args,"entry_center_mm"),
        Diameter=Positive(args,"diameter_mm"),Depth=Positive(args,"depth_mm")
      };
      var before=MeasureSelected(document,stock,Ref(stock,"operation"),"target");
      RequireSideBore(Object.Equals(before["valid"],true) && N(before,"body_count")==1 &&
        !GeometrySafety.HasDiagnostics(before),"HEALTHY_SINGLE_BODY_REQUIRED");
      bore.StockBounds=((double[])before["min_mm"]).Concat((double[])before["max_mm"]).ToArray();
      bore.StockVolume=N(before,"volume_mm3");
      var sizes=(double[])before["size_mm"];
      var stockFaces=stock.Geometry.Solid.Cast<ModelBody>().Single().Faces.Cast<ModelFace>().ToArray();
      RequireSideBore(stockFaces.Length==6 && SideBoreExteriorFaces(stockFaces,bore.StockBounds) &&
        Math.Abs(bore.StockVolume-sizes[0]*sizes[1]*sizes[2])<=SideBoreTolerance,"WORLD_ALIGNED_RECTANGULAR_BLOCK_REQUIRED");

      bore.AxisIndex=SideBorePlaneAxis(face);
      RequireSideBore(bore.AxisIndex>=0,"WORLD_ALIGNED_ENTRY_FACE_REQUIRED");
      var bounds=SideBoreFaceBounds(face);
      int axis=bore.AxisIndex;
      double near=bounds[axis];
      bore.InwardSign=SideBoreNear(near,bore.StockBounds[axis])?1:-1;
      double radius=bore.Diameter/2;
      RequireSideBore(SideBoreNear(bore.Entry[axis],near),"CENTER_NOT_ON_SELECTED_FACE");
      var requestedEntry=(double[])bore.Entry.Clone();
      bore.Entry[axis]=near;
      RequireSideBore(radius>=SideBoreClearance && bore.Depth>=SideBoreClearance &&
        bore.Depth<sizes[axis]-SideBoreClearance &&
        Enumerable.Range(0,3).Where(i=>i!=axis).All(i=>
          bore.Entry[i]-radius>bounds[i]+SideBoreClearance && bore.Entry[i]+radius<bounds[i+3]-SideBoreClearance),
        "BORE_EXCEEDS_FACE_OR_BLIND_CLEARANCE");
      bore.MaterialDirection=new double[3];
      bore.MaterialDirection[axis]=bore.InwardSign;
      bore.Floor=SideBorePoint(bore,bore.Depth);
      row[SideBoreEvidenceKey]=D("verified",false,"target_ref",target,"face_ref",faceRef,"entry_center_mm",bore.Entry,
        "requested_entry_center_mm",requestedEntry,"diameter_mm",bore.Diameter,"depth_mm",bore.Depth,
        "axis",bore.Axis,"inward_sign",bore.InwardSign,"inward_direction",bore.MaterialDirection,
        "floor_center_mm",bore.Floor,"before",before);
      return bore;
    }

    double ResolveCenteredBoreEntry(Operation target,Dictionary<string,object> reference,double[] box,int axis,double diameter,double depth) {
      RequireSideBore(target is Block && target.TopLevel && reference!=null &&
        ValidSideBoreOrdinal(reference,"body_index") && ValidSideBoreOrdinal(reference,"face_index"),
        "LIVE_EXTERIOR_BLOCK_FACE_REQUIRED");
      var bodies=target.Geometry.Solid.Cast<ModelBody>().ToArray();
      RequireSideBore(bodies.Length==1,"HEALTHY_SINGLE_BODY_REQUIRED");
      var faces=bodies[0].Faces.Cast<ModelFace>().ToArray();
      var face=ResolveFaceForFamily4(reference,target);
      RequireSideBore(faces.Length==6 && SideBoreExteriorFaces(faces,box) && SideBorePlaneAxis(face)==axis,
        "WORLD_ALIGNED_ENTRY_FACE_REQUIRED");
      RequireSideBore(depth>=SideBoreClearance && depth<box[axis+3]-box[axis]-SideBoreClearance &&
        Enumerable.Range(0,3).All(i=>i==axis || diameter+2*SideBoreClearance<box[i+3]-box[i]),
        "BORE_EXCEEDS_FACE_OR_BLIND_CLEARANCE");
      return SideBoreFaceBounds(face)[axis];
    }

    static bool ValidSideBoreOrdinal(Dictionary<string,object> reference,string key) {
      object value;
      if(!reference.TryGetValue(key,out value) || !IsJsonNumber(value))return false;
      double ordinal=N(reference,key);
      return ordinal>=0 && ordinal<=Int32.MaxValue && ordinal==Math.Floor(ordinal);
    }

    Operation ApplySideBlindBore(SideBlindBore bore, Dictionary<string,object> row) {
      // TFlexAPI3D.xml: Cylinder.#ctor/Height/Diameter, TransformationGroupBase.AddMoveTransf/AddRotateTransf,
      // BooleanOperation.Function/FirstOperands/SecondOperands and OperandsArray.Operand.#ctor.
      double extension=Math.Min(1,bore.Depth);
      string featureName="side_blind_bore_"+Guid.NewGuid().ToString("N").Substring(0,8);
      bore.Cutter=Cylinder(bore.Document,bore.Diameter,bore.Depth+extension,
        SideBorePoint(bore,(bore.Depth-extension)/2),bore.Axis,featureName+"_tool");
      RequireSideBore(bore.Document.ApplyChanges(true).ToString()=="OK","CUTTER_REGENERATION_FAILED");
      bore.Result=new BooleanOperation(bore.Document) { Name=featureName,Function=BooleanOperation.FunctionType.Subtract };
      bore.Result.FirstOperands.Add(new BooleanOperation.OperandsArray.Operand(bore.Stock,false));
      bore.Result.SecondOperands.Add(new BooleanOperation.OperandsArray.Operand(bore.Cutter,false));
      // TFlexAPI.xml: Document.ApplyChanges(Boolean) regenerates within the open change block.
      RequireSideBore(bore.Document.ApplyChanges(true).ToString()=="OK","CUT_REGENERATION_FAILED");
      VerifySideBlindBore(bore,row,false);
      Record(row);
      return bore.Result;
    }

    void VerifySideBlindBore(SideBlindBore bore,Dictionary<string,object> row,bool committed) {
      var cut=bore.Result;
      RequireSideBore(Document3D.GetOperations(bore.Document).Count()==3 && cut.TopLevel &&
        !bore.Stock.TopLevel && !bore.Cutter.TopLevel && cut.Function==BooleanOperation.FunctionType.Subtract &&
        cut.FirstOperands.Count==1 && cut.FirstOperands[0].Operation.ObjectId.Equals(bore.Stock.ObjectId) &&
        cut.SecondOperands.Count==1 && cut.SecondOperands[0].Operation.ObjectId.Equals(bore.Cutter.ObjectId),
        "NATIVE_OPERANDS_UNCONFIRMED");
      var measured=MeasureSelected(bore.Document,cut,Ref(cut,"operation"),"result");
      RequireSideBore(Object.Equals(measured["valid"],true) && N(measured,"body_count")==1 &&
        !GeometrySafety.HasDiagnostics(measured),"HEALTHY_SINGLE_RESULT_BODY_REQUIRED");
      var bounds=((double[])measured["min_mm"]).Concat((double[])measured["max_mm"]).ToArray();
      double removed=bore.StockVolume-N(measured,"volume_mm3");
      double expected=Math.PI*bore.Diameter*bore.Diameter*bore.Depth/4;
      RequireSideBore(bounds.Zip(bore.StockBounds,SideBoreNear).All(match=>match) &&
        removed>0 && Math.Abs(removed-expected)<=Math.Min(SideBoreTolerance,expected/100),
        "RESULT_BODY_BOUNDS_OR_VOLUME_UNCONFIRMED");

      var body=cut.Geometry.Solid.Cast<ModelBody>().Single();
      var faces=body.Faces.Cast<ModelFace>().ToArray();
      var planes=faces.Where(face=>face.Surface is BasePlaneSurface).ToArray();
      var walls=faces.Where(face=>face.Surface is BaseCylinderSurface).ToArray();
      RequireSideBore(faces.Length==8 && planes.Length==7 && walls.Length==1 &&
        SideBoreExteriorFaces(planes,bore.StockBounds),"EXTERIOR_TOPOLOGY_UNCONFIRMED");

      // TFlexAPI3D.xml: ModelFace.Surface, BaseCylinderSurface.Radius/Axis, BaseAxis.Origin/Direction,
      // BasePlaneSurface.Plane, BasePlane.Origin/Normal and BaseTopol.FindBoundBox.
      var wall=walls[0];
      var cylinder=(BaseCylinderSurface)wall.Surface;
      var origin=cylinder.Axis.Origin;
      var direction=cylinder.Axis.Direction;
      int axis=bore.AxisIndex;
      double radius=bore.Diameter/2;
      var radialAxes=Enumerable.Range(0,3).Where(i=>i!=axis).ToArray();
      double[] center={origin.X*1000,origin.Y*1000,origin.Z*1000};
      var wallBounds=SideBoreFaceBounds(wall);
      RequireSideBore(wall.Valid && origin.Valid && direction.Valid && SideBoreAxis(DirectionValues(direction))==axis &&
        SideBoreNear(cylinder.Radius*2000,bore.Diameter) &&
        radialAxes.All(i=>SideBoreNear(center[i],bore.Entry[i]) &&
          SideBoreNear(wallBounds[i],bore.Entry[i]-radius) && SideBoreNear(wallBounds[i+3],bore.Entry[i]+radius)) &&
        SideBoreNear(wallBounds[axis],Math.Min(bore.Entry[axis],bore.Floor[axis])) &&
        SideBoreNear(wallBounds[axis+3],Math.Max(bore.Entry[axis],bore.Floor[axis])),"CYLINDER_WALL_UNCONFIRMED");

      var floor=planes.SingleOrDefault(face=>{
        var faceBounds=SideBoreFaceBounds(face);
        return SideBorePlaneAxis(face)==axis && SideBoreNear(faceBounds[axis],bore.Floor[axis]) &&
          SideBoreNear(faceBounds[axis+3],bore.Floor[axis]) &&
          radialAxes.All(i=>SideBoreNear(faceBounds[i],bore.Floor[i]-radius) &&
            SideBoreNear(faceBounds[i+3],bore.Floor[i]+radius));
      });
      RequireSideBore(floor!=null,"BLIND_FLOOR_UNCONFIRMED");

      // TFlexAPI3D.xml: BaseBody.ContainsPoint. Compare to a known outside classification.
      var outside=body.ContainsPoint(new Point3D(bounds[3]/1000+0.01,bounds[4]/1000+0.01,bounds[5]/1000+0.01));
      Func<double[],bool> isVoid=point=>body.ContainsPoint(new Point3D(point[0]/1000,point[1]/1000,point[2]/1000)).Equals(outside);
      double delta=SideBoreClearance/4;
      bool openEntry=isVoid(SideBorePoint(bore,-delta)) && isVoid(SideBorePoint(bore,delta));
      bool voidInside=isVoid(SideBorePoint(bore,bore.Depth/2)) && isVoid(SideBorePoint(bore,bore.Depth-delta));
      bool behindFloor=!isVoid(SideBorePoint(bore,bore.Depth+delta));
      bool outsideWall=radialAxes.All(i=>new[]{-1,1}.All(sign=>{
        var inside=SideBorePoint(bore,bore.Depth/2);
        var outsidePoint=(double[])inside.Clone();
        inside[i]+=sign*(radius-delta);
        outsidePoint[i]+=sign*(radius+delta);
        return isVoid(inside) && !isVoid(outsidePoint);
      }));
      RequireSideBore(openEntry && voidInside && behindFloor && outsideWall,"MATERIAL_CLASSIFICATION_UNCONFIRMED");

      var proof=(Dictionary<string,object>)row[SideBoreEvidenceKey];
      measured["cylinder_wall"]=D("axis",DirectionValues(direction),"axis_origin_mm",center,
        "diameter_mm",cylinder.Radius*2000,"min_mm",wallBounds.Take(3).ToArray(),"max_mm",wallBounds.Skip(3).ToArray());
      var floorBounds=SideBoreFaceBounds(floor);
      measured["blind_floor"]=D("normal",DirectionValues(((BasePlaneSurface)floor.Surface).Plane.Normal),
        "min_mm",floorBounds.Take(3).ToArray(),"max_mm",floorBounds.Skip(3).ToArray());
      measured["removed_volume_mm3"]=removed;
      measured["open_entry"]=openEntry;
      measured["void_inside_bore"]=voidInside;
      measured["material_behind_floor"]=behindFloor;
      measured["material_outside_wall"]=outsideWall;
      proof[committed?"after_commit":"before_commit"]=measured;
      proof["verified"]=committed;
    }

    static double[] SideBorePoint(SideBlindBore bore,double distance) {
      return bore.Entry.Zip(bore.MaterialDirection,(coordinate,direction)=>coordinate+direction*distance).ToArray();
    }

    static bool SideBoreExteriorFaces(ModelFace[] faces,double[] bounds) {
      for(int axis=0;axis<3;axis++) {
        int fixedAxis=axis;
        foreach(var end in new[]{bounds[axis],bounds[axis+3]}) {
          if(faces.Count(face=>{
            if(SideBorePlaneAxis(face)!=fixedAxis)return false;
            var native=SideBoreFaceBounds(face);
            return SideBoreNear(native[fixedAxis],end) && SideBoreNear(native[fixedAxis+3],end) &&
              Enumerable.Range(0,6).Where(i=>i%3!=fixedAxis).All(i=>SideBoreNear(native[i],bounds[i]));
          })!=1)return false;
        }
      }
      return true;
    }

    static int SideBorePlaneAxis(ModelFace face) {
      var surface=face.Surface as BasePlaneSurface;
      return face.Valid && surface!=null && surface.Plane.Valid && surface.Plane.Normal.Valid?
        SideBoreAxis(DirectionValues(surface.Plane.Normal)):-1;
    }

    static int SideBoreAxis(double[] direction) {
      return Array.FindIndex(direction,component=>Math.Abs(component)>0.999999999);
    }

    static double[] SideBoreFaceBounds(ModelFace face) {
      var data=D();
      AddBounds(data,face.FindBoundBox());
      RequireSideBore(Object.Equals(data["bounds_valid"],true),"NATIVE_FACE_BOUNDS_UNAVAILABLE");
      return ((double[])data["min_mm"]).Concat((double[])data["max_mm"]).ToArray();
    }

    static bool SideBoreNear(double first,double second) {
      return Math.Abs(first-second)<=SideBoreTolerance;
    }

    static void RequireSideBore(bool condition,string reason) {
      if(!condition)throw new InvalidOperationException("SIDE_BLIND_BORE_"+reason);
    }
  }
}
