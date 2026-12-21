using System;
using System.Diagnostics;
using System.Collections.Generic;
using System.Security.Principal;
using System.Web.Script.Serialization;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Windows.Forms;

internal static class Setup
{
    private static string Quote(string value)
    {
        var result = new StringBuilder("\"");
        int slashes = 0;
        foreach (char character in value)
        {
            if (character == '\\') { slashes++; continue; }
            if (character == '"') result.Append('\\', slashes * 2 + 1);
            else result.Append('\\', slashes);
            result.Append(character);
            slashes = 0;
        }
        result.Append('\\', slashes * 2).Append('"');
        return result.ToString();
    }

    private static int Run(string[] args, bool interactive)
    {
        string temp = Path.GetFullPath(Path.Combine(Path.GetTempPath(), "CadPassportCoreSetup-" + Guid.NewGuid().ToString("N")));
        Directory.CreateDirectory(temp);
        try
        {
            using (Stream input = Assembly.GetExecutingAssembly().GetManifestResourceStream("CadPassportCore.zip"))
            using (var archive = new ZipArchive(input, ZipArchiveMode.Read))
            {
                foreach (var entry in archive.Entries)
                {
                    string target = Path.GetFullPath(Path.Combine(temp, entry.FullName.Replace('/', Path.DirectorySeparatorChar)));
                    if (!target.StartsWith(temp + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException("Повреждённый архив установщика.");
                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    entry.ExtractToFile(target);
                }
            }
            var command = new StringBuilder(Quote(Path.Combine(temp, "manager.mjs")));
            foreach (string arg in args) command.Append(' ').Append(Quote(arg));
            var info = new ProcessStartInfo(Path.Combine(temp, "payload", "runtime", "node.exe"), command.ToString());
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            info.RedirectStandardOutput = true;
            info.RedirectStandardError = true;
            info.StandardOutputEncoding = Encoding.UTF8;
            info.StandardErrorEncoding = Encoding.UTF8;
            using (var process = Process.Start(info))
            {
                var stdout = process.StandardOutput.ReadToEndAsync();
                var stderr = process.StandardError.ReadToEndAsync();
                process.WaitForExit();
                string message = stdout.Result + stderr.Result;
                if (interactive && process.ExitCode == 0 && args[0] == "register-card")
                    message = "Карточка CAD Passport Core добавлена в профиль:\n" + args[2] + "\n\nОткройте DeepSeek Harness.";
                if (interactive) MessageBox.Show(message, "CAD Passport Core", MessageBoxButtons.OK,
                    process.ExitCode == 0 ? MessageBoxIcon.Information : MessageBoxIcon.Error);
                else { Console.OutputEncoding = Encoding.UTF8; Console.WriteLine(message); }
                return process.ExitCode;
            }
        }
        finally
        {
            // Only the private, randomly named extraction directory is removed.
            string parent = Path.GetFullPath(Path.GetTempPath()).TrimEnd(Path.DirectorySeparatorChar);
            if (String.Equals(Path.GetDirectoryName(temp), parent, StringComparison.OrdinalIgnoreCase) &&
                Path.GetFileName(temp).StartsWith("CadPassportCoreSetup-", StringComparison.Ordinal))
                Directory.Delete(temp, true);
        }
    }

    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    private static readonly string Home = Environment.GetEnvironmentVariable("USERPROFILE");
    private static readonly string Local = Environment.GetEnvironmentVariable("LOCALAPPDATA");

    private static bool Plain(string file)
    {
        for (string item = Path.GetFullPath(file); item != null; item = Path.GetDirectoryName(item))
            if ((File.GetAttributes(item) & FileAttributes.ReparsePoint) != 0) return false;
        return true;
    }

    private static Dictionary<string, object> Metadata(string file)
    {
        if (!Plain(file)) throw new InvalidDataException();
        return Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(file));
    }

    private static bool Profile(string folder, bool desktop)
    {
        try
        {
            string file = Path.Combine(folder, "package.json");
            var data = Metadata(file);
            var user = WindowsIdentity.GetCurrent().User;
            if (!Directory.GetAccessControl(folder).GetOwner(typeof(SecurityIdentifier)).Equals(user) ||
                !File.GetAccessControl(file).GetOwner(typeof(SecurityIdentifier)).Equals(user)) return false;
            var dsh = (Dictionary<string, object>)data["dsh"];
            var profile = (Dictionary<string, object>)dsh["profile"];
            var bundles = profile["bundles"] as System.Collections.ArrayList;
            if (!Object.Equals(data["private"], true) || bundles == null) return false;
            foreach (object bundle in bundles) if (!(bundle is string)) return false;
            if (desktop && (String.Equals(Path.GetFileName(folder), "headless", StringComparison.OrdinalIgnoreCase)
                || bundles.Contains("@deepseek-ai/dsh-headless"))) return false;
            string modules = Path.Combine(folder, "node_modules");
            return !Directory.Exists(modules) || Plain(modules);
        }
        catch (Exception) { return false; }
    }

    private static string Pnpm()
    {
        try
        {
            string dir = Path.Combine(Local, "Programs", "DeepSeek Harness", "resources", "runtime",
                "primary-runtime", "dependencies", "pnpm");
            string file = Path.Combine(dir, "bin", "pnpm.cjs");
            if (File.Exists(file) && Plain(file) && Object.Equals(Metadata(Path.Combine(dir, "package.json"))["name"], "pnpm"))
                return file;
        }
        catch (Exception) { }
        return null;
    }

    private static string Discover(out string mode)
    {
        mode = "manual";
        if (String.IsNullOrEmpty(Home) || !Path.IsPathRooted(Home)) return null;
        string parent = Path.Combine(Home, ".dsh", "profiles");
        string standard = Path.Combine(parent, "desktop");
        try
        {
            if (!Directory.Exists(parent) || !Plain(parent)) return null;
            int count = 0;
            foreach (string dir in Directory.GetDirectories(parent))
                if (Profile(dir, true)) count++;
            if (count > 1) { mode = "multiple"; return null; }
            if (count == 1 && Profile(standard, true)) { mode = "standard"; return standard; }
        }
        catch (Exception) { }
        return null;
    }

    private static bool Running()
    {
        int session = Process.GetCurrentProcess().SessionId;
        foreach (var process in Process.GetProcessesByName("DeepSeek Harness"))
            using (process) if (process.SessionId == session) return true;
        return false;
    }

    private static int Card(string[] args)
    {
        bool gui = args == null;
        const string title = "CAD Passport Core — карточка DeepSeek Harness";
        string mode;
        string profile = Discover(out mode);
        string pnpm = Pnpm();
        if (!gui && args[0] == "card-plan")
        {
            Console.OutputEncoding = Encoding.UTF8;
            Console.WriteLine(Json.Serialize(new {mode, profile, pnpm, running = Running()}));
            return 0;
        }
        if (gui)
        {
            if (Running())
            {
                MessageBox.Show("Ядро активировано. Для добавления карточки закройте DeepSeek Harness и повторите запуск установщика.", title);
                return 0;
            }
            if (profile == null && pnpm == null && mode == "manual" &&
                MessageBox.Show("Стандартный профиль и pnpm DeepSeek Harness не найдены. Ядро активировано. Выбрать профиль вручную?",
                    title, MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return 0;
            if (profile != null)
            {
                var use = MessageBox.Show("Найден основной профиль DeepSeek Harness:\n" + profile +
                    "\n\nДобавить карточку в этот профиль?\nДа — добавить. Нет — выбрать другой. Отмена — пропустить.",
                    title, MessageBoxButtons.YesNoCancel, MessageBoxIcon.Question);
                if (use == DialogResult.Cancel) return 0;
                if (use == DialogResult.No) profile = null;
            }
            if (profile == null)
            {
                using (var picker = new FolderBrowserDialog())
                {
                    picker.Description = (mode == "multiple" ? "Найдено несколько профилей. " : "") +
                        "Выберите один профиль DeepSeek Harness или нажмите «Отмена». Ядро уже активировано.";
                    picker.ShowNewFolderButton = false;
                    if (picker.ShowDialog() != DialogResult.OK) return 0;
                    profile = picker.SelectedPath;
                }
            }
            if (pnpm == null)
            {
                using (var picker = new OpenFileDialog())
                {
                    picker.Filter = "DeepSeek Harness|pnpm.cjs";
                    picker.Title = "Выберите штатный pnpm.cjs DeepSeek Harness или пропустите регистрацию";
                    if (picker.ShowDialog() != DialogResult.OK) return 0;
                    pnpm = picker.FileName;
                }
            }
        }
        else
        {
            if (args.Length == 2 && args[1] == "--cancel") return 0;
            if (args.Length != 3 || args[1] != "--confirm") return 2;
            if (args[2] != "standard") profile = args[2];
        }
        if (Running() || profile == null || pnpm == null || !Profile(profile, false))
        {
            if (gui) MessageBox.Show("Карточка не добавлена. Проверьте профиль текущего пользователя и закройте DSH. Ядро активировано.", title);
            return gui ? 0 : 2;
        }
        return Run(new[] {"register-card", "--profile", profile, "--pnpm", pnpm}, gui);
    }

    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            if (args.Length != 0 && (args[0] == "card-plan" || args[0] == "card-choice")) return Card(args);
            if (args.Length != 0 && args[0] == "register-card")
            {
                int index = Array.IndexOf(args, "--profile", 1);
                if (Running() || index < 0 || index + 1 >= args.Length || !Profile(args[index + 1], false))
                {
                    Console.OutputEncoding = Encoding.UTF8;
                    Console.WriteLine(Json.Serialize(new {ok=false, code="CORE_PROFILE_INVALID", message="Close DSH and specify a valid current-user profile."}));
                    return 2;
                }
            }
            if (args.Length != 0) return Run(args, false);
            var choice = MessageBox.Show("Установить и активировать комплект CAD Passport Core?\n\nДа — установка версии из EXE.\nНет — откат на предыдущую версию.\nОтмена — выход.",
                "CAD Passport Core", MessageBoxButtons.YesNoCancel, MessageBoxIcon.Question);
            if (choice == DialogResult.Cancel) return 0;
            int result = Run(new[] {choice == DialogResult.Yes ? "install" : "rollback"}, true);
            if (result != 0 || choice != DialogResult.Yes) return result;
            if (MessageBox.Show("Ядро активировано. Добавить информационную карточку в DeepSeek Harness? Перед продолжением закройте DSH.",
                "CAD Passport Core", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return 0;
            return Card(null);
        }
        catch (Exception error)
        {
            if (args.Length == 0) MessageBox.Show(error.Message, "CAD Passport Core", MessageBoxButtons.OK, MessageBoxIcon.Error);
            else Console.Error.WriteLine(error.Message);
            return 2;
        }
    }
}
