import type { McpServer } from "@modelcontextprotocol/server";
import { shortId } from "../util/ids.js";
import { auditLog, type AuditEvent } from "./logger.js";
import { registerSecret } from "./redact.js";

/** Tool name -> feature category, for consistent indexing in the log stream. */
const TOOL_CATEGORY: Record<string, string> = {
  // connection
  ssh_connect: "connection",
  ssh_reconnect: "connection",
  ssh_disconnect: "connection",
  ssh_disconnect_all: "connection",
  ssh_list_connections: "connection",
  // exec
  ssh_exec: "exec",
  ssh_system_reboot: "exec",
  // shell
  ssh_shell_open: "shell",
  ssh_shell_write: "shell",
  ssh_shell_read: "shell",
  ssh_shell_wait: "shell",
  ssh_shell_resize: "shell",
  ssh_shell_interrupt: "shell",
  ssh_shell_close: "shell",
  ssh_shell_list: "shell",
  ssh_shell_status: "shell",
  ssh_shell_run: "shell",
  // sftp
  sftp_list: "sftp",
  sftp_read: "sftp",
  sftp_write: "sftp",
  sftp_download: "sftp",
  sftp_upload: "sftp",
  sftp_mkdir: "sftp",
  sftp_remove: "sftp",
  // forwarding
  ssh_forward_local: "forwarding",
  ssh_forward_remote: "forwarding",
  ssh_forward_dynamic: "forwarding",
  ssh_forward_list: "forwarding",
  ssh_forward_close: "forwarding",
  // hosts
  ssh_add_host: "hosts",
  ssh_list_hosts: "hosts",
  ssh_get_host: "hosts",
  ssh_remove_host: "hosts",
  ssh_clear_host_secret: "hosts",
  // config
  ssh_config_list: "config",
  ssh_config_show: "config",
  ssh_config_import: "config",
  ssh_config_import_all: "config",
  // security / vault / hostkeys / recordings
  ssh_hostkey_list: "hostkey",
  ssh_hostkey_lookup: "hostkey",
  ssh_hostkey_accept: "hostkey",
  ssh_secret_set: "secrets",
  ssh_secret_list: "secrets",
  ssh_secret_get: "secrets",
  ssh_secret_remove: "secrets",
  ssh_safety_get: "config",
  ssh_safety_set: "config",
  ssh_recording_list: "recording",
  ssh_recording_read: "recording",
};

/** Extra secret-bearing argument keys per tool (generic field names). */
const SECRET_ARG_KEYS: Record<string, string[]> = {
  ssh_secret_set: ["value"],
};

/** Non-secret identifier keys worth surfacing into `target` for quick filtering. */
const TARGET_KEYS = [
  "connectionId",
  "sessionId",
  "forwardId",
  "profile",
  "sshConfigHost",
  "alias",
  "name",
  "host",
  "port",
  "username",
  "jumpHost",
  "field",
  "path",
  "remotePath",
  "localPath",
  "bindHost",
  "bindPort",
  "targetHost",
  "targetPort",
  "localHost",
  "localPort",
  "type",
  "label",
];

function pickTarget(args: unknown): Record<string, unknown> | undefined {
  if (!args || typeof args !== "object") return undefined;
  const src = args as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of TARGET_KEYS) {
    if (src[k] !== undefined && src[k] !== null && src[k] !== "") out[k] = src[k];
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Join an MCP tool result's text content and try to parse it as JSON. */
function resultPayload(result: unknown): { parsed?: unknown; text?: string } {
  const content = (result as { content?: Array<{ type?: string; text?: string }> })?.content;
  if (!Array.isArray(content)) return {};
  const text = content
    .filter((c) => c?.type === "text" && typeof c.text === "string")
    .map((c) => c.text as string)
    .join("\n");
  if (!text) return {};
  try {
    return { parsed: JSON.parse(text), text };
  } catch {
    return { text };
  }
}

function summarize(tool: string, args: Record<string, unknown>, phase: "call" | "result", outcome?: string): string {
  const parts: string[] = [tool];
  if (typeof args.profile === "string") parts.push(args.profile);
  else if (typeof args.host === "string") parts.push(String(args.host));
  else if (typeof args.connectionId === "string") parts.push(String(args.connectionId));
  else if (typeof args.sessionId === "string") parts.push(String(args.sessionId));
  if (typeof args.command === "string") {
    const cmd = args.command.length > 120 ? `${args.command.slice(0, 120)}…` : args.command;
    parts.push(`cmd=${cmd}`);
  }
  if (typeof args.remotePath === "string") parts.push(String(args.remotePath));
  else if (typeof args.path === "string") parts.push(String(args.path));
  if (phase === "result" && outcome) parts.push(`→ ${outcome}`);
  return parts.join(" · ");
}

/**
 * Wrap `server.registerTool` so every tool invocation emits a standard
 * `tool.call` + `tool.result` pair to the audit log. Install BEFORE any tools
 * are registered. Secrets are stripped by the logger's redaction layer.
 */
export function instrumentToolLogging(server: McpServer): void {
  if (!auditLog.enabled) return;
  const original = server.registerTool.bind(server) as (
    name: string,
    config: unknown,
    cb: (...a: unknown[]) => unknown
  ) => unknown;

  (server as unknown as { registerTool: unknown }).registerTool = (
    name: string,
    config: unknown,
    cb: (...a: unknown[]) => unknown
  ) => {
    const hasInput = Boolean((config as { inputSchema?: unknown })?.inputSchema);
    const category = TOOL_CATEGORY[name] ?? "tool";

    const wrapped = async (...callArgs: unknown[]) => {
      const rawArgs = (hasInput ? callArgs[0] : {}) as Record<string, unknown>;
      const args = rawArgs && typeof rawArgs === "object" ? rawArgs : {};
      const callId = shortId("call");
      const started = Date.now();

      // Register inline secrets so the logger's single redaction pass (and any
      // later command output that echoes them) scrubs them everywhere.
      for (const key of ["password", "passphrase", "privateKey"]) {
        if (typeof args[key] === "string") registerSecret(args[key] as string, key.toLowerCase());
      }
      for (const key of SECRET_ARG_KEYS[name] ?? []) {
        if (typeof args[key] === "string") registerSecret(args[key] as string, "vault-value");
      }

      // Pass raw values; auditLog.log() redacts the whole envelope exactly once.
      const base: AuditEvent = {
        event: "tool.call",
        category,
        tool: name,
        callId,
        target: pickTarget(args),
        summary: summarize(name, args, "call"),
        args,
      };
      auditLog.log(base);

      try {
        const result = await cb(...callArgs);
        const isError = Boolean((result as { isError?: boolean })?.isError);
        const { parsed, text } = resultPayload(result);
        auditLog.log({
          event: "tool.result",
          category,
          tool: name,
          callId,
          outcome: isError ? "error" : "ok",
          level: isError ? "warning" : "info",
          durationMs: Date.now() - started,
          target: pickTarget(args),
          summary: summarize(name, args, "result", isError ? "error" : "ok"),
          ...(isError ? { error: text ?? "tool error" } : { result: parsed ?? text }),
        });
        return result;
      } catch (err) {
        auditLog.log({
          event: "tool.result",
          category,
          tool: name,
          callId,
          outcome: "error",
          level: "error",
          durationMs: Date.now() - started,
          target: pickTarget(args),
          summary: summarize(name, args, "result", "error"),
          error: err instanceof Error ? err.message : String(err),
        });
        throw err;
      }
    };

    return original(name, config, wrapped as never);
  };
}
