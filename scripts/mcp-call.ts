/**
 * Minimal Streamable-HTTP MCP tool caller for local smoke/ops.
 * Usage: npx tsx scripts/mcp-call.ts <toolName> '<json-args>'
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const base = process.env.MCP_URL ?? "http://127.0.0.1:5500/mcp";
const tool = process.argv[2];
const argsJson = process.argv[3] ?? "{}";

if (!tool) {
  console.error("Usage: mcp-call <toolName> '<json-args>'");
  process.exit(1);
}

function resolveApiKey(): string {
  const fromEnv = process.env.SSH_TERMINAL_MCP_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  const home =
    process.env.SSH_TERMINAL_MCP_HOME?.trim() ||
    path.join(os.homedir(), ".ssh-terminal-mcp");
  const file = path.join(home, "api-key");
  if (fs.existsSync(file)) {
    const key = fs.readFileSync(file, "utf8").trim();
    if (key) return key;
  }
  throw new Error(
    "No API key. Set SSH_TERMINAL_MCP_API_KEY or ensure ~/.ssh-terminal-mcp/api-key exists."
  );
}

const apiKey = resolveApiKey();
const args = JSON.parse(argsJson) as Record<string, unknown>;

function parseRpc(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const dataLine = trimmed
    .split(/\r?\n/)
    .find((l) => l.startsWith("data: "));
  const jsonText = dataLine ? dataLine.slice(6) : trimmed;
  return JSON.parse(jsonText);
}

async function post(body: unknown): Promise<unknown> {
  const res = await fetch(base, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 500)}`);
  }
  return parseRpc(text);
}

// Stateless handler: initialize then call on same "logical" client is optional;
// call tools/call directly — factory builds a fresh server per request.
const call = (await post({
  jsonrpc: "2.0",
  id: 1,
  method: "tools/call",
  params: { name: tool, arguments: args },
})) as {
  result?: { content?: Array<{ type: string; text?: string }>; isError?: boolean };
  error?: { message: string; data?: unknown };
} | null;

if (!call) {
  console.error("Empty MCP response");
  process.exit(1);
}
if (call.error) {
  console.error(call.error.message);
  if (call.error.data) console.error(JSON.stringify(call.error.data, null, 2));
  process.exit(1);
}
const text =
  call.result?.content?.map((c) => c.text ?? "").join("\n") ??
  JSON.stringify(call, null, 2);
console.log(text);
if (call.result?.isError) process.exit(2);
