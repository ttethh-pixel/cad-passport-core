using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using TFlex.Model;
using TFlex.Model.Model2D;
using TFlex.Model.Model3D;

namespace TflexCodexBridge {
  public sealed partial class Engineering {
    sealed class CircularBoreEdit {
      public BooleanOperation Cut;
      public CircularArrayOperation Array;
      public Cylinder Seed;
      public Variable Count;
      public int OldCount, NewCount;
      public double[] Axis, First, Span, Bounds;
      public double Diameter, Radius, Volume;
      public Projection[] Views;
      public Projection End;
      public AngularDimension StepDimension;
      public CircularDimension PitchDimension;
      public ConstructionOutline Centerline;
      public LeaderNote Note;
      public ObjectNode[] PitchNodes, AngleNodes;
      public double[][] OldPitchCenters, OldAngleCenters;
      public double[] OldLeaderCenter, ViewCenter;
      public Dictionary<string,string> OtherBindings, ViewLayout;
      public Dictionary<string,object> Evidence;
    }

    static void RequireCircularBore(bool condition,string reason) {
      if(!condition)throw new InvalidOperationException("CIRCULAR_BORE_"+reason);
    }

    static string CircularQuantity(int count,double diameter) {
      return count.ToString(CultureInfo.InvariantCulture)+" × Ø"+
        diameter.ToString("0.###",CultureInfo.InvariantCulture);
    }

    CircularBoreEdit ReadCircularBore(Document document,BooleanOperation cut,Dictionary<string,object> args) {
      var array=cut!=null&&cut.SecondOperands.Count==1?
        cut.SecondOperands[0].Operation as CircularArrayOperation:null;
      var operations=Document3D.GetOperations(document).Where(operation=>operation!=null).ToArray();
      RequireCircularBore(cut!=null&&array!=null&&operations.Length==4&&operations.Count(o=>o.TopLevel)==1&&cut.TopLevel&&
        cut.Function==BooleanOperation.FunctionType.Subtract&&cut.FirstOperands.Count==1&&cut.SecondOperands.Count==1&&
        cut.FirstOperands[0].Operation is Rotation&&cut.SecondOperands[0].Operation.ObjectId.Equals(array.ObjectId)&&
        !cut.FirstOperands[0].KeepVisible&&!cut.SecondOperands[0].KeepVisible&&array.IncludeBase&&!array.Separated,
        "NATIVE_CHAIN_REQUIRED");
      var seed=array.Operations.Cast<Operation>().OfType<Cylinder>().SingleOrDefault();
      var step=array.RotateStep.Variable;
      var sweep=array.RotateAngle.Variable;
      string suffix=step!=null&&step.Name.StartsWith("RingStep_",StringComparison.Ordinal)?step.Name.Substring(9):"";
      var count=document.FindVariable("RingCount_"+suffix);
      int oldCount=(int)N(args,"expected_count"),newCount=(int)N(args,"count",oldCount);
      RequireCircularBore(seed!=null&&array.Operations.Cast<Operation>().Count()==1&&
        array.RotateType==ArrayDirectionType.AngleAndStep&&!array.RotateStepFromVector&&!array.RotateAngleFromVector&&
        count!=null&&count.IsConstant&&count.RealValue==oldCount&&oldCount>=3&&oldCount<=16&&newCount>=3&&newCount<=16&&
        step.Expression=="360/"+count.Name&&sweep!=null&&
        sweep.Expression=="360-"+step.Name&&PocketDepthNear(step.RealValue,360.0/oldCount)&&
        PocketDepthNear(sweep.RealValue,360-360.0/oldCount),"NATIVE_COUNT_BINDING_REQUIRED");
      var pivot=array.RotatePoint1;
      var end=array.RotatePoint2;
      RequireCircularBore(pivot.Valid&&end.Valid&&Math.Abs(pivot.X-end.X)<1e-9&&Math.Abs(pivot.Y-end.Y)<1e-9&&
        end.Z>pivot.Z,"VERTICAL_POSITIVE_AXIS_REQUIRED");
      var axis=new[]{1000*pivot.X,1000*pivot.Y};
      var first=Vec(args,"first_center_xyz_mm").Take(2).ToArray();
      var seedX=document.FindVariable("RingSeedX_"+suffix);
      var seedY=document.FindVariable("RingSeedY_"+suffix);
      if(seedX!=null&&seedY!=null&&seedX.IsConstant&&seedY.IsConstant)
        first=new[]{seedX.RealValue,seedY.RealValue};
      var span=((IEnumerable)args["span_mm"]).Cast<object>().Select(value=>Convert.ToDouble(value,CultureInfo.InvariantCulture)).ToArray();
      double diameter=Positive(args,"diameter_mm");
      double radius=Math.Sqrt(first.Zip(axis,(x,y)=>(x-y)*(x-y)).Sum());
      RequireCircularBore(span.Length==2&&span[1]>span[0]&&2*radius*Math.Sin(Math.PI/newCount)>diameter+.001,
        "ADJACENT_HOLES_WOULD_INTERSECT");
      var edit=new CircularBoreEdit{Cut=cut,Array=array,Seed=seed,Count=count,OldCount=oldCount,NewCount=newCount,
        Axis=axis,First=first,Span=span,Diameter=diameter,Radius=radius};
      double volume;
      edit.Bounds=PocketDepthSolid(document,cut,out volume);
      edit.Volume=volume;
      VerifyCircularBoreBody(edit,oldCount);
      return edit;
    }

    CircularBoreEdit PrepareCircularBoreEdit(Document document,Dictionary<string,object> args,
      Dictionary<string,object> row) {
      var edit=ReadCircularBore(document,Resolve(Obj(args,"target_ref")) as BooleanOperation,args);
      RequireCircularBore(edit.OldCount!=edit.NewCount,"COUNT_UNCHANGED");
      edit.Views=Document3D.GetProjections(document).Where(view=>view!=null).ToArray();
      edit.ViewLayout=edit.Views.ToDictionary(view=>view.ObjectId.ToString(),ProjectionLayoutKey);
      RequireCircularBore(edit.Views.All(view=>view.Page!=null&&HasOwnProjectionSource(document,view)&&
        new ProjectionOutlineArray(view).Length>0),"OWN_PROJECTIONS_REQUIRED");
      if(edit.Views.Length>0)PrepareCircularBoreSheet(document,edit);
      edit.Evidence=D("verified",false,"array_id",edit.Array.ObjectId.ToString(),"count_variable",edit.Count.Name,
        "count_before",edit.OldCount,"count_after",edit.NewCount,"first_center_mm",edit.First,"pitch_diameter_mm",2*edit.Radius);
      row["circular_bore_edit"]=edit.Evidence;
      return edit;
    }

    void VerifyCircularBoreHoles(CircularBoreEdit edit,int count) {
      var faces=((IEnumerable<object>)Faces(Ref(edit.Cut,"operation"),true)["faces"]).Cast<Dictionary<string,object>>().ToArray();
      var holes=faces.Where(face=>{
        var center=face.ContainsKey("cylinder_axis_origin_mm")?face["cylinder_axis_origin_mm"] as double[]:null;
        return center!=null&&Math.Abs(center[0]-edit.Axis[0])+Math.Abs(center[1]-edit.Axis[1])>.001;
      }).ToArray();
      RequireCircularBore(holes.Length==count&&holes.All(face=>S(face,"bore_axial_axis")=="Z"&&
        Object.Equals(face["bore_axis_void_below"],true)&&Object.Equals(face["bore_axis_void_above"],true)&&
        PocketDepthNear(N(face,"cylinder_diameter_mm"),edit.Diameter)&&
        PocketDepthSame((double[])face["bore_axial_span_mm"],edit.Span)),"THROUGH_HOLE_COUNT_OR_EXTENTS_MISMATCH");
      double start=Math.Atan2(edit.First[1]-edit.Axis[1],edit.First[0]-edit.Axis[0]);
      for(int i=0;i<count;i++) {
        double theta=start+i*2*Math.PI/count;
        var x=edit.Axis[0]+edit.Radius*Math.Cos(theta);
        var y=edit.Axis[1]+edit.Radius*Math.Sin(theta);
        RequireCircularBore(holes.Count(face=>{
          var origin=(double[])face["cylinder_axis_origin_mm"];
          return PocketDepthNear(origin[0],x)&&PocketDepthNear(origin[1],y);
        })==1,"PATTERN_AXIS_OR_PHASE_MISMATCH");
      }
    }

    void VerifyCircularBoreBody(CircularBoreEdit edit,int count) {
      VerifyCircularBoreHoles(edit,count);
      double volume;
      var bounds=PocketDepthSolid(edit.Cut.Document,edit.Cut,out volume);
      double expected=edit.Volume+(edit.OldCount-count)*Math.PI*edit.Diameter*edit.Diameter/4*(edit.Span[1]-edit.Span[0]);
      RequireCircularBore(PocketDepthSame(bounds,edit.Bounds)&&PocketDepthNear(volume,expected),"BOUNDS_OR_VOLUME_MISMATCH");
    }

    static double[] CircleCenter(ProjectionOutline outline) {
      var circle=outline.Geometry as CircleGeometry;
      RequireCircularBore(circle!=null,"NATIVE_CIRCLE_REQUIRED");
      return new[]{circle.CenterX,circle.CenterY};
    }
    static double Distance2(double[] p,double[] q) {
      return p.Zip(q,(a,b)=>(a-b)*(a-b)).Sum();
    }
    static double Direction(double[] center,double[] point) {
      return Math.Atan2(point[1]-center[1],point[0]-center[0]);
    }

    static ProjectionOutline[] RingOutlines(CircularBoreEdit edit) {
      double scale=edit.End.Scale.Value;
      return AnnotationOutlineMatches(edit.End,outline=>{
        var circle=outline.Geometry as CircleGeometry;
        return circle!=null&&PocketDepthNear(2*circle.Radius,scale*edit.Diameter)&&
          PocketDepthNear(Distance2(new[]{circle.CenterX,circle.CenterY},edit.ViewCenter),edit.Radius*edit.Radius*scale*scale);
      }).OrderBy(outline=>Direction(edit.ViewCenter,CircleCenter(outline))).ToArray();
    }

    static IEnumerable<ObjectNode> RingObjectNodes(ModelObject parent,int depth) {
      var node=parent as ObjectNode;
      if(node!=null)return new[]{node};
      if(depth==0||!(parent is Dimension||parent is LineConstruction||parent is CircleConstruction||parent is IntersectionNode))
        return Enumerable.Empty<ObjectNode>();
      return parent.Parents.Select(link=>link.Object).Where(item=>item!=null).SelectMany(item=>RingObjectNodes(item,depth-1))
        .GroupBy(item=>item.ObjectId).Select(group=>group.First());
    }

    static void PrepareCircularBoreSheet(Document document,CircularBoreEdit edit) {
      var centerlines=document.GetObjects().OfType<ConstructionOutline>().Where(IsPitchCenterline).ToArray();
      RequireCircularBore(centerlines.Length==1,"ONE_EXISTING_PITCH_CENTERLINE_REQUIRED");
      edit.Centerline=centerlines[0];
      edit.End=edit.Views.SingleOrDefault(view=>view.SourcePage!=null&&view.SourcePage.ObjectId.Equals(edit.Centerline.Page.ObjectId));
      RequireCircularBore(edit.End!=null,"END_VIEW_REQUIRED");
      var circle=(CircleGeometry)edit.Centerline.Geometry;
      edit.ViewCenter=new[]{circle.CenterX,circle.CenterY};
      RequireCircularBore(PocketDepthNear(circle.Radius,edit.Radius*edit.End.Scale.Value),"PITCH_RADIUS_MISMATCH");
      var ring=RingOutlines(edit);
      RequireCircularBore(ring.Length==edit.OldCount,"PROJECTED_HOLE_COUNT_MISMATCH");
      var ringIds=new HashSet<ObjectId>(ring.Select(outline=>outline.ObjectId));
      Func<ObjectNode,bool> onRing=node=>node.ParentObject!=null&&ringIds.Contains(node.ParentObject.ObjectId);
      edit.PitchNodes=RingObjectNodes(edit.Centerline.Construction,1).Where(onRing).ToArray();
      var pitch=document.GetDimensions().OfType<CircularDimension>().Where(dimension=>
        dimension.DependsOn(edit.Centerline.Construction)&&PocketDepthNear(dimension.Value.Value,2*edit.Radius)).ToArray();
      var angles=document.GetDimensions().OfType<AngularDimension>().Where(dimension=>
        PocketDepthNear(dimension.Value.Value,360.0/edit.OldCount)&&ring.Count(outline=>dimension.DependsOn(outline))==3).ToArray();
      var notes=document.GetLeaderNotes().OfType<LeaderNote>().Where(note=>note.TextOnLeader==CircularQuantity(edit.OldCount,edit.Diameter)&&
        ring.Count(outline=>note.DependsOn(outline))==1).ToArray();
      RequireCircularBore(edit.PitchNodes.Length==3&&pitch.Length==1&&angles.Length==1&&notes.Length==1,
        "EXISTING_GROUP_ANNOTATIONS_UNCONFIRMED_"+edit.PitchNodes.Length+"_"+pitch.Length+"_"+angles.Length+"_"+notes.Length);
      edit.PitchDimension=pitch[0];edit.StepDimension=angles[0];edit.Note=notes[0];
      var rays=edit.StepDimension.Parents.Select(item=>item.Object).OfType<LineConstruction>()
        .SelectMany(line=>line.Parents.Select(item=>item.Object).OfType<ObjectNode>()).Where(onRing)
        .GroupBy(node=>node.ObjectId).Select(group=>group.First()).ToArray();
      RequireCircularBore(rays.Length==2,"PITCH_STEP_RAYS_UNCONFIRMED");
      edit.AngleNodes=rays.Concat(RingObjectNodes(edit.StepDimension,4).Where(onRing)
        .Where(node=>rays.All(ray=>!ray.ObjectId.Equals(node.ObjectId)))).ToArray();
      RequireCircularBore(edit.AngleNodes.Length==3&&edit.AngleNodes.All(node=>edit.PitchNodes.All(p=>!p.ObjectId.Equals(node.ObjectId))),
        "PITCH_NODE_DEPENDENCIES_SHARED");
      edit.OldPitchCenters=edit.PitchNodes.Select(node=>CircleCenter((ProjectionOutline)node.ParentObject)).ToArray();
      edit.OldAngleCenters=edit.AngleNodes.Select(node=>CircleCenter((ProjectionOutline)node.ParentObject)).ToArray();
      edit.OldLeaderCenter=CircleCenter(ring.Single(outline=>edit.Note.DependsOn(outline)));
      edit.OtherBindings=OtherCircularDrawingBindings(document,edit);
      var protectedAnnotations=document.GetDimensions().Cast<ModelObject>().Concat(document.GetLeaderNotes().Cast<ModelObject>())
        .Where(item=>edit.OtherBindings.ContainsKey(item.ObjectId.ToString()));
      RequireCircularBore(protectedAnnotations.All(annotation=>ring.All(outline=>!annotation.DependsOn(outline))),
        "OTHER_ANNOTATIONS_USE_MOVING_HOLES");
    }

    static Dictionary<string,string> OtherCircularDrawingBindings(Document document,CircularBoreEdit edit) {
      var group=new[]{edit.PitchDimension.ObjectId.ToString(),edit.StepDimension.ObjectId.ToString(),edit.Note.ObjectId.ToString()};
      return ProjectionBindings(document,edit.Views).Where(item=>!group.Contains(item.Key))
        .ToDictionary(item=>item.Key,item=>item.Value);
    }

    static void SetObjectNodeCircle(ObjectNode node,ProjectionOutline outline) {
      node.ParentObject=outline;
      node.Index=PitchCircleCenterId(outline);
    }

    bool CircularGroupInkClear(Document document,CircularBoreEdit edit) {
      var layout=InspectFlangeDimensionLayout(document,false,true);
      var ink=Obj(layout,"rendered_annotation_ink");
      if(ink==null||S(ink,"status")!="checked")return false;
      var group=new HashSet<string>(new[]{edit.Note.ObjectId.ToString(),edit.StepDimension.ObjectId.ToString(),
        edit.PitchDimension.ObjectId.ToString()});
      var assessed=((IEnumerable)ink["assessed"]).Cast<Dictionary<string,object>>();
      if(assessed.Count(item=>group.Contains(S(item,"object_id")))!=group.Count)return false;
      return !((IEnumerable)ink["overlaps"]).Cast<Dictionary<string,object>>().Any(item=>
        S(item,"kind")=="nonlinear_overlap"&&((IEnumerable)item["object_ids"]).Cast<string>().Any(group.Contains));
    }

    void ClearCircularGroupInk(Document document,CircularBoreEdit edit,ProjectionOutline[] ring,int first,int direction) {
      if(CircularGroupInkClear(document,edit))return;
      double oldX=edit.Note.LeaderOffsetX.Value,oldY=edit.Note.LeaderOffsetY.Value;
      var leaderOffsets=new[]{new[]{oldX,oldY},new[]{oldX,oldY+16},new[]{oldX,oldY-16},
        new[]{oldX+(oldX>=0?16:-16),oldY}};
      int[] sectors={0,1,-1,2};
      foreach(int shift in sectors) {
        int index=(first+shift+ring.Length)%ring.Length;
        int adjacent=(index+direction+ring.Length)%ring.Length;
        SetObjectNodeCircle(edit.AngleNodes[0],ring[index]);SetObjectNodeCircle(edit.AngleNodes[1],ring[adjacent]);
        SetObjectNodeCircle(edit.AngleNodes[2],ring[(adjacent+direction+ring.Length)%ring.Length]);
        edit.StepDimension.SetOffsets(null,shift==0?16:10,null,0,null,0);
        foreach(var offset in leaderOffsets) {
          edit.Note.SetLeaderFirstPoint(new Parameter(offset[0]),new Parameter(offset[1]));
          RequireCircularBore(document.ApplyChanges(true).ToString()=="OK","ANNOTATION_PLACEMENT_FAILED");
          if(CircularGroupInkClear(document,edit))return;
        }
      }
      throw new InvalidOperationException("CIRCULAR_BORE_ANNOTATION_CLEARANCE_UNCONFIRMED");
    }

    void RecordCircularBorePhase(Dictionary<string,object> row,string phase) {
      row["native_phase"]=phase;
      row["native_phase_started"]=DateTime.UtcNow.ToString("o");
      Record(row);
    }

    void ApplyCircularBoreSheet(Document document,CircularBoreEdit edit,Dictionary<string,object> row) {
      RecordCircularBorePhase(row,"regenerate_drawing_views");
      foreach(var view in edit.Views)view.Regenerate(true);
      RequireCircularBore(document.ApplyChanges(true).ToString()=="OK","PROJECTION_REGENERATION_FAILED");
      var ring=RingOutlines(edit);
      RecordCircularBorePhase(row,"bind_projected_hole_annotations");
      RequireCircularBore(ring.Length==edit.NewCount,"REBUILT_PROJECTED_HOLE_COUNT_MISMATCH");
      var used=new HashSet<ObjectId>();
      for(int i=0;i<edit.PitchNodes.Length;i++) {
        var match=ring.Where(outline=>!used.Contains(outline.ObjectId))
          .OrderBy(outline=>Distance2(CircleCenter(outline),edit.OldPitchCenters[i])).First();
        SetObjectNodeCircle(edit.PitchNodes[i],match);used.Add(match.ObjectId);
      }
      int first=Array.IndexOf(ring,ring.OrderBy(outline=>Distance2(CircleCenter(outline),edit.OldAngleCenters[0])).First());
      double delta=Direction(edit.ViewCenter,edit.OldAngleCenters[1])-Direction(edit.ViewCenter,edit.OldAngleCenters[0]);
      int direction=Math.Sign(Math.Sin(delta));
      RequireCircularBore(direction!=0,"ANGLE_ORIENTATION_UNCONFIRMED");
      int next=(first+direction+ring.Length)%ring.Length;
      int spare=(next+direction+ring.Length)%ring.Length;
      SetObjectNodeCircle(edit.AngleNodes[0],ring[first]);SetObjectNodeCircle(edit.AngleNodes[1],ring[next]);
      SetObjectNodeCircle(edit.AngleNodes[2],ring[spare]);
      var arrow=ring.OrderBy(outline=>Distance2(CircleCenter(outline),edit.OldLeaderCenter)).First();
      double angle=Direction(edit.ViewCenter,CircleCenter(arrow));
      edit.Note.SetArrowCircle(arrow,new Parameter(Math.Cos(angle)),new Parameter(Math.Sin(angle)));
      edit.Note.TextOnLeader=CircularQuantity(edit.NewCount,edit.Diameter);
      RequireCircularBore(document.ApplyChanges(true).ToString()=="OK","ANNOTATION_REGENERATION_FAILED");
      RecordCircularBorePhase(row,"check_annotation_clearance");
      ClearCircularGroupInk(document,edit,ring,first,direction);
      RecordCircularBorePhase(row,"verify_drawing_bindings");
      var ids=ProjectionBindings(document,edit.Views);
      var other=OtherCircularDrawingBindings(document,edit);
      var viewLayout=Document3D.GetProjections(document).ToDictionary(view=>view.ObjectId.ToString(),ProjectionLayoutKey);
      RequireCircularBore(viewLayout.Count==edit.ViewLayout.Count&&edit.ViewLayout.All(item=>
        viewLayout.ContainsKey(item.Key)&&viewLayout[item.Key]==item.Value)&&other.Count==edit.OtherBindings.Count&&
        edit.OtherBindings.All(item=>other.ContainsKey(item.Key)&&other[item.Key]==item.Value),"OTHER_DRAWING_BINDINGS_CHANGED");
      RequireCircularBore(PocketDepthNear(edit.StepDimension.Value.Value,360.0/edit.NewCount)&&
        PocketDepthNear(edit.PitchDimension.Value.Value,2*edit.Radius)&&
        PitchConstructionSupports(edit.Centerline.Construction,ring).Length==3&&
        ids.ContainsKey(edit.Note.ObjectId.ToString())&&edit.Note.DependsOn(arrow),"DRAWING_GROUP_UNCONFIRMED");
      foreach(var page in edit.Views.GroupBy(view=>view.Page.ObjectId))
        CheckDrawingViewPlacement(document,page.First().Page,page.ToArray(),row);
      edit.Evidence["drawing"]=D("pitch_id",edit.PitchDimension.ObjectId.ToString(),"angle_id",edit.StepDimension.ObjectId.ToString(),
        "leader_id",edit.Note.ObjectId.ToString(),"step_deg",edit.StepDimension.Value.Value,"quantity",edit.Note.TextOnLeader,
        "view_ids",viewLayout.Keys.ToArray());
    }

    ModelObject ApplyCircularBoreEdit(Document document,CircularBoreEdit edit,Dictionary<string,object> row) {
      RecordCircularBorePhase(row,"regenerate_model");
      edit.Count.RealValue=edit.NewCount;
      edit.Array.MarkChanged();edit.Cut.MarkChanged();
      RequireCircularBore(document.ApplyChanges(true).ToString()=="OK","MODEL_REGENERATION_FAILED");
      RecordCircularBorePhase(row,"verify_model_bores");
      VerifyCircularBoreBody(edit,edit.NewCount);
      if(edit.Views.Length>0)ApplyCircularBoreSheet(document,edit,row);
      edit.Evidence["verified"]=true;
      RecordCircularBorePhase(row,"finish_circular_bore_edit");
      return edit.Cut;
    }
  }
}
