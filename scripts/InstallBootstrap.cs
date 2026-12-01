using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Windows.Forms;

internal static class InstallBootstrap
{
    [STAThread]
    private static int Main(string[] args)
    {
        bool extractOnly = args.Length == 2 && args[0] == "--extract-to";
        try
        {
            if (args.Length != 0 && !extractOnly)
                throw new ArgumentException("Invalid setup arguments.");
            if (extractOnly)
            {
                string output = Path.GetFullPath(args[1]);
                CreatePayload(output);
                return 0;
            }
            if (!NativeSetup.IsElevated())
            {
                var elevated = new ProcessStartInfo(Assembly.GetExecutingAssembly().Location)
                    { UseShellExecute = true, Verb = "runas" };
                using (var child = Process.Start(elevated))
                {
                    if (child == null) throw new IOException("Не удалось запросить права установки.");
                    child.WaitForExit();
                    return child.ExitCode;
                }
            }
            Application.EnableVisualStyles();
            string root = NativeSetup.ChooseCad();
            if (root == null) return 0;
            NativeSetup.EnsureClosed(root);
            var applications = new CadApplications(File.ReadAllBytes(NativeSetup.IniPath(root)));
            var selected = applications.Confirm(root);
            if (selected == null) return 0;

            string destination =
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                    "TflexAssistant", "packages", NativeSetup.Hash(Assembly.GetExecutingAssembly().Location));
            if (!Directory.Exists(destination)) CreatePayload(destination);
            NativeSetup.VerifyPackage(destination);
            NativeSetup.EnsureNode(destination);
            string backup = NativeSetup.Install(root, destination, applications, selected);
            MessageBox.Show("ИИ-ассистент установлен. В T-FLEX откройте вкладку «ИИ-ассистент»." +
                Environment.NewLine + "Резервная копия: " + backup, "T-FLEX Assistant",
                MessageBoxButtons.OK, MessageBoxIcon.Information);
            return 0;
        }
        catch (Exception error)
        {
            if (!extractOnly)
                MessageBox.Show(error.Message, "T-FLEX Assistant", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    private static void CreatePayload(string destination)
    {
        if (Directory.Exists(destination) || File.Exists(destination))
            throw new IOException("Укажите новый каталог.");
        Directory.CreateDirectory(Path.GetDirectoryName(destination));
        string staging = destination + ".staging-" + Guid.NewGuid().ToString("N");
        Directory.CreateDirectory(staging);
        try
        {
            Extract(staging);
            Directory.Move(staging, destination);
        }
        catch
        {
            Directory.Delete(staging, true);
            throw;
        }
    }

    private static void Extract(string destination)
    {
        string prefix = destination.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        using (var payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("TflexSetup.zip"))
        {
            if (payload == null)
                throw new IOException("Setup payload is missing.");
            using (var archive = new ZipArchive(payload, ZipArchiveMode.Read))
            {
                foreach (var entry in archive.Entries)
                {
                    if (entry.FullName == "./")
                        continue;
                    string target = Path.GetFullPath(Path.Combine(prefix, entry.FullName));
                    if (!target.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                        throw new IOException("Setup contains a path outside its destination.");
                    string extension = Path.GetExtension(entry.Name);
                    if (String.Equals(extension, ".cmd", StringComparison.OrdinalIgnoreCase) ||
                        String.Equals(extension, ".bat", StringComparison.OrdinalIgnoreCase) ||
                        String.Equals(extension, ".ps1", StringComparison.OrdinalIgnoreCase) ||
                        String.Equals(extension, ".psm1", StringComparison.OrdinalIgnoreCase))
                        throw new IOException("Пакет содержит командный скрипт: " + entry.Name);
                    if (entry.Name.Length == 0)
                    {
                        Directory.CreateDirectory(target);
                        continue;
                    }
                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    using (var source = entry.Open())
                    using (var file = new FileStream(target, FileMode.CreateNew))
                        source.CopyTo(file);
                }
            }
        }
    }
}
