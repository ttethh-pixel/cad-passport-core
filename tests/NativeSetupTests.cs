using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

internal static class NativeSetupTests
{
    private static readonly Encoding IniEncoding = Encoding.Unicode;
    private const string Legacy = "76E1DCB8-4336-4B3A-B775-FD4E67F54A21";
    private const string OldCopy = "E6F09E9C-FBED-425D-9650-F72F1F706D6E";

    private static void Require(bool condition, string detail)
    {
        if (!condition) throw new InvalidOperationException(detail);
    }

    private static int Main(string[] args)
    {
        try { Run(args); return 0; }
        catch (Exception error) { Console.Error.WriteLine(error); return 1; }
    }

    private static void Run(string[] args)
    {
        if (args.Length != 2) throw new ArgumentException("Use an isolated T-FLEX copy and extracted setup payload.");
        string root = Path.GetFullPath(args[0]), package = Path.GetFullPath(args[1]);
        Require(root.IndexOf(@"\test-artifacts\", StringComparison.OrdinalIgnoreCase) >= 0, "Isolated CAD only.");
        Require(NativeSetup.ValidCad(root), "T-FLEX 17 x64 was not detected.");
        string nodeArgs = NativeSetup.NodeInstallArguments(package);
        Require(nodeArgs.Contains("/quiet /norestart ADDLOCAL=NodeRuntime NATIVETOOLSCHECKBOX=0"), "Node MSI would permit optional tool installation.");
        Require(nodeArgs.StartsWith("/i \"" + Path.Combine(package, @"runtime\node-x64.msi") + "\" ", StringComparison.Ordinal),
            "The Node MSI path is not passed as one quoted argument.");
        NativeSetup.VerifyPackage(package);
        NativeSetup.EnsureNode(package);
        string ini = NativeSetup.IniPath(root);
        string installed = File.ReadAllText(ini);
        var known = new[] { CadApplications.AssistantId, Legacy, OldCopy };
        var pattern = @"(?ims)^[ \t]*\[(?:" + String.Join("|", known.Select(Regex.Escape)) +
            @")\][^\r\n]*(?:\r?\n|\z).*?(?=^[ \t]*\[|\z)";
        string clean = Regex.Replace(installed, pattern, "").TrimEnd('\r', '\n') + "\r\n";
        File.WriteAllText(ini, clean, IniEncoding);
        var before = Read(ini);
        Require(before.Entries.Count > 0 && !before.Entries.Any(entry => entry.Current), "Fixture is not clean.");
        string backup = NativeSetup.Install(root, package, before, new CadApplications.Entry[0]);
        Require(File.ReadAllBytes(Path.Combine(backup, "Applications.ini")).SequenceEqual(before.Original), "Missing clean backup.");
        Require(Read(ini).Entries.Count(entry => entry.Current) == 1, "Clean installation did not register one assistant.");

        string updated = File.ReadAllText(ini);
        string legacySections = "[" + Legacy + "]\r\nType=1\r\nDll=OldBridge.dll\r\nName=Старый мост\r\nAutoStart=0\r\n" +
            "[" + OldCopy + "]\r\nType=1\r\nDll=TflexCodexBridge-2024.dll\r\nName=Проверочная копия\r\nAutoStart=0\r\n";
        File.WriteAllText(ini, updated + legacySections, IniEncoding);
        var snapshot = Read(ini);
        Require(snapshot.Entries.Count(entry => entry.CanRemove) == 2, "Legacy identification differs.");
        var system = snapshot.Entries.First(entry => !entry.Current && !entry.CanRemove);
        try
        {
            snapshot.WithInstallation(new[] { system });
            throw new Exception("Protected entry was allowed.");
        }
        catch (InvalidOperationException) { }
        string bridge = Path.Combine(root, @"Program\TflexAssistantBridge.dll");
        string priorHash = NativeSetup.Hash(bridge);
        backup = NativeSetup.Install(root, package, snapshot, snapshot.Entries.Where(entry => entry.Id == Legacy));
        Require(File.ReadAllBytes(Path.Combine(backup, "Applications.ini")).SequenceEqual(snapshot.Original), "Update backup differs.");
        Require(NativeSetup.Hash(Path.Combine(backup, "0.bak")) == priorHash, "Previous bridge was not backed up.");
        var result = Read(ini);
        Require(result.Entries.Count(entry => entry.Current) == 1, "Update duplicated assistant.");
        Require(result.Entries.Any(entry => entry.Id == OldCopy) && !result.Entries.Any(entry => entry.Id == Legacy),
            "Update did not honor the exact selected entries.");
        Require(result.Original.Take(2).SequenceEqual(new byte[] { 0xff, 0xfe }), "UTF-16LE BOM was lost.");
        Require(File.ReadAllText(ini).StartsWith(clean, StringComparison.Ordinal), "System sections were modified.");
        Require(result.Entries.Any(entry => entry.Name == "Проверочная копия"), "Cyrillic registration was lost.");
        try
        {
            NativeSetup.Install(root, package, snapshot, new CadApplications.Entry[0]);
            throw new Exception("Obsolete selection was accepted.");
        }
        catch (IOException error)
        {
            Require(error.Message.Contains("Список приложений изменился"), "No snapshot conflict diagnostic.");
        }
        Require(NativeSetup.Hash(bridge) == NativeSetup.Hash(Path.Combine(package, @"bridge\Bin\Release\TflexAssistantBridge.dll")),
            "Installed bridge hash differs.");
        Console.WriteLine("PASS clean install, update, selected legacy, protected entries, unchanged Cyrillic, backups, stale snapshot");
    }

    private static CadApplications Read(string file) { return new CadApplications(File.ReadAllBytes(file)); }
}
