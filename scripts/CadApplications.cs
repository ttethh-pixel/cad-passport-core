using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Forms;

internal sealed class CadApplications
{
    internal const string AssistantId = "CE5F690D-71F4-4F86-84F6-0F4F350E19FC";
    private const string LegacyId = "76E1DCB8-4336-4B3A-B775-FD4E67F54A21";
    private static readonly Regex Header = new Regex(@"(?m)^[ \t]*\[(?<id>[^\]\r\n]+)\][ \t]*(?:;[^\r\n]*)?(?=\r?$)");
    internal sealed class Entry
    {
        internal string Id, Name, Library;
        internal int Start, End;
        internal bool Current { get { return String.Equals(Id, AssistantId, StringComparison.OrdinalIgnoreCase); } }
        internal bool CanRemove
        {
            get
            {
                if (Current) return false;
                if (String.Equals(Id, LegacyId, StringComparison.OrdinalIgnoreCase)) return true;
                string file = Library.Trim('"').Replace('/', '\\');
                file = file.Substring(file.LastIndexOf('\\') + 1);
                return Regex.IsMatch(file, @"^(?:TflexAssistantBridge|TflexCodexBridge|TflexMcpBridge)(?:[-_.][A-Za-z0-9]+)*\.dll$",
                    RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
            }
        }
    }

    internal readonly List<Entry> Entries = new List<Entry>();
    internal readonly byte[] Original;
    private readonly string text, newline;
    private readonly Encoding encoding;
    private readonly int bom;

    internal CadApplications(byte[] bytes)
    {
        Original = bytes;
        if (Starts(bytes, 0xEF, 0xBB, 0xBF)) { encoding = new UTF8Encoding(true, true); bom = 3; }
        else if (Starts(bytes, 0xFF, 0xFE)) { encoding = new UnicodeEncoding(false, true, true); bom = 2; }
        else if (Starts(bytes, 0xFE, 0xFF)) { encoding = new UnicodeEncoding(true, true, true); bom = 2; }
        else
        {
            encoding = new UTF8Encoding(false, true);
            try { encoding.GetString(bytes); }
            catch (DecoderFallbackException) { encoding = Encoding.GetEncoding(1251, EncoderFallback.ExceptionFallback, DecoderFallback.ExceptionFallback); }
        }
        text = encoding.GetString(bytes, bom, bytes.Length - bom);
        newline = text.Contains("\r\n") ? "\r\n" : "\n";
        var headers = Header.Matches(text);
        for (int i = 0; i < headers.Count; i++)
        {
            Match header = headers[i];
            int end = i + 1 < headers.Count ? headers[i + 1].Index : text.Length;
            string section = text.Substring(header.Index + header.Length, end - header.Index - header.Length);
            Entries.Add(new Entry { Id = header.Groups["id"].Value.Trim(), Name = Field(section, "Name"),
                Library = Field(section, "Dll"), Start = header.Index, End = end });
        }
    }

    internal byte[] WithInstallation(IEnumerable<Entry> selected)
    {
        var removal = new HashSet<Entry>(selected);
        if (removal.Any(entry => !Entries.Contains(entry) || !entry.CanRemove))
            throw new InvalidOperationException("Защищённую запись приложения нельзя удалить.");
        var result = new StringBuilder();
        int offset = 0;
        bool inserted = false;
        foreach (var entry in Entries)
        {
            if (!entry.Current && !removal.Contains(entry)) continue;
            result.Append(text, offset, entry.Start - offset);
            if (entry.Current && !inserted)
            {
                AppendAssistant(result);
                inserted = true;
            }
            offset = entry.End;
        }
        result.Append(text, offset, text.Length - offset);
        if (!inserted) AppendAssistant(result);
        byte[] body = encoding.GetBytes(result.ToString());
        return bom == 0 ? body : Original.Take(bom).Concat(body).ToArray();
    }

    private void AppendAssistant(StringBuilder result)
    {
        if (result.Length != 0 && result[result.Length - 1] != '\n') result.Append(newline);
        result.Append(String.Join(newline, new[] { "[" + AssistantId + "]", "Type=1",
            "Dll=TflexAssistantBridge.dll", "Name=T-FLEX Assistant", "AutoStart=1", "Managed=1", "" }));
    }

    private static string Field(string section, string key)
    {
        return Regex.Match(section, @"(?im)^[ \t]*" + key + @"[ \t]*=[ \t]*([^\r\n]*)").Groups[1].Value.Trim();
    }

    private static bool Starts(byte[] bytes, params byte[] prefix)
    {
        return bytes.Length >= prefix.Length && bytes.Take(prefix.Length).SequenceEqual(prefix);
    }

    internal List<Entry> Confirm(string root)
    {
        using (var form = new Form { Text = "Установка ИИ-ассистента T-FLEX", StartPosition = FormStartPosition.CenterScreen,
            ClientSize = new Size(880, 470), MinimumSize = new Size(720, 390), AutoScaleMode = AutoScaleMode.Dpi })
        using (var grid = new DataGridView { Dock = DockStyle.Fill, AllowUserToAddRows = false,
            AllowUserToDeleteRows = false, RowHeadersVisible = false, AutoSizeColumnsMode = DataGridViewAutoSizeColumnsMode.Fill })
        {
            grid.Columns.Add(new DataGridViewCheckBoxColumn { HeaderText = "Удалить", FillWeight = 13, MinimumWidth = 66 });
            grid.Columns.Add(new DataGridViewTextBoxColumn { HeaderText = "Приложение", ReadOnly = true, FillWeight = 34 });
            grid.Columns.Add(new DataGridViewTextBoxColumn { HeaderText = "DLL", ReadOnly = true, FillWeight = 31 });
            grid.Columns.Add(new DataGridViewTextBoxColumn { HeaderText = "Запись", ReadOnly = true, FillWeight = 34 });
            foreach (var entry in Entries)
            {
                string status = entry.Current ? "Будет обновлена" : entry.CanRemove ? "Можно убрать из списка" : "Защищена";
                int index = grid.Rows.Add(false, String.IsNullOrEmpty(entry.Name) ? entry.Id : entry.Name, entry.Library, status);
                var row = grid.Rows[index];
                row.Tag = entry;
                row.Cells[0].ReadOnly = !entry.CanRemove;
                row.Cells[0].ToolTipText = entry.CanRemove ? "Убрать регистрацию, оставив файлы приложения" : status;
                row.Cells[3].ToolTipText = entry.Id;
            }
            var info = new Label { Dock = DockStyle.Top, Height = 72, Padding = new Padding(10),
                Text = root + Environment.NewLine + "Отметьте старые мосты, которые нужно убрать из списка приложений. " +
                    "Файлы останутся на диске. Установщик сделает резервную копию списка." };
            var actions = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 47, FlowDirection = FlowDirection.RightToLeft,
                Padding = new Padding(6) };
            var cancel = new Button { Text = "Отмена", DialogResult = DialogResult.Cancel, AutoSize = true };
            var install = new Button { Text = "Установить", DialogResult = DialogResult.OK, AutoSize = true };
            actions.Controls.Add(cancel);
            actions.Controls.Add(install);
            form.Controls.Add(grid);
            form.Controls.Add(actions);
            form.Controls.Add(info);
            form.CancelButton = cancel;
            form.AcceptButton = install;
            if (form.ShowDialog() != DialogResult.OK) return null;
            grid.EndEdit();
            return grid.Rows.Cast<DataGridViewRow>().Where(row => (row.Tag as Entry).CanRemove && Object.Equals(row.Cells[0].Value, true))
                .Select(row => (Entry)row.Tag).ToList();
        }
    }
}
