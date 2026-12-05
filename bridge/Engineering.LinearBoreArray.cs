using System;
using System.Collections.Generic;
using System.Linq;
using TFlex.Model;
using TFlex.Model.Model3D;

namespace TflexCodexBridge {
  public sealed partial class Engineering {
    sealed class LinearBoreArrayEdit {
      internal Document Document;
      internal BooleanOperation Cut;
      internal LinearArrayOperation Array;
      internal Block Stock;
      internal Cylinder Seed;
      internal string[] OperationIds;
      internal double[] StockBounds, SeedBounds;
      internal double StockVolume, Diameter, Step;
      internal int Count;
    }

    LinearBoreArrayEdit PrepareLinearBoreArrayEdit(Document document,Dictionary<string,object> args,
      Dictionary<string,object> row) {
      string creator;
      RequireLinearBore(ownedDocuments.TryGetValue(document,out creator)&&creator==owner&&
        Object.ReferenceEquals(TFlex.Application.ActiveDocument,document)&&
        TFlex.Application.Documents.Cast<Document>().Count()==1,"OWNED_ACTIVE_DOCUMENT_REQUIRED");
      RequireLinearBore(!Document3D.GetProjections(document).Any()&&!Document3D.GetThreads(document).Any()&&
        !Document3D.GetLCSs(document).Any(),"DRAWING_THREAD_OR_LOCAL_COORDINATE_SYSTEM_UNSUPPORTED");
      var cut=Resolve(Obj(args,"target_ref")) as BooleanOperation;
      var array=Resolve(Obj(args,"tool_ref")) as LinearArrayOperation;
      RequireLinearBore(cut!=null&&array!=null,"OPERAND_TYPES_REQUIRED");
      Block stock;
      Cylinder seed;
      var ids=ReadLinearBoreChain(document,cut,array,out stock,out seed);
      var edit=new LinearBoreArrayEdit {Document=document,Cut=cut,Array=array,Stock=stock,Seed=seed,OperationIds=ids};
      int expectedCount=ReadLinearBoreCount(args,"expected_count");
      int count=ReadLinearBoreCount(args,"count");
      double expectedStep=Positive(args,"expected_step_mm"),step=Positive(args,"step_mm");
      var previous=ReadLinearBoreParameters(array);
      RequireLinearBore(previous[0]==expectedCount&&PocketDepthNear(previous[1],expectedStep),"EXPECTED_PATTERN_MISMATCH");
      RequireLinearBore(count!=expectedCount||!PocketDepthNear(step,expectedStep),"PATTERN_UNCHANGED");
      MaterializeLinearBoreOperands(edit,row);
      edit.StockBounds=PocketDepthBlock(document,stock,row,"stock",out edit.StockVolume);
      double seedVolume;
      edit.SeedBounds=PocketDepthSolid(document,seed,out seedVolume);
      edit.Diameter=seed.Diameter.Value;
      edit.Count=count;
      edit.Step=step;
      var box=edit.SeedBounds;
      RequireLinearBore(seed.Diameter.Variable==null&&edit.Diameter>0&&
        PocketDepthNear(box[3]-box[0],edit.Diameter)&&PocketDepthNear(box[4]-box[1],edit.Diameter)&&
        PocketDepthNear(seedVolume,Math.PI*edit.Diameter*edit.Diameter/4*(box[5]-box[2]))&&
        box[2]<edit.StockBounds[2]-PocketDepthClearance&&box[5]>edit.StockBounds[5]+PocketDepthClearance,
        "SEED_NOT_THROUGH_CYLINDER");
      RequireLinearBore(LinearBoreFits(edit,expectedCount,expectedStep)&&LinearBoreFits(edit,count,step),
        "PATTERN_COLLIDES_OR_EXCEEDS_STOCK");
      row["linear_bore_array_evidence"]=D("verified",false,"target_id",cut.ObjectId.ToString(),
        "array_id",array.ObjectId.ToString(),"seed_id",seed.ObjectId.ToString(),"stock_id",stock.ObjectId.ToString(),
        "operation_ids",ids,"count_before",expectedCount,"step_before_mm",expectedStep,
        "requested_count",count,"requested_step_mm",step,
        "before",MeasureLinearBores(edit,expectedCount,expectedStep));
      return edit;
    }

    void MaterializeLinearBoreOperands(LinearBoreArrayEdit edit,Dictionary<string,object> row) {
      var document=edit.Document;
      var cut=edit.Cut;
      var operands=new Operation[]{edit.Stock,edit.Seed,edit.Array};
      var measurements=operands.Select(op=>MeasureSelected(document,op,Ref(op,"operation"),"array_operand")).ToArray();
      RequireLinearBore(!measurements.Any(GeometrySafety.HasDiagnostics),"OPERAND_DIAGNOSTICS");
      if(!measurements.Any(m=>S(m,"result_kind")=="empty"))return;
      double volume;
      var bounds=PocketDepthSolid(document,cut,out volume);
      var revision=revisions[document];
      var changed=document.Changed;
      row["linear_bore_operand_restore"]="entered";
      Record(row);
      // The CAD can restore consumed operand caches after loading a saved terminal solid.
      try {cut.RollbackToParents();}
      finally {cut.CancelRollback();}
      Block stock;
      Cylinder seed;
      var ids=ReadLinearBoreChain(document,cut,edit.Array,out stock,out seed);
      double restoredVolume;
      var restored=PocketDepthSolid(document,cut,out restoredVolume);
      RequireLinearBore(revisions[document]==revision&&document.Changed==changed&&ids.SequenceEqual(edit.OperationIds)&&
        stock.ObjectId.Equals(edit.Stock.ObjectId)&&seed.ObjectId.Equals(edit.Seed.ObjectId)&&
        PocketDepthSame(bounds,restored)&&PocketDepthNear(volume,restoredVolume),"RESULT_NOT_RESTORED_AFTER_OPERAND_LOAD");
      row["linear_bore_operand_restore"]="restored";
      Record(row);
    }

    static int ReadLinearBoreCount(Dictionary<string,object> args,string key) {
      double count=N(args,key,Double.NaN);
      RequireLinearBore(count>=2&&count<=32&&count==Math.Floor(count),"COUNT_OUTSIDE_RANGE");
      return (int)count;
    }

    // TFlexAPI3D.xml: BooleanOperation.FirstOperands/SecondOperands, ArrayOperation.Operations/Separated/IncludeBase.
    static string[] ReadLinearBoreChain(Document document,BooleanOperation cut,LinearArrayOperation array,
      out Block stock,out Cylinder seed) {
      var operations=new List<Operation>();
      foreach (Operation operation in Document3D.GetOperations(document)) operations.Add(operation);
      RequireLinearBore(operations.Count==4&&operations.Count(op=>op.TopLevel)==1&&cut.TopLevel&&!array.TopLevel&&
        cut.Function==BooleanOperation.FunctionType.Subtract&&cut.FirstOperands.Count==1&&cut.SecondOperands.Count==1&&
        !cut.FirstOperands[0].KeepVisible&&!cut.SecondOperands[0].KeepVisible&&
        cut.SecondOperands[0].Operation.ObjectId.Equals(array.ObjectId),"SINGLE_SUBTRACTION_WITH_ARRAY_REQUIRED");
      stock=cut.FirstOperands[0].Operation as Block;
      var sources=array.Operations.Cast<Operation>().Where(operation=>operation!=null).ToArray();
      seed=sources.Length==1?sources[0] as Cylinder:null;
      RequireLinearBore(stock!=null&&!stock.TopLevel&&seed!=null&&!seed.TopLevel&&
        array.DependsOn(seed)&&cut.DependsOn(array)&&array.IncludeBase&&!array.Separated,
        "ARRAY_SOURCE_OR_BOOLEAN_DEPENDENCY_UNSUPPORTED");
      return operations.Select(operation=>operation.ObjectId.ToString()).OrderBy(id=>id,StringComparer.Ordinal).ToArray();
    }

    // TFlexAPI3D.xml: LinearArrayOperation.Direction1Number/Direction1Step/Direction1Type/Direction2Number.
    static double[] ReadLinearBoreParameters(LinearArrayOperation array) {
      RequireLinearBore(array.Direction1Type==ArrayDirectionType.NumberAndStep&&!array.Direction1StepFromVector&&
        array.Direction2Number.Value==1&&array.Direction1Number.Variable==null&&array.Direction1Step.Variable==null&&
        array.Direction2Number.Variable==null,"CONSTANT_ONE_DIRECTION_NUMBER_AND_STEP_REQUIRED");
      return new[]{array.Direction1Number.Value,array.Direction1Step.Value};
    }

    static bool LinearBoreFits(LinearBoreArrayEdit edit,int count,double step) {
      var last=(double[])edit.SeedBounds.Clone();
      last[0]+=(count-1)*step;
      last[3]+=(count-1)*step;
      return step>edit.Diameter+PocketDepthClearance&&PocketDepthFitsXY(edit.SeedBounds,edit.StockBounds)&&
        PocketDepthFitsXY(last,edit.StockBounds);
    }

    Dictionary<string,object> MeasureLinearBores(LinearBoreArrayEdit edit,int count,double step) {
      double volume;
      var bounds=PocketDepthSolid(edit.Document,edit.Cut,out volume);
      var stock=edit.StockBounds;
      var seed=edit.SeedBounds;
      double wanted=edit.StockVolume-count*Math.PI*edit.Diameter*edit.Diameter*(stock[5]-stock[2])/4;
      RequireLinearBore(PocketDepthSame(bounds,stock)&&PocketDepthNear(volume,wanted),"RESULT_BOUNDS_OR_VOLUME_MISMATCH");
      var faces=((IEnumerable<object>)Faces(Ref(edit.Cut,"operation"),true)["faces"]).Cast<Dictionary<string,object>>().ToArray();
      var cylinders=faces.Where(face=>face.ContainsKey("cylinder_diameter_mm")).ToArray();
      RequireLinearBore(cylinders.Length==count,"HOLE_COUNT_MISMATCH");
      var centers=new List<double[]>();
      for (int i=0;i<count;i++) {
        var wantedCenter=new[]{(seed[0]+seed[3])/2+i*step,(seed[1]+seed[4])/2};
        var matches=cylinders.Where(face=>PocketDepthNear(N(face,"cylinder_diameter_mm"),edit.Diameter)&&
          face.ContainsKey("cylinder_axis_origin_mm")&&
          PocketDepthSame(((double[])face["cylinder_axis_origin_mm"]).Take(2).ToArray(),wantedCenter)&&
          face.ContainsKey("bore_axial_span_mm")&&PocketDepthSame((double[])face["bore_axial_span_mm"],new[]{stock[2],stock[5]})&&
          Object.Equals(face["bore_axis_void_below"],true)&&Object.Equals(face["bore_axis_void_above"],true)).ToArray();
        RequireLinearBore(matches.Length==1,"AXIS_DIAMETER_OR_THROUGH_SPAN_MISMATCH");
        centers.Add(((double[])matches[0]["cylinder_axis_origin_mm"]).Take(2).ToArray());
      }
      return D("centers_xy_mm",centers.ToArray(),"diameter_mm",edit.Diameter,"z_span_mm",new[]{stock[2],stock[5]},
        "volume_mm3",volume,"expected_volume_mm3",wanted,"bounds_mm",bounds);
    }

    Operation ApplyLinearBoreArrayEdit(LinearBoreArrayEdit edit,Dictionary<string,object> row) {
      edit.Array.Direction1Number=edit.Count;
      edit.Array.Direction1Step=edit.Step;
      var apply=edit.Document.ApplyChanges(true).ToString();
      ((Dictionary<string,object>)row["linear_bore_array_evidence"])["native_apply_result"]=apply;
      RequireLinearBore(apply=="OK","REGENERATION_FAILED");
      VerifyLinearBoreArrayEdit(edit,row,false);
      Record(row);
      return edit.Cut;
    }

    void VerifyLinearBoreArrayEdit(LinearBoreArrayEdit edit,Dictionary<string,object> row,bool committed) {
      Block stock;
      Cylinder seed;
      var ids=ReadLinearBoreChain(edit.Document,edit.Cut,edit.Array,out stock,out seed);
      RequireLinearBore(ids.SequenceEqual(edit.OperationIds)&&stock.ObjectId.Equals(edit.Stock.ObjectId)&&
        seed.ObjectId.Equals(edit.Seed.ObjectId),"OPERATION_IDENTITIES_CHANGED");
      var current=ReadLinearBoreParameters(edit.Array);
      double volume;
      RequireLinearBore(current[0]==edit.Count&&PocketDepthNear(current[1],edit.Step)&&
        PocketDepthNear(seed.Diameter.Value,edit.Diameter)&&
        PocketDepthSame(PocketDepthSolid(edit.Document,seed,out volume),edit.SeedBounds),"NATIVE_PARAMETER_OR_SOURCE_MISMATCH");
      var evidence=(Dictionary<string,object>)row["linear_bore_array_evidence"];
      evidence[committed?"after_commit":"before_commit"]=MeasureLinearBores(edit,edit.Count,edit.Step);
      evidence["verified"]=committed;
    }

    static void RequireLinearBore(bool condition,string error) {
      if (!condition) throw new InvalidOperationException("LINEAR_BORE_ARRAY_"+error);
    }
  }
}
