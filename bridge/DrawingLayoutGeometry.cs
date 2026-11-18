using System;
using System.Collections.Generic;
using System.Linq;

namespace TflexCodexBridge {
  internal static class DrawingLayoutGeometry {
    internal static bool IsDimensionPageInScope<T>(T pageId,T sheetId,IEnumerable<T> sourcePageIds) {
      return EqualityComparer<T>.Default.Equals(pageId,sheetId)||sourcePageIds.Contains(pageId);
    }

    internal static string ShaftDimensionPlacementError(string status,double[] bounds,double[] nominalField,double[] nominalTitleBlock) {
      if((status!="sheet_page"&&status!="candidate_unverified")||!IsUsableRectangle(bounds)||!IsUsableRectangle(nominalField))
        return "DRAWING_DIMENSION_BOUNDS_UNKNOWN";
      if(bounds[0]<nominalField[0]||bounds[1]<nominalField[1]||bounds[2]>nominalField[2]||bounds[3]>nominalField[3])
        return "DRAWING_DIMENSION_OUTSIDE_FRAME";
      if(TitleBlockPlacement(nominalTitleBlock,bounds)=="candidate_overlap")
        return "DRAWING_DIMENSION_OVERLAPS_TITLE_BLOCK";
      return null;
    }

    internal static bool IsUsableRectangle(double[] bounds) {
      return bounds!=null&&bounds.Length==4&&bounds.All(value=>!Double.IsNaN(value)&&!Double.IsInfinity(value))&&
        bounds[0]<bounds[2]&&bounds[1]<bounds[3];
    }

    internal static double[] NominalTitleBlock(double[] frame) {
      if(!IsUsableRectangle(frame))return null;
      var titleBlock=new[]{frame[2]-185,frame[1],frame[2],frame[1]+55};
      if(!IsUsableRectangle(titleBlock)||titleBlock[0]<frame[0]||titleBlock[3]>frame[3])return null;
      return titleBlock;
    }

    internal static string TitleBlockPlacement(double[] titleBlock,double[] bounds) {
      if(!IsUsableRectangle(titleBlock)||!IsUsableRectangle(bounds))return "unknown";
      bool overlaps=bounds[0]<titleBlock[2]&&bounds[1]<titleBlock[3]&&bounds[2]>titleBlock[0]&&bounds[3]>titleBlock[1];
      return overlaps?"candidate_overlap":"candidate_clear";
    }
  }
}
