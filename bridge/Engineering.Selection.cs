using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using TFlex.Model;
using TFlex.Model.Model2D;
using TFlex.Model.Model3D;
using TFlex.Model.Model3D.Geometry;

namespace TflexCodexBridge {
  public sealed partial class Engineering {
    // TFlexAPI.xml: Document.Selection, SelectionContainer.GetSize/GetAt, Object2D.Page.
    // TFlexAPI3D.xml: TopolReference.Topol, ModelTopol.Owner, ModelBody.Faces/Edges.
    Dictionary<string,object> ReadSelection() {
      var document=TFlex.Application.ActiveDocument;
      if (document==null || document.IsDisposed)
        return D("status","succeeded","document",null,"items",new object[0],"total",0);
      var entries=new List<object>();
      var selection=document.Selection;
      int total=selection==null?0:selection.GetSize();
      for (int i=0;i<Math.Min(total,24);i++) {
        var selected=selection.GetAt(i);
        if (selected==null) continue;
        var topology=selected as TopolReference;
        var native=topology==null?null:topology.Topol;
        string kind=SelectionKind(selected,native);
        var reference=native==null?SelectionObjectRef(selected,kind):SelectionTopologyRef(native,kind);
        if (reference!=null && !Equals(reference["document_id"],Register(document))) reference=null;
        var item=D("kind",kind,"type",selected.GetType().Name,
          "name",reference==null?null:selected.Name,
          "object_id",selected.ObjectId.ToString(),"ref",reference);
        var drawingObject=selected as Object2D;
        var projection=selected as Projection;
        var page=drawingObject!=null?drawingObject.Page:(projection==null?null:projection.Page);
        if (page!=null) item["page_name"]=page.Name;
        entries.Add(item);
      }
      return D("status","succeeded","document",DocInfo(document),"items",entries.ToArray(),"total",total);
    }

    static string SelectionKind(ModelObject selected,ModelTopol native) {
      if (native is ModelFace) return "face";
      if (native is ModelEdge) return "edge";
      if (selected is DrawingView || selected is Projection) return "drawing_view";
      if (selected is Dimension) return "drawing_dimension";
      if (selected is Operation || selected is Profile || selected is Node3D ||
          selected is Workplane || selected is Path3D || selected is LCS)
        return ReferenceKind(selected);
      return "element";
    }

    Dictionary<string,object> SelectionObjectRef(ModelObject selected,string kind) {
      if (kind=="element" || kind.StartsWith("drawing_",StringComparison.Ordinal) || selected is TopolReference)
        return null;
      return Ref(selected,kind);
    }

    Dictionary<string,object> SelectionTopologyRef(ModelTopol native,string kind) {
      var operation=native.Owner as Operation;
      if (operation==null || (kind!="face" && kind!="edge")) return null;
      var matches=new List<Dictionary<string,object>>();
      int bodyIndex=0;
      foreach (ModelBody body in operation.Geometry.Solid) {
        int index=0;
        IEnumerable elements=kind=="face"?(IEnumerable)body.Faces:body.Edges;
        foreach (ModelTopol element in elements) {
          if (element.Equals(native)) {
            var reference=Ref(operation,kind);
            reference["body_index"]=bodyIndex;
            reference[kind+"_index"]=index;
            matches.Add(reference);
          }
          index++;
        }
        bodyIndex++;
      }
      return matches.Count==1?matches[0]:null;
    }
  }
}
