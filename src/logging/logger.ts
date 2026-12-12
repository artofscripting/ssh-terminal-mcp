import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SERVER_NAME, SERVER_VERSION } from "../constants.js";
import { redactValue } from "./redact.js";
import {
  parseFacility,
  SEVERITY,
  SyslogTransport,
  type SeverityName,
  type SyslogFormat,
  type SyslogProtocol,
  type SyslogTarget,
} from "./syslog.js";

/**
 * Standard audit event. Every tool call, every connection lifecycle change and
 * every out-of-band action (web terminal writes, server start/stop) is emitted
 * as one of these, redacted, and forwarded to syslog.
 *
 * Wire shape (JSON in the syslog MSG field):
 *   {
 *     "ts":        ISO-8601 timestamp,
 *     "server":    { "name", "version" },
 *     "host":      OS hostname,
 *     "pid":       process id,
 *     "event":     dotted event name  (tool.call | tool.result | server.start | web.write | …),
 *     "level":     info | warning | error | debug,
 *     "category":  connection | exec | shell | sftp | forwarding | hosts | secrets | config | hostkey | recording | server | web,
 *     "tool":      tool name           (tool.* events),
 *     "outcome":   ok | error          (result events),
 *     "durationMs": number             (result events),
 *     "callId":    correlates a tool.call with its tool.result,
 *     "summary":   short human-readable line,
 *     "target":    non-secret identifiers (connectionId, sessionId, profile, host, port, user, path, …),
 *     "args":      redacted tool input  (call events),
 *     "result":    redacted tool output highlights (result events),
 *     "error":     message              (error results)
 *   }
 */
export interface AuditEvent {
  event: string;
  level?: SeverityName;
  category?: string;
  tool?: string;
  outcome?: "ok" | "error";
  durationMs?: number;
  callId?: string;
  summary?: string;
  target?: Record<string, unknown>;
  args?: unknown;
  result?: unknown;
  error?: string;
  [extra: string]: unknown;
}

interface LoggerConfig {
  enabled: boolean;
  target?: SyslogTarget;
  echoStderr: boolean;
  auditFile?: string;
  entropy: boolean;
  maxStringLen: number;
  maxMessageBytes: number;
}

function envBool(name: string, fallback = false): boolean {
  const v = process.env[name]?.trim().toLowerCase();
  if (v === undefined || v === "") return fallback;
  return v === "1" || v === "true" || v === "yes" || v === "on";
}

function envInt(name: string, fallback: number): number {
  const n = Number(process.env[name]?.trim());
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/**
 * Resolve the syslog destination from env. Either a single URL
 *   SSH_TERMINAL_MCP_SYSLOG=udp://10.0.0.5:514
 * or the discrete vars (_HOST/_PORT/_PROTOCOL). A bare host:port or host also works.
 */
function resolveTarget(): SyslogTarget | undefined {
  const url = process.env.SSH_TERMINAL_MCP_SYSLOG?.trim();
  let host = process.env.SSH_TERMINAL_MCP_SYSLOG_HOST?.trim();
  let port = process.env.SSH_TERMINAL_MCP_SYSLOG_PORT?.trim();
  let protocol = process.env.SSH_TERMINAL_MCP_SYSLOG_PROTOCOL?.trim().toLowerCase();

  if (url) {
    const m = url.match(/^(?:(udp|tcp|tls|tcp\+tls):\/\/)?\[?([^\]\s/]+?)\]?(?::(\d+))?\/?$/i);
    if (m) {
      if (m[1] && !protocol) protocol = m[1].toLowerCase();
      if (!host) host = m[2];
      if (!port && m[3]) port = m[3];
    }
  }

  if (!host) return undefined;

  const proto: SyslogProtocol = protocol === "tcp" || protocol === "tcp+tls" || protocol === "tls" ? "tcp" : "udp";
  const format = (process.env.SSH_TERMINAL_MCP_SYSLOG_FORMAT?.trim().toLowerCase() === "rfc3164"
    ? "rfc3164"
    : "rfc5424") as SyslogFormat;
  const maxMessageBytes = envInt(
    "SSH_TERMINAL_MCP_SYSLOG_MAXLEN",
    proto === "udp" ? 8000 : 32000
  );

  return {
    host,
    port: port ? Number(port) : 514,
    protocol: proto,
    format,
    facility: parseFacility(process.env.SSH_TERMINAL_MCP_SYSLOG_FACILITY, 16),
    appName: process.env.SSH_TERMINAL_MCP_SYSLOG_APP?.trim() || SERVER_NAME,
    hostname: os.hostname() || "-",
    maxMessageBytes,
  };
}

function loadConfig(): LoggerConfig {
  const target = resolveTarget();
  const auditFile = process.env.SSH_TERMINAL_MCP_AUDIT_FILE?.trim() || undefined;
  const echoStderr = envBool("SSH_TERMINAL_MCP_LOG_STDERR", false);
  return {
    enabled: Boolean(target) || echoStderr || Boolean(auditFile),
    target,
    echoStderr,
    auditFile,
    entropy: envBool("SSH_TERMINAL_MCP_LOG_ENTROPY", false),
    maxStringLen: envInt("SSH_TERMINAL_MCP_LOG_MAXFIELD", 4000),
    maxMessageBytes: target?.maxMessageBytes ?? 32000,
  };
}

const LEVEL_SEVERITY: Record<SeverityName, number> = {
  emergency: SEVERITY.emergency,
  alert: SEVERITY.alert,
  critical: SEVERITY.critical,
  error: SEVERITY.error,
  warning: SEVERITY.warning,
  notice: SEVERITY.notice,
  info: SEVERITY.info,
  debug: SEVERITY.debug,
};

export class AuditLogger {
  private config: LoggerConfig;
  private transport?: SyslogTransport;

  constructor() {
    this.config = loadConfig();
    if (this.config.target) {
      this.transport = new SyslogTransport(this.config.target);
    }
  }

  /** Re-read env (used by tests / explicit reconfiguration). */
  reconfigure(): void {
    this.transport?.close();
    this.transport = undefined;
    this.config = loadConfig();
    if (this.config.target) this.transport = new SyslogTransport(this.config.target);
  }

  get enabled(): boolean {
    return this.config.enabled;
  }

  describeTarget(): string {
    const t = this.config.target;
    if (!t) return "off";
    return `${t.protocol}://${t.host}:${t.port} (${t.format}, facility ${t.facility})`;
  }

  log(event: AuditEvent): void {
    if (!this.config.enabled) return;
    try {
      const level: SeverityName = event.level ?? (event.outcome === "error" ? "error" : "info");
      const envelope: Record<string, unknown> = {
        ts: new Date().toISOString(),
        server: { name: SERVER_NAME, version: SERVER_VERSION },
        host: os.hostname(),
        pid: process.pid,
        ...event,
        level,
      };

      const redacted = redactValue(envelope, {
        maxStringLen: this.config.maxStringLen,
        entropy: this.config.entropy,
      }) as Record<string, unknown>;

      const json = JSON.stringify(redacted);
      const msgId = event.tool ?? event.event;

      if (this.transport) {
        this.transport.send(LEVEL_SEVERITY[level], json, msgId);
      }
      if (this.config.echoStderr) {
        process.stderr.write(`[audit] ${json}\n`);
      }
      if (this.config.auditFile) {
        try {
          fs.appendFileSync(this.config.auditFile, `${json}\n`);
        } catch {
          /* ignore audit-file errors */
        }
      }
    } catch {
      /* logging must never throw */
    }
  }

  close(): void {
    this.transport?.close();
    this.transport = undefined;
  }
}

export const auditLog = new AuditLogger();

/** Ensure the audit-file directory exists (best-effort). Call once at startup. */
export function prepareAuditFile(): void {
  const file = process.env.SSH_TERMINAL_MCP_AUDIT_FILE?.trim();
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  } catch {
    /* ignore */
  }
}
