import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';

test('legacy MCP reports tools and responds to ping while waiting for its bridge', {timeout:5000}, async t => {
  let waiting;
  const bridge = createServer((_req, res) => { waiting = res; });
  bridge.listen(0, '127.0.0.1');
  await once(bridge, 'listening');
  t.after(() => {
    bridge.close();
    bridge.closeAllConnections();
  });

  const server = fileURLToPath(new URL('./server.js', import.meta.url));
  const child = spawn(process.execPath, [server], {
    env: {...process.env, TFLEX_BRIDGE_URL:'http://127.0.0.1:' + bridge.address().port + '/command'},
    windowsHide:true,
  });
  t.after(() => child.kill());

  const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
  const send = (id, method, params) => {
    child.stdin.write(JSON.stringify({jsonrpc:'2.0', id, method, params}) + '\n');
  };
  const read = async () => JSON.parse((await lines.next()).value);

  send(1, 'tools/list');
  const {result:{tools}} = await read();
  assert.ok(tools.some(tool => tool.name === 'tflex_active_document'));
  assert.ok(!tools.some(tool => tool.name.startsWith('gui_')));

  for (const [id, exePath] of [[2, 'C:\\example\\node.cmd'], [3, 'C:\\example\\powershell.exe']]) {
    send(id, 'tools/call', {name:'tflex_launch', arguments:{exePath}});
    const reply = await read();
    assert.equal(reply.id, id);
    assert.match(reply.error.message, /absolute local path to TFlexCad\.exe/);
  }

  const bridgeCalled = once(bridge, 'request');
  send(4, 'tools/call', {name:'tflex_bridge_ping'});
  await bridgeCalled;
  send(5, 'ping');
  assert.equal((await read()).id, 5);
  waiting.writeHead(200, {'Content-Type':'application/json'});
  waiting.end('{"status":"fixture"}');
  assert.equal((await read()).id, 4);
});
