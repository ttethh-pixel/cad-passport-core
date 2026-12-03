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
      public bool UseTerminalFaces;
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

    internal void PrepareReopenedPlateOperands(Dictionary<string,object> request) {
      bool moveBore=S(request,"id")=="test_move_plate_bore";
      if(S(request,"action")!="run"||(!moveBore&&S(request,"id")!="test_resize_pocket_depth"))return;
      Auth(request);
      var requestedId=S(request,"operation_id");
      Guid id;
      if(!Guid.TryParse(requestedId,out id)||id.ToString()!=requestedId||requestedId[14]!='4'||
        journal.ContainsKey(requestedId)||journal.Values.Any(value=>RollbackProof.BlocksMutation(S(value,"status"))))return;
      var document=Require();
      string creator;
      if(S(request,"document_id")!=Register(document)||N(request,"expected_revision",-1)!=revisions[document]||
        !ownedDocuments.TryGetValue(document,out creator)||creator!=owner||
        !Object.ReferenceEquals(TFlex.Application.ActiveDocument,document)||
        TFlex.Application.Documents.Cast<Document>().Count()!=1)return;
      var args=Obj(request,"args");
      if(args==null||(moveBore&&args.ContainsKey("require_stock_datums")&&Equals(args["require_stock_datums"],true)))return;
      var targetRef=Obj(args,"target_ref");
      var cutter=Obj(args,"tool_ref");
      if(targetRef==null||cutter==null||S(targetRef,"kind")!="operation"||S(cutter,"kind")!="operation")return;
      var cut=Resolve(targetRef) as BooleanOperation;
      var tool=Resolve(cutter) as Operation;
      if(cut==null||!cut.TopLevel||tool==null||tool.TopLevel||(moveBore?!(tool is Cylinder):!(tool is Block))||
        Document3D.GetThreads(document).Any()||Document3D.GetProjections(document).Any()||Document3D.GetLCSs(document).Any())return;

      var row=D("id","prepare_plate_cut_operands","operation_id",Guid.NewGuid().ToString(),
        "requested_operation_id",requestedId,"instance_id",Instance,"status","running",
        "time",DateTime.UtcNow.ToString("o"),"document_before",DocInfo(document));
      Operation[] tools;
      Block stock;
      string[] ids,links;
      try{
        tools=PocketDepthReadChain(new PocketDepthEdit {Document=document,Target=cut,SelectedTool=tool},
          row,out stock,out ids,out links);
      }catch(InvalidOperationException){return;}
      if(tools.OfType<Block>().Count()!=1||tools.OfType<Cylinder>().Count()!=tools.Length-1||
        tools.Length-1>PocketDepthMaxBores)return;
      var measurements=tools.Concat(new Operation[]{stock})
        .Select(value=>MeasureSelected(document,value,Ref(value,"operation"),"plate_operand")).ToArray();
      var diagnostics=measurements.SelectMany(value=>
        (value.ContainsKey("geometry_diagnostics")?(System.Collections.IEnumerable)value["geometry_diagnostics"]:new object[0])
        .Cast<Dictionary<string,object>>()).ToArray();
      if(diagnostics.Any(item=>S(item,"state")!="13803")||
        !measurements.Any(value=>GeometrySafety.InvalidInput(value)||N(value,"body_count")!=1))return;

      double beforeVolume;
      var bounds=PocketDepthSolid(document,cut,out beforeVolume);
      long revision=revisions[document];
      bool changed=document.Changed;
      Record(row);
      try{
        // TFlexAPI3D.xml: Object3D.RollbackToParents loads this level's parents.
        // Return to the UI dispatcher before applying the separate edit transaction.
        for(var subtraction=cut;subtraction!=null;subtraction=subtraction.FirstOperands[0].Operation as BooleanOperation){
          try{subtraction.RollbackToParents();}
          finally{subtraction.CancelRollback();}
          double volume;
          PocketDepthRequire(revisions[document]==revision&&document.Changed==changed&&cut.TopLevel&&
            ids.SequenceEqual(TowerSlotOperationIds(document))&&PocketDepthSame(PocketDepthSolid(document,cut,out volume),bounds)&&
            PocketDepthNear(volume,beforeVolume),"RESULT_NOT_RESTORED_AFTER_OPERAND_LOAD");
        }

        row["status"]="succeeded";
      }catch(Exception error){
        row["status"]="outcome_unknown";
        row["error"]=D("message",error.Message);
        throw;
      }finally{
        row["finished"]=DateTime.UtcNow.ToString("o");
        Record(row);
      }
      // Prime all native fact reads on the preparation dispatch, before the edit transaction.
      try{PreparePlateCutEdit(document,args,D(),moveBore);}
      catch(InvalidOperationException){/* The mutation returns its normal model validation result. */}
    }

    Dictionary<string,object> PlateCutChainContext(Document document) {
      if(!IsIsolatedOwnedTowerSlotDocument(document)||Document3D.GetThreads(document).Any()||
        Document3D.GetProjections(document).Any()||Document3D.GetLCSs(document).Any())return null;
      var roots=Document3D.GetOperations(document).Where(op=>op.TopLevel).Take(2).ToArray();
      var target=roots.Length==1?roots[0] as BooleanOperation:null;
      if(target==null||target.SecondOperands.Count!=1||target.SecondOperands[0].Operation==null)return null;
      Operation[] tools;
      Block stock;
      string[] ids,links;
      try{
        tools=PocketDepthReadChain(new PocketDepthEdit {Document=document,Target=target,
          SelectedTool=target.SecondOperands[0].Operation},D(),out stock,out ids,out links);
      }catch(InvalidOperationException){return null;}
      var pockets=tools.OfType<Block>().ToArray();
      var bores=tools.OfType<Cylinder>().ToArray();
      if(pockets.Length!=1||bores.Length==0||bores.Length>PocketDepthMaxBores||tools.Length!=bores.Length+1)return null;
      return D("target_ref",Ref(target,"operation"),"pocket_ref",Ref(pockets[0],"operation"),
        "bores",bores.Select(bore=>D("tool_ref",Ref(bore,"operation"),"diameter_mm",bore.Diameter.Value)).ToArray());
    }
    PocketDepthEdit PrepareVerifiedPlateRefresh(Document document, ModelObject terminal) {
      string creator;
      var target=terminal as BooleanOperation;
      PocketDepthRequire(target!=null&&target.TopLevel&&ownedDocuments.TryGetValue(document,out creator)&&
        creator==owner&&Object.ReferenceEquals(TFlex.Application.ActiveDocument,document)&&
        TFlex.Application.Documents.Cast<Document>().Count()==1&&!Document3D.GetProjections(document).Any()&&
        !Document3D.GetThreads(document).Any()&&!Document3D.GetLCSs(document).Any(),"OWNED_ISOLATED_PLATE_REQUIRED");

      var previous=journal.Values.SingleOrDefault(row=>{
        var after=Obj(row,"document_after");
        var proof=Obj(row,"pocket_depth_evidence");
        return S(row,"id")=="test_resize_pocket_depth"&&S(row,"status")=="succeeded"&&
          after!=null&&S(after,"document_id")==Register(document)&&N(after,"revision",-1)==revisions[document]&&
          proof!=null&&Equals(proof["verified"],true)&&S(proof,"target_id")==target.ObjectId.ToString();
      });
      PocketDepthRequire(previous!=null,"CURRENT_POCKET_EDIT_EVIDENCE_REQUIRED");
      var evidence=Obj(previous,"pocket_depth_evidence");
      var geometry=Obj(evidence,"after_commit");
      var floor=GeometryRows(geometry,"pocket_faces").Single(face=>N(face,"planar_void_axis")==2&&N(face,"planar_void_side")==1);
      var bores=GeometryRows(geometry,"neighbor_bores");
      var stockBounds=GeometryNumbers(geometry,"bounds_mm");
      var pocketBounds=GeometryNumbers(floor,"min_mm").Concat(GeometryNumbers(floor,"max_mm")).ToArray();
      var stockSize=Enumerable.Range(0,3).Select(axis=>stockBounds[axis+3]-stockBounds[axis]).ToArray();
      var stock=Document3D.GetOperations(document).OfType<Block>().Single(op=>op.ObjectId.ToString()==S(evidence,"stock_id"));
      var cutter=Document3D.GetOperations(document).OfType<Block>().Single(op=>op.ObjectId.ToString()==S(evidence,"cutter_id"));
      return new PocketDepthEdit {Document=document,Target=target,Stock=stock,SelectedTool=cutter,
        StockBounds=stockBounds,StockVolume=stockSize[0]*stockSize[1]*stockSize[2],
        CutterBounds=pocketBounds,NewFloor=pocketBounds[2],
        OperationIds=GeometryStrings(evidence,"operation_ids"),OperandLinks=GeometryStrings(evidence,"operand_links"),
        BoreDiameters=bores.Select(bore=>N(bore,"cylinder_diameter_mm")).ToArray(),
        BoreBounds=bores.Select(bore=>GeometryNumbers(bore,"min_mm").Concat(GeometryNumbers(bore,"max_mm")).ToArray()).ToArray()};
    }

    // The journal deserializes arrays as non-generic collections.
    static Dictionary<string,object>[] GeometryRows(Dictionary<string,object> source,string key) {
      return ((System.Collections.IEnumerable)source[key]).Cast<Dictionary<string,object>>().ToArray();
    }
    static double[] GeometryNumbers(Dictionary<string,object> source,string key) {
      return ((System.Collections.IEnumerable)source[key]).Cast<object>().Select(Convert.ToDouble).ToArray();
    }
    static string[] GeometryStrings(Dictionary<string,object> source,string key) {
      return ((System.Collections.IEnumerable)source[key]).Cast<string>().ToArray();
    }

    Dictionary<string,object> VerifyRefreshedPlate(PocketDepthEdit state, Dictionary<string,object> row) {
      Block stock;
      string[] ids,links;
      PocketDepthReadChain(state,row,out stock,out ids,out links);
      PocketDepthRequire(stock.ObjectId.Equals(state.Stock.ObjectId)&&ids.SequenceEqual(state.OperationIds)&&
        links.SequenceEqual(state.OperandLinks),"OPERAND_IDENTITY_CHANGED");
      return PocketDepthMeasureResult(state,state.NewFloor);
    }
    PocketDepthEdit PreparePlateCutEdit(Document document, Dictionary<string,object> args, Dictionary<string,object> row, bool moveBore, bool useTerminalFaces=false) {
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

      var edit = new PocketDepthEdit {Document = document, Target = target, SelectedTool = cutter, UseTerminalFaces=useTerminalFaces};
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
      if(useTerminalFaces) {
        edit.Datums=ReadBoreDatums((Cylinder)cutter);
        PocketDepthRequire(edit.Datums!=null && edit.Datums.Stock.ObjectId.Equals(edit.Stock.ObjectId),"NATIVE_STOCK_DATUM_LINKS_REQUIRED");
        ReadConsumedPlateFaces(edit,bores);
      } else {
        edit.StockBounds = PocketDepthBlock(document,edit.Stock,row,"stock",out edit.StockVolume);
        double cutterVolume;
        edit.CutterBounds = PocketDepthBlock(document,edit.Pocket,row,"cutter",out cutterVolume);
        edit.BoreBounds = new double[bores.Length][];
        edit.BoreDiameters = new double[bores.Length];
      }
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
        edit.NewFloor < stock[5] - PocketDepthClearance && (useTerminalFaces || pocket[5] > stock[5] + PocketDepthClearance) &&
        PocketDepthFitsXY(pocket,stock),"BLIND_POCKET_BOUNDS_UNSUPPORTED");

      row["pocket_depth_stage"]="neighbor_bores";
      for(int i = 0; i < bores.Length; i++) {
        if (!useTerminalFaces) {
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
        }
        var footprint=edit.BoreBounds[i];
        PocketDepthRequire(PocketDepthFitsXY(footprint,stock),"NEIGHBOR_FOOTPRINT_OUTSIDE_STOCK");
        PocketDepthRequire(!PocketDepthOverlapsXY(footprint,pocket) &&
          !edit.BoreBounds.Take(i).Any(previous=>PocketDepthOverlapsXY(footprint,previous)),"CUTTERS_TOUCH_OR_OVERLAP");
      }

      var evidence = D("verified",false,"stock_id",edit.Stock.ObjectId.ToString(),
        "target_id",target.ObjectId.ToString(),"cutter_id",cutter.ObjectId.ToString(),"operation_ids",edit.OperationIds,
        "operand_links",edit.OperandLinks,"floor_before_z_mm",pocket[2],"requested_floor_z_mm",edit.NewFloor,
        "depth_before_mm",stock[5]-pocket[2],"requested_depth_mm",depth);
      row[edit.EvidenceKey] = evidence;
      if(useTerminalFaces) evidence["operand_geometry_source"]="native_primitive_parameters_and_terminal_faces";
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
      if (!edit.UseTerminalFaces) {
        var bounds = PocketDepthSolid(edit.Document,edit.Pocket,out volume);
        var expected = (double[])edit.CutterBounds.Clone();
        expected[2] = edit.NewFloor;
        PocketDepthRequire(PocketDepthSame(bounds,expected) &&
          PocketDepthNear(edit.Pocket.ZSize.Value,(expected[5]-expected[2])/2),"CUTTER_BOUNDS_MISMATCH");
      }
      var evidence = (Dictionary<string,object>)row[edit.EvidenceKey];
      if (edit.SelectedBore >= 0) {
        if ((!edit.UseTerminalFaces && !PocketDepthSame(PocketDepthSolid(edit.Document,edit.SelectedTool,out volume),edit.MovedBoreBounds)) ||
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

    // TFlexAPI3D.xml: Primitive.Symmetry, Cylinder.Height/Diameter, Block.XSize/YSize/ZSize,
    // BaseTopol.FindBoundBox, BaseCylinderSurface.Axis and BaseBody.ContainsPoint.
    // Use the terminal solid's measured cut extents; hidden tool overhangs are not measured BReps.
    void ReadConsumedPlateFaces(PocketDepthEdit edit,Cylinder[] bores) {
      double volume;
      var stock=PocketDepthSolid(edit.Document,edit.Target,out volume);
      edit.StockBounds=stock;
      var size=new[]{stock[3]-stock[0],stock[4]-stock[1],stock[5]-stock[2]};
      var block=edit.Stock;
      PocketDepthRequire(block.Symmetry && !block.Cube && new[]{block.XSize,block.YSize,block.ZSize}.All(p=>p.Variable==null) &&
        PocketDepthSame(size,new[]{block.XSize.Value,block.YSize.Value,2*block.ZSize.Value}),"STOCK_SIZE_MISMATCH");
      edit.StockVolume=size[0]*size[1]*size[2];
      var faces=((IEnumerable<object>)Faces(Ref(edit.Target,"operation"),true,true)["faces"])
        .Cast<Dictionary<string,object>>().ToArray();
      var floors=faces.Where(f=>N(f,"planar_void_axis",-1)==2 && N(f,"planar_void_side")==1).ToArray();
      PocketDepthRequire(floors.Length==1,"POCKET_FLOOR_REQUIRED");
      var low=(double[])floors[0]["min_mm"];
      var high=(double[])floors[0]["max_mm"];
      var pocket=edit.Pocket;
      PocketDepthRequire(pocket.Symmetry && !pocket.Cube && new[]{pocket.XSize,pocket.YSize,pocket.ZSize}.All(p=>p.Variable==null) &&
        PocketDepthSame(new[]{high[0]-low[0],high[1]-low[1]},new[]{pocket.XSize.Value,pocket.YSize.Value}) &&
        2*pocket.ZSize.Value>stock[5]-low[2]+PocketDepthClearance,"POCKET_PARAMETER_MISMATCH");
      edit.CutterBounds=new[]{low[0],low[1],low[2],high[0],high[1],stock[5]};
      edit.BoreDiameters=bores.Select(b=>b.Diameter.Value).ToArray();
      edit.BoreBounds=new double[bores.Length][];
      foreach(var primitive in bores.Cast<Operation>().Concat(new Operation[]{block,pocket})) {
        var actual=MeasureSelected(edit.Document,primitive,Ref(primitive,"operation"),"plate_operand");
        PocketDepthRequire(!GeometrySafety.HasDiagnostics(actual) &&
          (S(actual,"result_kind")=="empty" || (S(actual,"result_kind")=="solid" && Object.Equals(actual["valid"],true))),
          "INVALID_PRIMITIVE_GEOMETRY");
      }
      for(int i=0;i<bores.Length;i++) {
        var diameter=edit.BoreDiameters[i];
        PocketDepthRequire(bores[i].Symmetry && 2*bores[i].Height.Value>size[2]+2*PocketDepthClearance &&
          edit.BoreDiameters.Count(d=>PocketDepthNear(d,diameter))==1,"BORE_PARAMETERS_AMBIGUOUS");
        var walls=faces.Where(f=>f.ContainsKey("bore_axial_span_mm") && PocketDepthNear(N(f,"cylinder_diameter_mm"),diameter)).ToArray();
        PocketDepthRequire(walls.Length==1,"NEIGHBOR_BORE_MISMATCH");
        var wall=walls[0];
        edit.BoreBounds[i]=((double[])wall["min_mm"]).Concat((double[])wall["max_mm"]).ToArray();
      }
    }

    Dictionary<string,object> MeasureConsumedPlateInput(PocketDepthEdit edit,ModelObject selected) {
      var op=(Operation)selected;
      var measurement=MeasureSelected(edit.Document,selected,Ref(op,"operation"),"plate_input");
      if(S(measurement,"result_kind")!="empty" || GeometrySafety.HasDiagnostics(measurement)) return measurement;
      var linked=ReadBoreDatums((Cylinder)edit.SelectedTool);
      PocketDepthRequire(linked!=null && linked.Stock.ObjectId.Equals(edit.Stock.ObjectId) &&
        linked.FaceIds.SequenceEqual(edit.Datums.FaceIds) &&
        linked.Planes.Select(p=>p.ObjectId).SequenceEqual(edit.Datums.Planes.Select(p=>p.ObjectId)),"DATUM_IDENTITY_MISMATCH");
      bool stock=op.ObjectId.Equals(edit.Stock.ObjectId);
      PocketDepthRequire(stock || op.ObjectId.Equals(edit.SelectedTool.ObjectId),"UNRELATED_OPERAND");
      var parameters=stock?new[]{edit.Stock.XSize.Value,edit.Stock.YSize.Value,edit.Stock.ZSize.Value}:
        new[]{linked.Cutter.Diameter.Value,linked.Cutter.Height.Value};
      return D("valid",true,"result_kind","consumed_primitive_parameters","object_id",op.ObjectId.ToString(),
        "parameters_mm",parameters,"datum_binding",linked.Facts(),"terminal_id",edit.Target.ObjectId.ToString());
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