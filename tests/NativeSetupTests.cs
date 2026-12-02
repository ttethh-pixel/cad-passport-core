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
        NativeSetup.VerifyPackage(package);
        VerifyNodeRejection(package);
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
        string packagePointer = Path.Combine(root, @"Program\TflexAssistant.root");
        string previousPackage = Path.Combine(Path.GetDirectoryName(package), "previous-msi-package");
        File.WriteAllText(packagePointer, previousPackage);
        backup = NativeSetup.Install(root, package, snapshot, snapshot.Entries.Where(entry => entry.Id == Legacy));
        Require(File.ReadAllBytes(Path.Combine(backup, "Applications.ini")).SequenceEqual(snapshot.Original), "Update backup differs.");
        Require(NativeSetup.Hash(Path.Combine(backup, "0.bak")) == priorHash, "Previous bridge was not backed up.");
        Require(File.ReadAllText(Path.Combine(backup, "1.bak")) == previousPackage, "Previous package pointer was not backed up.");
        Require(File.ReadAllText(packagePointer) == package, "Update did not switch to the private Node package.");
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
        Console.WriteLine("PASS bundled Node verification, clean install, update, selected legacy, protected entries, unchanged Cyrillic, backups, stale snapshot");
    }

    private static void VerifyNodeRejection(string package)
    {
        string fixture = Path.Combine(Path.GetTempPath(), "tflex-native-node-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(Path.Combine(fixture, "runtime"));
        Directory.CreateDirectory(Path.Combine(fixture, @"bridge\Bin\Release"));
        try
        {
            string manifestPath = Path.Combine(fixture, "PACKAGE.json");
            string manifest = File.ReadAllText(Path.Combine(package, "PACKAGE.json"));
            File.WriteAllText(manifestPath, manifest);
            string bridge = @"bridge\Bin\Release\TflexAssistantBridge.dll";
            File.Copy(Path.Combine(package, bridge), Path.Combine(fixture, bridge));
            string node = Path.Combine(fixture, @"runtime\node.exe");
            File.WriteAllText(node, "invalid executable");
            RejectPackage(fixture, "Контрольная сумма не совпала: node.exe");

            string officialNode = Path.Combine(package, @"runtime\node.exe");
            File.WriteAllText(manifestPath, Regex.Replace(manifest, NativeSetup.Hash(officialNode), NativeSetup.Hash(node), RegexOptions.IgnoreCase));
            string license = @"runtime\LICENSE.txt";
            File.Copy(Path.Combine(package, license), Path.Combine(fixture, license));
            RejectPackage(fixture, "Node.js x64");
        }
        finally { Directory.Delete(fixture, true); }
    }

    private static void RejectPackage(string package, string message)
    {
        try { NativeSetup.VerifyPackage(package); }
        catch (IOException error)
        {
            Require(error.Message.Contains(message), "Unexpected verification error: " + error.Message);
            return;
        }
        throw new InvalidOperationException("Invalid bundled Node was accepted.");
    }

    private static CadApplications Read(string file) { return new CadApplications(File.ReadAllBytes(file)); }
}
