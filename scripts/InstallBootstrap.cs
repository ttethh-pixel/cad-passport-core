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
            string destination = extractOnly ? Path.GetFullPath(args[1]) :
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "TflexAssistant", "packages", Guid.NewGuid().ToString("N"));
            if (Directory.Exists(destination) || File.Exists(destination))
                throw new IOException("Setup requires a new destination directory.");
            Directory.CreateDirectory(destination);
            Extract(destination);
            if (extractOnly)
                return 0;

            string powershell = Path.Combine(Environment.SystemDirectory, "WindowsPowerShell", "v1.0", "powershell.exe");
            var start = new ProcessStartInfo(powershell,
                "-NoProfile -ExecutionPolicy Bypass -File \"" +
                Path.Combine(destination, "Install-Package.ps1") + "\"")
            {
                UseShellExecute = false,
                WorkingDirectory = destination
            };
            using (var process = Process.Start(start))
            {
                if (process == null)
                    throw new InvalidOperationException("Could not start setup.");
                process.WaitForExit();
                if (process.ExitCode != 0)
                    throw new InvalidOperationException("Setup failed. The extracted package is in " + destination);
            }

            MessageBox.Show("Setup is complete. Open T-FLEX CAD and select the AI Assistant chat.",
                            "T-FLEX Chat", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return 0;
        }
        catch (Exception error)
        {
            if (!extractOnly)
                MessageBox.Show(error.Message, "T-FLEX Chat", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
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
