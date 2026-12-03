using System;
using System.Collections.Generic;
using System.Linq;
using System.IO;
using TFlex.Model;
using TFlex.Model.Model2D;
using TFlex.Model.Model3D;
using TFlex.Model.Model3D.Geometry;

namespace TflexCodexBridge {
  public sealed partial class Engineering {
    sealed class TowerSlotEdit {
      public Document Document;
      public BooleanOperation Cut;
      public Operation Source;
      public Block Tool;
      public double[] ToolBounds, Bounds, Center;
      public double Floor, Radius, BoreRadius, SourceVolume, BeforeVolume;
      public string[] OperationIds;
      public Dictionary<string,object> DrawingBefore;
      public string DepthDimensionId, WidthDimensionId;
    }

    static void RequireTowerSlot(bool condition,string reason) {
      if(!condition)throw new InvalidOperationException("TOWER_SLOT_"+reason);
    }

    bool IsIsolatedTowerSlotDocument(Document document) {
      return document!=null&&Object.ReferenceEquals(pinned,document)&&
        Object.ReferenceEquals(TFlex.Application.ActiveDocument,document)&&
        TFlex.Application.Documents.Cast<Document>().Count()==1;
    }

    bool IsIsolatedOwnedTowerSlotDocument(Document document) {
      string creator;
      return IsIsolatedTowerSlotDocument(document)&&ownedDocuments.TryGetValue(document,out creator)&&creator==owner;
    }

    // TFlexAPI.xml: Document.Changed, Document.FilePath and Document.FileName.
    string TowerSlotSavedInputHash(Document document) {
      if(document.Changed)return null;
      string file=SavedPath(document);
      if(String.IsNullOrEmpty(file)||!String.Equals(Path.GetExtension(file),".grb",StringComparison.OrdinalIgnoreCase))
        return null;
      try { return FileSha256(file).ToLowerInvariant(); }
      catch(IOException) { return null; }
      catch(UnauthorizedAccessException) { return null; }
    }

    void RequireTowerSlotEditSource(Document document,Dictionary<string,object> args) {
      RequireTowerSlot(IsIsolatedTowerSlotDocument(document),"REQUIRES_ISOLATED_PINNED_DOCUMENT");
      string supplied=S(args,"input_grb_sha256");
      if(String.IsNullOrEmpty(supplied)&&IsIsolatedOwnedTowerSlotDocument(document))return;
      RequireTowerSlot(!String.IsNullOrEmpty(supplied),"REOPENED_SOURCE_HASH_REQUIRED");
      RequireTowerSlot(String.Equals(TowerSlotSavedInputHash(document),supplied,StringComparison.OrdinalIgnoreCase),
        "REOPENED_SOURCE_HASH_MISMATCH");
    }

    Dictionary<string,object> TowerSlotEditingContext(Document document) {
      if(!IsIsolatedTowerSlotDocument(document)||Document3D.GetThreads(document).Any())return null;
      var top=Document3D.GetOperations(document).Where(operation=>operation.TopLevel).Take(2).ToArray();
      if(top.Length!=1||!(top[0] is BooleanOperation))return null;
      var cut=(BooleanOperation)top[0];
      if(cut.Function!=BooleanOperation.FunctionType.Subtract||cut.FirstOperands.Count!=1||cut.SecondOperands.Count!=1)
        return null;
      var tool=cut.SecondOperands[0].Operation as Block;
      if(tool==null||tool.TopLevel)return null;
      var candidate=D("target_ref",Ref(cut,"operation"),"tool_ref",Ref(tool,"operation"),
        "update_existing_drawing",Document3D.GetProjections(document).Any());
      if(!IsIsolatedOwnedTowerSlotDocument(document)) {
        string inputHash=TowerSlotSavedInputHash(document);
        if(inputHash==null)return null;
        candidate["input_grb_sha256"]=inputHash;
      }
      var measurement=MeasureSelected(document,cut,Ref(cut,"operation"),"slot_result");
      if(!GeometrySafety.InvalidInput(measurement)&&N(measurement,"body_count")==1&&tool.Symmetry&&!tool.Cube) {
        var floors=((IEnumerable<object>)Faces(Ref(cut,"operation"),false,true)["faces"]).Cast<Dictionary<string,object>>()
          .Where(face=>N(face,"planar_void_axis",-1)==2&&N(face,"planar_void_side")==1&&
            PocketDepthNear(((double[])face["max_mm"])[0]-((double[])face["min_mm"])[0],tool.XSize.Value))
          .OrderBy(face=>((double[])face["min_mm"])[1]).ToArray();
        if(floors.Length==2) {
          var first=(double[])floors[0]["min_mm"];
          var second=(double[])floors[1]["min_mm"];
          if(PocketDepthNear(first[0],second[0])&&PocketDepthNear(first[2],second[2])&&
            ((double[])floors[0]["max_mm"])[1]<second[1]) {
            candidate["floor_z_mm"]=first[2];
            candidate["top_z_mm"]=((double[])measurement["max_mm"])[2];
          }
        }
      }
      return candidate;
    }

    void MaterializeTowerSlotOperands(Document document, ModelObject target, ModelObject operand,
      Dictionary<string,object> row) {
      var cut=target as BooleanOperation;
      var tool=operand as Block;
      if(cut==null||tool==null||!cut.TopLevel||tool.TopLevel||
        cut.Function!=BooleanOperation.FunctionType.Subtract||cut.FirstOperands.Count!=1||cut.SecondOperands.Count!=1||
        !cut.SecondOperands[0].Operation.ObjectId.Equals(tool.ObjectId)||Document3D.GetThreads(document).Any())return;
      var source=cut.FirstOperands[0].Operation;
      var toolMeasurement=MeasureSelected(document,tool,Ref(tool,"operation"),"slot_tool");
      var sourceMeasurement=MeasureSelected(document,source,Ref(source,"operation"),"slot_source");
      if(GeometrySafety.HasDiagnostics(toolMeasurement)||GeometrySafety.HasDiagnostics(sourceMeasurement)||
        (S(toolMeasurement,"result_kind")!="empty"&&S(sourceMeasurement,"result_kind")!="empty"))return;

      double beforeVolume;
      var bounds=PocketDepthSolid(document,cut,out beforeVolume);
      var ids=TowerSlotOperationIds(document);
      var views=Document3D.GetProjections(document).Select(view=>view.ObjectId.ToString()).ToArray();
      long revision=revisions[document];
      bool changed=document.Changed;
      row["tower_slot_operand_restore"]="entered";
      Record(row);
      // TFlexAPI3D.xml: Object3D.RollbackToParents temporarily loads the parents in the scene.
      // CancelRollback restores the terminal result without a document edit transaction.
      try {cut.RollbackToParents();}
      finally {cut.CancelRollback();}
      double afterVolume;
      RequireTowerSlot(IsIsolatedTowerSlotDocument(document)&&revisions[document]==revision&&
        document.Changed==changed&&cut.TopLevel&&ids.SequenceEqual(TowerSlotOperationIds(document))&&
        views.SequenceEqual(Document3D.GetProjections(document).Select(view=>view.ObjectId.ToString()))&&
        PocketDepthSame(PocketDepthSolid(document,cut,out afterVolume),bounds)&&PocketDepthNear(afterVolume,beforeVolume),
        "RESULT_NOT_RESTORED_AFTER_OPERAND_LOAD");
      row["tower_slot_operand_restore"]="restored";
      Record(row);
    }

    // A single rectangular tool cuts the top of a coaxial annulus. No approximation
    // of the removed material as a rectangular box through the central hole.
    TowerSlotEdit PrepareTowerSlotEdit(Document document,Dictionary<string,object> args,Dictionary<string,object> row) {
      RequireTowerSlotEditSource(document,args);
      bool updateDrawing=args.ContainsKey("update_existing_drawing")&&Equals(args["update_existing_drawing"],true);
      RequireTowerSlot(!Document3D.GetThreads(document).Any()&&
        (Document3D.GetProjections(document).Any()==updateDrawing),"UNSUPPORTED_DEPENDENCIES");
      var cut=Resolve(Obj(args,"target_ref")) as BooleanOperation;
      var tool=Resolve(Obj(args,"tool_ref")) as Block;
      RequireTowerSlot(cut!=null&&tool!=null&&cut.TopLevel&&!tool.TopLevel&&
        cut.Function==BooleanOperation.FunctionType.Subtract&&cut.FirstOperands.Count==1&&cut.SecondOperands.Count==1&&
        cut.SecondOperands[0].Operation.ObjectId.Equals(tool.ObjectId),"FINAL_SUBTRACT_AND_ITS_RECTANGULAR_CUTTER_REQUIRED");
      var source=cut.FirstOperands[0].Operation;
      var edit=new TowerSlotEdit{Document=document,Cut=cut,Source=source,Tool=tool};
      double cutterVolume;
      edit.ToolBounds=PocketDepthBlock(document,tool,row,"slot_tool",out cutterVolume);
      edit.Bounds=PocketDepthSolid(document,source,out edit.SourceVolume);
      var old=edit.ToolBounds;
      double top=edit.Bounds[5];
      edit.Floor=top-Positive(args,"depth_mm");
      RequireTowerSlot(PocketDepthNear(N(args,"expected_floor_z_mm"),old[2])&&
        !PocketDepthNear(edit.Floor,old[2])&&old[5]>top&&Math.Max(edit.Floor,old[2])<top,"FLOOR_OR_TOP_MISMATCH");
      var walls=((IEnumerable<object>)Faces(Ref(source,"operation"),true)["faces"]).Cast<Dictionary<string,object>>()
        .Where(face=>face.ContainsKey("cylinder_axis")&&Math.Abs(((double[])face["cylinder_axis"])[2])>0.999999&&
          ((double[])face["min_mm"])[2]<Math.Min(edit.Floor,old[2])-0.05&&
          PocketDepthNear(((double[])face["max_mm"])[2],top))
        .OrderBy(face=>N(face,"cylinder_diameter_mm")).ToArray();
      RequireTowerSlot(walls.Length==2,"EXPECTED_TWO_CYLINDRICAL_WALLS_AROUND_SLOT");
      edit.Center=((double[])walls[0]["cylinder_axis_origin_mm"]).Take(2).ToArray();
      edit.BoreRadius=N(walls[0],"cylinder_diameter_mm")/2;
      edit.Radius=N(walls[1],"cylinder_diameter_mm")/2;
      RequireTowerSlot(PocketDepthSame(edit.Center,((double[])walls[1]["cylinder_axis_origin_mm"]).Take(2).ToArray())&&
        PocketDepthNear((old[0]+old[3])/2,edit.Center[0])&&edit.BoreRadius>(old[3]-old[0])/2+0.05&&
        edit.Radius>edit.BoreRadius+0.05&&old[1]<edit.Center[1]-edit.Radius&&old[4]>edit.Center[1]+edit.Radius,
        "EXPECTED_CENTERED_SLOT_ACROSS_ANNULUS");
      if(updateDrawing)PrepareTowerSlotDrawing(edit);
      edit.OperationIds=TowerSlotOperationIds(document);
      var before=VerifyTowerSlot(edit,old[2]);
      edit.BeforeVolume=N(before,"volume_mm3");
      row["tower_slot_evidence"]=D("before",before,"verified",false,"source_operation_id",source.ObjectId.ToString(),
        "cutter_operation_id",tool.ObjectId.ToString(),"result_operation_id",cut.ObjectId.ToString(),"operation_ids",edit.OperationIds);
      return edit;
    }

    static Dictionary<string,Dictionary<string,object>> TowerSlotDrawingRows(Dictionary<string,object> layout,string key) {
      return ((IEnumerable<object>)layout[key]).Cast<Dictionary<string,object>>()
        .ToDictionary(item=>S(item,"object_id"),StringComparer.Ordinal);
    }

    static string[] TowerSlotOverlapPairs(Dictionary<string,object> layout) {
      var ink=Obj(layout,"rendered_annotation_ink");
      RequireTowerSlot(ink!=null&&S(ink,"status")=="checked","DRAWING_INK_UNAVAILABLE");
      return ((IEnumerable<object>)ink["overlaps"]).Cast<Dictionary<string,object>>()
        .Where(pair=>S(pair,"kind")=="nonlinear_overlap")
        .Select(pair=>String.Join(",",((string[])pair["object_ids"]).OrderBy(id=>id,StringComparer.Ordinal)))
        .OrderBy(pair=>pair,StringComparer.Ordinal).ToArray();
    }

    void PrepareTowerSlotDrawing(TowerSlotEdit edit) {
      var views=FlangeProjections(edit.Document);
      RequireTowerSlot(views.Length==3&&Document3D.GetProjections(edit.Document).Count()==3&&views.All(view=>PocketDepthNear(view.Scale.Value,1)),
        "DRAWING_REQUIRES_THREE_PROJECTIONS_AT_UNIT_SCALE");
      var section=views.SingleOrDefault(view=>view is ProjectionWithSection&&view.Name=="second-cut");
      RequireTowerSlot(section!=null&&PocketDepthNear((edit.Bounds[0]+edit.Bounds[3])/2,edit.Center[0]),
        "DRAWING_SLOT_SECTION_UNCONFIRMED");
      var baseline=InspectFlangeDimensionLayout(edit.Document,true,true);
      TowerSlotOverlapPairs(baseline);
      RequireTowerSlot(((IEnumerable<object>)baseline["leader_bindings"]).Count()==0&&
        (int)baseline["excluded_other_page_count"]==0,"DRAWING_UNSUPPORTED_ANNOTATIONS");
      double centerZ=(edit.Bounds[2]+edit.Bounds[5])/2;
      double floor=edit.ToolBounds[2]-centerZ,top=edit.Bounds[5]-centerZ;
      double halfWidth=(edit.ToolBounds[3]-edit.ToolBounds[0])/2;
      // TFlexAPI3D.xml: ProjectionOutlineArray; TFlexAPI.xml: LineGeometry endpoints.
      var lines=new ProjectionOutlineArray(section).Cast<ProjectionOutline>()
        .Select(outline=>new {Id=outline.ObjectId.ToString(),Line=outline.Geometry as LineGeometry})
        .Where(item=>item.Line!=null).ToArray();
      var depthSupports=lines.Where(item=>PocketDepthNear(Math.Abs(item.Line.X1),halfWidth)&&PocketDepthNear(item.Line.X1,item.Line.X2)&&
        PocketDepthNear(Math.Min(item.Line.Y1,item.Line.Y2),floor)&&PocketDepthNear(Math.Max(item.Line.Y1,item.Line.Y2),top)).Select(item=>item.Id).ToArray();
      var widthSupports=lines.Where(item=>PocketDepthNear(item.Line.Y1,floor)&&PocketDepthNear(item.Line.Y2,floor)&&
        PocketDepthNear(Math.Min(item.Line.X1,item.Line.X2),-halfWidth)&&PocketDepthNear(Math.Max(item.Line.X1,item.Line.X2),halfWidth)).Select(item=>item.Id).ToArray();
      RequireTowerSlot(depthSupports.Length==2&&widthSupports.Length==1,"DRAWING_SLOT_WALLS_OR_FLOOR_UNCONFIRMED");
      var dimensions=TowerSlotDrawingRows(baseline,"dimensions");
      RequireTowerSlot(dimensions.Values.All(item=>((string[])item["linked_outline_ids"]).Length>0),"DRAWING_UNBOUND_DIMENSION");
      Func<string[],double,string> find=(links,nominal)=>dimensions
        .Where(item=>S(item.Value,"native_type")=="LinearDimension"&&S(item.Value,"linear_prefix")=="None"&&
          PocketDepthNear(N(item.Value,"value"),nominal)&&((string[])item.Value["linked_outline_ids"]).Length==1&&
          links.Contains(((string[])item.Value["linked_outline_ids"])[0])).Select(item=>item.Key).SingleOrDefault();
      edit.DepthDimensionId=find(depthSupports,top-floor);
      edit.WidthDimensionId=find(widthSupports,2*halfWidth);
      RequireTowerSlot(edit.DepthDimensionId!=null&&edit.WidthDimensionId!=null,"DRAWING_SLOT_DIMENSIONS_UNCONFIRMED");
      edit.DrawingBefore=baseline;
    }

    void ApplyTowerSlotDrawing(TowerSlotEdit edit,Dictionary<string,object> row) {
      // TFlexAPI3D.xml: Projection.Regenerate; TFlexAPI.xml: Document.ApplyChanges(Boolean).
      foreach(var view in FlangeProjections(edit.Document))view.Regenerate(true);
      RequireTowerSlot(edit.Document.ApplyChanges(true).ToString()=="OK","DRAWING_REGENERATION_FAILED");
      var after=InspectFlangeDimensionLayout(edit.Document,true,true);
      var initialPairs=TowerSlotOverlapPairs(edit.DrawingBefore);
      var newPairs=TowerSlotOverlapPairs(after).Except(initialPairs).ToArray();
      if(newPairs.Length>0&&newPairs.All(pair=>pair.Split(',').Contains(edit.WidthDimensionId))){
        var target=DrawingLinearAdjustmentTarget(edit.Document,D("object_id",edit.WidthDimensionId));
        double original=target.Offset1;
        foreach(double offset in new[]{-(Math.Abs(original)-6),Math.Abs(original)-6,-Math.Abs(original)-6,Math.Abs(original)+6}.Distinct()){
          if(Math.Abs(offset)>200||PocketDepthNear(offset,original))continue;
          AdjustDrawingLinearOffset(edit.Document,target,D("expected_mm",edit.ToolBounds[3]-edit.ToolBounds[0],"offset_mm",offset),row);
          after=InspectFlangeDimensionLayout(edit.Document,true,true);
          var width=TowerSlotDrawingRows(after,"dimensions")[edit.WidthDimensionId];
          if(!TowerSlotOverlapPairs(after).Except(initialPairs).Any()&&
             S(width,"frame_placement")=="candidate_inside"&&S(width,"title_block_placement")=="candidate_clear")break;
        }
      }
      var placed=TowerSlotDrawingRows(after,"dimensions")[edit.WidthDimensionId];
      RequireTowerSlot(S(placed,"frame_placement")=="candidate_inside"&&S(placed,"title_block_placement")=="candidate_clear",
        "DRAWING_SLOT_WIDTH_PLACEMENT_UNCONFIRMED");
      VerifyTowerSlotDrawing(edit,after,row,false);
    }

    void VerifyTowerSlotDrawing(TowerSlotEdit edit,Dictionary<string,object> after,Dictionary<string,object> row,bool committed) {
      var before=edit.DrawingBefore;
      var oldViews=TowerSlotDrawingRows(before,"views");
      var newViews=TowerSlotDrawingRows(after,"views");
      RequireTowerSlot(S(before,"page_name")==S(after,"page_name")&&oldViews.Count==newViews.Count&&oldViews.All(item=>
        newViews.ContainsKey(item.Key)&&S(item.Value,"name")==S(newViews[item.Key],"name")&&
        S(item.Value,"role")==S(newViews[item.Key],"role")&&PocketDepthNear(N(item.Value,"scale"),N(newViews[item.Key],"scale"))),
        "DRAWING_VIEW_IDENTITY_CHANGED");
      var oldSizes=TowerSlotDrawingRows(before,"dimensions");
      var newSizes=TowerSlotDrawingRows(after,"dimensions");
      RequireTowerSlot(oldSizes.Count==newSizes.Count&&oldSizes.All(item=>newSizes.ContainsKey(item.Key)&&
        new[]{"native_type","page","linear_prefix"}.All(key=>S(item.Value,key)==S(newSizes[item.Key],key))&&
        ((string[])item.Value["linked_outline_ids"]).OrderBy(id=>id).SequenceEqual(((string[])newSizes[item.Key]["linked_outline_ids"]).OrderBy(id=>id))&&
        PocketDepthNear(N(newSizes[item.Key],"value"),item.Key==edit.DepthDimensionId?edit.Bounds[5]-edit.Floor:N(item.Value,"value"))),
        "DRAWING_DIMENSION_OR_SUPPORT_CHANGED");
      var pairs=TowerSlotOverlapPairs(after);
      RequireTowerSlot(!pairs.Except(TowerSlotOverlapPairs(before)).Any(),"DRAWING_NEW_ANNOTATION_OVERLAP");
      row["tower_slot_drawing_evidence"]=D("before_commit_verified",true,"after_commit_verified",committed,
        "page_name",S(after,"page_name"),"view_count",newViews.Count,"dimension_count",newSizes.Count,
        "depth_dimension_id",edit.DepthDimensionId,"depth_mm",N(newSizes[edit.DepthDimensionId],"value"),
        "width_dimension_id",edit.WidthDimensionId,"remaining_overlap_pairs",pairs);
    }

    static string[] TowerSlotOperationIds(Document document) {
      return Document3D.GetOperations(document).Select(item=>item.ObjectId.ToString()).OrderBy(id=>id,StringComparer.Ordinal).ToArray();
    }

    static double TowerSlotStrip(double radius,double halfWidth) {
      return 2*(halfWidth*Math.Sqrt(radius*radius-halfWidth*halfWidth)+radius*radius*Math.Asin(halfWidth/radius));
    }

    Dictionary<string,object> VerifyTowerSlot(TowerSlotEdit edit,double floor) {
      double volume;
      var bounds=PocketDepthSolid(edit.Document,edit.Cut,out volume);
      double halfWidth=(edit.ToolBounds[3]-edit.ToolBounds[0])/2;
      double area=TowerSlotStrip(edit.Radius,halfWidth)-TowerSlotStrip(edit.BoreRadius,halfWidth);
      double expected=edit.SourceVolume-(edit.Bounds[5]-floor)*area;
      RequireTowerSlot(PocketDepthSame(bounds,edit.Bounds)&&Math.Abs(volume-expected)<=0.02,"VOLUME_OR_BOUNDS_MISMATCH");
      var body=edit.Cut.Geometry.Solid.Cast<ModelBody>().Single();
      var outside=body.ContainsPoint(new Point3D((bounds[3]+10)/1000,0,0));
      double middle=(edit.Radius+edit.BoreRadius)/2;
      foreach(double sign in new[]{-1.0,1.0}) {
        double x=edit.Center[0]/1000,y=(edit.Center[1]+sign*middle)/1000;
        RequireTowerSlot(body.ContainsPoint(new Point3D(x,y,(floor+0.02)/1000)).Equals(outside)&&
          !body.ContainsPoint(new Point3D(x,y,(floor-0.02)/1000)).Equals(outside),"FLOOR_MATERIAL_OR_VOID_UNCONFIRMED");
      }
      var faces=((IEnumerable<object>)Faces(Ref(edit.Cut,"operation"))["faces"]).Cast<Dictionary<string,object>>();
      int floors=faces.Count(face=>face.ContainsKey("plane_normal")&&Math.Abs(((double[])face["plane_normal"])[2])>0.999999&&
        PocketDepthNear(((double[])face["min_mm"])[2],floor)&&PocketDepthNear(((double[])face["max_mm"])[2],floor));
      RequireTowerSlot(floors==2,"EXPECTED_TWO_SLOT_FLOOR_FACES");
      return D("floor_z_mm",floor,"floor_faces",floors,"volume_mm3",volume,"expected_volume_mm3",expected,
        "outer_diameter_mm",edit.Radius*2,"counterbore_diameter_mm",edit.BoreRadius*2,"bounds_mm",bounds);
    }

    Operation ApplyTowerSlot(TowerSlotEdit edit,Dictionary<string,object> row) {
      var before=edit.ToolBounds;
      // TFlexAPI3D.xml: Block.ZSize, TransformationGroupBase.AddMoveTransf.
      // Symmetric Z dimension is a half-length. Keep the top of the cutter stationary.
      edit.Tool.ZSize=new Parameter((before[5]-edit.Floor)/2);
      edit.Tool.Transformations.AddBaseTransfGroup().AddMoveTransf(TransformationCoordinate.Z,
        new Parameter((edit.Floor-before[2])/2));
      RequireTowerSlot(edit.Document.ApplyChanges(true).ToString()=="OK","REGENERATION_FAILED");
      if(edit.DrawingBefore!=null)ApplyTowerSlotDrawing(edit,row);
      VerifyTowerSlotEdit(edit,row,false);
      Record(row);
      return edit.Cut;
    }

    void VerifyTowerSlotEdit(TowerSlotEdit edit,Dictionary<string,object> row,bool committed) {
      double sourceVolume,toolVolume;
      var moved=PocketDepthSolid(edit.Document,edit.Tool,out toolVolume);
      var expected=(double[])edit.ToolBounds.Clone();
      expected[2]=edit.Floor;
      RequireTowerSlot(edit.OperationIds.SequenceEqual(TowerSlotOperationIds(edit.Document))&&
        edit.Cut.FirstOperands[0].Operation.ObjectId.Equals(edit.Source.ObjectId)&&
        edit.Cut.SecondOperands[0].Operation.ObjectId.Equals(edit.Tool.ObjectId)&&
        PocketDepthSame(PocketDepthSolid(edit.Document,edit.Source,out sourceVolume),edit.Bounds)&&
        PocketDepthNear(sourceVolume,edit.SourceVolume)&&PocketDepthSame(moved,expected),"SOURCE_OR_CUTTER_IDENTITY_CHANGED");
      var evidence=(Dictionary<string,object>)row["tower_slot_evidence"];
      evidence["after"]=VerifyTowerSlot(edit,edit.Floor);
      if(edit.DrawingBefore!=null&&committed)VerifyTowerSlotDrawing(edit,InspectFlangeDimensionLayout(edit.Document,true,true),row,true);
      evidence[committed?"verified":"verified_before_commit"]=true;
    }
  }
}
