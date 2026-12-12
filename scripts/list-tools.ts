/**
 * Spawn the server briefly and list tools via a raw initialize + tools/list exchange.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const entry = path.join(root, "dist", "index.js");

const child = spawn(process.execPath, [entry], {
  stdio: ["pipe", "pipe", "pipe"],
  cwd: root,
  env: { ...process.env, TRANSPORT: "stdio" },
});

let stdout = "";
child.stdout.setEncoding("utf8");
child.stdout.on("data", (chunk: string) => {
  stdout += chunk;
});
child.stderr.setEncoding("utf8");
child.stderr.on("data", (chunk: string) => {
  // banner only
  if (!chunk.includes("running on stdio")) {
    process.stderr.write(chunk);
  }
});

function send(msg: object): void {
  child.stdin.write(JSON.stringify(msg) + "\n");
}

send({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "list-tools", version: "0.0.0" },
  },
});

await sleep(500);
send({ jsonrpc: "2.0", method: "notifications/initialized" });
send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
send({ jsonrpc: "2.0", id: 3, method: "resources/list" });
send({ jsonrpc: "2.0", id: 4, method: "resources/templates/list" });
send({ jsonrpc: "2.0", id: 5, method: "prompts/list" });

await sleep(1000);
child.kill();

const lines = stdout
  .split("\n")
  .map((l) => l.trim())
  .filter(Boolean)
  .map((l) => JSON.parse(l) as { id?: number; result?: unknown; error?: unknown });

const tools = lines.find((l) => l.id === 2)?.result as
  | { tools?: { name: string }[] }
  | undefined;
const resources = lines.find((l) => l.id === 3)?.result as
  | { resources?: { uri: string }[] }
  | undefined;
const templates = lines.find((l) => l.id === 4)?.result as
  | { resourceTemplates?: { uriTemplate: string }[] }
  | undefined;
const prompts = lines.find((l) => l.id === 5)?.result as
  | { prompts?: { name: string }[] }
  | undefined;

const toolNames = (tools?.tools ?? []).map((t) => t.name).sort();
console.error(`tools (${toolNames.length}): ${toolNames.join(", ")}`);
console.error(
  `resources: ${(resources?.resources ?? []).map((r) => r.uri).join(", ")}`
);
console.error(
  `templates: ${(templates?.resourceTemplates ?? []).map((t) => t.uriTemplate).join(", ")}`
);
console.error(
  `prompts: ${(prompts?.prompts ?? []).map((p) => p.name).join(", ")}`
);

if (toolNames.length < 20) {
  throw new Error(`Expected at least 20 tools, got ${toolNames.length}`);
}
console.error("list-tools ok");

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
