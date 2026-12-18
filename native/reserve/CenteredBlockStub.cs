using System;
using System.Globalization;

namespace TFlex.Model {
  public sealed class Document { public int Created; }
}
namespace TFlex.Model.Model3D {
  public sealed class Block {
    public Block(TFlex.Model.Document document) { document.Created++; }
    public string Name;
    public bool Cube, Symmetry;
    public double XSize, YSize, ZSize;
  }
}
namespace TflexCodexBridge {
  internal static class CenteredBlockStub {
    public static int Main(string[] args) {
      if (args.Length != 3) return 2;
      var document = new TFlex.Model.Document();
      var culture = CultureInfo.InvariantCulture;
      try {
        var block = CenteredBlockReserve.Create(document,
          Double.Parse(args[0], culture), Double.Parse(args[1], culture), Double.Parse(args[2], culture));
        if (document.Created != 1 || block.Cube || !block.Symmetry) return 3;
        Console.WriteLine(String.Format(culture, "{0},{1},{2}", block.XSize, block.YSize, 2 * block.ZSize));
        return 0;
      } catch (ArgumentException) { return document.Created == 0 ? 4 : 5; }
    }
  }
}
