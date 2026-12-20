using System;
using System.Diagnostics;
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

    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            if (args.Length != 0) return Run(args, false);
            var choice = MessageBox.Show("Установить и активировать комплект CAD Passport Core?\n\nДа — установка версии из EXE.\nНет — откат на предыдущую версию.\nОтмена — выход.",
                "CAD Passport Core", MessageBoxButtons.YesNoCancel, MessageBoxIcon.Question);
            if (choice == DialogResult.Cancel) return 0;
            int result = Run(new[] {choice == DialogResult.Yes ? "install" : "rollback"}, true);
            if (result != 0 || choice != DialogResult.Yes) return result;
            if (MessageBox.Show("Добавить информационную карточку в выбранный профиль DeepSeek Harness? Закройте DSH перед регистрацией.",
                "CAD Passport Core", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return 0;
            using (var profile = new FolderBrowserDialog())
            {
                profile.Description = "Выберите каталог профиля DSH с package.json";
                profile.ShowNewFolderButton = false;
                if (profile.ShowDialog() != DialogResult.OK) return 0;
                string pnpm = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "Programs", "DeepSeek Harness", "resources", "runtime", "primary-runtime", "dependencies", "pnpm", "bin", "pnpm.cjs");
                if (!File.Exists(pnpm))
                {
                    using (var picker = new OpenFileDialog())
                    {
                        picker.Filter = "DSH pnpm|pnpm.cjs";
                        picker.Title = "Выберите штатный pnpm.cjs DeepSeek Harness";
                        if (picker.ShowDialog() != DialogResult.OK) return 0;
                        pnpm = picker.FileName;
                    }
                }
                return Run(new[] {"register-card", "--profile", profile.SelectedPath, "--pnpm", pnpm}, true);
            }
        }
        catch (Exception error)
        {
            if (args.Length == 0) MessageBox.Show(error.Message, "CAD Passport Core", MessageBoxButtons.OK, MessageBoxIcon.Error);
            else Console.Error.WriteLine(error.Message);
            return 2;
        }
    }
}
