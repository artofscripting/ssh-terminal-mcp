import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import {
  DEFAULT_COLS,
  DEFAULT_ROWS,
  DEFAULT_WAIT_MS,
  MAX_WAIT_MS,
} from "../constants.js";
import { sshManager } from "../ssh/manager.js";
import { catchTool, okJson, okText } from "../util/response.js";
import { truncateMiddle } from "../util/text.js";

export function registerShellTools(server: McpServer): void {
  server.registerTool(
    "ssh_shell_open",
    {
      title: "Open interactive SSH shell",
      description:
        "Open a persistent interactive PTY shell on an existing connection. The session keeps cwd/env/running processes across later write/read/wait calls. Returns sessionId plus the initial greeting/prompt. Typical flow: ssh_shell_open → ssh_shell_write → ssh_shell_wait/ssh_shell_read → ssh_shell_close.",
      inputSchema: z.object({
        connectionId: z.string().min(1),
        cols: z.number().int().min(20).max(500).optional().describe(`Terminal columns (default ${DEFAULT_COLS})`),
        rows: z.number().int().min(5).max(200).optional().describe(`Terminal rows (default ${DEFAULT_ROWS})`),
        term: z.string().optional().describe("TERM value, default xterm-256color"),
        env: z.record(z.string(), z.string()).optional().describe("Extra environment for the shell"),
        idleTimeoutMs: z
          .number()
          .int()
          .nonnegative()
          .optional()
          .describe("Auto-close after this many ms of inactivity (0 = never). Default 30 minutes."),
        label: z.string().optional().describe("Friendly label for this shell"),
        shellKind: z
          .enum(["bash", "sh", "zsh", "powershell", "pwsh", "cmd", "auto"])
          .optional(),
        record: z
          .boolean()
          .optional()
          .describe("Write transcript under recordings/ (default true)"),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const { session, greeting } = await sshManager.openShell(args);
        return okJson({
          session,
          greeting: {
            ...greeting,
            output: truncateMiddle(greeting.output, 20_000),
          },
          tip: "Write with ssh_shell_write, monitor with ssh_shell_wait (pattern/idle), or poll with ssh_shell_read using nextOffset.",
        });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_shell_write",
    {
      title: "Write to SSH shell",
      description:
        "Send text and/or named keys to an open shell session. Use appendEnter=true to press Return after text. Named keys include enter, tab, up/down/left/right, ctrl-c, ctrl-d, ctrl-z, escape, backspace, f1–f12. Escape sequences in data: \\n \\r \\t \\e \\xNN. Example: {\"sessionId\":\"sh_1a2b\",\"data\":\"ls -la\",\"appendEnter\":true}",
      inputSchema: z.object({
        sessionId: z.string().min(1),
        data: z.string().optional().describe("Raw text to send (control escapes supported)"),
        keys: z
          .array(z.string())
          .optional()
          .describe("Named keys to send in order, e.g. [\"ctrl-c\"] or [\"up\",\"enter\"]"),
        appendEnter: z
          .boolean()
          .optional()
          .describe("Append a newline/enter after data (default false)"),
        confirm: z
          .boolean()
          .optional()
          .describe(
            "Set true to acknowledge a safety-flagged command (reboot/shutdown/rm -rf/…). Required when the guard blocks or warns."
          ),
        force: z
          .boolean()
          .optional()
          .describe("Alias for confirm=true — use if your client UI hides optional confirm"),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ sessionId, data, keys, appendEnter, confirm, force }) => {
      try {
        const result = sshManager.shellWrite(
          sessionId,
          data,
          keys,
          appendEnter ?? false,
          Boolean(confirm || force)
        );
        return okJson(result);
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_shell_read",
    {
      title: "Read SSH shell output",
      description:
        "Read buffered output from a shell session. Pass sinceOffset from a previous nextOffset for incremental reads (monitoring). ANSI is stripped by default. Does not block — use ssh_shell_wait to wait for new output or a pattern.",
      inputSchema: z.object({
        sessionId: z.string().min(1),
        sinceOffset: z
          .number()
          .int()
          .nonnegative()
          .optional()
          .describe("Absolute output offset to read from (default 0 = full buffer)"),
        maxChars: z.number().int().positive().optional().describe("Cap returned characters"),
        stripAnsi: z.boolean().optional().describe("Strip ANSI escapes (default true)"),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async (args) => {
      try {
        const result = sshManager.shellRead(args.sessionId, {
          sinceOffset: args.sinceOffset,
          maxChars: args.maxChars,
          stripAnsi: args.stripAnsi,
        });
        return okJson({
          ...result,
          output: truncateMiddle(result.output, 100_000),
        });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_shell_wait",
    {
      title: "Monitor SSH shell output",
      description:
        "Block until the shell produces matching output, goes idle, times out, or closes. Ideal for monitoring long-running commands and interactive prompts. Provide a JS regex pattern and/or idleMs. Returns only output since sinceOffset (default: current end, so you see new data only). Example: after writing \"apt update\", wait with pattern \"done|error|\\\\$\" and timeoutMs 120000.",
      inputSchema: z.object({
        sessionId: z.string().min(1),
        sinceOffset: z
          .number()
          .int()
          .nonnegative()
          .optional()
          .describe("Start offset; default is current end (wait for new output only)"),
        pattern: z
          .string()
          .optional()
          .describe("JavaScript regex (multiline) to match in stripped output"),
        idleMs: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("Succeed when no new output arrives for this many ms (and some output exists)"),
        timeoutMs: z
          .number()
          .int()
          .positive()
          .max(MAX_WAIT_MS)
          .optional()
          .describe(`Max wait time in ms (default ${DEFAULT_WAIT_MS})`),
        stripAnsi: z.boolean().optional(),
        maxChars: z.number().int().positive().optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async (args) => {
      try {
        if (!args.pattern && !args.idleMs) {
          // Default: wait until any new output then brief idle, or timeout.
          args.idleMs = 400;
        }
        const result = await sshManager.shellWait(args.sessionId, {
          sinceOffset: args.sinceOffset,
          pattern: args.pattern,
          idleMs: args.idleMs,
          timeoutMs: args.timeoutMs ?? DEFAULT_WAIT_MS,
          stripAnsi: args.stripAnsi,
          maxChars: args.maxChars,
        });
        return okJson({
          ...result,
          output: truncateMiddle(result.output, 100_000),
        });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_shell_resize",
    {
      title: "Resize SSH shell",
      description: "Change the PTY size of an open shell session.",
      inputSchema: z.object({
        sessionId: z.string().min(1),
        cols: z.number().int().min(20).max(500),
        rows: z.number().int().min(5).max(200),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ sessionId, cols, rows }) => {
      try {
        return okJson({ session: sshManager.shellResize(sessionId, cols, rows) });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_shell_interrupt",
    {
      title: "Interrupt SSH shell",
      description: "Send Ctrl-C (SIGINT) to the remote shell session.",
      inputSchema: z.object({
        sessionId: z.string().min(1),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async ({ sessionId }) => {
      try {
        return okJson({ session: sshManager.shellInterrupt(sessionId) });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_shell_close",
    {
      title: "Close SSH shell",
      description: "Close a single interactive shell session without disconnecting the parent SSH connection.",
      inputSchema: z.object({
        sessionId: z.string().min(1),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
    },
    async ({ sessionId }) => {
      try {
        return okJson({ session: sshManager.shellClose(sessionId) });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_shell_list",
    {
      title: "List SSH shells",
      description: "List open (and recently tracked) interactive shell sessions, optionally filtered by connectionId.",
      inputSchema: z.object({
        connectionId: z.string().optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ connectionId }) => {
      try {
        return okJson({ sessions: sshManager.listShells(connectionId) });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_shell_status",
    {
      title: "SSH shell status",
      description: "Return metadata for one shell session: state, sizes, byte counts, offsets, idle timeout, errors.",
      inputSchema: z.object({
        sessionId: z.string().min(1),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ sessionId }) => {
      try {
        return okJson({ session: sshManager.getShell(sessionId).snapshot() });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_shell_run",
    {
      title: "Run command in SSH shell",
      description:
        "Convenience helper: write a command + Enter to an open shell, then wait for idle output (or an optional pattern). Preserves shell state unlike ssh_exec. Returns the new output chunk.",
      inputSchema: z.object({
        sessionId: z.string().min(1),
        command: z.string().describe("Command text (Enter is appended automatically)"),
        pattern: z.string().optional().describe("Optional regex to wait for"),
        idleMs: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("Idle quiet period that signals completion (default 500)"),
        timeoutMs: z
          .number()
          .int()
          .positive()
          .max(MAX_WAIT_MS)
          .optional()
          .describe(`Max wait (default ${DEFAULT_WAIT_MS})`),
        stripAnsi: z.boolean().optional(),
        confirm: z
          .boolean()
          .optional()
          .describe(
            "Set true to acknowledge a safety-flagged command (reboot/shutdown/rm -rf/…)."
          ),
        force: z
          .boolean()
          .optional()
          .describe("Alias for confirm=true"),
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
        const shell = sshManager.getShell(args.sessionId);
        const since = shell.snapshot().nextOffset;
        sshManager.shellWrite(
          args.sessionId,
          args.command,
          undefined,
          true,
          Boolean(args.confirm || args.force)
        );
        const result = await sshManager.shellWait(args.sessionId, {
          sinceOffset: since,
          pattern: args.pattern,
          idleMs: args.pattern ? args.idleMs : (args.idleMs ?? 500),
          timeoutMs: args.timeoutMs ?? DEFAULT_WAIT_MS,
          stripAnsi: args.stripAnsi,
        });
        return okJson({
          ...result,
          output: truncateMiddle(result.output, 100_000),
          session: shell.snapshot(),
        });
      } catch (err) {
        return catchTool(err);
      }
    }
  );
}
