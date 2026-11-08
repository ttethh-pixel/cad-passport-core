using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
namespace TflexCodexBridge {
 public sealed class FakeEngineering {
  public Dictionary<string,object> ReadStatus(Dictionary<string,object> a){return new Dictionary<string,object>{{"status","running"}};}
 }
 public sealed class TflexOperations {
  public FakeEngineering Engineer=new FakeEngineering();
  public Dictionary<string,object> Execute(string command,Dictionary<string,object> args){if(command=="slow")Thread.Sleep(250);return new Dictionary<string,object>{{"ok",true}};}
 }
 public class BridgeTransportTests {
  static string Post(string url,string body,int timeout=2000){var req=(HttpWebRequest)WebRequest.Create(url);req.Method="POST";req.Timeout=timeout;req.ReadWriteTimeout=timeout;req.ContentType="application/json";var bytes=Encoding.UTF8.GetBytes(body);req.ContentLength=bytes.Length;using(var s=req.GetRequestStream())s.Write(bytes,0,bytes.Length);using(var response=req.GetResponse())using(var reader=new StreamReader(response.GetResponseStream()))return reader.ReadToEnd();}
  public static int Main(){
   var portProbe=new TcpListener(IPAddress.Loopback,0);portProbe.Start();int port=((IPEndPoint)portProbe.LocalEndpoint).Port;portProbe.Stop();
   using(var bridge=new BridgeServer(new TflexOperations(),null,port)){
    bridge.Start();string url="http://127.0.0.1:"+port+"/command";
    if(!Post(url,"{\"command\":\"ping\",\"args\":{}}").Contains("true"))return 1;
    if(!Post(url,"{\"command\":\"engineering\",\"args\":{\"action\":\"operation_status\"}}").Contains("running"))return 2;
    try{Post(url,"{\"command\":\"slow\",\"args\":{}}",30);}catch(WebException){}
    Thread.Sleep(350);
    if(!Post(url,"{\"command\":\"ping\",\"args\":{}}").Contains("true"))return 3;
    try{Post(url,"invalid json");return 4;}catch(WebException){}
   }
   Console.WriteLine("4 bridge transport checks passed: HTTP, status, disconnected client, invalid JSON.");return 0;
  }
 }
}
