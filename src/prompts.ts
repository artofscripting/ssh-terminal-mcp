import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";

export function registerPrompts(server: McpServer): void {
  server.registerPrompt(
    "ssh_session_playbook",
    {
      title: "SSH session playbook",
      description:
        "Step-by-step guidance for connecting, opening a monitored interactive shell, running commands, and cleaning up.",
      argsSchema: z.object({
        hostHint: z
          .string()
          .optional()
          .describe("Optional host/profile name to mention in the playbook"),
      }),
    },
    ({ hostHint }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              "Use the ssh-terminal MCP tools to operate a remote shell safely:",
              "",
              "1. ssh_list_hosts — see saved profiles" +
                (hostHint ? ` (looking for "${hostHint}")` : ""),
              "2. ssh_add_host — save credentials if needed (password, privateKeyPath, or useAgent)",
              "3. ssh_connect — open a connection; keep the connectionId",
              "4. ssh_shell_open — start an interactive PTY; keep the sessionId and greeting.nextOffset",
              "5. Prefer ssh_shell_run for ordinary commands (preserves cwd/env)",
              "6. For long jobs: ssh_shell_write then ssh_shell_wait with a pattern or idleMs; poll with ssh_shell_read using sinceOffset=nextOffset",
              "7. Use ssh_shell_interrupt (Ctrl-C) if a command hangs",
              "8. ssh_shell_close then ssh_disconnect when finished",
              "",
              "Never echo secrets into the shell history if avoidable; prefer key files over pasting private keys.",
            ].join("\n"),
          },
        },
      ],
    })
  );
}
