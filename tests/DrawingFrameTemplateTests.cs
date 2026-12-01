using System;
using System.IO;
using TflexCodexBridge;

static class DrawingFrameTemplateTests {
  static void ExpectRejection<T>(string message,string path,bool sheetExists=false) where T:Exception {
    try {
      DrawingFrameTemplate.ValidateCreation(path,sheetExists);
    } catch(T error) {
      if(error.Message==message)return;
      throw;
    }
    throw new InvalidOperationException("Unexpectedly accepted: "+path);
  }

  static int Main() {
    const string firstSheet="Конструкторский чертеж. Первый лист. ГОСТ 2.104-2006.grb";
    const string laterSheet="Конструкторский чертеж. Последующие листы. ГОСТ 2.104-2006.grb";
    const string previousEdition="Конструкторский чертеж. Первый лист. ГОСТ 2.104-68.grb";
    const string currentEdition="Конструкторский чертеж. Первый лист. ГОСТ Р 2.104-2023.grb";
    const string invalidPath="Existing absolute GRB frame template path required";
    const string unknownTemplate="DRAWING_FRAME_BOUNDS_UNKNOWN";
    const string duplicateSheet="DRAWING_SHEET_ALREADY_EXISTS";
    if(DrawingFrameTemplate.IsStockFirstSheet("<Форматки>"+firstSheet))
      throw new InvalidOperationException("A logical T-FLEX alias is not a physical path");
    if(!DrawingFrameTemplate.IsStockFirstSheet(@"C:\TFlex Libraries\Formats\"+firstSheet))
      throw new InvalidOperationException("The resolved physical frame path must be recognized");
    if(DrawingFrameTemplate.ValidateCreation(null,false)!=null)throw new InvalidOperationException("Omitted template should be accepted");
    ExpectRejection<InvalidOperationException>(duplicateSheet,null,true);
    ExpectRejection<ArgumentException>(invalidPath,firstSheet);
    ExpectRejection<ArgumentException>(invalidPath,@"C:"+firstSheet);
    ExpectRejection<ArgumentException>(invalidPath,@"\"+firstSheet);

    var directory=Path.Combine(Path.GetTempPath(),"DrawingFrameTemplateTests-"+Guid.NewGuid().ToString("N"));
    var names=new[]{firstSheet.ToUpperInvariant(),laterSheet,previousEdition,currentEdition,"format.txt"};
    Directory.CreateDirectory(directory);
    try {
      ExpectRejection<ArgumentException>(invalidPath,Path.Combine(directory,firstSheet));
      // Only the path and filename are validated before CAD opens the file.
      foreach(var name in names)File.WriteAllText(Path.Combine(directory,name),String.Empty);
      var validPath=Path.Combine(directory,names[0]);
      if(DrawingFrameTemplate.ValidateCreation(validPath,false)!=validPath)throw new InvalidOperationException("Expected the supplied template path");
      ExpectRejection<InvalidOperationException>(duplicateSheet,validPath,true);
      ExpectRejection<InvalidOperationException>(unknownTemplate,Path.Combine(directory,laterSheet));
      if(DrawingFrameTemplate.ValidateSubsequent(Path.Combine(directory,laterSheet))!=Path.Combine(directory,laterSheet))throw new InvalidOperationException("Expected subsequent sheet template");
      try { DrawingFrameTemplate.ValidateSubsequent(validPath); throw new InvalidOperationException("First sheet accepted as subsequent"); } catch(ArgumentException) { }
      try { DrawingFrameTemplate.ValidateSubsequent(laterSheet); throw new InvalidOperationException("Relative template accepted"); } catch(ArgumentException) { }
      ExpectRejection<InvalidOperationException>(unknownTemplate,Path.Combine(directory,laterSheet),true);
      ExpectRejection<InvalidOperationException>(unknownTemplate,Path.Combine(directory,previousEdition));
      ExpectRejection<InvalidOperationException>(unknownTemplate,Path.Combine(directory,currentEdition));
      ExpectRejection<ArgumentException>(invalidPath,Path.Combine(directory,"format.txt"));
    } finally {
      foreach(var name in names)File.Delete(Path.Combine(directory,name));
      Directory.Delete(directory);
    }
    Console.WriteLine("Drawing frame template tests passed.");
    return 0;
  }
}
