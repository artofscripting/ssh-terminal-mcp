/**
 * Audit-logging tests: secret redaction + syslog framing.
 * Run with:  npm run test:logging   (tsx scripts/test-logging.ts)
 *
 * Spins a local UDP syslog listener, emits events containing real-looking
 * secrets through the audit logger, and asserts every secret is replaced by an
 * `[REDACTED:<kind>:md5:<hex>]` placeholder while non-secret identifiers remain.
 */
import crypto from "node:crypto";
import dgram from "node:dgram";

const md5 = (s: string) => crypto.createHash("md5").update(s, "utf8").digest("hex");
const PORT = 15599;

async function main(): Promise<void> {
  const received: string[] = [];
  const sock = dgram.createSocket("udp4");
  sock.on("message", (b) => received.push(b.toString("utf8")));
  await new Promise<void>((r) => sock.bind(PORT, "127.0.0.1", r));

  process.env.SSH_TERMINAL_MCP_SYSLOG = `udp://127.0.0.1:${PORT}`;
  process.env.SSH_TERMINAL_MCP_SYSLOG_FORMAT = "rfc5424";
  process.env.SSH_TERMINAL_MCP_SYSLOG_FACILITY = "local0";

  const { registerSecret } = await import("../src/logging/redact.js");
  const { auditLog } = await import("../src/logging/logger.js");

  const PASSWORD = "S3cr3t-P@ssw0rd!demo";
  const PEM =
    "-----BEGIN OPENSSH PRIVATE KEY-----\nAAAABBBBCCCCDDDD\n-----END OPENSSH PRIVATE KEY-----";
  const API_KEY = "EXAMPLE-fake-test-api-key-000000000000000000";
  registerSecret(API_KEY, "api-key");

  auditLog.log({
    event: "tool.call",
    category: "connection",
    tool: "ssh_connect",
    callId: "call_test",
    args: {
      profile: "demo",
      host: "203.0.113.9",
      username: "root",
      password: PASSWORD,
      privateKey: PEM,
      passwordEnv: "PW_VAR",
      passwordSecret: "vault/demo",
    },
  });
  auditLog.log({
    event: "tool.result",
    category: "exec",
    tool: "ssh_exec",
    callId: "call_test2",
    outcome: "ok",
    result: {
      code: 0,
      stdout: [
        `echoed password ${PASSWORD}`,
        "ANTHROPIC_API_KEY=sk-ant-api03-ZZZZZZZZZZZZZZZZZZZZZZ",
        "aws id AKIAIOSFODNN7EXAMPLE",
        "url mysql://svc:TopSecretDbPass@db:3306/x",
        `Authorization: Bearer ${API_KEY}`,
      ].join("\n"),
    },
  });

  await new Promise((r) => setTimeout(r, 300));
  sock.close();
  auditLog.close();

  const all = received.join("\n");
  let failures = 0;
  const check = (cond: boolean, label: string) => {
    if (!cond) failures++;
    console.log(`${cond ? "ok  " : "FAIL"} - ${label}`);
  };

  check(received.length >= 2, `received ${received.length} datagrams`);
  check(/^<\d+>1 \d{4}-\d{2}-\d{2}T/.test(received[0] ?? ""), "RFC5424 framing");
  for (const d of received) {
    try {
      JSON.parse(d.slice(d.indexOf("{")));
    } catch {
      check(false, "MSG is JSON");
    }
  }
  check(!all.includes(PASSWORD), "password absent");
  check(all.includes(`[REDACTED:password:md5:${md5(PASSWORD)}]`), "password -> md5 placeholder");
  check(!all.includes("AAAABBBBCCCCDDDD"), "private key body absent");
  check(all.includes("[REDACTED:privatekey:md5:"), "privateKey -> placeholder");
  check(all.includes('"passwordEnv":"PW_VAR"'), "reference field passwordEnv kept");
  check(all.includes('"passwordSecret":"vault/demo"'), "reference field passwordSecret kept");
  check(!all.includes("AKIAIOSFODNN7EXAMPLE"), "AWS key absent");
  check(!all.includes("TopSecretDbPass"), "URL password absent");
  check(all.includes("mysql://svc:[REDACTED:url-credentials:md5:"), "URL creds redacted, user kept");
  check(all.includes(`[REDACTED:api-key:md5:${md5(API_KEY)}]`), "api key -> md5 placeholder");
  check(all.includes('"host":"203.0.113.9"'), "non-secret host retained");

  console.log(`\n${failures === 0 ? "PASS" : `${failures} FAILURE(S)`}`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
