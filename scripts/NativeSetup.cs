using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class NativeSetup
{
    private const string Bridge = "TflexAssistantBridge.dll";
    private static readonly string[] PluginFiles = {
        @"Program\TflexAssistantBridge.dll", @"Program\TflexAssistant.root",
        @"API\TflexAssistantBridge\TflexAssistantBridge.dll", @"API\TflexAssistantBridge\TflexAssistantBridge.tfa",
        @"API\TflexAssistantBridge\TflexAssistant.root"
    };

    internal static bool IsElevated()
    {
        using (var identity = WindowsIdentity.GetCurrent())
            return new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator);
    }

    internal static string ChooseCad()
    {
        var candidates = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var hive in new[] { Registry.LocalMachine, Registry.CurrentUser })
        foreach (var path in new[] { @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
                                      @"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall" })
        using (var list = hive.OpenSubKey(path))
        {
            if (list == null) continue;
            foreach (string subkey in list.GetSubKeyNames())
            using (var app = list.OpenSubKey(subkey))
            {
                if (app == null || !(Convert.ToString(app.GetValue("DisplayName")) ?? "").Contains("T-FLEX")) continue;
                AddCad(candidates, app.GetValue("InstallLocation") as string);
            }
        }
        foreach (var drive in DriveInfo.GetDrives().Where(d => d.DriveType == DriveType.Fixed))
        {
            string programFiles = Path.Combine(drive.RootDirectory.FullName, "Program Files");
            if (!Directory.Exists(programFiles)) continue;
            try { foreach (string path in Directory.GetDirectories(programFiles, "*FLEX*")) AddCad(candidates, path); }
            catch (UnauthorizedAccessException) { }
            catch (IOException) { }
        }
        if (candidates.Count == 1) return candidates.Single();
        using (var picker = new FolderBrowserDialog { Description = "Выберите папку установки T-FLEX CAD 17 x64",
            ShowNewFolderButton = false, SelectedPath = candidates.OrderBy(path => path).FirstOrDefault() ?? "" })
        {
            while (picker.ShowDialog() == DialogResult.OK)
            {
                string root = CadRoot(picker.SelectedPath);
                if (ValidCad(root)) return root;
                MessageBox.Show("В этой папке не найдена установка T-FLEX CAD 17 x64.", "Установка T-FLEX Assistant");
            }
        }
        return null;
    }

    internal static string IniPath(string root) { return Path.Combine(root, @"Program\Applications.ini"); }

    internal static string Hash(string file)
    {
        using (var sha = SHA256.Create())
        using (var stream = File.OpenRead(file))
            return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
    }

    private static string CadRoot(string raw)
    {
        string path = Path.GetFullPath(Environment.ExpandEnvironmentVariables(raw.Trim().Trim('"'))).TrimEnd('\\');
        return String.Equals(Path.GetFileName(path), "Program", StringComparison.OrdinalIgnoreCase)
            ? Path.GetDirectoryName(path) : path;
    }

    private static void AddCad(HashSet<string> candidates, string raw)
    {
        if (String.IsNullOrWhiteSpace(raw)) return;
        try { string root = CadRoot(raw); if (ValidCad(root)) candidates.Add(root); }
        catch (ArgumentException) { }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    private static bool X64(string file)
    {
        try
        {
            using (var reader = new BinaryReader(File.OpenRead(file)))
            {
                if (reader.ReadUInt16() != 0x5a4d) return false;
                reader.BaseStream.Position = 0x3c;
                reader.BaseStream.Position = reader.ReadUInt32();
                return reader.ReadUInt32() == 0x4550 && reader.ReadUInt16() == 0x8664;
            }
        }
        catch (IOException) { return false; }
    }

    internal static bool ValidCad(string root)
    {
        string exe = Path.Combine(root, @"Program\TFlexCad.exe");
        return File.Exists(exe) && File.Exists(IniPath(root)) && X64(exe) &&
            FileVersionInfo.GetVersionInfo(exe).FileMajorPart == 17;
    }

    internal static void EnsureClosed(string root)
    {
        string prefix = Path.GetFullPath(root).TrimEnd('\\') + "\\";
        foreach (var process in Process.GetProcessesByName("TFlexCad"))
        using (process)
        {
            try
            {
                if (process.HasExited) continue;
                if (process.MainModule.FileName.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) ||
                    process.Modules.Cast<ProcessModule>().Any(m => String.Equals(m.ModuleName, Bridge, StringComparison.OrdinalIgnoreCase)
                        && m.FileName.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)))
                    throw new IOException("Сохраните документы и закройте выбранный T-FLEX перед установкой.");
            }
            catch (System.ComponentModel.Win32Exception error)
            {
                if (!process.HasExited) throw new IOException("Не удалось проверить запущенный T-FLEX. Закройте его перед установкой.", error);
            }
            catch (InvalidOperationException) { if (!process.HasExited) throw; }
        }
    }

    internal static void VerifyPackage(string package)
    {
        var manifest = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(
            File.ReadAllText(Path.Combine(package, "PACKAGE.json")));
        VerifyHash(Path.Combine(package, @"bridge\Bin\Release\" + Bridge), manifest["bridge_sha256"] as string);
        VerifyHash(Path.Combine(package, @"runtime\node-x64.msi"), manifest["node_sha256"] as string);
        VerifyHash(Path.Combine(package, @"mcp\TflexDrawingOcr.exe"), manifest["ocr_sha256"] as string);
        foreach (string file in new[] { @"bridge\TflexCodexBridge.tfa", @"python\pythonw.exe",
                                       @"src\app.py", @"mcp\engineer-server.mjs" })
            if (!File.Exists(Path.Combine(package, file))) throw new IOException("В комплекте отсутствует " + file);
    }

    private static void VerifyHash(string file, string expected)
    {
        if (expected == null || expected.Length != 64 || !String.Equals(Hash(file), expected, StringComparison.OrdinalIgnoreCase))
            throw new IOException("Контрольная сумма не совпала: " + Path.GetFileName(file));
    }

    private static bool FindNode()
    {
        using (var key = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Node.js"))
        {
            foreach (var directory in new[] { key == null ? null : key.GetValue("InstallPath") as string,
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs") })
            {
                if (String.IsNullOrEmpty(directory)) continue;
                string exe = Path.Combine(directory, "node.exe");
                if (File.Exists(exe) && X64(exe) && FileVersionInfo.GetVersionInfo(exe).FileMajorPart >= 24) return true;
            }
        }
        return false;
    }

    internal static string NodeInstallArguments(string package)
    {
        // The signed Node MSI exposes NodeRuntime and launches InstallToolsBat
        // only through the optional NativeTools UI action.
        return "/i \"" + Path.Combine(package, @"runtime\node-x64.msi") +
            "\" /quiet /norestart ADDLOCAL=NodeRuntime NATIVETOOLSCHECKBOX=0";
    }

    internal static void EnsureNode(string package)
    {
        if (FindNode()) return;
        // The signed MSI is verified at package build; VerifyPackage checks its embedded manifest hash before use.
        var info = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "msiexec.exe"),
            NodeInstallArguments(package))
            { UseShellExecute = false, CreateNoWindow = true };
        using (var process = Process.Start(info))
        {
            if (process == null) throw new IOException("Не удалось запустить установку Node.js.");
            process.WaitForExit();
            if (process.ExitCode != 0 && process.ExitCode != 3010)
                throw new IOException("Windows Installer не установил Node.js. Код " + process.ExitCode);
        }
        if (!FindNode()) throw new IOException("После установки Node.js 24 x64 не найден.");
    }

    private static void OrdinaryDirectories(string path)
    {
        for (var dir = new DirectoryInfo(path); dir != null; dir = dir.Parent)
            if (dir.Exists && (dir.Attributes & FileAttributes.ReparsePoint) != 0)
                throw new IOException("Установщик ожидает обычную локальную папку: " + dir.FullName);
    }

    internal static string Install(string root, string package, CadApplications snapshot,
                                   IEnumerable<CadApplications.Entry> removals)
    {
        byte[] nextIni = snapshot.WithInstallation(removals);
        if (!ValidCad(root)) throw new IOException("Нужен T-FLEX CAD 17 x64.");
        string ini = IniPath(root);
        string[] targets = PluginFiles.Select(file => Path.Combine(root, file)).ToArray();
        using (var mutex = new Mutex(false, @"Global\TFlexAssistantSetup"))
        {
            bool held = false;
            try
            {
                try { held = mutex.WaitOne(0); } catch (AbandonedMutexException) { held = true; }
                if (!held) throw new IOException("Уже выполняется установка T-FLEX Assistant.");
                EnsureClosed(root);
                foreach (var file in targets.Concat(new[] { ini }))
                {
                    OrdinaryDirectories(Path.GetDirectoryName(file));
                    if (File.Exists(file) && (File.GetAttributes(file) & FileAttributes.ReparsePoint) != 0)
                        throw new IOException("Установщик ожидает обычный файл: " + file);
                }
                CheckSnapshot(ini, snapshot);
                string backup = Path.Combine(package, "backups", "install-" +
                    DateTime.UtcNow.ToString("yyyyMMdd-HHmmss") + "-" + Guid.NewGuid().ToString("N").Substring(0, 8));
                Directory.CreateDirectory(backup);
                File.WriteAllBytes(Path.Combine(backup, "Applications.ini"), snapshot.Original);
                for (int i = 0; i < targets.Length; i++)
                    if (File.Exists(targets[i])) File.Copy(targets[i], Path.Combine(backup, i + ".bak"));
                File.WriteAllLines(Path.Combine(backup, "files.txt"), PluginFiles, Encoding.UTF8);
                byte[] dll = File.ReadAllBytes(Path.Combine(package, @"bridge\Bin\Release\" + Bridge));
                byte[] tfa = File.ReadAllBytes(Path.Combine(package, @"bridge\TflexCodexBridge.tfa"));
                byte[] pointer = new UTF8Encoding(false).GetBytes(package);
                byte[][] files = { dll, pointer, dll, tfa, pointer };
                int completed = 0;
                try
                {
                    for (; completed < targets.Length; completed++) WriteAtomic(targets[completed], files[completed]);
                    CheckSnapshot(ini, snapshot);
                    WriteAtomic(ini, nextIni);
                }
                catch (Exception installError)
                {
                    var failures = new List<Exception> { installError };
                    for (int i = completed - 1; i >= 0; i--)
                    {
                        try
                        {
                            string saved = Path.Combine(backup, i + ".bak");
                            if (File.Exists(saved)) WriteAtomic(targets[i], File.ReadAllBytes(saved));
                            else File.Delete(targets[i]);
                        }
                        catch (Exception error) { failures.Add(error); }
                    }
                    throw new IOException("Установка прервана. Резервная копия: " + backup,
                        new AggregateException(failures));
                }
                return backup;
            }
            finally { if (held) mutex.ReleaseMutex(); }
        }
    }

    private static void CheckSnapshot(string ini, CadApplications snapshot)
    {
        if (!File.ReadAllBytes(ini).SequenceEqual(snapshot.Original))
            throw new IOException("Список приложений изменился. Запустите установщик ещё раз.");
    }

    private static void WriteAtomic(string path, byte[] bytes)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        string temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            File.WriteAllBytes(temp, bytes);
            if (File.Exists(path)) File.Replace(temp, path, null);
            else File.Move(temp, path);
        }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }
}
