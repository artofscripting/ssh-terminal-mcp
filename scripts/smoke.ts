/**
 * Lightweight self-check: starts the server over stdio is out of scope here.
 * This script validates modules load and host store round-trips.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { OutputBuffer } from "../src/util/buffer.js";
import { stripAnsi } from "../src/util/ansi.js";
import { decodeControlEscapes, resolveKey } from "../src/util/text.js";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

const buf = new OutputBuffer(100);
buf.append("hello ");
buf.append("world");
const r1 = buf.read(0);
assert(r1.text === "hello world", "buffer read failed");
buf.append("!".repeat(200));
const r2 = buf.read(0);
assert(r2.truncated || r2.text.length <= 100, "buffer should trim");

assert(stripAnsi("\u001b[31mred\u001b[0m") === "red", "ansi strip failed");
assert(decodeControlEscapes("a\\nb") === "a\nb", "escape decode failed");
assert(resolveKey("ctrl-c") === "\u0003", "key resolve failed");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ssh-terminal-mcp-"));
process.env.SSH_TERMINAL_MCP_HOME = tmp;

const { hostStore } = await import("../src/profiles/store.js");
hostStore.upsert({
  name: "demo",
  host: "127.0.0.1",
  username: "test",
  password: "secret",
});
const listed = hostStore.list();
assert(listed.length === 1, "expected one host");
assert(listed[0]?.hasPassword === true, "password flag missing");
assert(listed[0]?.password === "secret", "password should be returned (not stripped)");
const got = hostStore.getPublic("demo", { resolveSecrets: true });
assert(got.resolvedPassword === "secret", "resolvedPassword missing");
hostStore.remove("demo");
assert(hostStore.list().length === 0, "remove failed");

console.error("smoke ok");
