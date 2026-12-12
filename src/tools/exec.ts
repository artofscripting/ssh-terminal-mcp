import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { MAX_WAIT_MS } from "../constants.js";
import { sshManager } from "../ssh/manager.js";
import { stripAnsi } from "../util/ansi.js";
import { catchTool, okJson } from "../util/response.js";
import { truncateMiddle } from "../util/text.js";

export function registerExecTools(server: McpServer): void {
  server.registerTool(
    "ssh_exec",
    {
      title: "Run remote command",
      description:
        "Execute a one-shot remote command over an existing connection (non-interactive). Working directory and env are optional. For interactive programs, pagers, or stateful shells, use ssh_shell_open instead. SAFETY: reboot/shutdown/rm -rf and similar are blocked unless you set confirm=true (or force=true). Example: {\"connectionId\":\"conn_ab12\",\"command\":\"uname -a\"}. Risky example: {\"connectionId\":\"conn_ab12\",\"command\":\"sudo reboot\",\"confirm\":true}",
      inputSchema: z.object({
        connectionId: z.string().min(1),
        command: z.string().min(1).describe("Shell command to run"),
        confirm: z
          .boolean()
          .optional()
          .describe(
            "Set true to acknowledge and run a safety-flagged command (reboot, shutdown, rm -rf, mkfs, etc.). Required when the safety guard blocks or warns."
          ),
        force: z
          .boolean()
          .optional()
          .describe("Alias for confirm=true — use if your client UI hides optional confirm"),
        cwd: z.string().optional().describe("Remote working directory"),
        env: z.record(z.string(), z.string()).optional().describe("Environment variables"),
        timeoutMs: z
          .number()
          .int()
          .positive()
          .max(MAX_WAIT_MS)
          .optional()
          .describe("Command timeout in ms (default 60000)"),
        pty: z
          .boolean()
          .optional()
          .describe("Allocate a PTY for the command (useful for some CLIs)"),
        stripAnsi: z
          .boolean()
          .optional()
          .describe("Strip ANSI color codes from output (default true)"),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const confirmed = Boolean(args.confirm || args.force);
        const result = await sshManager.exec(args.connectionId, args.command, {
          cwd: args.cwd,
          env: args.env,
          timeoutMs: args.timeoutMs,
          pty: args.pty,
          confirm: confirmed,
        });
        const strip = args.stripAnsi !== false;
        const stdout = strip ? stripAnsi(result.stdout) : result.stdout;
        const stderr = strip ? stripAnsi(result.stderr) : result.stderr;
        return okJson({
          ...result,
          stdout: truncateMiddle(stdout, 100_000),
          stderr: truncateMiddle(stderr, 50_000),
          ok: !result.timedOut && (result.code === 0 || result.code === null),
        });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_system_reboot",
    {
      title: "Reboot remote host",
      description:
        "Reboot the remote machine over an existing connection. Requires confirm=true so clients that hide optional flags still show an explicit acknowledgement. Uses `sudo reboot` by default.",
      inputSchema: z.object({
        connectionId: z.string().min(1),
        confirm: z
          .literal(true)
          .describe("Must be true — acknowledges that the host will reboot and the SSH session will drop"),
        command: z
          .string()
          .optional()
          .describe("Override reboot command (default: sudo reboot)"),
        timeoutMs: z.number().int().positive().max(MAX_WAIT_MS).optional(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ connectionId, confirm, command, timeoutMs }) => {
      try {
        if (confirm !== true) {
          return catchTool(
            new Error('Set confirm=true to reboot (example: {"connectionId":"…","confirm":true}).')
          );
        }
        const result = await sshManager.exec(
          connectionId,
          command?.trim() || "sudo reboot",
          { confirm: true, timeoutMs: timeoutMs ?? 15_000 }
        );
        return okJson({
          ...result,
          message:
            "Reboot issued. Connection will drop; wait for the host to come back, then ssh_connect again.",
        });
      } catch (err) {
        // Connection reset during reboot is expected success.
        const message = err instanceof Error ? err.message : String(err);
        if (/reset|closed|handshake|timed out|EOF|ECONNRESET/i.test(message)) {
          return okJson({
            ok: true,
            rebooting: true,
            message:
              "Connection dropped after reboot command (expected). Wait for the host, then reconnect.",
            detail: message,
          });
        }
        return catchTool(err);
      }
    }
  );
}
