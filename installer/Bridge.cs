using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace TflexSetup {
  public static class Bridge {
    const string Id = "CE5F690D-71F4-4F86-84F6-0F4F350E19FC";
    const string Dll = "TflexAssistantBridge.dll";
    const string Tfa = "TflexAssistantBridge.tfa";
    const string State = "bridge.state";
    static readonly string[] files = {
      @"Program\" + Dll, @"API\TflexAssistantBridge\" + Dll,
      @"API\TflexAssistantBridge\" + Tfa, @"Program\Applications.ini"
    };

    static void Check(bool ok, string error) {
      if (!ok) throw new InvalidOperationException(error);
    }

    static string DirectoryPath(string value) {
      Check(value != null && Regex.IsMatch(value, @"^[a-zA-Z]:[\\/]") &&
        value.IndexOf(':',2) < 0, "Expected an absolute local path.");
      string path = Path.GetFullPath(value).TrimEnd('\\');
      Check(path.Length > 3, "Cannot use a drive root.");
      CheckLinks(path);
      return path;
    }

    static void CheckLinks(string path) {
      for (string p = path; p != null; p = Path.GetDirectoryName(p)) {
        try {
          Check((File.GetAttributes(p) & FileAttributes.ReparsePoint) == 0,
                "Unexpected reparse point: " + p);
        } catch (FileNotFoundException) {
        } catch (DirectoryNotFoundException) { }
      }
    }

    static string At(string root, string name) {
      string path = Path.Combine(root, name);
      CheckLinks(path);
      return path;
    }

    static bool Inside(string path, string root) {
      return (path + "\\").StartsWith(root + "\\", StringComparison.OrdinalIgnoreCase);
    }

    static void Validate(string cad, string backup) {
      Check(!Inside(backup,cad),"Store the backup outside the CAD installation.");
      string exe = At(cad, @"Program\TFlexCad.exe");
      const string message = "Select T-FLEX CAD 17 x64.";
      Check(File.Exists(exe) && FileVersionInfo.GetVersionInfo(exe).FileMajorPart == 17 &&
        File.Exists(At(cad,files[3])), message);
      using (var input = new BinaryReader(File.OpenRead(exe))) {
        Check(input.ReadUInt16() == 0x5a4d,message);
        input.BaseStream.Position = 0x3c;
        input.BaseStream.Position = input.ReadUInt32();
        Check(input.ReadUInt32()==0x4550 && input.ReadUInt16()==0x8664,message);
      }
      Stopped(cad);
    }

    static void Stopped(string cad) {
      foreach (var process in Process.GetProcessesByName("TFlexCad")) using (process) {
        bool loaded;
        try {
          loaded = Inside(process.MainModule.FileName,cad) ||
            process.Modules.Cast<ProcessModule>().Any(m =>
              String.Equals(m.ModuleName,Dll,StringComparison.OrdinalIgnoreCase) && Inside(m.FileName,cad));
        } catch {
          if (process.HasExited) continue;
          throw new InvalidOperationException("Cannot verify T-FLEX process " + process.Id);
        }
        Check(!loaded,"Save documents and close this copy of T-FLEX CAD first.");
      }
    }

    // All inserted keys are ASCII. A one-to-one byte mapping preserves legacy
    // code pages and BOM-less UTF-8 even on PCs with another system locale.
    sealed class Ini {
      readonly Encoding encoding;
      readonly byte[] prefix;
      readonly string text;
      readonly Match match;
      readonly string nl;
      public string Section { get { return match.Value; } }
      public string Installed { get {
        return String.Join(nl, new[]{"["+Id+"]","Type=1","Dll="+Dll,
          "Name=T-FLEX Assistant","AutoStart=1","Managed=1",""});
      }}
      public Ini(byte[] bytes) {
        encoding = Encoding.GetEncoding(28591,EncoderFallback.ExceptionFallback,DecoderFallback.ExceptionFallback);
        prefix = new byte[0];
        foreach (var enc in new Encoding[] { new UTF32Encoding(false,true,true),
          new UTF32Encoding(true,true,true), new UnicodeEncoding(false,true,true),
          new UnicodeEncoding(true,true,true), new UTF8Encoding(true,true) }) {
          var bom = enc.GetPreamble();
          if (!bytes.Take(bom.Length).SequenceEqual(bom)) continue;
          prefix = bom;
          encoding = enc;
          break;
        }
        text = encoding.GetString(bytes,prefix.Length,bytes.Length-prefix.Length);
        Check(text.IndexOf('\0') < 0,"Unsupported Applications.ini encoding.");
        nl = text.Contains("\r\n") ? "\r\n" : "\n";
        var sections = Regex.Matches(text,@"(?ims)^[ \t]*\["+Id+@"\][^\r\n]*(?:\r?\n|\z).*?(?=^[ \t]*\[|\z)");
        Check(sections.Count <= 1,"Duplicate Assistant sections in Applications.ini.");
        match = sections.Count==1 ? sections[0] : Match.Empty;
      }

      public byte[] Replace(string section) {
        string changed;
        if (match.Success) {
          string tail = text.Substring(match.Index+match.Length);
          if (section.Length>0 && tail.Length>0 && !section.EndsWith("\n")) section+=nl;
          changed = text.Substring(0,match.Index)+section+tail;
        } else {
          changed = text + (section.Length>0 && text.Length>0 && !text.EndsWith("\n") ? nl : "") + section;
        }
        return prefix.Concat(encoding.GetBytes(changed)).ToArray();
      }
    }

    static string Hash(byte[] bytes) {
      if (bytes==null) return "-";
      using(var sha=SHA256.Create()) return Convert.ToBase64String(sha.ComputeHash(bytes));
    }

    static string Identity(string root) {
      return "Bridge1:" + Hash(Encoding.UTF8.GetBytes(root.ToUpperInvariant()));
    }

    static byte[] Read(string path) {
      try { return File.ReadAllBytes(path); }
      catch (FileNotFoundException) { return null; }
      catch (DirectoryNotFoundException) { return null; }
    }
    static void NewFile(string path,byte[] bytes) {
      using(var file=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
        file.Write(bytes,0,bytes.Length);
        file.Flush(true);
      }
    }

    static void Write(string path,byte[] before,byte[] after) {
      CheckLinks(path);
      Check(Hash(Read(path))==Hash(before),"Concurrent change: "+path);
      if (Hash(before)==Hash(after)) return;
      if (after==null) File.Delete(path);
      else {
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        string temp=path+"."+Guid.NewGuid().ToString("N")+".tmp";
        NewFile(temp,after);
        try {
          if (before==null) File.Move(temp,path);
          else File.Replace(temp,path,null);
        } finally { if (File.Exists(temp)) File.Delete(temp); }
      }
      Check(Hash(Read(path))==Hash(after),"Write verification failed: "+path);
    }

    static void Apply(string cad,byte[][] before,byte[][] after) {
      Stopped(cad);
      int i=0;
      try {
        for(;i<files.Length;i++) Write(At(cad,files[i]),before[i],after[i]);
      } catch(Exception error) {
        var failures=new List<Exception>{error};
        for(;i>=0;i--) try {
          var path=At(cad,files[i]);
          if (Hash(Read(path))==Hash(after[i])) Write(path,after[i],before[i]);
        } catch(Exception recovery) { failures.Add(recovery); }
        if (failures.Count>1) throw new AggregateException("Preserve the backup for recovery.",failures);
        throw;
      }
    }

    public static void Install(string cadRoot,string payloadDir,string backupDir) {
      string cad=DirectoryPath(cadRoot), payload=DirectoryPath(payloadDir), backup=DirectoryPath(backupDir);
      Validate(cad,backup);
      Check(!Inside(payload,cad),"Extract the bridge outside the CAD installation.");
      var before=files.Select(name=>Read(At(cad,name))).ToArray();
      var ini=new Ini(before[3]);
      var dll=File.ReadAllBytes(At(payload,Dll));
      var tfa=File.ReadAllBytes(At(payload,Tfa));
      Check(dll.Length>0 && tfa.Length>0,"Empty bridge files.");
      var after=new[]{dll,dll,tfa,ini.Replace(ini.Installed)};
      Directory.CreateDirectory(backup);
      Check(!Directory.EnumerateFileSystemEntries(backup).Any(),"Bridge backup directory must be empty.");
      var state=new List<string>{Identity(cad)};
      for(int i=0;i<files.Length;i++) {
        if (before[i]!=null) NewFile(At(backup,i+".bak"),before[i]);
        state.Add(Hash(before[i]));
        state.Add(Hash(after[i]));
      }
      NewFile(At(backup,State),Encoding.UTF8.GetBytes(String.Join("\n",state)));
      Apply(cad,before,after);
    }

    public static void Rollback(string cadRoot,string backupDir) {
      string cad=DirectoryPath(cadRoot), backup=DirectoryPath(backupDir);
      Validate(cad,backup);
      var state=File.ReadAllLines(At(backup,State));
      Check(state.Length==9 && state[0]==Identity(cad),"Backup belongs to another installation.");
      var current=files.Select(name=>Read(At(cad,name))).ToArray();
      var saved=new byte[files.Length][];
      for(int i=0;i<files.Length;i++) {
        saved[i]=Read(At(backup,i+".bak"));
        Check(Hash(saved[i])==state[1+2*i],"Missing or changed bridge backup.");
        if (i<3) Check(Hash(current[i])==state[1+2*i] || Hash(current[i])==state[2+2*i],
                       "Bridge file changed since installation: "+files[i]);
      }
      var original=new Ini(saved[3]);
      if (Hash(current[3])!=state[8]) {
        var ini=new Ini(current[3]);
        Check(ini.Section==original.Installed || ini.Section==original.Section,
              "Assistant section changed since installation.");
        saved[3]=ini.Replace(original.Section);
      }
      Apply(cad,current,saved);
    }
  }
}
