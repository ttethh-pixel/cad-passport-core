using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using TFlex.Model;
using TFlex.Model.Model3D;
using TFlex.Model.Model3D.Geometry;

namespace TflexCodexBridge {
  public sealed partial class Engineering {
    static readonly TransformationCoordinate[] DatumAxes = {
      TransformationCoordinate.X, TransformationCoordinate.Y, TransformationCoordinate.Z
    };
    static readonly string[] DatumFaceKeys = {"datum_x_face_ref","datum_y_face_ref","datum_z_face_ref"};

    sealed class BoreDatums {
      public Cylinder Cutter;
      public Block Stock;
      public string GeometrySource;
      public readonly ParallelPlaneWorkplane[] Planes = new ParallelPlaneWorkplane[3];
      public readonly string[] FaceIds = new string[3];
      public readonly string[] LinkSources = new string[3];
      public readonly double[] Offsets = new double[3];
      public readonly double[] Signs = new double[3];
      public Dictionary<string,object> Facts() {
        return D("verified",true,"stock_id",Stock.ObjectId.ToString(),"cutter_id",Cutter.ObjectId.ToString(),
          "geometry_source",GeometrySource,"plane_ids",Planes.Select(p=>p.ObjectId.ToString()).ToArray(),
          "face_reference_ids",FaceIds,"link_sources",LinkSources,"offsets_mm",Offsets);
      }
    }

    static string DatumPlaneName(Cylinder cutter,int axis) {
      return "tflex_bore_"+cutter.ID.ToString(CultureInfo.InvariantCulture)+"_"+DatumAxes[axis];
    }

    // TFlexAPI3D.xml: ModelFace.GeometryData.Plane, ModelTopol.CreateReference/ExistentReference,
    // ParallelPlaneWorkplane.BasePlane/Offset, Workplane.GeometryData.Surface,
    // TransformationGroupBase.AddMoveToSurfaceTransf. TFlexAPI.xml: ModelObject.DependsOn.
    Cylinder CreateDatumCylinder(Document document,Dictionary<string,object> args,string name) {
      RequireOwnedParametricSketch(document);
      if (S(args,"axis","Z")!="Z" || args.ContainsKey("center_mm") ||
          !args.ContainsKey("datum_offsets_mm") || DatumFaceKeys.Any(k=>Obj(args,k)==null))
        throw new ArgumentException("DATUM_BORE_REQUIRES_THREE_FACES_OFFSETS_AND_Z_AXIS");
      var offsets=Vec(args,"datum_offsets_mm");
      var stock=Resolve(Obj(args,DatumFaceKeys[0])) as Block;
      if (stock==null) throw new ArgumentException("DATUM_BORE_RECTANGULAR_STOCK_REQUIRED");
      var bounds=Box(stock);
      var faces=DatumFaceKeys.Select(key=>ResolveFaceForFamily4(Obj(args,key),stock)).ToArray();
      for (int i=0;i<3;i++) {
        if (SideBorePlaneAxis(faces[i])!=i || !PocketDepthNear(SideBoreFaceBounds(faces[i])[i],bounds[i]))
          throw new ArgumentException("DATUM_BORE_MINIMUM_FACE_REQUIRED_"+DatumAxes[i]);
      }
      var selectedReferences=new string[3];
      var cutter=new Cylinder(document);
      cutter.Name=name;
      cutter.Diameter=Positive(args,"diameter_mm");
      cutter.Height=Positive(args,"height_mm")/2;
      cutter.Symmetry=true;
      for (int i=0;i<3;i++) {
        var selectedBasis=faces[i].Geometry.Plane;
        var datum=new ParallelPlaneWorkplane(document);
        datum.Name=DatumPlaneName(cutter,i);
        datum.BasePlane=selectedBasis;
        var normal=DirectionValues(datum.BasePlane.Normal);
        datum.Offset=new Parameter(offsets[i]*Math.Sign(normal[i]));
        cutter.Transformations.AddBaseTransfGroup().AddMoveToSurfaceTransf(DatumAxes[i],datum.Geometry.Surface);
        var stored=datum.BasePlane;
        var nativeRef=stored.Owner as TopolReference;
        if (nativeRef==null || (!stored.Equals(selectedBasis) && !stored.Equal(selectedBasis)))
          throw new InvalidOperationException("DATUM_BORE_SELECTED_FACE_ASSIGNMENT_FAILED_"+DatumAxes[i]+
            " selected_owner="+(selectedBasis.Owner==null?"null":selectedBasis.Owner.GetType().Name+"/"+selectedBasis.Owner.ObjectId)+
            " stored_owner="+(stored.Owner==null?"null":stored.Owner.GetType().Name+"/"+stored.Owner.ObjectId));
        selectedReferences[i]=nativeRef.ObjectId.ToString();
      }
      if (document.ApplyChanges(true).ToString()!="OK") throw new InvalidOperationException("DATUM_BORE_REGENERATION_FAILED");
      var binding=ReadBoreDatums(cutter);
      if (binding==null || !binding.Stock.ObjectId.Equals(stock.ObjectId) ||
          !PocketDepthSame(binding.Offsets,offsets) ||
          !binding.FaceIds.SequenceEqual(selectedReferences))
        throw new InvalidOperationException("DATUM_BORE_SELECTED_FACES_MISMATCH");
      return cutter;
    }

    // Resolve the three existing native links afresh, including on a reopened GRB.
    // Names locate candidates; dependency, topology, placement and B-rep checks establish identity.
    BoreDatums ReadBoreDatums(Cylinder cutter) {
      var planes=Document3D.GetWorkplanes(cutter.Document).OfType<ParallelPlaneWorkplane>().ToArray();
      var data=new BoreDatums {Cutter=cutter};
      for (int i=0;i<3;i++) {
        string name=DatumPlaneName(cutter,i);
        data.Planes[i]=planes.SingleOrDefault(p=>p.Name==name);
      }
      if (data.Planes.All(p=>p==null)) return null;
      // After a GRB reopen, a consumed cutter may have no isolated B-rep.
      // The final Boolean retains both the native operand chain and the bore wall.
      bool hasCutterSolid=cutter.Geometry.Solid.Cast<BaseBody>().Any(b=>b.FindBoundBox().Valid);
      var terminal=hasCutterSolid?null:Document3D.GetOperations(cutter.Document).OfType<BooleanOperation>()
        .Where(o=>o.TopLevel && ContainsDatumCutter(o,cutter)).SingleOrDefault();
      if (!hasCutterSolid && terminal==null) throw new InvalidOperationException("DATUM_BORE_FINAL_SUBTRACTION_REQUIRED");
      var bounds=hasCutterSolid?Box(cutter):null;
      var resultBounds=terminal==null?null:Box(terminal);
      var centers=new double[3];
      data.GeometrySource=hasCutterSolid?"cutter_solid":"terminal_bore_wall";
      for (int i=0;i<3;i++) {
        var plane=data.Planes[i];
        if (plane==null || !cutter.DependsOn(plane)) throw new InvalidOperationException("DATUM_BORE_CUTTER_PLANE_LINK_MISSING");
        var basis=plane.BasePlane;
        var parents=plane.Parents.Select(parent=>parent.Object).Where(parent=>parent!=null).ToArray();
        var baseOwner=basis==null?null:basis.Owner;
        // CAD 17.1.33 exposes the actual face attachment on the ModelPlane.Owner.
        // The workplane parent is the source Block; it does not enumerate a TopolReference.
        var reference=baseOwner as TopolReference;
        var stocks=parents.OfType<Block>().ToArray();
        var stock=stocks.Length==1?stocks[0]:null;


        if (reference==null || stock==null || !plane.DependsOn(stock) ||
            (data.Stock!=null && !data.Stock.ObjectId.Equals(stock.ObjectId)) ||
            basis==null || !basis.Valid || Math.Abs(DirectionValues(basis.Normal)[i])<0.999999)
          throw new InvalidOperationException("DATUM_BORE_STOCK_FACE_LINK_MISSING_"+DatumAxes[i]+
            " owner="+(baseOwner==null?"null":baseOwner.GetType().Name+"/"+baseOwner.ObjectId)+
            " basis_valid="+(basis!=null && basis.Valid)+
            " parents="+String.Join(",",parents.Select(p=>p.GetType().Name+"/"+p.ObjectId)));
        data.Stock=stock;
        data.FaceIds[i]=reference.ObjectId.ToString();
        data.LinkSources[i]="base_plane_owner_and_native_stock_parent";
        data.Signs[i]=Math.Sign(DirectionValues(basis.Normal)[i]);
        var faceCoordinate=new[]{basis.Origin.X,basis.Origin.Y,basis.Origin.Z}[i]*1000;
        data.Offsets[i]=plane.Offset.Value*data.Signs[i];
        var nativePlane=plane.Geometry.Plane;
        if (nativePlane==null || !nativePlane.Valid || !nativePlane.Origin.Valid)
          throw new InvalidOperationException("DATUM_BORE_OFFSET_PLANE_UNAVAILABLE_"+DatumAxes[i]);
        centers[i]=new[]{nativePlane.Origin.X,nativePlane.Origin.Y,nativePlane.Origin.Z}[i]*1000;
        double minimum=resultBounds==null?Box(stock)[i]:resultBounds[i];
        if (!PocketDepthNear(faceCoordinate,minimum) || !PocketDepthNear(centers[i],faceCoordinate+data.Offsets[i]) ||
            (bounds!=null && !PocketDepthNear(centers[i],(bounds[i]+bounds[i+3])/2)))
          throw new InvalidOperationException("DATUM_BORE_OFFSET_GEOMETRY_MISMATCH_"+DatumAxes[i]+
            " center="+centers[i]+" face="+faceCoordinate+" offset="+data.Offsets[i]+" stock_min="+minimum);
      }
      if (terminal!=null) {
        var walls=((IEnumerable<object>)Faces(Ref(terminal,"operation"),true)["faces"]).Cast<Dictionary<string,object>>();
        var span=new[]{resultBounds[2],resultBounds[5]};
        var linkedWall=walls.Count(wall=>wall.ContainsKey("bore_axial_span_mm") &&
          PocketDepthSame((double[])wall["bore_axial_span_mm"],span) &&
          PocketDepthNear(N(wall,"cylinder_diameter_mm"),cutter.Diameter.Value) &&
          PocketDepthSame(((double[])wall["cylinder_axis_origin_mm"]).Take(2).ToArray(),centers.Take(2).ToArray()) &&
          Object.Equals(wall["bore_axis_void_below"],true) && Object.Equals(wall["bore_axis_void_above"],true));
        if (linkedWall!=1 || !cutter.Symmetry || centers[2]-cutter.Height.Value>=span[0] ||
            centers[2]+cutter.Height.Value<=span[1])
          throw new InvalidOperationException("DATUM_BORE_FINAL_WALL_MISMATCH");
      }
      return data;
    }

    static bool ContainsDatumCutter(BooleanOperation operation,Cylinder cutter) {
      while (operation!=null && operation.Function==BooleanOperation.FunctionType.Subtract &&
             operation.FirstOperands.Count==1 && operation.SecondOperands.Count==1) {
        if (operation.SecondOperands[0].Operation.ObjectId.Equals(cutter.ObjectId)) return true;
        operation=operation.FirstOperands[0].Operation as BooleanOperation;
      }
      return false;
    }

    Dictionary<string,object> DatumOperationInfo(Operation operation) {
      var info=D("name",operation.Name,"type",operation.GetType().Name,"ref",Ref(operation,"operation"),"top_level",operation.TopLevel);
      var cutter=operation as Cylinder;
      if (cutter!=null) {
        try {
          var datums=ReadBoreDatums(cutter);
          if (datums!=null) info["datum_binding"]=datums.Facts();
        } catch (Exception error) {
          info["datum_binding"]=D("verified",false,"error",error.Message);
        }
      }
      return info;
    }
  }
}
