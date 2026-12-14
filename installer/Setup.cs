using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Windows.Forms;
using System.Text;
using System.Web.Script.Serialization;
using System.Linq;

[assembly: AssemblyTitle("T-FLEX Harness Setup")]
[assembly: AssemblyVersion("1.11.1.2")]
namespace TflexSetup {
  static class Setup {
    public const string Release="1.11.1-rc.2";
    static readonly string Programs=Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
    static readonly string InstallPath=Path.Combine(Programs,"T-FLEX Harness",Release);
    const string Bundle="dsh-plugin-bundle";
    static readonly Encoding Utf8=new UTF8Encoding(false);
    static string Quote(string s){return "'"+s.Replace("'","''")+"'";}
    static void CheckPath(string path){
      if(!Path.IsPathRooted(path)||path.StartsWith(@"\")||path.IndexOfAny(new[]{'\r','\n'})>=0)
        throw new IOException("Нужен полный локальный путь.");
      for(var p=new DirectoryInfo(path);p!=null;p=p.Parent)
        if(p.Exists&&(p.Attributes&FileAttributes.ReparsePoint)!=0)throw new IOException("Ссылка в пути: "+p.FullName);
    }
    internal static void Install(string cad,string pdm,string target,bool passportPreview){
      CheckPath(cad);CheckPath(target);
      if(pdm.Length>0){
        CheckPath(pdm);
        if(!Directory.Exists(Path.Combine(pdm,"Проекты"))||!Directory.Exists(Path.Combine(pdm,"Архив")))
          throw new IOException("В каталоге PDM ожидаются Проекты и Архив. Оставьте путь пустым для работы без PDM.");
      }
      if(Directory.Exists(target))throw new IOException("Эта версия уже распакована. Предыдущая папка сохранена: "+target);
      string parent=Path.GetDirectoryName(target);
      Directory.CreateDirectory(parent);
      string stage=Path.Combine(parent,"stage-"+Guid.NewGuid().ToString("N"));
      using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("payload"))
      using(var zip=new ZipArchive(stream,ZipArchiveMode.Read)){
        foreach(var item in zip.Entries){
          string file=Path.GetFullPath(Path.Combine(stage,item.FullName));
          if(!file.StartsWith(stage+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase)||
            item.FullName.Contains(":")||new[]{".cmd",".bat",".ps1"}.Contains(Path.GetExtension(file).ToLowerInvariant()))throw new IOException("Недопустимая запись архива.");
          Directory.CreateDirectory(Path.GetDirectoryName(file));
          if(item.Name.Length>0)using(var output=new FileStream(file,FileMode.CreateNew))
            using(var input=item.Open())input.CopyTo(output);
        }
      }
      foreach(string f in new[]{@"runtime\node.exe",@"mcp\engineer-server.mjs",@"mcp\pdm\router.mjs",@"mcp\assembly\catalog.mjs",
        @"bridge\TflexAssistantBridge.dll",@"bridge\TflexAssistantBridge.tfa",@"dsh-plugin-bundle\skills\tflex-selection-edit\SKILL.md"})
        if(!File.Exists(Path.Combine(stage,f)))throw new IOException("Отсутствует "+f);
      var config=Path.Combine(stage,Bundle,"cordis.patch.yml");
      string[] lines=File.ReadAllLines(config,Utf8);
      var values=new[]{Path.Combine(target,@"runtime\node.exe"),Path.Combine(target,"mcp"),Path.Combine(target,Bundle,"skills")};
      int count=0;
      for(int i=0;i<lines.Length;i++)if(lines[i].Contains("__RUN_CONFIGURE_DSH_PS1_FIRST__"))
        lines[i]=lines[i].Replace("'__RUN_CONFIGURE_DSH_PS1_FIRST__'",Quote(values[count++]));
      if(count!=3||lines.Any(s=>s.Contains("__RUN_CONFIGURE")))throw new IOException("Ошибка настройки Harness.");
      File.WriteAllLines(config,lines,Utf8);
      if(pdm.Length>0)File.WriteAllText(Path.Combine(stage,"pdm.config.json"),
        new JavaScriptSerializer().Serialize(new{source="pdm",root=pdm,experimental=false}),Utf8);
      if(passportPreview)File.WriteAllText(Path.Combine(stage,@"mcp\passport-preview-143.enabled"),"143",Utf8);
      Directory.Move(stage,target);
      try{Bridge.Install(cad,Path.Combine(target,"bridge"),Path.Combine(target,"backup"));}
      catch(Exception e){
        string diagnostic=target+"-failed-"+Guid.NewGuid().ToString("N");
        Directory.Move(target,diagnostic);
        throw new IOException(e.Message+Environment.NewLine+"Копия для диагностики: "+diagnostic);
      }
    }
    [STAThread] static void Main(){
      Application.EnableVisualStyles();
      var form=new Form{Text="T-FLEX Harness  "+Release,Width=620,Height=385,
        StartPosition=FormStartPosition.CenterScreen,MaximizeBox=false,FormBorderStyle=FormBorderStyle.FixedDialog};
      var cad=new TextBox{Left=20,Top=82,Width=555,Text=Path.Combine(Programs,"T-FLEX CAD 17")};
      var pdm=new TextBox{Left=20,Top=145,Width=555,Text=Directory.Exists(@"C:\PDM\Проекты")?@"C:\PDM":""};
      var install=new Button{Left=377,Top=282,Width=200,Height=32,Text="Установить комплект"};
      var undo=new Button{Left=20,Top=282,Width=185,Height=32,Text="Откатить мост"};
      var dest=new TextBox{Left=20,Top=205,Width=555,ReadOnly=true,Text=Path.Combine(InstallPath,Bundle)};
      dest.Width=450;
      var preview=new CheckBox{Left=20,Top=244,Width=553,Text="Включить экспериментальные улучшения разбора чертежей (144)"};
      var copy=new Button{Left=476,Top=202,Width=101,Height=27,Text="Копировать"};
      copy.Click+=(sender,e)=>{try{Clipboard.SetText(dest.Text);}catch(Exception err){MessageBox.Show(err.Message);}};
      form.Controls.AddRange(new Control[]{cad,pdm,dest,copy,preview,install,undo,
        new Label{Left=20,Top=15,Width=565,Height=40,Text="Паспорта чертежей, поиск сборок и правка отверстий. Сохраните документы и закройте T-FLEX. Установка обновит общий мост T-FLEX Assistant."},
        new Label{Left=20,Top=61,Width=550,Text="Каталог T-FLEX CAD 17 x64, содержащий папку Program"},
        new Label{Left=20,Top=124,Width=555,Text="Корень базы PDM. Пустое поле оставляет поиск по CAD-Packages."},
        new Label{Left=20,Top=184,Width=550,Text="После установки добавьте в Harness локальный плагин из папки"}});
      install.Click+=(sender,e)=>{
        try{install.Enabled=false;form.UseWaitCursor=true;
          Install(cad.Text.Trim(),pdm.Text.Trim(),InstallPath,preview.Checked);
          MessageBox.Show("Мост установлен. Запустите T-FLEX и подключите локальный плагин в Harness из папки ниже. Плагины → Добавить плагин → Установите сторонний плагин → Установить → Включить сейчас. Профиль модели не изменён.\n"+dest.Text);
        }catch(Exception err){MessageBox.Show(err.Message,"Не удалось установить");}
        finally{form.UseWaitCursor=false;install.Enabled=true;}
      };
      undo.Click+=(sender,e)=>{
        if(MessageBox.Show("Восстановить прежний мост? Папка плагина останется на диске.","Откат",MessageBoxButtons.YesNo)!=DialogResult.Yes)return;
        try{Bridge.Rollback(cad.Text.Trim(),Path.Combine(InstallPath,"backup"));MessageBox.Show("Мост восстановлен.");}
        catch(Exception err){MessageBox.Show(err.Message,"Откат не выполнен");}
      };
      Application.Run(form);
    }
  }
}
