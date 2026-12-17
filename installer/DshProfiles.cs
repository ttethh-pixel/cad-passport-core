using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Web.Script.Serialization;

namespace TflexSetup {
  static class DshProfiles {
    const string Standard="@local/tflex-mcp";
    const string Press="@local/tflex-press-demo";
    const string Manifest="package.json";
    static readonly JavaScriptSerializer Json=new JavaScriptSerializer();
    static readonly Encoding Utf8=new UTF8Encoding(false);
    static bool Known(string name){return name==Standard||name==Press;}
    static Dictionary<string,object> Object(object value){
      var obj=value as Dictionary<string,object>;
      if(obj==null)throw new IOException("Некорректный манифест DeepSeek Harness.");
      return obj;
    }
    static Dictionary<string,object> Read(string path){return Object(Json.DeserializeObject(File.ReadAllText(path)));}
    static void Safe(string path){
      for(var info=new DirectoryInfo(path);info!=null;info=info.Parent)
        if(info.Exists&&(info.Attributes&FileAttributes.ReparsePoint)!=0)
          throw new IOException("Профиль Harness содержит ссылку: "+info.FullName);
    }
    internal static void RequireStopped(){
      foreach(var p in Process.GetProcessesByName("DeepSeek Harness"))using(p)
        if(!p.HasExited)throw new IOException("Закройте DeepSeek Harness перед установкой или откатом.");
    }
    static void CopyBundle(string source,string destination){
      Directory.CreateDirectory(destination);
      foreach(string file in Directory.GetFiles(source))File.Copy(file,Path.Combine(destination,Path.GetFileName(file)));
      foreach(string dir in Directory.GetDirectories(source))CopyBundle(dir,Path.Combine(destination,Path.GetFileName(dir)));
    }
    static bool SameBytes(string a,string b){return File.ReadAllBytes(a).SequenceEqual(File.ReadAllBytes(b));}
    static Dictionary<string,object> ProfileChange(string manifest,Func<string,bool> remove,string bundle){
      var data=Read(manifest);
      var dsh=Object(data["dsh"]);
      var config=Object(dsh["profile"]);
      var bundles=config["bundles"] as object[];
      if(bundles==null)throw new IOException("В профиле Harness отсутствует список плагинов.");
      object value;
      var dependencies=data.TryGetValue("dependencies",out value)?Object(value):new Dictionary<string,object>();
      foreach(string key in dependencies.Keys.Where(remove).ToArray())dependencies.Remove(key);
      data["dependencies"]=dependencies;
      var remaining=bundles.Where(b=>!remove(b as string));
      if(bundle!=null){
        dependencies[Standard]="link:"+bundle.Replace('\\','/');
        remaining=remaining.Concat(new object[]{Standard});
      }
      config["bundles"]=remaining.ToArray();
      return data;
    }
    internal static bool Disable(string profile,string backup,bool standard,bool press){
      if(!standard&&!press)return false;
      string manifest=Path.Combine(profile,Manifest);
      if(!File.Exists(manifest))return false;
      Safe(profile);
      var data=ProfileChange(manifest,name=>standard&&name==Standard||press&&name==Press,null);
      Directory.CreateDirectory(backup);
      string before=Path.Combine(backup,"package.before.json"),after=Path.Combine(backup,"package.after.json");
      using(var file=new FileStream(before,FileMode.CreateNew))using(var source=File.OpenRead(manifest))source.CopyTo(file);
      File.WriteAllText(after,Json.Serialize(data),Utf8);
      try{WriteManifest(manifest,after);}
      catch{File.Delete(before);throw;}
      return true;
    }
    internal static void RestoreDisabled(string profile,string backup){
      Safe(profile);
      string manifest=Path.Combine(profile,Manifest);
      if(!SameBytes(manifest,Path.Combine(backup,"package.after.json")))
        throw new IOException("Профиль Harness изменился после удаления. Резервная копия сохранена.");
      WriteManifest(manifest,Path.Combine(backup,"package.before.json"));
      File.Move(Path.Combine(backup,"package.before.json"),Path.Combine(backup,"restored.json"));
    }
    internal static bool Replace(string profile,string bundle,string backup){
      string manifest=Path.Combine(profile,Manifest);
      if(!File.Exists(manifest))return false;
      Safe(profile);
      string scope=Path.Combine(profile,@"node_modules\@local");
      Safe(scope);
      var data=ProfileChange(manifest,Known,bundle);
      string installed=Path.Combine(scope,"tflex-mcp");
      if(Directory.Exists(installed)&&!Standard.Equals(Read(Path.Combine(installed,Manifest))["name"]))
        throw new IOException("Обнаружен другой пакет в каталоге T-FLEX MCP.");
      Directory.CreateDirectory(backup);
      Directory.CreateDirectory(scope);
      string previous=Path.Combine(scope,"tflex-mcp.rollback-"+Guid.NewGuid().ToString("N"));
      string staged=Path.Combine(scope,"tflex-mcp.stage-"+Guid.NewGuid().ToString("N"));
      CopyBundle(bundle,staged);
      string before=Path.Combine(backup,"package.before.json"),after=Path.Combine(backup,"package.after.json");
      File.Copy(manifest,before);
      File.WriteAllText(after,Json.Serialize(data),Utf8);
      File.WriteAllText(Path.Combine(backup,"state.json"),Json.Serialize(new{profile,previous}),Utf8);
      if(Directory.Exists(installed))Directory.Move(installed,previous);
      try {
        Directory.Move(staged,installed);
        WriteManifest(manifest,after);
      } catch {
        if(Directory.Exists(installed))Directory.Move(installed,staged);
        if(Directory.Exists(previous))Directory.Move(previous,installed);
        throw;
      }
      return true;
    }
    static void WriteManifest(string manifest,string source){
      string stage=manifest+".tflex-"+Guid.NewGuid().ToString("N");
      File.Copy(source,stage);
      File.Replace(stage,manifest,null);
    }
    internal static bool CanRestore(string backup){
      if(!File.Exists(Path.Combine(backup,"state.json")))return false;
      var state=Read(Path.Combine(backup,"state.json"));
      string profile=(string)state["profile"];
      Safe(profile);
      string scope=Path.Combine(profile,@"node_modules\@local");
      Safe(scope);
      if(!SameBytes(Path.Combine(profile,Manifest),Path.Combine(backup,"package.after.json")))
        throw new IOException("Профиль Harness изменился после установки. Резервная копия сохранена.");
      return true;
    }
    internal static void Restore(string backup){
      if(!CanRestore(backup))return;
      var state=Read(Path.Combine(backup,"state.json"));
      string profile=(string)state["profile"],previous=(string)state["previous"];
      string scope=Path.Combine(profile,@"node_modules\@local");
      string installed=Path.Combine(scope,"tflex-mcp");
      if(Path.GetDirectoryName(previous)!=scope||!Path.GetFileName(previous).StartsWith("tflex-mcp.rollback-",StringComparison.Ordinal))
        throw new IOException("Некорректный путь восстановления Harness.");
      if(!Standard.Equals(Read(Path.Combine(installed,Manifest))["name"]))throw new IOException("Пакет Harness изменился.");
      string retired=Path.Combine(scope,"tflex-mcp.retired-"+Guid.NewGuid().ToString("N"));
      Directory.Move(installed,retired);
      try{
        if(Directory.Exists(previous))Directory.Move(previous,installed);
        WriteManifest(Path.Combine(profile,Manifest),Path.Combine(backup,"package.before.json"));
      }catch{
        if(Directory.Exists(installed))Directory.Move(installed,previous);
        Directory.Move(retired,installed);
        throw;
      }
    }
  }
}
