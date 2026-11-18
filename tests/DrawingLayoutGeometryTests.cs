using System;
using System.Linq;
using TflexCodexBridge;

static class DrawingLayoutGeometryTests {
  static void Expect(string expected,double[] titleBlock,double[] bounds) {
    var placement=DrawingLayoutGeometry.TitleBlockPlacement(titleBlock,bounds);
    if(placement!=expected)throw new InvalidOperationException("Expected "+expected+", got "+placement);
  }

  static int Main() {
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
