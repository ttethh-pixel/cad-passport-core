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
        ViewLayout=sources.Keys.ToDictionary(view=>view.ObjectId.ToString(),ProjectionLayoutKey)};
      row["linked_projection_refresh"]=D("views",plan.Views.Select(view=>view.ObjectId.ToString()).ToArray(),
        "sources",revisionsBySource.Keys.Select(DocInfo).ToArray(),"bindings",plan.Bindings.Count,"verified",false);
      return plan;
    }

    static string ProjectionLayoutKey(Projection view) {
      return view.Page.ObjectId.ToString()+":"+view.Scale.Value.ToString("R",CultureInfo.InvariantCulture);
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
      foreach(var original in plan.Views) {
        Projection view;
        if(!live.TryGetValue(original.ObjectId.ToString(),out view)||
           new ProjectionOutlineArray(view).Length==0)
          throw new InvalidOperationException("REBUILT_PROJECTION_UNCONFIRMED");
        if(ProjectionLayoutKey(view)!=plan.ViewLayout[view.ObjectId.ToString()])
          throw new InvalidOperationException("PROJECTION_PLACEMENT_CHANGED");
        var link=OpenProjectionSource(plan.Drawing,view);
        if(link==null||S(link,"source_kind")!="external_file"||
           !open[S(link,"source_file")].SequenceEqual(new[]{plan.Sources[original]}))
          throw new InvalidOperationException("PROJECTION_SOURCE_CHANGED");
        rebuilt.Add(view);
      }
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
