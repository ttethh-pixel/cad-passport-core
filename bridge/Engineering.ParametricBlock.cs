using System;
using System.Collections.Generic;
using System.Linq;
using System.IO;
using System.Globalization;
using TFlex.Model;
using TFlex.Model.Model2D;
using TFlex.Model.Model3D;
using TFlex.Model.Model3D.Geometry;

namespace TflexCodexBridge {
  public sealed partial class Engineering {
    static readonly string[] StockAxes={"X","Y","Z"};
    static readonly string[] StockDimensions={"StockWidth","StockLength","StockThickness"};
    const string StockHalfThickness="StockHalfThickness";
    const string StockHalfThicknessExpression="StockThickness/2";
    const string StockThroughHalfHeight="StockThroughHalfHeight";


    sealed class ParametricBlockChange {
      public Block Block;
      public Operation Result;
      public StockBore[] Bores;
      public Cylinder[] BoreCutters;
      public Variable[] Variables;
      public double[] Dimensions,Center;
      public double Value;
      public int Axis;
      public Projection[] Views;
      public Dictionary<string,string> ViewLayout,Bindings;
      public Dictionary<string,object> Evidence;
    }

    static void RequireParametricBlock(bool condition,string reason) {
      if(!condition)throw new InvalidOperationException("PARAMETRIC_BLOCK_"+reason);
    }

    static ParametricBlockChange PrepareParametricBlockCreation(Document document,Dictionary<string,object> args,
      Dictionary<string,object> row) {
      RequireParametricBlock(!Document3D.GetOperations(document).Any()&&!Document3D.GetProfiles(document).Any()&&
        !Document3D.GetProjections(document).Any(),"EMPTY_MODEL_REQUIRED");
      // TFlexAPI.xml: Document.FindVariable(String). Never overwrite an existing variable.
      RequireParametricBlock(StockDimensions.Concat(new[]{StockHalfThickness})
        .All(name=>document.FindVariable(name)==null),"VARIABLE_NAME_ALREADY_IN_USE");
      var plan=new ParametricBlockChange {Dimensions=new[]{Positive(args,"x_mm"),Positive(args,"y_mm"),Positive(args,"z_mm")},
        Center=Vec(args,"center_mm"),Views=new Projection[0],Axis=-1,Evidence=D("verified",false)};
      row["parametric_block_evidence"]=plan.Evidence;
      return plan;
    }

    void BuildParametricBlock(Document document,Dictionary<string,object> args,ParametricBlockChange plan) {
      // TFlexAPI.xml: Variable(Document,String,Double/String), Parameter(Variable).
      plan.Variables=StockDimensions.Select((name,index)=>new Variable(document,name,plan.Dimensions[index])).ToArray();
      var halfThickness=new Variable(document,StockHalfThickness,StockHalfThicknessExpression);
      // Resolve the new expression in the document before a 3D operation uses it.
      RequireParametricBlock(document.ApplyChanges(false).ToString()=="OK"&&
        PocketDepthNear(halfThickness.RealValue,plan.Dimensions[2]/2),"VARIABLE_REGENERATION_FAILED");
      // TFlexAPI3D.xml: Block(Document), Block.Cube, Block.XSize/YSize/ZSize.
      plan.Block=new Block(document) {Name=S(args,"name","Параметрическая заготовка"),Cube=false,Symmetry=true,
        XSize=new Parameter(plan.Variables[0]),YSize=new Parameter(plan.Variables[1]),ZSize=new Parameter(halfThickness)};
      Place(plan.Block,plan.Center,"Z");
    }

    static Variable[] ReadStockVariables(Document document,Block block) {
      // TFlexAPI.xml: Parameter.Variable, Variable.IsConstant, Variable.Expression, Variable.RealValue.
      RequireParametricBlock(block!=null&&block.Symmetry&&!block.Cube,"NATIVE_BLOCK_REQUIRED");
      var variables=StockDimensions.Select(name=>document.FindVariable(name)).ToArray();
      RequireParametricBlock(variables.All(variable=>variable!=null&&variable.IsConstant&&
        variable.RealValue>0&&!Double.IsInfinity(variable.RealValue)),"NAMED_DIMENSIONS_REQUIRED");
      var halfThickness=document.FindVariable(StockHalfThickness);
      RequireParametricBlock(halfThickness!=null&&String.Equals((halfThickness.Expression??"").Replace(" ",""),
        StockHalfThicknessExpression,StringComparison.OrdinalIgnoreCase)&&
        PocketDepthNear(halfThickness.RealValue,variables[2].RealValue/2),"THICKNESS_FORMULA_MISMATCH");
      var bound=new[]{block.XSize.Variable,block.YSize.Variable,block.ZSize.Variable};
      var expected=new[]{variables[0],variables[1],halfThickness};
      RequireParametricBlock(bound.Zip(expected,(actual,value)=>actual!=null&&actual.ObjectId.Equals(value.ObjectId))
        .All(matches=>matches),"NATIVE_SIZE_BINDINGS_MISSING");
      return variables;
    }

    static Dictionary<string,object> StockParameterFacts(Variable[] variables) {
      var facts=D();
      for(int i=0;i<StockAxes.Length;i++)
        facts[StockAxes[i]]=D("name",variables[i].Name,"id",variables[i].ObjectId.ToString(),"value_mm",variables[i].RealValue);
      return facts;
    }

    static void AddStockParametersToContext(Block block,Dictionary<string,object> info) {
      try {
        var width=block.XSize.Variable;
        if(width!=null&&String.Equals(width.Name,StockDimensions[0],StringComparison.OrdinalIgnoreCase))
          info["stock_parameters"]=StockParameterFacts(ReadStockVariables(block.Document,block));
      } catch(InvalidOperationException) {
        // Retain the ordinary context entry if these named dimensions are no longer valid.
      }
    }

    static object[] StockVariableState(Document document) {
      var datums=document.GetVariables().Where(variable=>variable.Name!=null&&
        StockAxes.Any(axis=>variable.Name.StartsWith("StockBore"+axis+"_",StringComparison.OrdinalIgnoreCase)))
        .OrderBy(variable=>variable.Name,StringComparer.Ordinal);
      return StockDimensions.Concat(new[]{StockHalfThickness,StockThroughHalfHeight,StockThroughHalfHeight+"X",StockThroughHalfHeight+"Y"}).Select(name=>document.FindVariable(name))
        .Concat(datums)
        .Select(variable=>variable==null?null:D("id",variable.ObjectId.ToString(),"name",variable.Name,
          "expression",variable.Expression,"value",variable.RealValue)).ToArray();
    }

    static bool HasOwnProjectionSource(Document document,Projection view) {
      var source=view.SourcePage;
      if(source==null||!Object.ReferenceEquals(source.Document,document))return false;
      var link=view.FileLink;
      if(link==null||link.IsEmpty)return true;
      string path=SavedPath(document);
      return !link.IsEmbedded&&path!=null&&Path.IsPathRooted(link.FullFilePath)&&
        String.Equals(Path.GetFullPath(link.FullFilePath),path,StringComparison.OrdinalIgnoreCase);
    }

    sealed class StockBore {
      public int Axis=2;
      public double X,Y,Diameter,Low,High;
      public bool Below,Above;

      public double[] Point(double level) {
        var coordinates=new List<double>{X,Y};
        coordinates.Insert(Axis,level);
        return coordinates.ToArray();
      }
    }

    static int[] BoreTransverseAxes(int axis) {
      return Enumerable.Range(0,3).Where(index=>index!=axis).ToArray();
    }

    Cylinder CreateStockBoreCylinder(Document document,Dictionary<string,object> args,string name) {
      var reference=Obj(args,"stock_ref");
      var opening=S(args,"stock_opening");
      var axisName=S(args,"axis","Z");
      int axis=Array.IndexOf(StockAxes,axisName);
      if(reference==null||S(reference,"kind")!="operation"||axis<0||
          !args.ContainsKey("center_mm")||DatumFaceKeys.Any(args.ContainsKey)||args.ContainsKey("datum_offsets_mm"))
        throw new ArgumentException("STOCK_BORE_DATUM_REQUIRES_STOCK_AND_CENTER");
      var target=Resolve(reference);
      var extrusion=target as ThickenExtrusion;
      if(extrusion!=null) {
        RequireParametricBlock(axis==2,"CAPSULE_BORING_REQUIRES_Z_AXIS");
        return CreateCapsuleBoreCylinder(document,extrusion,args,name);
      }
      var stock=target as Block;
      var variables=ReadStockVariables(document,stock);
      var bounds=Box(stock);
      var center=Vec(args,"center_mm");
      double diameter=Positive(args,"diameter_mm"),height=Positive(args,"height_mm");
      double low=center[axis]-height/2,high=center[axis]+height/2;
      bool through=opening=="through", top=opening=="top";
      RequireParametricBlock(through||top||opening=="bottom","BORE_OPENING_INVALID");
      RequireParametricBlock(through
        ?PocketDepthNear(low,bounds[axis]-1)&&PocketDepthNear(high,bounds[axis+3]+1)
        :top?PocketDepthNear(high,bounds[axis+3]+1)&&low>bounds[axis]+.001&&low<bounds[axis+3]-.001
            :PocketDepthNear(low,bounds[axis]-1)&&high>bounds[axis]+.001&&high<bounds[axis+3]-.001,
        "BORE_AXIAL_DATUM_MISMATCH");
      var across=BoreTransverseAxes(axis);
      RequireStockClearance(new[]{new StockBore{Axis=axis,X=center[across[0]],Y=center[across[1]],Diameter=diameter}},bounds);

      string halfDimension=axis==2?StockHalfThickness:StockDimensions[axis]+"/2";
      Variable halfHeight=null,level=null;
      if(through) {
        string variableName=axis==2?StockThroughHalfHeight:"StockThroughHalfHeight"+axisName;
        halfHeight=document.FindVariable(variableName);
        if(halfHeight==null)halfHeight=new Variable(document,variableName,halfDimension+"+1");
        RequireParametricBlock(NormalizedStockExpression(halfHeight)==halfDimension+"+1","BORE_HEIGHT_FORMULA_MISMATCH");
      } else {
        double direction=top?1:-1;
        string constant=(center[axis]-direction*variables[axis].RealValue/2).ToString("0.################",CultureInfo.InvariantCulture);
        string variableName="StockBore"+axisName+"_"+Guid.NewGuid().ToString("N").Substring(0,12);
        level=new Variable(document,variableName,(axis==2?halfDimension:"("+halfDimension+")")+"*"+(top?"1":"(-1)")+"+("+constant+")");
      }
      RequireParametricBlock(document.ApplyChanges(false).ToString()=="OK"&&
        (through?PocketDepthNear(halfHeight.RealValue,height/2):PocketDepthNear(level.RealValue,center[axis])),
        "BORE_DATUM_VARIABLE_REGENERATION_FAILED");
      var cylinder=new Cylinder(document){Name=name,Diameter=diameter,Symmetry=true,
        Height=through?new Parameter(halfHeight):new Parameter(height/2)};
      var move=cylinder.Transformations.AddBaseTransfGroup();
      move.Name="StockBore_"+opening;
      var coordinates=new[]{TransformationCoordinate.X,TransformationCoordinate.Y,TransformationCoordinate.Z};
      for(int i=0;i<3;i++)
        move.AddMoveTransf(coordinates[i],!through&&i==axis?new Parameter(level):new Parameter(center[i]));
      if(axis!=2)
        cylinder.Transformations.AddBaseTransfGroup().AddRotateTransf(
          axis==0?TransformationCoordinate.Y:TransformationCoordinate.X,new Parameter(90.0));
      return cylinder;
    }

    static string NormalizedStockExpression(Variable variable) {
      return variable==null?"":(variable.Expression??"").Replace(" ","");
    }

    static Operation StockFromBoreChain(Operation result,Operation[] operations,out Cylinder[] cutters) {
      // TFlexAPI3D.xml: BooleanOperation.FirstOperands/SecondOperands and Operand.KeepVisible.
      var chain=new List<Cylinder>();
      var members=new HashSet<string>();
      var current=result;
      while(current is BooleanOperation) {
        var cut=(BooleanOperation)current;
        RequireParametricBlock(chain.Count<32&&cut.Function==BooleanOperation.FunctionType.Subtract&&
          cut.FirstOperands.Count==1&&cut.SecondOperands.Count==1&&
          !cut.FirstOperands[0].KeepVisible&&!cut.SecondOperands[0].KeepVisible&&
          cut.SecondOperands[0].Operation is Cylinder,"SIMPLE_BORE_CHAIN_REQUIRED");
        RequireParametricBlock(members.Add(cut.ObjectId.ToString())&&
          members.Add(cut.SecondOperands[0].Operation.ObjectId.ToString()),"DISTINCT_BORE_OPERANDS_REQUIRED");
        chain.Add((Cylinder)cut.SecondOperands[0].Operation);
        current=cut.FirstOperands[0].Operation;
      }
      RequireParametricBlock(current!=null&&members.Add(current.ObjectId.ToString())&&
        operations.Length==members.Count&&operations.All(item=>members.Contains(item.ObjectId.ToString())),
        "SOLE_NATIVE_STOCK_CHAIN_REQUIRED");
      cutters=chain.ToArray();
      return current;
    }

    StockBore[] ReadStockBores(Operation result,int count,double[] bounds,int? capsuleAxis=null) {
      var faces=((IEnumerable<object>)Faces(Ref(result,"operation"),true)["faces"]).Cast<Dictionary<string,object>>().ToArray();
      var cylinders=faces.Where(face=>S(face,"surface_type")=="CylinderSurface").ToArray();
      if(capsuleAxis.HasValue)
        RequireParametricBlock(cylinders.Length==count+2,"CAPSULE_CYLINDRICAL_FACES_UNCONFIRMED");
      var walls=cylinders.Where(face=>!capsuleAxis.HasValue||face.ContainsKey("bore_axial_span_mm")&&face["bore_axial_span_mm"] is double[]).Select(face=>{
        var origin=face.ContainsKey("cylinder_axis_origin_mm")?face["cylinder_axis_origin_mm"] as double[]:null;
        var span=face.ContainsKey("bore_axial_span_mm")?face["bore_axial_span_mm"] as double[]:null;
        int axis=Array.IndexOf(StockAxes,S(face,"bore_axial_axis"));
        RequireParametricBlock(origin!=null&&span!=null&&axis>=0&&(!capsuleAxis.HasValue||axis==2),"AXIAL_BORE_REQUIRED");
        var across=BoreTransverseAxes(axis);
        var bore=new StockBore{Axis=axis,X=origin[across[0]],Y=origin[across[1]],Diameter=N(face,"cylinder_diameter_mm"),
          Low=span[0],High=span[1],Below=Object.Equals(face["bore_axis_void_below"],true),
          Above=Object.Equals(face["bore_axis_void_above"],true)};
        RequireParametricBlock(bore.Diameter>0&&bore.High>bore.Low&&(bore.Below||bore.Above)&&
          bore.Low>=bounds[axis]-.001&&bore.High<=bounds[axis+3]+.001&&
          bore.Below==PocketDepthNear(bore.Low,bounds[axis])&&bore.Above==PocketDepthNear(bore.High,bounds[axis+3]),
          "BORE_ENDS_UNCONFIRMED");
        if(!bore.Below||!bore.Above){
          double level=bore.Above?bore.Low:bore.High;
          double radius=bore.Diameter/2;
          var floorLow=bore.Point(level);var floorHigh=bore.Point(level);
          foreach(int i in across){floorLow[i]-=radius;floorHigh[i]+=radius;}
          RequireParametricBlock(faces.Count(candidate=>S(candidate,"surface_type")=="PlaneSurface"&&
            candidate.ContainsKey("min_mm")&&candidate.ContainsKey("max_mm")&&
            PocketDepthSame((double[])candidate["min_mm"],floorLow)&&PocketDepthSame((double[])candidate["max_mm"],floorHigh))==1,
            "BLIND_BORE_FLOOR_UNCONFIRMED");
        }
        return bore;
      }).OrderBy(bore=>bore.Axis).ThenBy(bore=>bore.X).ThenBy(bore=>bore.Y).ToArray();
      RequireParametricBlock(walls.Length==count&&faces.Length==6+count+walls.Count(bore=>!bore.Above||!bore.Below),
        "BORE_TOPOLOGY_UNCONFIRMED");
      for(int axis=0;axis<3;axis++)for(int side=0;side<2;side++){
        if(axis==capsuleAxis)continue; // The two longitudinal extrema are cylindrical faces.
        int coordinate=axis;
        double level=bounds[axis+side*3];
        RequireParametricBlock(faces.Count(face=>S(face,"surface_type")=="PlaneSurface"&&
          face.ContainsKey("plane_normal")&&face.ContainsKey("plane_origin_mm")&&
          Math.Abs(((double[])face["plane_normal"])[coordinate])>.999999&&
          PocketDepthNear(((double[])face["plane_origin_mm"])[coordinate],level))==1,
          "OUTSIDE_PLANES_UNCONFIRMED");
      }
      RequireDisjointStockBores(walls);
      RequireStockClearance(walls,bounds);
      return walls;
    }

    static void RequireDisjointStockBores(StockBore[] bores) {
      for(int i=0;i<bores.Length;i++)for(int j=0;j<i;j++){
        var a=bores[i];var b=bores[j];
        double dx=a.X-b.X,dy=a.Y-b.Y,spacing=(a.Diameter+b.Diameter)/2+.001;
        bool separate=a.Axis==b.Axis?dx*dx+dy*dy>spacing*spacing:
          Enumerable.Range(0,3).Any(index=>{
            double aRadius=index==a.Axis?0:a.Diameter/2,bRadius=index==b.Axis?0:b.Diameter/2;
            return Math.Max(a.Point(a.Low)[index]-aRadius,b.Point(b.Low)[index]-bRadius)>
              Math.Min(a.Point(a.High)[index]+aRadius,b.Point(b.High)[index]+bRadius)+.001;
          });
        RequireParametricBlock(separate,"BORES_MUST_BE_DISJOINT");
      }
    }

    static void RequireStockClearance(StockBore[] bores,double[] bounds) {
      RequireParametricBlock(bores.All(bore=>{
        double radius=bore.Diameter/2+.001;
        var center=bore.Point(0);
        return BoreTransverseAxes(bore.Axis).All(axis=>center[axis]-radius>bounds[axis]&&
          center[axis]+radius<bounds[axis+3]);
      }),"RESIZE_WOULD_INTERSECT_BORE");
    }

    ParametricBlockChange PrepareParametricBlockResize(Document document,Dictionary<string,object> args,
      Dictionary<string,object> row) {
      var reference=Obj(args,"target_ref");
      RequireParametricBlock(reference!=null&&S(reference,"kind")=="operation","OPERATION_REFERENCE_REQUIRED");
      var result=Resolve(reference) as Operation;
      var operations=Document3D.GetOperations(document).Where(operation=>operation!=null).ToArray();
      RequireParametricBlock(result!=null&&result.TopLevel&&operations.Count(operation=>operation.TopLevel)==1&&
        !Document3D.GetProfiles(document).Any(),"SINGLE_NATIVE_STOCK_RESULT_REQUIRED");
      Cylinder[] cutters;
      var block=StockFromBoreChain(result,operations,out cutters) as Block;
      var variables=ReadStockVariables(document,block);
      int axis=Array.IndexOf(StockAxes,S(args,"axis"));
      RequireParametricBlock(axis>=0,"AXIS_REQUIRED");
      var dimensions=variables.Select(variable=>variable.RealValue).ToArray();
      RequireParametricBlock(PocketDepthNear(dimensions[axis],Positive(args,"expected_mm")),"EXPECTED_DIMENSION_MISMATCH");
      double value=Positive(args,"value_mm");
      RequireParametricBlock(!PocketDepthNear(dimensions[axis],value),"DIMENSION_UNCHANGED");

      var views=Document3D.GetProjections(document).Where(view=>view!=null).ToArray();
      RequireParametricBlock(views.All(view=>view.Page!=null&&view.Page.PageType==PageType.Normal&&
        HasOwnProjectionSource(document,view)&&new ProjectionOutlineArray(view).Length>0),"OWN_PROJECTIONS_REQUIRED");
      var measurement=MeasureSelected(document,result,Ref(result,"operation"),"parametric_stock_result");
      RequireParametricBlock(Object.Equals(measurement["valid"],true)&&N(measurement,"body_count")==1,"HEALTHY_SINGLE_BODY_REQUIRED");
      var bounds=((double[])measurement["min_mm"]).Concat((double[])measurement["max_mm"]).ToArray();
      var bores=cutters.Length==0?new StockBore[0]:ReadStockBores(result,cutters.Length,bounds);
      RequireParametricBlock(bores.All(bore=>bore.Axis!=axis||bore.Above&&bore.Below||value>bore.High-bore.Low+.001),
        "THICKNESS_WOULD_OPEN_BLIND_BORE");
      var proposed=(double[])bounds.Clone();
      double midpoint=(bounds[axis]+bounds[axis+3])/2;
      proposed[axis]=midpoint-value/2;proposed[axis+3]=midpoint+value/2;
      RequireStockClearance(bores,proposed);
      var plan=new ParametricBlockChange {Block=block,Result=result,Bores=bores,Variables=variables,Dimensions=dimensions,
        BoreCutters=cutters,Center=Enumerable.Range(0,3).Select(i=>(bounds[i]+bounds[i+3])/2).ToArray(),Axis=axis,Value=value,Views=views,
        ViewLayout=views.ToDictionary(view=>view.ObjectId.ToString(),ProjectionLayoutKey),
        Bindings=ProjectionBindings(document,views),Evidence=D("verified",false,"axis",StockAxes[axis])};
      plan.Evidence["before"]=VerifyParametricBlock(document,plan,dimensions);
      foreach(var bore in bores.Where(bore=>bore.Axis==axis)) {
        double halfChange=(value-dimensions[axis])/2;
        bore.Low+=bore.Below?-halfChange:halfChange;
        bore.High+=bore.Above?halfChange:-halfChange;
      }
      RequireDisjointStockBores(bores);
      row["parametric_block_evidence"]=plan.Evidence;
      return plan;
    }

    Dictionary<string,object> ReadParametricBlockGeometry(Document document,Block block) {
      return MeasureSelected(document,block,Ref(block,"operation"),"parametric_block");
    }

    static double RectangularSolidVolume(double[] dimensions,StockBore[] bores) {
      return dimensions[0]*dimensions[1]*dimensions[2]-
        bores.Sum(bore=>Math.PI*bore.Diameter*bore.Diameter/4*(bore.High-bore.Low));
    }

    double? ReadLegacyStockVolume(Document document,Dictionary<string,object> reference,
      Dictionary<string,object> measurement) {
      if(reference!=null&&S(reference,"kind")!="operation")return null;
      var operations=Document3D.GetOperations(document).Where(item=>item!=null).ToArray();
      var roots=operations.Where(operation=>operation.TopLevel).ToArray();
      if(roots.Length!=1||Document3D.GetProfiles(document).Any())return null;
      var root=roots[0];
      if(reference!=null&&!Resolve(reference).ObjectId.Equals(root.ObjectId))return null;
      try {
        Cylinder[] cutters;
        var stock=StockFromBoreChain(root,operations,out cutters) as Block;
        var variables=ReadStockVariables(document,stock);
        var dimensions=variables.Select(variable=>variable.RealValue).ToArray();
        if(!PocketDepthSame((double[])measurement["size_mm"],dimensions))return null;
        var bounds=((double[])measurement["min_mm"]).Concat((double[])measurement["max_mm"]).ToArray();
        var bores=ReadStockBores(root,cutters.Length,bounds);
        var volume=RectangularSolidVolume(dimensions,bores);
        return volume>0&&!Double.IsInfinity(volume)?(double?)volume:null;
      } catch(InvalidOperationException) {
        return null;
      }
    }

    Dictionary<string,object> VerifyParametricBlock(Document document,ParametricBlockChange plan,double[] dimensions) {
      var variables=ReadStockVariables(document,plan.Block);
      RequireParametricBlock(variables.Zip(plan.Variables,(actual,original)=>actual.ObjectId.Equals(original.ObjectId))
        .All(matches=>matches)&&PocketDepthSame(variables.Select(variable=>variable.RealValue).ToArray(),dimensions),
        "NAMED_DIMENSIONS_MISMATCH");
      var result=plan.Result??plan.Block;
      var measurement=MeasureSelected(document,result,Ref(result,"operation"),"parametric_stock_result");
      if(!Object.Equals(measurement["valid"],true)||N(measurement,"body_count")!=1) {
        plan.Evidence["failed_native_geometry"]=measurement;
        plan.Evidence["failed_native_sizes_mm"]=new[]{plan.Block.XSize.Value,plan.Block.YSize.Value,plan.Block.ZSize.Value};
        throw new InvalidOperationException("PARAMETRIC_BLOCK_HEALTHY_SINGLE_BODY_REQUIRED");
      }
      var bounds=((double[])measurement["min_mm"]).Concat((double[])measurement["max_mm"]).ToArray();
      bool nativeVolume=measurement["volume_mm3"]!=null;
      double volume=nativeVolume?N(measurement,"volume_mm3"):0;
      var expectedBounds=plan.Center.Select((center,i)=>center-dimensions[i]/2)
        .Concat(plan.Center.Select((center,i)=>center+dimensions[i]/2)).ToArray();
      var bores=plan.Bores??new StockBore[0];
      if(bores.Length==0){
        var faces=plan.Block.Geometry.Solid.Cast<ModelBody>().Single().Faces.Cast<ModelFace>().ToArray();
        RequireParametricBlock(faces.Length==6&&faces.All(face=>face.Valid&&face.Surface is BasePlaneSurface),
          "RECTANGULAR_FACES_REQUIRED");
        var normals=faces.Select(face=>DirectionValues(((BasePlaneSurface)face.Surface).Plane.Normal)).ToArray();
        RequireParametricBlock(Enumerable.Range(0,3).All(i=>normals.Count(normal=>Math.Abs(normal[i])>0.999999)==2),
          "RECTANGULAR_FACES_REQUIRED");
      } else {
        var actual=ReadStockBores(result,bores.Length,bounds);
        RequireParametricBlock(actual.Zip(bores,(a,b)=>a.Axis==b.Axis&&PocketDepthNear(a.X,b.X)&&PocketDepthNear(a.Y,b.Y)&&
          PocketDepthNear(a.Diameter,b.Diameter)&&PocketDepthNear(a.Low,b.Low)&&PocketDepthNear(a.High,b.High)&&
          a.Above==b.Above&&a.Below==b.Below).All(same=>same),"BORE_GEOMETRY_CHANGED");
      }
      double exactVolume=RectangularSolidVolume(dimensions,bores);
      RequireParametricBlock(PocketDepthSame(bounds,expectedBounds)&&exactVolume>0&&
        (!nativeVolume||PocketDepthNear(volume,exactVolume)),"GEOMETRY_MISMATCH");
      if(!nativeVolume)volume=exactVolume;

      if(plan.Views.Length>0) {
        var live=Document3D.GetProjections(document).ToDictionary(view=>view.ObjectId.ToString(),view=>view);
        RequireParametricBlock(live.Count==plan.Views.Length&&plan.ViewLayout.All(pair=>live.ContainsKey(pair.Key)&&
          ProjectionLayoutKey(live[pair.Key])==pair.Value&&HasOwnProjectionSource(document,live[pair.Key])&&
          new ProjectionOutlineArray(live[pair.Key]).Length>0),"PROJECTIONS_CHANGED");
        var bindings=ProjectionBindings(document,live.Values);
        RequireParametricBlock(bindings.Count==plan.Bindings.Count&&plan.Bindings.All(pair=>
          bindings.ContainsKey(pair.Key)&&bindings[pair.Key]==pair.Value),"PROJECTION_BINDINGS_CHANGED");
      }

      return D("operation_id",plan.Block.ObjectId.ToString(),"dimensions_mm",dimensions,"center_mm",plan.Center,
        "parameters",StockParameterFacts(variables),"bounds_mm",bounds,"volume_mm3",volume,
        "volume_source",nativeVolume?"native_mass_properties":"verified_rectangular_topology","projection_ids",plan.Views.Select(view=>view.ObjectId.ToString()).ToArray(),
        "annotation_bindings",plan.Bindings==null?0:plan.Bindings.Count,"verified_bore_count",bores.Length);
    }

    ModelObject ApplyParametricBlockChange(Document document,Dictionary<string,object> args,ParametricBlockChange plan) {
      if(plan.Axis<0)BuildParametricBlock(document,args,plan);
      else {
        if(plan.Bores.Any(bore=>bore.Axis==plan.Axis)) {
          RequireParametricBlock(plan.BoreCutters.All(cutter=>cutter.Symmetry&&cutter.Transformations.GetBaseTransfCount()>=1&&cutter.Transformations.GetBaseTransfCount()<=2&&
            new[]{"StockBore_through","StockBore_top","StockBore_bottom"}
              .Contains(cutter.Transformations.GetBaseTransfGroupAt(0).Name)),"BORE_THICKNESS_CHANGE_REQUIRES_REBUILD");
        }
        plan.Variables[plan.Axis].RealValue=plan.Value;
        plan.Dimensions=(double[])plan.Dimensions.Clone();
        plan.Dimensions[plan.Axis]=plan.Value;
      }
      // TFlexAPI.xml: ModelObject.MarkChanged and Document.ApplyChanges(Boolean).
      // Recompute the primitive itself when a bound variable changes.
      plan.Block.MarkChanged();
      if(plan.Axis>=0&&plan.BoreCutters!=null)
        foreach(var cutter in plan.BoreCutters)cutter.MarkChanged();
      RequireParametricBlock(document.ApplyChanges(true).ToString()=="OK","MODEL_REGENERATION_FAILED");
      if(plan.Views.Length>0) {
        // TFlexAPI3D.xml: Projection.Regenerate(Boolean). Update only preflight-verified in-document views.
        foreach(var view in plan.Views)view.Regenerate(true);
        RequireParametricBlock(document.ApplyChanges(true).ToString()=="OK","PROJECTION_REGENERATION_FAILED");
      }
      VerifyParametricBlock(document,plan,plan.Dimensions);
      return plan.Result??plan.Block;
    }
  }
}
