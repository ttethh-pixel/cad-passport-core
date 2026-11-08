"""Stdio MCP front-end for the chat's persistent, PID-bound transport."""
import json
import os
import sys
import urllib.request


def main():
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    port = int(os.environ['TFLEX_CHAT_BRIDGE_PORT'])
    token = os.environ['TFLEX_CHAT_BRIDGE_TOKEN']
    for line in sys.stdin:
        message = json.loads(line)
        if 'id' not in message: continue
        try:
            method = message['method']
            if method == 'initialize':
                result = {'protocolVersion':message['params']['protocolVersion'],
                    'capabilities':{'tools':{}},'serverInfo':{'name':'TflexAssistantBound','version':'0.2.0'}}
            elif method == 'ping': result = {}
            else:
                req = urllib.request.Request('http://127.0.0.1:'+str(port)+'/rpc',
                    json.dumps({'method':method,'params':message.get('params',{})}).encode(),
                    {'Authorization':'Bearer '+token,'Content-Type':'application/json'})
                with urllib.request.urlopen(req,timeout=310) as response: answer = json.load(response)
                if 'error' in answer: raise RuntimeError(answer['error'])
                result = answer['result']
            reply = {'jsonrpc':'2.0','id':message['id'],'result':result}
        except Exception as e:
            reply = {'jsonrpc':'2.0','id':message['id'],'error':{'code':-32000,'message':str(e)}}
        print(json.dumps(reply,ensure_ascii=False),flush=True)


if __name__ == '__main__': main()
