using System;
using TFlex.Model;
using TFlex.Model.Model3D;

namespace TflexCodexBridge {
  // Fixed template. The adapter must perform document ownership, journal,
  // revision checks and start a CAD transaction before invoking this method.
  internal static class CenteredBlockReserve {
    internal static Block Create(Document document, double x, double y, double z) {
      if (document == null) throw new ArgumentNullException("document");
      Validate(x); Validate(y); Validate(z);
      var block = new Block(document);
      block.Name = "ReserveBlock";
      block.Cube = false;
      block.Symmetry = true;
      block.XSize = x;
      block.YSize = y;
      block.ZSize = z / 2;
      return block;
    }

    private static void Validate(double value) {
      if (Double.IsNaN(value) || Double.IsInfinity(value) || value <= 0 || value > 10000)
        throw new ArgumentOutOfRangeException("value");
    }
  }
}
