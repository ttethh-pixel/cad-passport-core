using System;
using System.IO;

namespace TflexCodexBridge {
  internal static class DrawingFrameTemplate {
    const string FirstSheetName="Конструкторский чертеж. Первый лист. ГОСТ 2.104-2006.grb";

    internal static bool IsStockFirstSheet(string path) {
      return String.Equals(Path.GetFileName(path),FirstSheetName,StringComparison.OrdinalIgnoreCase);
    }

    internal static string ValidateCreation(string path,bool sheetExists) {
      string framePath=ValidatePath(path);
      if(sheetExists)throw new InvalidOperationException("DRAWING_SHEET_ALREADY_EXISTS");
      return framePath;
    }

    static string ValidatePath(string path) {
      if(path==null)return null;
      // A path with only a drive or a leading separator still depends on the process directory or drive.
      var root=Path.GetPathRoot(path);
      bool absolute=root!=null&&((root.Length==3&&root[1]==':')||root.StartsWith(@"\\",StringComparison.Ordinal));
      if(!absolute||!String.Equals(Path.GetExtension(path),".grb",StringComparison.OrdinalIgnoreCase)||!File.Exists(path))
        throw new ArgumentException("Existing absolute GRB frame template path required");
      if(!IsStockFirstSheet(path))throw new InvalidOperationException("DRAWING_FRAME_BOUNDS_UNKNOWN");
      return path;
    }
  }
}
