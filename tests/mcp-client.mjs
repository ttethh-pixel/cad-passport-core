import { spawn } from 'node:child_process';

/** JSONL MCP test transport. A timed-out mutation is never retransmitted. */
export class McpClient {
  constructor(server, { env = {}, timeout = 45000, args = [] } = {}) {
    this.timeout = timeout;
    this.counter = 0;
    this.waiting = new Map();
    this.pending = '';
    this.stderr = '';
    this.proc = spawn(process.execPath, [server,...args], {
      env: { ...process.env, ...env }, windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    });
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', chunk => this.read(chunk));
    this.proc.stderr.on('data', chunk => { this.stderr = (this.stderr + chunk).slice(-16000); });
    this.proc.on('error', error => this.fail(error));
    this.proc.on('exit', code => this.fail(new Error(`MCP exited ${code}: ${this.stderr}`)));
  }
  read(chunk) {
    this.pending += chunk;
    let newline;
    while ((newline = this.pending.indexOf('\n')) >= 0) {
      const line = this.pending.slice(0, newline).trim();
      this.pending = this.pending.slice(newline + 1);
      if (!line) continue;
      let reply;
      try { reply = JSON.parse(line); }
      catch { this.fail(new Error('Non-JSON MCP stdout')); continue; }
      const waiter = this.waiting.get(reply.id);
      if (!waiter) continue;
      clearTimeout(waiter.timer); this.waiting.delete(reply.id);
      if (reply.error) waiter.reject(new Error(JSON.stringify(reply.error)));
      else waiter.resolve(reply.result);
    }
  }
  fail(error) {
    for (const waiter of this.waiting.values()) {
      clearTimeout(waiter.timer); waiter.reject(error);
    }
    this.waiting.clear();
  }
  request(method, params = {}, timeout = this.timeout) {
    const id = ++this.counter;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error(`Timeout: ${method}; request ${id}; do not repeat mutations`));
      }, timeout);
      this.waiting.set(id, { resolve, reject, timer });
      this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }
  async initialize() {
    const result = await this.request('initialize', {
      protocolVersion: '2024-11-05', capabilities: {},
      clientInfo: { name: 'TflexAssistantAcceptance', version: '1.0' }
    });
    this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    return result;
  }
  async tool(name, args = {}) {
    const result = await this.request('tools/call', { name, arguments: args });
    const data = payload(result);
    if (result.isError) throw new Error(`${name}: ${JSON.stringify(data)}`);
    return data;
  }
  close() { this.proc.stdin.end(); this.proc.kill(); }
}

export function payload(result) {
  if (result?.structuredContent) return result.structuredContent;
  const text = result?.content?.find(block => block.type === 'text')?.text;
  if (text) { try { return JSON.parse(text); } catch { return { text }; } }
  return result;
}
