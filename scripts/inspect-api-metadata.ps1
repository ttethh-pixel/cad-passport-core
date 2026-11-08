param(
  [string]$ProgramDirectory = 'D:\Program Files\T-FLEX CAD\Program',
  [Parameter(Mandatory=$true)][string]$OutputPath
)
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSEdition -eq 'Core') { throw 'Use Windows PowerShell (powershell.exe): ReflectionOnlyLoadFrom requires .NET Framework.' }
# Reflection-only loading reads CLI metadata. No CAD API, constructor, static initializer,
# application session, native entry point or InitSession is invoked.
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Reflection;
using System.Collections.Generic;
using System.Linq;
public static class TFlexPassiveMetadata {
  public static object Inspect(string directory) {
    var assemblies = new List<object>();
    ResolveEventHandler resolver = (sender, args) => {
      var simple = new AssemblyName(args.Name).Name;
      var local = Path.Combine(directory, simple + ".dll");
      return File.Exists(local) ? Assembly.ReflectionOnlyLoadFrom(local) : Assembly.ReflectionOnlyLoad(args.Name);
    };
    AppDomain.CurrentDomain.ReflectionOnlyAssemblyResolve += resolver;
    try {
      foreach (var file in Directory.GetFiles(directory,"TFlex*API*.dll").OrderBy(x=>x)) {
        var types = new List<object>(); var diagnostics = new List<string>();
        var complete = true; string name = Path.GetFileNameWithoutExtension(file); string version = null;
        try {
          var assembly = Assembly.ReflectionOnlyLoadFrom(file);
          name = assembly.GetName().Name; version = assembly.GetName().Version.ToString();
          Type[] loaded;
          try { loaded = assembly.GetTypes(); }
          catch (ReflectionTypeLoadException e) { complete=false;loaded=e.Types.Where(t=>t!=null).ToArray();diagnostics.Add(e.ToString());foreach(var ex in e.LoaderExceptions)diagnostics.Add(ex.ToString()); }
          foreach(var t in loaded.Where(t=>t.IsVisible)) {
            string baseType=null; string[] interfaces=new string[0];var ctors=new List<string>();var members=new List<object>();
            bool typeComplete=true;
            try { baseType=t.BaseType==null?null:t.BaseType.FullName;interfaces=t.GetInterfaces().Select(i=>i.FullName).ToArray();
              var flags=BindingFlags.Public|BindingFlags.Instance|BindingFlags.Static|BindingFlags.DeclaredOnly;
              foreach(var c in t.GetConstructors(flags))ctors.Add(c.ToString());
              foreach(var m in t.GetMembers(flags))members.Add(new { name=m.Name,kind=m.MemberType.ToString(),signature=m.ToString() });
            } catch(Exception e) {typeComplete=false;complete=false;diagnostics.Add(t.FullName+": "+e.ToString());}
            types.Add(new { name=t.FullName,base_type=baseType,interfaces=interfaces,constructors=ctors,members=members,is_abstract=t.IsAbstract,is_interface=t.IsInterface,is_enum=t.IsEnum,complete=typeComplete });
          }
        }catch(Exception e){complete=false;diagnostics.Add(e.ToString());}
        assemblies.Add(new { name=name,version=version,path=file,complete=complete,types=types,diagnostics=diagnostics });
      }
    } finally { AppDomain.CurrentDomain.ReflectionOnlyAssemblyResolve -= resolver; }
    return new { schema_version=1,mode="reflection_only_no_execution",assemblies=assemblies };
  }
}
'@
$result = [TFlexPassiveMetadata]::Inspect((Resolve-Path -LiteralPath $ProgramDirectory).Path)
$json = $result | ConvertTo-Json -Depth 15 -Compress
[IO.File]::WriteAllText($OutputPath, $json, (New-Object Text.UTF8Encoding($false)))
Write-Output ('Metadata report written: ' + $OutputPath)
