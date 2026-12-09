using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using TFlex.Model;
using TFlex.Model.Model2D;
using TFlex.Model.Model3D;

namespace TflexCodexBridge {
  public sealed partial class Engineering {
    sealed class LinkedProjectionRefresh {
      internal Document Drawing;
      internal Projection[] Views;
      internal Dictionary<Projection,Document> Sources;
      internal Dictionary<Document,long> SourceRevisions;
      internal Dictionary<string,string> Bindings;
      internal Dictionary<string,string> ViewLayout;
      internal Dictionary<string,double[]> ViewAnchors;
      internal Dictionary<string,BoundProjectionPlacement> BoundPlacements;
    }

    sealed class BoundProjectionPlacement {
      internal string ParentId;
      internal double[] MappedBasis;
    }

    static Projection[] SheetProjections(Document document) {
      return Document3D.GetProjections(document).Where(view=>view!=null&&view.Page!=null&&
        view.Page.PageType==PageType.Normal).ToArray();
    }

    static ILookup<string,Document> OpenDocumentsByFile() {
      return TFlex.Application.Documents.Cast<Document>().Where(document=>!document.IsDisposed)
        .Select(document=>new {Document=document,Path=SavedPath(document)}).Where(entry=>entry.Path!=null)
        .ToLookup(entry=>entry.Path,entry=>entry.Document,StringComparer.OrdinalIgnoreCase);
    }

    LinkedProjectionRefresh PrepareLinkedProjectionRefresh(Document drawing,Dictionary<string,object> row) {
      var open=OpenDocumentsByFile();
      var sources=new Dictionary<Projection,Document>();
      var revisionsBySource=new Dictionary<Document,long>();
      foreach(var view in SheetProjections(drawing)) {
        var link=OpenProjectionSource(drawing,view);
        if(link==null||S(link,"source_kind")!="external_file")continue;
        var matches=open[S(link,"source_file")].Take(2).ToArray();
        if(matches.Length!=1||Object.ReferenceEquals(drawing,matches[0]))
          throw new InvalidOperationException("OPEN_PROJECTION_SOURCE_REQUIRED");
        var source=matches[0];
        if(source.Changed)throw new InvalidOperationException("SAVE_PROJECTION_SOURCE_REQUIRED");
        if(!Document3D.GetOperations(source).Any(operation=>operation.TopLevel))
          throw new InvalidOperationException("PROJECTION_SOURCE_HAS_NO_MODEL");
        sources.Add(view,source);
        Register(source);
        revisionsBySource[source]=revisions[source];
      }
      if(sources.Count==0)throw new InvalidOperationException("EXTERNAL_PROJECTIONS_NOT_FOUND");
      var plan=new LinkedProjectionRefresh{Drawing=drawing,Views=sources.Keys.ToArray(),Sources=sources,
        SourceRevisions=revisionsBySource,Bindings=ProjectionBindings(drawing,sources.Keys),
        ViewLayout=sources.Keys.ToDictionary(view=>view.ObjectId.ToString(),ProjectionLayoutKey),
        ViewAnchors=sources.Keys.ToDictionary(view=>view.ObjectId.ToString(),view=>LinkedProjectionAnchor(drawing,view)),
        BoundPlacements=sources.Keys.ToDictionary(view=>view.ObjectId.ToString(),view=>ReadBoundPlacement(drawing,view))};
      row["linked_projection_refresh"]=D("views",plan.Views.Select(view=>view.ObjectId.ToString()).ToArray(),
        "sources",revisionsBySource.Keys.Select(DocInfo).ToArray(),"bindings",plan.Bindings.Count,"verified",false);
      return plan;
    }

    static string ProjectionLayoutKey(Projection view) {
      return view.Page.ObjectId.ToString()+":"+view.Scale.Value.ToString("R",CultureInfo.InvariantCulture);
    }

    static double[] LinkedProjectionAnchor(Document document,Projection view) {
      // TFlexAPI.xml: DrawingView.X1/Y1, OriginX/Y and Transformation.
      // Bound views have no independent free anchor. The position readback is optional for them.
      if(view.SourcePage==null||view.Bind!=null)return null;
      try { return MoveViewPosition(document,view); }
      catch(InvalidOperationException) { return null; }
    }

    static BoundProjectionPlacement ReadBoundPlacement(Document document,Projection view) {
      // TFlexAPI3D.xml: Projection.Bind identifies the projection link parent.
      // TFlexAPI.xml: DrawingView.Transformation and AffineMap.ToWCS give sheet placement independently of the outline.
      var parent=view.Bind;
      if(parent==null)return null;
      var page=view.SourcePage;
      if(page==null)throw new InvalidOperationException("PROJECTION_BIND_TRANSFORM_UNCONFIRMED");
      var wrappers=document.GetDrawingViews().Where(wrapper=>wrapper.Page!=null&&wrapper.ShowPage!=null&&
        wrapper.Page.ObjectId.Equals(view.Page.ObjectId)&&wrapper.ShowPage.ObjectId.Equals(page.ObjectId)).Take(2).ToArray();
      if(wrappers.Length!=1)throw new InvalidOperationException("PROJECTION_BIND_TRANSFORM_UNCONFIRMED");
      double x0=0,y0=0,x1=1,y1=0,x2=0,y2=1;
      using(var map=wrappers[0].Transformation) {
        map.ToWCS(ref x0,ref y0);
        map.ToWCS(ref x1,ref y1);
        map.ToWCS(ref x2,ref y2);
      }
      var basis=new[]{x0,y0,x1,y1,x2,y2};
      if(basis.Any(value=>Double.IsNaN(value)||Double.IsInfinity(value)))
        throw new InvalidOperationException("PROJECTION_BIND_TRANSFORM_UNCONFIRMED");
      return new BoundProjectionPlacement{ParentId=parent.ObjectId.ToString(),MappedBasis=basis};
    }

    static Dictionary<string,string> ProjectionBindings(Document drawing,IEnumerable<Projection> views) {
      var outlines=views.SelectMany(view=>new ProjectionOutlineArray(view).Cast<ProjectionOutline>()).ToArray();
      var annotations=drawing.GetDimensions().Cast<ModelObject>()
        .Concat(drawing.GetLeaderNotes().Cast<ModelObject>());
      var bindings=new Dictionary<string,string>();
      foreach(var annotation in annotations) {
        var supports=outlines.Where(outline=>annotation.DependsOn(outline))
          .Select(outline=>outline.ObjectId.ToString()).OrderBy(id=>id,StringComparer.Ordinal).ToArray();
        if(supports.Length>0)bindings.Add(annotation.ObjectId.ToString(),String.Join(",",supports));
      }
      return bindings;
    }

    void VerifyLinkedProjectionRefresh(LinkedProjectionRefresh plan,Dictionary<string,object> row) {
      foreach(var source in plan.SourceRevisions)
        if(source.Key.IsDisposed||source.Key.Changed||revisions[source.Key]!=source.Value)
          throw new InvalidOperationException("PROJECTION_SOURCE_CHANGED");
      var open=OpenDocumentsByFile();
      var live=SheetProjections(plan.Drawing).ToDictionary(view=>view.ObjectId.ToString(),view=>view);
      var rebuilt=new List<Projection>();
      var anchorEvidence=new List<Dictionary<string,object>>();
      var bindEvidence=new List<Dictionary<string,object>>();
      var sourceEvidence=new List<Dictionary<string,object>>();
      foreach(var original in plan.Views) {
        Projection view;
        if(!live.TryGetValue(original.ObjectId.ToString(),out view)||
           new ProjectionOutlineArray(view).Length==0)
          throw new InvalidOperationException("REBUILT_PROJECTION_UNCONFIRMED");
        if(ProjectionLayoutKey(view)!=plan.ViewLayout[view.ObjectId.ToString()])
          throw new InvalidOperationException("PROJECTION_PLACEMENT_CHANGED");
        var id=view.ObjectId.ToString();
        var beforeBind=plan.BoundPlacements[id];
        var afterBind=ReadBoundPlacement(plan.Drawing,view);
        if((beforeBind==null?null:beforeBind.ParentId)!=(afterBind==null?null:afterBind.ParentId))
          throw new InvalidOperationException("PROJECTION_BIND_PARENT_CHANGED");
        if(beforeBind!=null) {
          if(!SameMoveCoordinates(afterBind.MappedBasis,beforeBind.MappedBasis))
            throw new InvalidOperationException("PROJECTION_BIND_TRANSFORM_CHANGED");
          bindEvidence.Add(D("view_id",id,"parent_view_id",afterBind.ParentId,
            "before_basis_mm",beforeBind.MappedBasis,"after_basis_mm",afterBind.MappedBasis));
        }
        var previousAnchor=plan.ViewAnchors[id];
        var newAnchor=previousAnchor==null?null:LinkedProjectionAnchor(plan.Drawing,view);
        if(previousAnchor!=null&&(newAnchor==null||!SameMoveCoordinates(newAnchor,previousAnchor)))
          throw new InvalidOperationException("PROJECTION_ANCHOR_CHANGED");
        anchorEvidence.Add(D("view_id",id,"verified",previousAnchor!=null,
          "before_mm",previousAnchor,"after_mm",newAnchor));
        var link=OpenProjectionSource(plan.Drawing,view);
        var source=plan.Sources[original];
        if(link==null||S(link,"source_kind")!="external_file"||
           !open[S(link,"source_file")].SequenceEqual(new[]{source}))
          throw new InvalidOperationException("PROJECTION_SOURCE_CHANGED");
        var document=DocInfo(source);
        sourceEvidence.Add(D("view_id",id,"source_document_id",document["document_id"],
          "source_revision",plan.SourceRevisions[source],"source_file",S(link,"source_file")));
        rebuilt.Add(view);
      }
      var evidence=(Dictionary<string,object>)row["linked_projection_refresh"];
      evidence["placement_anchors"]=anchorEvidence.ToArray();
      evidence["placement_bindings"]=bindEvidence.ToArray();
      evidence["view_sources"]=sourceEvidence.ToArray();
      var bindings=ProjectionBindings(plan.Drawing,rebuilt);
      if(bindings.Count!=plan.Bindings.Count||plan.Bindings.Any(binding=>!bindings.ContainsKey(binding.Key)||
         bindings[binding.Key]!=binding.Value))
        throw new InvalidOperationException("PROJECTION_BINDINGS_CHANGED");
      foreach(var page in rebuilt.GroupBy(view=>view.Page.ObjectId)) {
        var sheet=page.First().Page;
        CheckDrawingViewPlacement(plan.Drawing,sheet,live.Values.Where(view=>view.Page.ObjectId.Equals(page.Key)).ToArray(),row);
      }
    }
  }
}
