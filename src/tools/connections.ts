import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { sshManager } from "../ssh/manager.js";
import { catchTool, okJson, okText } from "../util/response.js";

const connectSchema = z.object({
  profile: z.string().optional().describe("Saved host profile name"),
  sshConfigHost: z
    .string()
    .optional()
    .describe("OpenSSH ~/.ssh/config Host alias"),
  host: z.string().optional().describe("Hostname or IP (overrides profile)"),
  port: z.number().int().min(1).max(65535).optional(),
  username: z.string().optional(),
  password: z.string().optional(),
  passwordEnv: z.string().optional().describe("Env var holding the password"),
  passwordSecret: z.string().optional().describe("Vault secret name for password"),
  privateKey: z.string().optional(),
  privateKeyPath: z.string().optional(),
  passphrase: z.string().optional(),
  passphraseEnv: z.string().optional(),
  passphraseSecret: z.string().optional(),
  useAgent: z.boolean().optional(),
  jumpHost: z
    .string()
    .optional()
    .describe("Bastion profile/alias or comma-separated multi-hop chain"),
  readyTimeoutMs: z.number().int().positive().optional(),
  keepaliveIntervalMs: z.number().int().nonnegative().optional(),
  hostKeyPolicy: z
    .enum(["strict", "accept-new", "ask", "insecure"])
    .optional(),
  acceptHostFingerprint: z
    .string()
    .optional()
    .describe("Accept and pin this SHA256 host key fingerprint"),
  shellKind: z
    .enum(["bash", "sh", "zsh", "powershell", "pwsh", "cmd", "auto"])
    .optional(),
  label: z.string().optional(),
  reuse: z
    .boolean()
    .optional()
    .describe("Reuse pooled connection to same target (default true)"),
  autoReconnect: z.boolean().optional(),
  reconnectAttempts: z.number().int().min(0).max(10).optional(),
});

export function registerConnectionTools(server: McpServer): void {
  server.registerTool(
    "ssh_connect",
    {
      title: "Connect over SSH",
      description:
        "Open an SSH connection via profile, sshConfigHost, and/or inline credentials (password/env/vault, key, agent). Supports multi-hop jumpHost, host-key policy, connection pooling, and auto-reconnect. Returns connectionId.",
      inputSchema: connectSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        if (!args.profile && !args.host && !args.sshConfigHost) {
          return catchTool(
            new Error("Provide profile, sshConfigHost, and/or host to connect.")
          );
        }
        const connection = await sshManager.connect(args);
        return okJson({
          connection,
          tip: "Use ssh_shell_open for an interactive terminal, or ssh_exec for one-shot commands. Web UI: /terminal",
        });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_reconnect",
    {
      title: "Reconnect SSH",
      description:
        "Force-reconnect a dropped or live connection (reopens SSH; existing shells are not restored).",
      inputSchema: z.object({ connectionId: z.string().min(1) }),
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async ({ connectionId }) => {
      try {
        return okJson({ connection: await sshManager.reconnect(connectionId) });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_disconnect",
    {
      title: "Disconnect SSH",
      description: "Close an SSH connection, its shells, and its port forwards.",
      inputSchema: z.object({ connectionId: z.string().min(1) }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
    },
    async ({ connectionId }) => {
      try {
        const connection = sshManager.disconnect(connectionId);
        return okJson({ disconnected: true, connection });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_disconnect_all",
    {
      title: "Disconnect all SSH",
      description: "Close every active SSH connection and shell session.",
      inputSchema: z.object({}),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
    },
    async () => {
      try {
        const count = sshManager.disconnectAll();
        return okText(`Disconnected ${count} connection(s).`);
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_list_connections",
    {
      title: "List SSH connections",
      description:
        "List active SSH connections (fingerprint, jump chain, pool key, reconnect count).",
      inputSchema: z.object({}),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async () => {
      try {
        return okJson({ connections: sshManager.listConnections() });
      } catch (err) {
        return catchTool(err);
      }
    }
  );
}
