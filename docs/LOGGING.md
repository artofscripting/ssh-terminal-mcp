# Audit logging

SSH Terminal MCP can stream a structured audit trail of **every action** to a
syslog server. All logs are passed through a secret filter first, so passwords,
private keys, passphrases, API keys and tokens never leave the process in the
clear — each is replaced by an MD5 handle so the same secret can still be
correlated across events for later research.

Logging is **disabled** unless at least one sink is configured.

---

## Enabling it

Set a syslog destination (installer config page, service XML `<env>`, or shell
env). Either a single URL or discrete vars:

| Variable | Default | Meaning |
| --- | --- | --- |
| `SSH_TERMINAL_MCP_SYSLOG` | – | `udp://host:port` / `tcp://host:port`. Convenience form for the three below. |
| `SSH_TERMINAL_MCP_SYSLOG_HOST` | – | Collector host/IP. Setting this (or the URL) turns logging on. |
| `SSH_TERMINAL_MCP_SYSLOG_PORT` | `514` | Collector port. |
| `SSH_TERMINAL_MCP_SYSLOG_PROTOCOL` | `udp` | `udp` or `tcp` (TCP is LF-framed, auto-reconnecting). |
| `SSH_TERMINAL_MCP_SYSLOG_FORMAT` | `rfc5424` | `rfc5424` (structured) or `rfc3164` (BSD). |
| `SSH_TERMINAL_MCP_SYSLOG_FACILITY` | `local0` | Facility name (`local0`…`local7`, `daemon`, …) or number `0`–`23`. |
| `SSH_TERMINAL_MCP_SYSLOG_APP` | `ssh-terminal-mcp` | APP-NAME / tag. |
| `SSH_TERMINAL_MCP_SYSLOG_MAXLEN` | `8000` (udp) / `32000` (tcp) | Max bytes per message; longer messages are truncated. |

Extra sinks (independent of syslog; any one enables logging):

| Variable | Default | Meaning |
| --- | --- | --- |
| `SSH_TERMINAL_MCP_LOG_STDERR` | `0` | `1` also writes each redacted event to stderr (service log). |
| `SSH_TERMINAL_MCP_AUDIT_FILE` | – | Append each redacted event (one JSON line) to this file. |
| `SSH_TERMINAL_MCP_LOG_MAXFIELD` | `4000` | Max length of any one string field in an event (keeps messages small). |
| `SSH_TERMINAL_MCP_LOG_ENTROPY` | `0` | `1` also redacts lone high-entropy tokens (off by default — command output often contains hashes/ids). |

Example:

```bash
SSH_TERMINAL_MCP_SYSLOG=tcp://logs.internal:601
SSH_TERMINAL_MCP_SYSLOG_FORMAT=rfc5424
SSH_TERMINAL_MCP_SYSLOG_FACILITY=local3
```

---

## Wire format

Each message is a standard syslog frame whose MSG is one JSON object.

**RFC 5424:**

```
<PRI>1 2026-12-12T18:04:11.233Z HOST ssh-terminal-mcp 4812 ssh_exec - {"ts":…}
```

- `PRI` = `facility*8 + severity`. Severity is derived from the event level
  (`error`=3, `warning`=4, `notice`=5, `info`=6, `debug`=7).
- MSGID is the tool name (or event name for lifecycle events).

**RFC 3164:**

```
<PRI>Dec 12 18:04:11 HOST ssh-terminal-mcp[4812]: {"ts":…}
```

---

## Standard event schema

Every event shares one envelope; event-specific fields are added on top.

| Field | On | Description |
| --- | --- | --- |
| `ts` | all | ISO-8601 timestamp. |
| `server` | all | `{ "name", "version" }`. |
| `host` | all | OS hostname of the server. |
| `pid` | all | Process id. |
| `event` | all | Dotted event name (see below). |
| `level` | all | `info` \| `warning` \| `error` \| `notice` \| `debug`. |
| `category` | all | Feature area: `connection`, `exec`, `shell`, `sftp`, `forwarding`, `hosts`, `secrets`, `config`, `hostkey`, `recording`, `server`, `web`. |
| `tool` | tool.* / web.write | Tool name. |
| `callId` | tool.* | Correlates a `tool.call` with its `tool.result`. |
| `outcome` | result events | `ok` \| `error`. |
| `durationMs` | tool.result | Handler wall-clock time. |
| `summary` | all | Short human-readable line. |
| `target` | most | Non-secret identifiers: `connectionId`, `sessionId`, `profile`, `host`, `port`, `username`, `path`, `bindPort`, `fingerprint`, … |
| `args` | tool.call / web.write | Redacted tool input. |
| `result` | tool.result (ok) | Redacted result highlights. |
| `error` | tool.result (error) | Error message. |

### Event names

| `event` | When |
| --- | --- |
| `server.start` / `server.stop` | Service lifecycle (HTTP and stdio). |
| `tool.call` | A tool handler is invoked (one per MCP `tools/call`). |
| `tool.result` | That handler returned or threw. |
| `connection.drop` | A live connection dropped (background). |
| `connection.reconnect` | Auto-reconnect succeeded or gave up. |
| `web.write` | A write to the browser `/terminal` page (`tool: terminal_write`). |

### Examples

A connect call (note redacted credentials, retained identifiers):

```json
{
  "ts": "2026-12-12T18:04:11.233Z",
  "server": { "name": "ssh-terminal-mcp", "version": "1.4.0" },
  "host": "ops-box", "pid": 4812,
  "event": "tool.call", "level": "info", "category": "connection",
  "tool": "ssh_connect", "callId": "call_9f2a",
  "summary": "ssh_connect · prod-db",
  "target": { "profile": "prod-db", "host": "10.0.0.5", "port": 22, "username": "deploy" },
  "args": {
    "profile": "prod-db",
    "password": "[REDACTED:password:md5:9ccdf54d8960fa2e243f14f85f7fd510]",
    "passwordEnv": "DEPLOY_PW"
  }
}
```

Its result:

```json
{
  "event": "tool.result", "level": "info", "category": "connection",
  "tool": "ssh_connect", "callId": "call_9f2a",
  "outcome": "ok", "durationMs": 842,
  "summary": "ssh_connect · prod-db → ok",
  "result": { "connection": { "id": "conn_ab12", "host": "10.0.0.5", "ready": true } }
}
```

---

## Secret filter

Redaction runs once over the whole event. Three reinforcing layers:

1. **Known-secret registry** — exact values the server has handled are scrubbed
   as substrings wherever they appear, including inside free-text command
   output. Registered automatically: the HTTP API key, every credential stored
   via `ssh_add_host`, every credential resolved for a connection, and every
   value read from or written to the encrypted vault.
2. **Secret-field redaction** — object keys that always carry a raw secret
   (`password`, `passphrase`, `privateKey`, `resolvedPassword`, `authorization`,
   `apiKey`, `token`, `accessKey`, …) have their value replaced regardless of
   content. Reference-only fields are **not** touched: `passwordEnv`,
   `passwordSecret`, `passphraseEnv`, `passphraseSecret` keep their (non-secret)
   names so the audit trail stays useful.
3. **Pattern detection** — regexes for well-known secret shapes:
   PEM / OpenSSH / PGP private-key blocks, JWTs, Anthropic / OpenAI / GitHub /
   GitLab / Slack / Google / AWS / Stripe / npm keys, `scheme://user:pass@host`
   URL credentials (user kept, password redacted), `Authorization: Bearer|Basic`
   headers, and generic `password=…` / `token: …` assignments. An optional
   Shannon-entropy heuristic (`SSH_TERMINAL_MCP_LOG_ENTROPY=1`) catches lone
   high-entropy tokens.

### The placeholder

Every redaction leaves:

```
[REDACTED:<kind>:md5:<32-hex>]
```

- `<kind>` labels what matched (`password`, `privatekey`, `api-key`,
  `anthropic-key`, `url-credentials`, `assignment`, …).
- `<32-hex>` is `md5(secret)` — a stable, non-reversible handle. Identical
  secrets produce identical handles, so you can track a leaked credential across
  many events, hosts and time, and later confirm a candidate value by comparing
  its MD5 — without the plaintext ever being logged.

> The filter is defense-in-depth, not a cryptographic guarantee. MD5 is used as
> a correlation handle, **not** for security. Keep the syslog path on a trusted
> network; for untrusted links use TCP to a collector you control.

---

## Testing

```bash
npm run test:logging
```

Spins a local UDP listener, emits events containing realistic secrets, and
asserts the framing is valid and every secret is replaced by its MD5 placeholder
while non-secret identifiers are retained.
