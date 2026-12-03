using System;
using System.ComponentModel;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
namespace TflexCodexBridge {
 public sealed class BridgeServer : IDisposable {
  readonly TcpListener listener;readonly TflexOperations operations;readonly ISynchronizeInvoke dispatcher;
  Thread thread;volatile bool running;
  public BridgeServer(TflexOperations operations,ISynchronizeInvoke dispatcher,int port) {
   this.operations=operations;this.dispatcher=dispatcher;listener=new TcpListener(IPAddress.Loopback,port);
  }
  public void Start(){if(running)return;listener.Start();running=true;thread=new Thread(ListenLoop);thread.IsBackground=true;thread.Name="Tflex Assistant bridge";thread.Start();}
  public void Dispose(){running=false;listener.Stop();}
  void ListenLoop(){while(running){try{var client=listener.AcceptTcpClient();ThreadPool.QueueUserWorkItem(_=>Handle(client));}catch(SocketException){if(!running)return;}catch(ObjectDisposedException){return;}}}
  void Handle(TcpClient client) {
   using(client) {
    client.ReceiveTimeout=15000;client.SendTimeout=15000;
    var stream=client.GetStream();
    try {
     var header=new List<byte>();int matched=0;
     while(matched<4){int b=stream.ReadByte();if(b<0)throw new IOException("Unexpected EOF");header.Add((byte)b);if(header.Count>8192)throw new InvalidDataException("Header too large");matched=(b==new[]{13,10,13,10}[matched])?matched+1:(b==13?1:0);}
     string text=Encoding.ASCII.GetString(header.ToArray());string[] lines=text.Split(new[]{"\r\n"},StringSplitOptions.None);
     if(!lines[0].StartsWith("POST /command HTTP/1."))throw new InvalidDataException("POST /command expected");
     int size=-1;foreach(var line in lines){if(line.StartsWith("Content-Length:",StringComparison.OrdinalIgnoreCase))size=Int32.Parse(line.Substring(15).Trim());if(line.StartsWith("Transfer-Encoding:",StringComparison.OrdinalIgnoreCase))throw new InvalidDataException("Chunked body unsupported");}
     if(size<0||size>8*1024*1024)throw new InvalidDataException("Bounded Content-Length required");
     var body=new byte[size];int read=0;while(read<size){int count=stream.Read(body,read,size-read);if(count==0)throw new IOException("Unexpected EOF");read+=count;}
     var json=new JavaScriptSerializer {MaxJsonLength=8*1024*1024};var request=json.Deserialize<Dictionary<string,object>>(Encoding.UTF8.GetString(body));
     string command=Convert.ToString(request["command"]);var args=request.ContainsKey("args")?request["args"] as Dictionary<string,object>:new Dictionary<string,object>();
     if(args==null)throw new InvalidDataException("args object required");
     var result=command=="engineering"&&args.ContainsKey("action")&&Convert.ToString(args["action"])=="operation_status"?operations.Engineer.ReadStatus(args):ExecuteOnDispatcher(command,args);
     Write(stream,200,result);
    } catch(Exception e){try{Write(stream,500,new Dictionary<string,object>{{"ok",false},{"error",e.Message},{"type",e.GetType().FullName}});}catch(Exception){ /* Timed-out clients cannot terminate the CAD process. */ }}
   }
  }
  Dictionary<string,object> ExecuteOnDispatcher(string command,Dictionary<string,object> args) {
   if(dispatcher!=null&&dispatcher.InvokeRequired) {
    object action,id;
    if(command=="engineering"&&args.TryGetValue("action",out action)&&Equals(action,"run")&&args.TryGetValue("id",out id)&&
      (Equals(id,"test_resize_pocket_depth")||Equals(id,"test_move_plate_bore")))
     dispatcher.Invoke(new Action(()=>operations.Engineer.PrepareReopenedPlateOperands(args)),null);
    return (Dictionary<string,object>)dispatcher.Invoke(new Func<Dictionary<string,object>>(()=>operations.Execute(command,args)),null);
   }
   return operations.Execute(command,args);
  }
  void Write(Stream stream,int status,object value) {
   byte[] body=Encoding.UTF8.GetBytes(new JavaScriptSerializer {MaxJsonLength=16*1024*1024}.Serialize(value));
   byte[] header=Encoding.ASCII.GetBytes("HTTP/1.1 "+status+(status==200?" OK":" Error")+"\r\nContent-Type: application/json; charset=utf-8\r\nConnection: close\r\nContent-Length: "+body.Length+"\r\n\r\n");stream.Write(header,0,header.Length);stream.Write(body,0,body.Length);stream.Flush();
  }
 }
}
