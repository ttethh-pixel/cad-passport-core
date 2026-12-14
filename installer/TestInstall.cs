// Integration harness compiled separately. Only accepts a disposable CAD stub.
using System;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
class TestInstall {
 static string Digest(string p){
  using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(File.ReadAllBytes(p)));
 }
 static void Main(string[] args) {
  var setup=Assembly.LoadFrom(Path.GetFullPath(args[0]));
  string cad=Path.GetFullPath(args[1]),target=Path.GetFullPath(args[2]);
  if(!File.Exists(Path.Combine(cad,"fixture-only.txt"))||Directory.Exists(target))throw new Exception("Test directory required");
  var before=Directory.GetFiles(cad,"*",SearchOption.AllDirectories).ToDictionary(f=>f,Digest);
  var install=setup.GetType("TflexSetup.Setup").GetMethod("Install",BindingFlags.Static|BindingFlags.NonPublic);
  bool preview=args.Length>4&&args[4]=="preview";
  install.Invoke(null,new object[]{cad,args[3],target,preview});
  if(File.Exists(Path.Combine(target,@"mcp\passport-preview-143.enabled"))!=preview)throw new Exception("Preview flag");
  if(Digest(Path.Combine(cad,@"Program\TflexAssistantBridge.dll"))!=Digest(Path.Combine(target,@"bridge\TflexAssistantBridge.dll")))throw new Exception("Wrong DLL");
  string config=File.ReadAllText(Path.Combine(target,@"dsh-plugin-bundle\cordis.patch.yml"));
  if(config.Contains("__RUN_CONFIGURE")||!config.Contains(target)||!config.Contains("node.exe"))throw new Exception("Config");
  setup.GetType("TflexSetup.Bridge").GetMethod("Rollback").Invoke(null,new object[]{cad,Path.Combine(target,"backup")});
  if(Directory.GetFiles(cad,"*",SearchOption.AllDirectories).Length!=before.Count||before.Any(p=>Digest(p.Key)!=p.Value))throw new Exception("Rollback");
  Console.WriteLine("Extract, configure, install and rollback OK");
 }
}
