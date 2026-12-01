using System;
using System.IO;

namespace TflexCodexBridge {
  internal static class DrawingFrameTemplate {
    const string FirstSheetName="Конструкторский чертеж. Первый лист. ГОСТ 2.104-2006.grb";
    const string SubsequentSheetName="Конструкторский чертеж. Последующие листы. ГОСТ 2.104-2006.grb";

    internal static string ValidateSubsequent(string path) {
      if(String.IsNullOrWhiteSpace(path))throw new ArgumentException("FRAME_TEMPLATE_REQUIRED");
      var root=Path.GetPathRoot(path);
      bool absolute=root!=null&&((root.Length==3&&root[1]==':')||root.StartsWith(@"\\",StringComparison.Ordinal));
      if(!absolute||!File.Exists(path)||!String.Equals(Path.GetFileName(path),SubsequentSheetName,StringComparison.OrdinalIgnoreCase))
        throw new ArgumentException("STOCK_SUBSEQUENT_FRAME_REQUIRED");
      return Path.GetFullPath(path);
    }

    internal static bool IsStockFirstSheet(string path) {
      // T-FLEX library references can start with a logical alias in angle brackets.
      // A raw alias is not a Windows file path or evidence of a recognized template.
      if(String.IsNullOrWhiteSpace(path)||path.IndexOfAny(Path.GetInvalidPathChars())>=0)return false;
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
