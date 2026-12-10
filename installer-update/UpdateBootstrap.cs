using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal static class UpdateBootstrap
{
    private static readonly Regex HashText = new Regex("^[0-9a-f]{64}$", RegexOptions.CultureInvariant);

    public sealed class Inventory
    {
        public string[] bases;
        public FileEntry[] files;
    }

    public sealed class FileEntry
    {
        public string path, sha256;
        public bool included;
    }

    [STAThread]
    private static int Main(string[] args)
    {
        bool stageOnly = args.Length == 3 && args[0] == "--stage-from";
        try
        {
            if (stageOnly)
            {
                Stage(Path.GetFullPath(args[1]), Path.GetFullPath(args[2]));
                return 0;
            }
            if (args.Length != 0) throw new ArgumentException("Неизвестные параметры обновления.");
            string exe = Assembly.GetExecutingAssembly().Location;
            if (!NativeSetup.IsElevated())
            {
                using (var child = Process.Start(new ProcessStartInfo(exe) { UseShellExecute = true, Verb = "runas" }))
                {
                    if (child == null) throw new IOException("Не удалось запросить права обновления.");
                    child.WaitForExit();
                    return child.ExitCode;
                }
            }
            Application.EnableVisualStyles();
            string cad = NativeSetup.ChooseCad();
            if (cad == null) return 0;
            NativeSetup.EnsureClosed(cad);
            string packages = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                "TflexAssistant", "packages");
            string pointer = CheckedPath(cad, "Program/TflexAssistant.root");
            string previous = Path.GetFullPath(File.ReadAllText(pointer).Trim());
            if (!String.Equals(Path.GetDirectoryName(previous), packages, StringComparison.OrdinalIgnoreCase)
                || !HashText.IsMatch(Path.GetFileName(previous)))
                throw new IOException("Предыдущий пакет не найден в Program Files. Используйте полный установщик.");

            string destination = Path.Combine(packages, NativeSetup.Hash(exe));
            if (!Directory.Exists(destination)) Stage(previous, destination);
            else VerifyExisting(destination);
            if (!String.Equals(File.ReadAllText(pointer).Trim(), previous, StringComparison.OrdinalIgnoreCase))
                throw new IOException("Установка изменилась в процессе подготовки. Запустите обновление ещё раз.");
            var applications = new CadApplications(File.ReadAllBytes(NativeSetup.IniPath(cad)));
            string backup = NativeSetup.Install(cad, destination, applications, new CadApplications.Entry[0]);
            MessageBox.Show("ИИ-ассистент обновлён." + Environment.NewLine + "Резервная копия: " + backup,
                "T-FLEX Assistant", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return 0;
        }
        catch (Exception error)
        {
            if (stageOnly) Console.Error.WriteLine(error.Message);
            else MessageBox.Show(error.Message, "T-FLEX Assistant", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    private static ZipArchive OpenPayload()
    {
        return new ZipArchive(Assembly.GetExecutingAssembly().GetManifestResourceStream("TflexUpdate.zip"),
            ZipArchiveMode.Read);
    }

    private static Inventory ReadInventory(ZipArchive zip)
    {
        using (var reader = new StreamReader(zip.GetEntry("inventory.json").Open()))
            return new JavaScriptSerializer { MaxJsonLength = 8 * 1024 * 1024 }
                .Deserialize<Inventory>(reader.ReadToEnd());
    }

    private static string CheckedPath(string root, string relative)
    {
        if (String.IsNullOrEmpty(relative) || relative.Split('/').Any(part => part.Length == 0 ||
            part == "." || part == ".." || part.EndsWith(".") || part.EndsWith(" ") ||
            part.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0))
            throw new IOException("Недопустимый путь внутри пакета.");
        string path = Path.Combine(root, relative.Replace('/', Path.DirectorySeparatorChar));
        for (string item = path; item != null; item = Path.GetDirectoryName(item))
        {
            if ((File.Exists(item) || Directory.Exists(item)) &&
                (File.GetAttributes(item) & FileAttributes.ReparsePoint) != 0)
                throw new IOException("Обновление ожидает обычный файл: " + relative);
        }
        return path;
    }

    private static void Verify(string path, FileEntry entry)
    {
        if (entry.sha256 == null || !HashText.IsMatch(entry.sha256) ||
            !File.Exists(path) || NativeSetup.Hash(path) != entry.sha256)
            throw new IOException("Не совпадает файл пакета: " + entry.path + ". Используйте полный установщик.");
    }

    private static void VerifyExisting(string package)
    {
        using (var zip = OpenPayload())
            foreach (var entry in ReadInventory(zip).files) Verify(CheckedPath(package, entry.path), entry);
        NativeSetup.VerifyPackage(package);
    }

    private static void Stage(string previous, string destination)
    {
        string parent = Path.GetDirectoryName(destination);
        CheckedPath(parent, Path.GetFileName(destination));
        if (Directory.Exists(destination) || File.Exists(destination))
            throw new IOException("Выберите новый каталог пакета.");
        var installed = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(
            File.ReadAllText(CheckedPath(previous, "PACKAGE.json")));
        NativeSetup.VerifyPackage(previous);
        string staging = destination + ".staging-" + Guid.NewGuid().ToString("N");
        Directory.CreateDirectory(staging);
        try
        {
            using (var zip = OpenPayload())
            {
                var inventory = ReadInventory(zip);
                if (!inventory.bases.Contains(installed["app_version"] as string))
                    throw new IOException("Версия не поддерживает это обновление. Используйте полный установщик.");
                foreach (var entry in inventory.files)
                {
                    string target = CheckedPath(staging, entry.path);
                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    if (entry.included)
                    {
                        using (var stream = zip.GetEntry("files/" + entry.path).Open())
                        using (var file = new FileStream(target, FileMode.CreateNew))
                            stream.CopyTo(file);
                    }
                    else
                        File.Copy(CheckedPath(previous, entry.path), target);
                    Verify(target, entry);
                }
            }
            NativeSetup.VerifyPackage(staging);
            Directory.Move(staging, destination);
        }
        finally
        {
            if (Directory.Exists(staging)) Directory.Delete(staging, true);
        }
    }
}
