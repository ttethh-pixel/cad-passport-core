#!/usr/bin/env node
import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import { recipeTools, buildRecipeBridgeCall } from "./tflex-recipes.js";
import { docsTools, callDocsTool } from "./tflex-docs.js";

const BRIDGE_URL = process.env.TFLEX_BRIDGE_URL || "http://127.0.0.1:38517/command";

const tools = [
  {
    name: "tflex_bridge_call",
    description: "Call a raw command on the T-FLEX in-process bridge plugin over localhost.",
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string" },
        args: { type: "object", additionalProperties: true }
      },
      required: ["command"]
    }
  },
  {
    name: "tflex_bridge_ping",
    description: "Check whether the T-FLEX bridge plugin is running.",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "tflex_execute_csharp",
    description: "Compile and execute C# method-body code inside the active T-FLEX document through the bridge plugin.",
    inputSchema: {
      type: "object",
      properties: {
        code: {
          type: "string",
          description: "C# statements for the generated Run(Document document, Dictionary<string, object> args) method body."
        },
        scriptArgs: {
          type: "object",
          additionalProperties: true,
          description: "Optional JSON object passed to the C# method as args."
        },
        documentPath: {
          type: "string",
          description: "Optional T-FLEX document path to open before executing the C# code."
        },
        save: {
          type: "boolean",
          default: false,
          description: "Save the active/opened document after successful execution."
        },
        saveAsPath: {
          type: "string",
          description: "Optional path to SaveAs after successful execution. Takes precedence over save=true."
        },
        description: {
          type: "string",
          description: "Optional T-FLEX BeginChanges description."
        }
      },
      required: ["code"]
    }
  },
  {
    name: "tflex_launch",
    description: "Launch T-FLEX CAD 17 from the local installation.",
    inputSchema: {
      type: "object",
      properties: {
        exePath: { type: "string" },
        documentPath: { type: "string" }
      }
    }
  },
  {
    name: "tflex_active_document",
    description: "Return information about the active T-FLEX document.",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "tflex_open_document",
    description: "Open a T-FLEX document by path through the bridge plugin.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"]
    }
  },
  {
    name: "tflex_list_variables",
    description: "List variables in the active T-FLEX document.",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "tflex_set_variable",
    description: "Set an existing variable in the active T-FLEX document.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        value: { type: ["string", "number", "boolean"] },
        mode: { type: "string", enum: ["auto", "real", "text", "expression"], default: "auto" },
        rebuild: { type: "boolean", default: true }
      },
      required: ["name", "value"]
    }
  },
  {
    name: "tflex_create_variable",
    description: "Create a variable in the active T-FLEX document.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        value: { type: ["string", "number", "boolean"] },
        mode: { type: "string", enum: ["auto", "real", "text", "expression"], default: "auto" },
        rebuild: { type: "boolean", default: true }
      },
      required: ["name", "value"]
    }
  },
  {
    name: "tflex_rebuild",
    description: "Regenerate/rebuild the active T-FLEX document.",
    inputSchema: { type: "object", properties: { full: { type: "boolean", default: true } } }
  },
  {
    name: "tflex_save",
    description: "Save the active T-FLEX document.",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "tflex_save_as",
    description: "Save the active T-FLEX document to a new path.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"]
    }
  },
  {
    name: "tflex_export",
    description: "Export the active T-FLEX document. Formats: step, pdf, variables, copy.",
    inputSchema: {
      type: "object",
      properties: {
        format: { type: "string" },
        path: { type: "string" }
      },
      required: ["format", "path"]
    }
  },
  ...docsTools,
  ...recipeTools
];

let buffer = Buffer.alloc(0);
let transportMode = null;

process.stdin.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  drainMessages().catch((error) => {
    sendError(null, -32603, error.stack || String(error));
  });
});

async function drainMessages() {
  while (true) {
    const text = buffer.toString("utf8");
    if (/^Content-Length:/i.test(text)) {
      const headerEnd = buffer.indexOf("\r\n\r\n");
      if (headerEnd < 0) return;
      const header = buffer.subarray(0, headerEnd).toString("utf8");
      const match = /^Content-Length:\s*(\d+)/im.exec(header);
      if (!match) throw new Error("Missing Content-Length header");
      const length = Number(match[1]);
      const bodyStart = headerEnd + 4;
      if (buffer.length < bodyStart + length) return;
      const body = buffer.subarray(bodyStart, bodyStart + length).toString("utf8");
      buffer = buffer.subarray(bodyStart + length);
      transportMode = "headers";
      void handleMessage(JSON.parse(body));
      continue;
    }

    const newline = buffer.indexOf("\n");
    if (newline < 0) return;
    const line = buffer.subarray(0, newline).toString("utf8").trim();
    buffer = buffer.subarray(newline + 1);
    if (!line) continue;
    transportMode = "jsonl";
    void handleMessage(JSON.parse(line));
  }
}

async function handleMessage(message) {
  if (!("id" in message)) return;
  try {
    if (message.method === "initialize") {
      return sendResult(message.id, {
        protocolVersion: message.params?.protocolVersion || "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: "tflex-codex-mcp", version: "0.1.0" }
      });
    }
    if (message.method === "ping") {
      return sendResult(message.id, {});
    }
    if (message.method === "tools/list") {
      return sendResult(message.id, { tools });
    }
    if (message.method === "resources/list") {
      return sendResult(message.id, { resources: [] });
    }
    if (message.method === "prompts/list") {
      return sendResult(message.id, { prompts: [] });
    }
    if (message.method === "tools/call") {
      const { name, arguments: args = {} } = message.params || {};
      const result = await callTool(name, args);
      return sendResult(message.id, {
        content: [{ type: "text", text: stringify(result) }]
      });
    }
    sendError(message.id, -32601, `Unknown method: ${message.method}`);
  } catch (error) {
    sendError(message.id, -32603, error.stack || String(error));
  }
}

async function callTool(name, args) {
  const docsResult = await callDocsTool(name, args);
  if (docsResult) return docsResult;

  switch (name) {
    case "tflex_bridge_call":
      return callBridge(args.command, args.args || {});
    case "tflex_bridge_ping":
      return callBridge("ping", {});
    case "tflex_execute_csharp":
      return callBridge("execute_csharp", args);
    case "tflex_launch":
      return launchTflex(args);
    case "tflex_active_document":
      return callBridge("active_document", {});
    case "tflex_open_document":
      return callBridge("open_document", args);
    case "tflex_list_variables":
      return callBridge("list_variables", {});
    case "tflex_set_variable":
      return callBridge("set_variable", args);
    case "tflex_create_variable":
      return callBridge("create_variable", args);
    case "tflex_rebuild":
      return callBridge("rebuild", args);
    case "tflex_save":
      return callBridge("save", {});
    case "tflex_save_as":
      return callBridge("save_as", args);
    case "tflex_export":
      return callBridge("export", args);
    default:
      {
        const recipe = buildRecipeBridgeCall(name, args);
        if (recipe) return callBridge(recipe.command, recipe.args);
      }
      throw new Error(`Unknown tool: ${name}`);
  }
}

async function callBridge(command, args) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch(BRIDGE_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ command, args }),
      signal: controller.signal
    });
    const text = await response.text();
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { raw: text };
    }
    if (!response.ok) {
      throw new Error(`Bridge HTTP ${response.status}: ${stringify(payload)}`);
    }
    return payload;
  } finally {
    clearTimeout(timeout);
  }
}

async function launchTflex(args) {
  const exePath = args.exePath || process.env.TFLEX_EXE_PATH || "C:\\Program Files\\T-FLEX CAD 17\\Program\\TFlexCad.exe";
  if (typeof exePath !== "string" || !/^[a-z]:[\\/]/i.test(exePath) ||
      path.win32.basename(exePath).toLowerCase() !== "tflexcad.exe") {
    throw new Error("Provide an absolute local path to TFlexCad.exe.");
  }
  const launchArgs = args.documentPath ? [args.documentPath] : [];
  const child = spawn(exePath, launchArgs, {
    detached: true,
    stdio: "ignore",
    windowsHide: false,
    shell: false
  });
  await once(child, "spawn");
  child.unref();
  return { ok: true, exePath, args: launchArgs, pid: child.pid };
}

function sendResult(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function sendError(id, code, message) {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

function send(payload) {
  const json = JSON.stringify(payload);
  if (transportMode === "jsonl") {
    process.stdout.write(`${json}\n`);
    return;
  }
  const body = Buffer.from(json, "utf8");
  process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`);
  process.stdout.write(body);
}

function stringify(value) {
  return JSON.stringify(value, null, 2);
}
