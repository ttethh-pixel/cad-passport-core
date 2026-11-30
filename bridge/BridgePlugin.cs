using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Windows.Forms;
using System.Drawing;
using System.Web.Script.Serialization;
using TFlex;
using TFlex.Model;
namespace TflexCodexBridge {
 public class Factory : PluginFactory {
  public override Plugin CreateInstance(){BridgePlugin.Log("CreateInstance");return new BridgePlugin(this);}
  public override Guid ID {get{return new Guid("CE5F690D-71F4-4F86-84F6-0F4F350E19FC");}}
  public override string Name {get{return "T-FLEX Assistant";}}
 }
 public class BridgePlugin : Plugin {
  [ThreadStatic] static int diagnosticEventDepth;
  static readonly bool diagnosticEvents=Environment.GetEnvironmentVariable("TFLEX_DIAGNOSTIC_EVENTS")=="1";
  static readonly int diagnosticEventPid=Process.GetCurrentProcess().Id;
  void TraceRevisionEvent(string eventType,Action touch) {
   if(!diagnosticEvents){touch();return;}
   diagnosticEventDepth++;WriteRevisionEvent(eventType,"enter",null);
   try{touch();}
   catch(Exception error){WriteRevisionEvent(eventType,"error_revision_tracking_uncertain",error);throw;}
   finally{WriteRevisionEvent(eventType,"exit",null);diagnosticEventDepth--;}
  }
  void WriteRevisionEvent(string eventType,string phase,Exception error) {
   // Observer reads no CAD object. The existing Touch delegate reads Document once.
   // File I/O remains on the callback thread; no native API objects cross threads.
   try {
    if(!diagnosticEvents||Process.GetCurrentProcess().Id!=diagnosticEventPid)return;
    string folder=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"TflexAssistant");Directory.CreateDirectory(folder);
    var data=new System.Collections.Generic.Dictionary<string,object>{{"utc",DateTime.UtcNow.ToString("o")},{"pid",diagnosticEventPid},{"managed_thread_id",System.Threading.Thread.CurrentThread.ManagedThreadId},{"apartment",System.Threading.Thread.CurrentThread.GetApartmentState().ToString()},{"depth",diagnosticEventDepth},{"event_type",eventType},{"phase",phase},{"revision_tracking_uncertain",error!=null}};
    if(error!=null){data["error_type"]=error.GetType().FullName;data["error_message"]=error.Message;}
    File.AppendAllText(Path.Combine(folder,"diagnostic-events-"+diagnosticEventPid+".jsonl"),new JavaScriptSerializer().Serialize(data)+Environment.NewLine);
   }catch(Exception logError){Log("Diagnostic event log unavailable: "+logError.GetType().Name);}
  }

  BridgeServer server; System.Windows.Forms.Control dispatcher; Engineering engineering; string registry;RibbonTab assistantTab; AssistantGuide guide;
  public BridgePlugin(Factory f):base(f){}
  public static void Log(string text){try{string dir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"TflexAssistant");Directory.CreateDirectory(dir);File.AppendAllText(Path.Combine(dir,"plugin-"+Process.GetCurrentProcess().Id+".log"),DateTime.UtcNow.ToString("o")+" "+text+Environment.NewLine);}catch{}}
  protected override void OnInitialize() {
   Log("OnInitialize");
   try {
   base.OnInitialize();dispatcher=new System.Windows.Forms.Control();var h=dispatcher.Handle;
   engineering=new Engineering(this);var ops=new TflexOperations();ops.Engineer=engineering;
   var probe=new TcpListener(IPAddress.Loopback,0);probe.Start();int port=((IPEndPoint)probe.LocalEndpoint).Port;probe.Stop();
   server=new BridgeServer(ops,dispatcher,port);server.Start();
   string folder=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"TflexAssistant","instances");Directory.CreateDirectory(folder);
   registry=Path.Combine(folder,Process.GetCurrentProcess().Id+".json");
   File.WriteAllText(registry,new JavaScriptSerializer().Serialize(new {pid=Process.GetCurrentProcess().Id,instance_id=engineering.Instance,secret=engineering.Secret,url="http://127.0.0.1:"+port+"/command",journal=Path.Combine(engineering.Folder,"operations.jsonl")}));
   Log("Bridge registered");
   } catch(Exception e){Log("Initialization failed: "+e);throw;}
  }
  protected override void OnCreateTools() {
   Log("OnCreateTools");
   base.OnCreateTools();RegisterCommand(1,"ИИ-чат T-FLEX Assistant",SystemIcons.Application,SystemIcons.Application);
   RegisterCommand(2,"Инструкции T-FLEX Assistant",SystemIcons.Information,SystemIcons.Information);
   CreateToolbar("T-FLEX Assistant",new[]{1,2},true);
   var window=TFlex.Application.ActiveMainWindow;
   if(window!=null&&window.RibbonBar!=null){
    assistantTab=null;
    foreach(RibbonTab tab in window.RibbonBar.Tabs)if(tab.Caption=="ИИ-ассистент"){assistantTab=tab;break;}
    if(assistantTab==null)assistantTab=window.RibbonBar.AddTab("ИИ-ассистент");
    bool exists=false;
    foreach(RibbonGroup existing in assistantTab.Groups)if(existing.Caption=="T-FLEX Assistant")exists=true;
    if(!exists){
    var group=assistantTab.AddGroup("T-FLEX Assistant");group.Visible=true;
    var button=group.AddButton(1,"Открыть чат",this,RibbonButtonStyle.LargeIconAndCaption);
    button.ToolTip="Открыть инженерного ИИ-ассистента";button.Description="Текстовые команды, изображения, проверка геометрии и журнал изменений.";
    var help=group.AddButton(2,"Инструкции",this,RibbonButtonStyle.LargeIconAndCaption);
    help.ToolTip="Инструкции и примеры работы";help.Description="Подключение, кнопки чата и пошаговые сценарии построения.";
    Log("Ribbon tab registered: ИИ-ассистент / Открыть чат / Инструкции");
    }
   }
   if(TFlex.Application.ActiveMainWindow==null)return;
   var menu=new TFlex.Menu();menu.CreatePopup();menu.Append(1,"ИИ-чат T-FLEX Assistant",this);menu.Append(2,"Инструкции",this);
   TFlex.Application.ActiveMainWindow.InsertPluginSubMenu("T-FLEX Assistant",menu,MainWindow.InsertMenuPosition.PluginSamples,this);
  }
  protected override void OnCommand(Document document,int id) {
   if(id==2) {
    try {
     if(guide==null||guide.IsDisposed){guide=new AssistantGuide();guide.Show();}
     else {if(guide.WindowState==FormWindowState.Minimized)guide.WindowState=FormWindowState.Normal;guide.Activate();}
    } catch(Exception error){Log("Guide unavailable: "+error.Message);MessageBox.Show("Не удалось открыть инструкции.", "T-FLEX Assistant");}
    return;
   }
   if(id!=1)return;
   Log("Chat command invoked");
   string root=Environment.GetEnvironmentVariable("TFLEX_ASSISTANT_ROOT");
   if(String.IsNullOrEmpty(root))root=File.ReadAllText(Path.Combine(Path.GetDirectoryName(GetType().Assembly.Location),"TflexAssistant.root")).Trim();
   var start=new ProcessStartInfo(Path.Combine(root,"python","pythonw.exe"),"\""+Path.Combine(root,"src","app.py")+"\" --tflex-pid "+Process.GetCurrentProcess().Id);start.WorkingDirectory=root;start.UseShellExecute=false;start.CreateNoWindow=true;Process.Start(start);
  }
  protected override void OnUpdateCommand(TFlex.Command.CommandUI ui){if(ui!=null&&(ui.ID==1||ui.ID==2))ui.Enable(true);}
  protected override void ObjectCreatedEventHandler(ObjectEventArgs a){TraceRevisionEvent("ObjectCreated",()=>{if(engineering!=null)engineering.Touch(a.Object.Document,"ObjectCreated");});}
  protected override void ObjectChangedEventHandler(ObjectEventArgs a){TraceRevisionEvent("ObjectChanged",()=>{if(engineering!=null)engineering.Touch(a.Object.Document,"ObjectChanged");});}
  protected override void DeletingObjectEventHandler(ObjectEventArgs a){TraceRevisionEvent("DeletingObject",()=>{if(engineering!=null)engineering.Touch(a.Object.Document,"DeletingObject");});}
  protected override void AfterUndoActionEventHandler(DocumentEventArgs a){TraceRevisionEvent("AfterUndoAction",()=>{if(engineering!=null)engineering.Touch(a.Document,"AfterUndoAction");});}
  protected override void DocumentRegeneratedEventHandler(RegenerateDocumentEventArgs a){TraceRevisionEvent("DocumentRegenerated",()=>{if(engineering!=null)engineering.Touch(a.Document,"DocumentRegenerated");});}
  protected override void OnExiting(CancelEventArgs e) {if(guide!=null)guide.Dispose();if(server!=null)server.Dispose();if(dispatcher!=null)dispatcher.Dispose();if(registry!=null&&File.Exists(registry))File.Delete(registry);base.OnExiting(e);}
 }
}


