using System;
using System.Linq;
using TflexCodexBridge;

static class DrawingLayoutGeometryTests {
  static void Expect(string expected,double[] titleBlock,double[] bounds) {
    var placement=DrawingLayoutGeometry.TitleBlockPlacement(titleBlock,bounds);
    if(placement!=expected)throw new InvalidOperationException("Expected "+expected+", got "+placement);
  }

  static void ExpectShaftError(string expected,string status,double[] bounds,double[] field,double[] titleBlock) {
    var error=DrawingLayoutGeometry.ShaftDimensionPlacementError(status,bounds,field,titleBlock);
    if(error!=expected)throw new InvalidOperationException("Expected "+expected+", got "+error+" for "+status);
  }

  static void CheckShaftDimensions() {
    var sourcePages=new[]{2,3};
    if(!DrawingLayoutGeometry.IsDimensionPageInScope(1,1,sourcePages))
      throw new InvalidOperationException("A dimension on the sheet must be checked even when absent from projection pages");
    if(sourcePages.Any(page=>!DrawingLayoutGeometry.IsDimensionPageInScope(page,1,sourcePages)))
      throw new InvalidOperationException("Dimensions on both projection pages must be checked");
    if(DrawingLayoutGeometry.IsDimensionPageInScope(4,1,sourcePages))
      throw new InvalidOperationException("A dimension on another sheet must be ignored");

    var field=new[]{20.0,5.0,205.0,292.0};
    var titleBlock=DrawingLayoutGeometry.NominalTitleBlock(field);
    var inside=new[]{100.0,65.0,150.0,80.0};
    foreach(var status in new[]{"sheet_page","candidate_unverified"}) {
      ExpectShaftError(null,status,inside,field,titleBlock);
      ExpectShaftError("DRAWING_DIMENSION_OUTSIDE_FRAME",status,new[]{19.0,65.0,50.0,80.0},field,titleBlock);
      ExpectShaftError("DRAWING_DIMENSION_OVERLAPS_TITLE_BLOCK",status,new[]{100.0,58.0,150.0,70.0},field,titleBlock);
      ExpectShaftError(null,status,new[]{100.0,60.0,150.0,70.0},field,titleBlock);
      ExpectShaftError("DRAWING_DIMENSION_BOUNDS_UNKNOWN",status,null,field,titleBlock);
    }
    foreach(var status in new[]{"page_unknown","view_mapping_ambiguous","view_hidden_or_clipped","transform_invalid","bounds_invalid"})
      ExpectShaftError("DRAWING_DIMENSION_BOUNDS_UNKNOWN",status,inside,field,titleBlock);
    ExpectShaftError(null,"sheet_page",new[]{100.0,58.0,150.0,70.0},field,null);
  }

  static int Main() {
    CheckShaftDimensions();
    var titleBlock=DrawingLayoutGeometry.NominalTitleBlock(new[]{20.0,5.0,415.0,292.0});
    if(!new[]{230.0,5.0,415.0,60.0}.SequenceEqual(titleBlock))throw new InvalidOperationException("Unexpected A3 title block");
    var exactFit=new[]{20.0,5.0,205.0,60.0};
    if(!exactFit.SequenceEqual(DrawingLayoutGeometry.NominalTitleBlock(exactFit)))throw new InvalidOperationException("Unexpected exact-fit title block");
    if(DrawingLayoutGeometry.NominalTitleBlock(new[]{20.0,5.0,204.0,60.0})!=null)throw new InvalidOperationException("Title block exceeds frame width");
    if(DrawingLayoutGeometry.NominalTitleBlock(new[]{20.0,5.0,205.0,59.0})!=null)throw new InvalidOperationException("Title block exceeds frame height");
    Expect("candidate_overlap",titleBlock,new[]{225.0,50.0,235.0,70.0});
    Expect("candidate_overlap",titleBlock,new[]{300.0,10.0,310.0,20.0});
    Expect("candidate_clear",titleBlock,new[]{200.0,10.0,230.0,20.0});
    Expect("candidate_clear",titleBlock,new[]{230.0,60.0,240.0,80.0});
    Expect("candidate_clear",titleBlock,new[]{415.0,10.0,420.0,20.0});
    Expect("candidate_clear",titleBlock,new[]{300.0,0.0,310.0,5.0});
    Expect("unknown",titleBlock,new[]{230.0,10.0,230.0,20.0});
    Expect("unknown",titleBlock,new[]{Double.NaN,10.0,240.0,20.0});
    Expect("unknown",titleBlock,null);
    Expect("unknown",DrawingLayoutGeometry.NominalTitleBlock(null),new[]{230.0,10.0,240.0,20.0});
    Console.WriteLine("Drawing layout geometry tests passed.");
    return 0;
  }
}
