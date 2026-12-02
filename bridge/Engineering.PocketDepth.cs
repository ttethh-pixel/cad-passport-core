using System;
using System.Collections.Generic;
using System.Linq;
using TFlex.Model;
using TFlex.Model.Model3D;
using TFlex.Model.Model3D.Geometry;

namespace TflexCodexBridge {
  public sealed partial class Engineering {
    const double PocketDepthTolerance = 0.002;
    const double PocketDepthClearance = 0.05;
    const int PocketDepthMaxBores = 8;

    sealed class PocketDepthEdit {
      public Document Document;
      public BooleanOperation Target;
      public Operation SelectedTool;
      public Block Pocket;
      public int SelectedBore = -1;
      public double[] MovedBoreBounds;
      public double[] MoveDelta;
      public BoreDatums Datums;
      public string EvidenceKey { get { return SelectedBore < 0 ? "pocket_depth_evidence" : "bore_move_evidence"; } }
      public Block Stock;
      public string[] OperationIds;
      public string[] OperandLinks;
      public double[] StockBounds;
      public double[] CutterBounds;
      public double[][] BoreBounds;
      public double[] BoreDiameters;
      public double NewFloor;
      public double StockVolume;
    }

    PocketDepthEdit PreparePlateCutEdit(Document document, Dictionary<string,object> args, Dictionary<string,object> row, bool moveBore) {
      row["pocket_depth_stage"]="ownership";
      string creator;
      PocketDepthRequire(ownedDocuments.TryGetValue(document,out creator) && creator == owner &&
        Object.ReferenceEquals(TFlex.Application.ActiveDocument,document) &&
        TFlex.Application.Documents.Cast<Document>().Count() == 1,"OWNED_ACTIVE_DOCUMENT_REQUIRED");
      row["pocket_depth_stage"]="references";
      var targetRef = Obj(args,"target_ref");
      var toolRef = Obj(args,"tool_ref");
      PocketDepthRequire(targetRef != null && toolRef != null && S(targetRef,"kind") == "operation" &&
        S(toolRef,"kind") == "operation","INPUT_REQUIRED");
      var target = Resolve(targetRef) as BooleanOperation;
      var cutter = Resolve(toolRef) as Operation;
      PocketDepthRequire(target != null && target.TopLevel && cutter != null && !cutter.TopLevel &&
        (moveBore ? cutter is Cylinder : cutter is Block),"OPERAND_TYPES_REQUIRED");
      if (!moveBore) {
        object oldFloor, requestedDepth;
        PocketDepthRequire(args.TryGetValue("expected_floor_z_mm",out oldFloor) && IsJsonNumber(oldFloor) &&
          args.TryGetValue("depth_mm",out requestedDepth) && IsJsonNumber(requestedDepth),"INPUT_REQUIRED");
      }
      row["pocket_depth_stage"]="dependencies";
      PocketDepthRequire(!Document3D.GetProjections(document).Any() && !Document3D.GetThreads(document).Any(),
        "DRAWING_OR_THREAD_DEPENDENCIES_UNSUPPORTED");
      // TFlexAPI3D.xml: Document3D.GetLCSs. The transform container getter
      // itself requires a native change block on this build.
      PocketDepthRequire(!Document3D.GetLCSs(document).Any(),"LOCAL_COORDINATE_SYSTEM_UNSUPPORTED");

      var edit = new PocketDepthEdit {Document = document, Target = target, SelectedTool = cutter};
      row["pocket_depth_stage"]="boolean_chain";
      var tools = PocketDepthReadChain(edit,row,out edit.Stock,out edit.OperationIds,out edit.OperandLinks);
      var bores = tools.OfType<Cylinder>().ToArray();
      var blocks = tools.OfType<Block>().ToArray();
      PocketDepthRequire(blocks.Length == 1 && bores.Length == tools.Length - 1 &&
        bores.Length <= PocketDepthMaxBores,"OTHER_CUTTER_UNSUPPORTED");
      edit.Pocket = blocks[0];
      if (moveBore) {
        edit.SelectedBore = Array.FindIndex(bores,bore=>bore.ObjectId.Equals(cutter.ObjectId));
        PocketDepthRequire(edit.SelectedBore >= 0,"SELECTED_BORE_NOT_IN_CHAIN");
      }
      edit.StockBounds = PocketDepthBlock(document,edit.Stock,row,"stock",out edit.StockVolume);
      double cutterVolume;
      edit.CutterBounds = PocketDepthBlock(document,edit.Pocket,row,"cutter",out cutterVolume);
      row["pocket_depth_stage"]="floor";
      var stock = edit.StockBounds;
      var pocket = edit.CutterBounds;
      var depth = moveBore ? stock[5]-pocket[2] : Positive(args,"depth_mm");
      edit.NewFloor = moveBore ? pocket[2] : stock[5] - depth;
      if (!moveBore) {
        PocketDepthRequire(PocketDepthNear(pocket[2],N(args,"expected_floor_z_mm")),"EXPECTED_FLOOR_MISMATCH");
        PocketDepthRequire(!PocketDepthNear(pocket[2],edit.NewFloor),"UNCHANGED_FLOOR");
      }
      PocketDepthRequire(pocket[2] > stock[2] + PocketDepthClearance &&
        pocket[2] < stock[5] - PocketDepthClearance && edit.NewFloor > stock[2] + PocketDepthClearance &&
        edit.NewFloor < stock[5] - PocketDepthClearance && pocket[5] > stock[5] + PocketDepthClearance &&
        PocketDepthFitsXY(pocket,stock),"BLIND_POCKET_BOUNDS_UNSUPPORTED");

      row["pocket_depth_stage"]="neighbor_bores";
      edit.BoreBounds = new double[bores.Length][];
      edit.BoreDiameters = new double[bores.Length];
      for(int i = 0; i < bores.Length; i++) {
        var bore = bores[i];
        edit.BoreDiameters[i] = bore.Diameter.Value;
        double volume;
        var bounds = PocketDepthSolid(document,bore,out volume);
        edit.BoreBounds[i] = bounds;
        var diameter = edit.BoreDiameters[i];
        PocketDepthRequire(diameter > 0 && PocketDepthNear(bounds[3]-bounds[0],diameter) &&
          PocketDepthNear(bounds[4]-bounds[1],diameter) &&
          PocketDepthNear(volume,Math.PI*diameter*diameter/4*(bounds[5]-bounds[2])) &&
          bounds[2] < stock[2]-PocketDepthClearance && bounds[5] > stock[5]+PocketDepthClearance &&
          PocketDepthFitsXY(bounds,stock),"NEIGHBOR_NOT_AN_ISOLATED_THROUGH_CUTTER");
        PocketDepthRequire(!PocketDepthOverlapsXY(bounds,pocket) &&
          !edit.BoreBounds.Take(i).Any(previous=>PocketDepthOverlapsXY(bounds,previous)),"CUTTERS_TOUCH_OR_OVERLAP");
      }

      var evidence = D("verified",false,"stock_id",edit.Stock.ObjectId.ToString(),
        "target_id",target.ObjectId.ToString(),"cutter_id",cutter.ObjectId.ToString(),"operation_ids",edit.OperationIds,
        "operand_links",edit.OperandLinks,"floor_before_z_mm",pocket[2],"requested_floor_z_mm",edit.NewFloor,
        "depth_before_mm",stock[5]-pocket[2],"requested_depth_mm",depth);
      row[edit.EvidenceKey] = evidence;
      if (moveBore) {
        row["pocket_depth_stage"]="bore_destination";
        var current = edit.BoreBounds[edit.SelectedBore];
        var center = new[]{(current[0]+current[3])/2,(current[1]+current[4])/2};
        var requestedCenter = ReadPlateCenter(args,"center_xy_mm");
        if (!PocketDepthSame(center,ReadPlateCenter(args,"expected_center_xy_mm")))
          throw new InvalidOperationException("BORE_MOVE_EXPECTED_CENTER_MISMATCH");
        if (PocketDepthSame(center,requestedCenter))
          throw new InvalidOperationException("BORE_MOVE_CENTER_UNCHANGED");
        edit.MoveDelta = new[]{requestedCenter[0]-center[0],requestedCenter[1]-center[1],0.0};
        edit.MovedBoreBounds = current.Select((value,index)=>value+edit.MoveDelta[index%3]).ToArray();
        if (!PocketDepthFitsXY(edit.MovedBoreBounds,stock) || PocketDepthOverlapsXY(edit.MovedBoreBounds,pocket) ||
          edit.BoreBounds.Where((_,index)=>index!=edit.SelectedBore).Any(other=>PocketDepthOverlapsXY(edit.MovedBoreBounds,other)))
          throw new InvalidOperationException("BORE_MOVE_DESTINATION_OUTSIDE_OR_OVERLAPPING");
        edit.Datums=ReadBoreDatums((Cylinder)cutter);
        if (edit.Datums!=null && !edit.Datums.Stock.ObjectId.Equals(edit.Stock.ObjectId))
          throw new InvalidOperationException("DATUM_BORE_FOREIGN_STOCK");
        if (edit.Datums==null && args.ContainsKey("require_stock_datums") && Object.Equals(args["require_stock_datums"],true))
          throw new InvalidOperationException("DATUM_BORE_NATIVE_LINKS_REQUIRED");
        if (edit.Datums!=null) evidence["datum_binding_before"]=edit.Datums.Facts();
        evidence["center_before_xy_mm"]=center;
        evidence["requested_center_xy_mm"]=requestedCenter;
        evidence["translation_mm"]=edit.MoveDelta;
      }
      row["pocket_depth_stage"]="before_geometry";
      evidence["before"] = PocketDepthMeasureResult(edit,pocket[2]);
      return edit;
    }

    // TFlexAPI3D.xml: Block.ZSize, Primitive.Symmetry, Object3D.Transformations,
    // TransformationGroupContainer.AddBaseTransfGroup and TransformationGroupBase.AddMoveTransf.
    // The caller owns the dispatcher-thread document change block and its journal and rollback.
    Operation ApplyPlateCutEdit(PocketDepthEdit edit, Dictionary<string,object> row) {
      if (edit.SelectedBore >= 0) {
        if (edit.Datums==null) Place(edit.SelectedTool,edit.MoveDelta,"Z");
        else for (int axis=0;axis<2;axis++)
          edit.Datums.Planes[axis].Offset=new Parameter((edit.Datums.Offsets[axis]+edit.MoveDelta[axis])*edit.Datums.Signs[axis]);
      } else {
        var cutter = edit.Pocket;
        var oldBounds = edit.CutterBounds;
        cutter.ZSize = new Parameter((oldBounds[5]-edit.NewFloor)/2);
        cutter.Transformations.AddBaseTransfGroup().AddMoveTransf(TransformationCoordinate.Z,
          new Parameter((edit.NewFloor-oldBounds[2])/2));
      }
      var result = edit.Document.ApplyChanges(true).ToString();
      var evidence = (Dictionary<string,object>)row[edit.EvidenceKey];
      evidence["native_apply_result"] = result;
      PocketDepthRequire(result == "OK","REGENERATION_FAILED");
      VerifyPlateCutEdit(edit,row,false);
      return edit.Target;
    }

    void VerifyPlateCutEdit(PocketDepthEdit edit, Dictionary<string,object> row, bool committed) {
      Block stock;
      string[] ids, links;
      PocketDepthReadChain(edit,row,out stock,out ids,out links);
      PocketDepthRequire(stock.ObjectId.Equals(edit.Stock.ObjectId) &&
        ids.SequenceEqual(edit.OperationIds) && links.SequenceEqual(edit.OperandLinks),"OPERAND_IDENTITY_CHANGED");
      double volume;
      var bounds = PocketDepthSolid(edit.Document,edit.Pocket,out volume);
      var expected = (double[])edit.CutterBounds.Clone();
      expected[2] = edit.NewFloor;
      PocketDepthRequire(PocketDepthSame(bounds,expected) &&
        PocketDepthNear(edit.Pocket.ZSize.Value,(expected[5]-expected[2])/2),"CUTTER_BOUNDS_MISMATCH");
      var evidence = (Dictionary<string,object>)row[edit.EvidenceKey];
      if (edit.SelectedBore >= 0) {
        var moved = PocketDepthSolid(edit.Document,edit.SelectedTool,out volume);
        if (!PocketDepthSame(moved,edit.MovedBoreBounds) ||
          !PocketDepthNear(((Cylinder)edit.SelectedTool).Diameter.Value,edit.BoreDiameters[edit.SelectedBore]))
          throw new InvalidOperationException("BORE_MOVE_CUTTER_BOUNDS_MISMATCH");
        if (edit.Datums!=null) {
          var updated=ReadBoreDatums((Cylinder)edit.SelectedTool);
          if (updated==null || !updated.Stock.ObjectId.Equals(edit.Stock.ObjectId) ||
              !updated.FaceIds.SequenceEqual(edit.Datums.FaceIds) ||
              !updated.Planes.Select(p=>p.ObjectId).SequenceEqual(edit.Datums.Planes.Select(p=>p.ObjectId)) ||
              !PocketDepthSame(updated.Offsets,edit.Datums.Offsets.Zip(edit.MoveDelta,(v,d)=>v+d).ToArray()))
            throw new InvalidOperationException("DATUM_BORE_LINKS_CHANGED");
          evidence["datum_binding"]=updated.Facts();
        }
        VerifyFormerBoreCenter(edit,evidence);
      }
      evidence[committed ? "after_commit" : "before_commit"] = PocketDepthMeasureResult(edit,edit.NewFloor,
        edit.MovedBoreBounds);
      evidence["verified"] = committed;
    }

    static double[] ReadPlateCenter(Dictionary<string,object> args, string key) {
      var values = args.ContainsKey(key) ? args[key] as System.Collections.IList : null;
      if (values == null || values.Count != 2 || values.Cast<object>().Any(value=>!IsJsonNumber(value)))
        throw new ArgumentException("BORE_MOVE_CENTER_REQUIRED: "+key);
      var center = values.Cast<object>().Select(value=>Convert.ToDouble(value,
        System.Globalization.CultureInfo.InvariantCulture)).ToArray();
      if (center.Any(value=>Double.IsNaN(value) || Double.IsInfinity(value)))
        throw new ArgumentException("BORE_MOVE_CENTER_REQUIRED: "+key);
      return center;
    }

    static void VerifyFormerBoreCenter(PocketDepthEdit edit, Dictionary<string,object> evidence) {
      var delta = edit.MoveDelta;
      var radius = edit.BoreDiameters[edit.SelectedBore]/2;
      if (delta[0]*delta[0]+delta[1]*delta[1] <= Math.Pow(radius+PocketDepthClearance,2)) return;
      // TFlexAPI3D.xml: BaseBody.ContainsPoint and Operation.Geometry.Solid.
      var center = (double[])evidence["center_before_xy_mm"];
      var stock = edit.StockBounds;
      var body = edit.Target.Geometry.Solid.Cast<BaseBody>().Single();
      var outside = body.ContainsPoint(new Point3D(stock[3]/1000+0.01,stock[4]/1000+0.01,stock[5]/1000+0.01));
      foreach (var fraction in new[]{0.2,0.5,0.8}) {
        var z = stock[2]+(stock[5]-stock[2])*fraction;
        if (body.ContainsPoint(new Point3D(center[0]/1000,center[1]/1000,z/1000)).Equals(outside))
          throw new InvalidOperationException("BORE_MOVE_OLD_CENTER_NOT_FILLED");
      }
      evidence["former_center_is_material"]=true;
    }

    // TFlexAPI3D.xml: BooleanOperation.Function/FirstOperands/SecondOperands,
    // OperandsArray.Operand.Operation/KeepVisible, and Operation.TopLevel.
    static Operation[] PocketDepthReadChain(PocketDepthEdit edit, Dictionary<string,object> row, out Block stock, out string[] ids, out string[] links) {
      row["pocket_depth_stage"]="boolean_chain_enumeration";
      var operations = new List<Operation>();
      foreach (Operation operation in Document3D.GetOperations(edit.Document)) operations.Add(operation);
      row["pocket_depth_stage"]="boolean_chain_root";
      ids = operations.Select(operation=>operation.ObjectId.ToString()).OrderBy(id=>id,StringComparer.Ordinal).ToArray();
      var roots = operations.Where(operation=>operation.TopLevel).ToArray();
      PocketDepthRequire(roots.Length == 1 && roots[0].ObjectId.Equals(edit.Target.ObjectId),"SOLE_RESULT_REQUIRED");
      var seen = new HashSet<string>(StringComparer.Ordinal);
      var linkList = new List<string>();
      var tools = new List<Operation>();
      Operation current = roots[0];
      var subtraction = current as BooleanOperation;
      while(subtraction != null) {
        row["pocket_depth_stage"]="boolean_chain_operands";
        PocketDepthRequire(subtraction.Function == BooleanOperation.FunctionType.Subtract &&
          subtraction.FirstOperands.Count == 1 && subtraction.SecondOperands.Count == 1 &&
          seen.Add(subtraction.ObjectId.ToString()),"SUBTRACT_CHAIN_REQUIRED");
        var first = subtraction.FirstOperands[0];
        var second = subtraction.SecondOperands[0];
        var tool = second.Operation;
        current = first.Operation;
        PocketDepthRequire(current != null && tool != null && !first.KeepVisible && !second.KeepVisible &&
          !current.TopLevel && !tool.TopLevel && seen.Add(tool.ObjectId.ToString()),"PRIVATE_HIDDEN_OPERANDS_REQUIRED");
        tools.Add(tool);
        linkList.Add(subtraction.ObjectId+"|"+current.ObjectId+"|"+tool.ObjectId);
        subtraction = current as BooleanOperation;
      }
      row["pocket_depth_stage"]="boolean_chain_stock";
      stock = current as Block;
      PocketDepthRequire(stock != null && seen.Add(stock.ObjectId.ToString()) && seen.SetEquals(ids) &&
        tools.Count(tool=>tool.ObjectId.Equals(edit.SelectedTool.ObjectId)) == 1,"STOCK_OR_CUTTER_NOT_IN_CHAIN");
      links = linkList.ToArray();
      return tools.ToArray();
    }

    double[] PocketDepthBlock(Document document, Block block, Dictionary<string,object> row, string role, out double volume) {
      row["pocket_depth_stage"]=role+"_parameters";
      // TFlexAPI.xml: Parameter.Variable, Parameter.Value. Keep any driven size intact.
      var sizes = new[]{block.XSize,block.YSize,block.ZSize};
      PocketDepthRequire(block.Symmetry && !block.Cube && sizes.All(size=>size.Variable == null),
        "CONSTANT_SYMMETRIC_BLOCK_REQUIRED");
      // TFlexAPI3D.xml: ModelFace.Surface and BasePlane.Normal.
      // Compare the native six opposing faces in world space with the physical primitive dimensions.
      row["pocket_depth_stage"]=role+"_geometry";
      var bounds = PocketDepthSolid(document,block,out volume);
      var faces = block.Geometry.Solid.Cast<ModelBody>().Single().Faces.Cast<ModelFace>().ToArray();
      PocketDepthRequire(faces.Length == 6 && faces.All(face=>face.Valid && face.Surface is BasePlaneSurface),
        "RECTANGULAR_BLOCK_GEOMETRY_REQUIRED");
      var normals = faces.Select(face=>DirectionValues(((BasePlaneSurface)face.Surface).Plane.Normal)).ToArray();
      for(int axis = 0; axis < 3; axis++) {
        int component = axis;
        PocketDepthRequire(normals.Count(normal=>Math.Abs(normal[component]) > 0.999999) == 2,
          "WORLD_PLACEMENT_REQUIRED");
      }
      var measuredSize = new[]{bounds[3]-bounds[0],bounds[4]-bounds[1],bounds[5]-bounds[2]};
      PocketDepthRequire(PocketDepthSame(measuredSize,new[]{sizes[0].Value,sizes[1].Value,2*sizes[2].Value}) &&
        PocketDepthNear(volume,measuredSize[0]*measuredSize[1]*measuredSize[2]),
        "RECTANGULAR_BLOCK_GEOMETRY_REQUIRED");
      return bounds;
    }

    double[] PocketDepthSolid(Document document, Operation operation, out double volume) {
      var measurement = MeasureSelected(document,operation,Ref(operation,"operation"),"pocket_depth");
      PocketDepthRequire(Object.Equals(measurement["valid"],true) && N(measurement,"body_count") == 1,
        "HEALTHY_SINGLE_BODY_REQUIRED");
      volume = N(measurement,"volume_mm3");
      return ((double[])measurement["min_mm"]).Concat((double[])measurement["max_mm"]).ToArray();
    }

    Dictionary<string,object> PocketDepthMeasureResult(PocketDepthEdit edit, double floor, double[] movedBore = null) {
      double volume;
      var bounds = PocketDepthSolid(edit.Document,edit.Target,out volume);
      var pocket = edit.CutterBounds;
      var stock = edit.StockBounds;
      var expectedVolume = edit.StockVolume -
        edit.BoreDiameters.Sum(diameter=>Math.PI*diameter*diameter/4)*(stock[5]-stock[2]) -
        (pocket[3]-pocket[0])*(pocket[4]-pocket[1])*(stock[5]-floor);
      PocketDepthRequire(PocketDepthSame(bounds,stock) && PocketDepthNear(volume,expectedVolume),"RESULT_GEOMETRY_MISMATCH");

      var faces = ((IEnumerable<object>)Faces(Ref(edit.Target,"operation"),true,true)["faces"]).Cast<Dictionary<string,object>>().ToArray();
      var planes = faces.Where(face=>S(face,"surface_type") == "PlaneSurface" && Object.Equals(face["bounds_valid"],true)).ToArray();
      var cylinders = faces.Where(face=>face.ContainsKey("cylinder_diameter_mm")).ToArray();
      PocketDepthRequire(planes.Length == 11 && cylinders.Length == edit.BoreBounds.Length &&
        faces.Length == planes.Length + cylinders.Length,"RESULT_FACE_TOPOLOGY_MISMATCH");
      var measuredPocket = new [] {
        PocketDepthFace(planes,new[]{pocket[0],pocket[1],floor},new[]{pocket[3],pocket[4],floor},2,1),
        PocketDepthFace(planes,new[]{pocket[0],pocket[1],floor},new[]{pocket[0],pocket[4],stock[5]},0,1),
        PocketDepthFace(planes,new[]{pocket[3],pocket[1],floor},new[]{pocket[3],pocket[4],stock[5]},0,-1),
        PocketDepthFace(planes,new[]{pocket[0],pocket[1],floor},new[]{pocket[3],pocket[1],stock[5]},1,1),
        PocketDepthFace(planes,new[]{pocket[0],pocket[4],floor},new[]{pocket[3],pocket[4],stock[5]},1,-1),
      };
      var measuredBores = new List<Dictionary<string,object>>();
      for(int i = 0; i < edit.BoreBounds.Length; i++) {
        var bore = i == edit.SelectedBore && movedBore != null ? movedBore : edit.BoreBounds[i];
        var center = new[]{(bore[0]+bore[3])/2,(bore[1]+bore[4])/2};
        var diameter = edit.BoreDiameters[i];
        var span = new[]{stock[2],stock[5]};
        var matches = cylinders.Where(face=>PocketDepthNear(N(face,"cylinder_diameter_mm"),diameter) &&
          face.ContainsKey("cylinder_axis_origin_mm") &&
          PocketDepthSame(((double[])face["cylinder_axis_origin_mm"]).Take(2).ToArray(),center) &&
          face.ContainsKey("bore_axial_span_mm") && PocketDepthSame((double[])face["bore_axial_span_mm"],span) &&
          Object.Equals(face["bore_axis_void_below"],true) && Object.Equals(face["bore_axis_void_above"],true)).ToArray();
        PocketDepthRequire(matches.Length == 1,"NEIGHBOR_BORE_MISMATCH");
        measuredBores.Add(matches[0]);
      }
      return D("target_ref",Ref(edit.Target,"operation"),"cutter_ref",Ref(edit.SelectedTool,"operation"),
        "bounds_mm",bounds,"expected_volume_mm3",expectedVolume,"volume_mm3",volume,"floor_z_mm",floor,
        "pocket_faces",measuredPocket,"neighbor_bores",measuredBores.ToArray());
    }

    static Dictionary<string,object> PocketDepthFace(Dictionary<string,object>[] faces, double[] min, double[] max, int axis, int side) {
      var matches = faces.Where(face=>PocketDepthSame((double[])face["min_mm"],min) &&
        PocketDepthSame((double[])face["max_mm"],max) && N(face,"planar_void_axis",-1) == axis &&
        N(face,"planar_void_side") == side).ToArray();
      PocketDepthRequire(matches.Length == 1,"POCKET_FACE_MISMATCH");
      return matches[0];
    }

    static bool PocketDepthFitsXY(double[] tool, double[] stock) {
      return tool[0] > stock[0]+PocketDepthClearance && tool[1] > stock[1]+PocketDepthClearance &&
        tool[3] < stock[3]-PocketDepthClearance && tool[4] < stock[4]-PocketDepthClearance;
    }

    static bool PocketDepthOverlapsXY(double[] first, double[] second) {
      return first[0] < second[3]+PocketDepthClearance && second[0] < first[3]+PocketDepthClearance &&
        first[1] < second[4]+PocketDepthClearance && second[1] < first[4]+PocketDepthClearance;
    }

    static bool PocketDepthSame(double[] first, double[] second) {
      return first.Length == second.Length && first.Zip(second,PocketDepthNear).All(matches=>matches);
    }

    static bool PocketDepthNear(double first, double second) {
      return Math.Abs(first-second) <= PocketDepthTolerance;
    }

    static void PocketDepthRequire(bool condition, string reason) {
      if(!condition)throw new InvalidOperationException("POCKET_DEPTH_"+reason);
    }
  }
}