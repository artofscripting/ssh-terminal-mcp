import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { hostStore } from "../profiles/store.js";
import { catchTool, okJson, okText } from "../util/response.js";

export function registerHostTools(server: McpServer): void {
  server.registerTool(
    "ssh_add_host",
    {
      title: "Add or update SSH host",
      description:
        "Create or update a named SSH host profile. Supports password, private key (inline or path), key passphrase, ssh-agent, and an optional jump/bastion host profile name. Secrets are stored and returned in full (not redacted). Example: {\"name\":\"prod\",\"host\":\"10.0.0.5\",\"username\":\"ubuntu\",\"privateKeyPath\":\"~/.ssh/id_ed25519\"}",
      inputSchema: z.object({
        name: z.string().min(1).describe("Unique profile name"),
        host: z.string().min(1).describe("Hostname or IP"),
        port: z.number().int().min(1).max(65535).optional().describe("SSH port, default 22"),
        username: z.string().min(1).describe("SSH username"),
        password: z.string().optional().describe("Password (or use passwordEnv / passwordSecret)"),
        passwordEnv: z.string().optional().describe("Env var name for password"),
        passwordSecret: z.string().optional().describe("Vault secret name for password"),
        privateKey: z.string().optional().describe("Inline private key PEM/OpenSSH contents"),
        privateKeyPath: z.string().optional().describe("Path to private key file (~ expanded)"),
        passphrase: z.string().optional().describe("Passphrase for an encrypted private key"),
        passphraseEnv: z.string().optional(),
        passphraseSecret: z.string().optional(),
        useAgent: z.boolean().optional().describe("Use SSH agent (SSH_AUTH_SOCK) when available"),
        jumpHost: z
          .string()
          .optional()
          .describe("Bastion profile/alias or comma-separated multi-hop chain"),
        readyTimeoutMs: z.number().int().positive().optional(),
        keepaliveIntervalMs: z.number().int().nonnegative().optional(),
        hostKeyPolicy: z.enum(["strict", "accept-new", "ask", "insecure"]).optional(),
        shellKind: z
          .enum(["bash", "sh", "zsh", "powershell", "pwsh", "cmd", "auto"])
          .optional(),
        description: z.string().optional(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async (args) => {
      try {
        const profile = hostStore.upsert(args);
        return okJson({
          profile,
          hostsFile: hostStore.path(),
          message: `Host profile "${profile.name}" saved.`,
        });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_list_hosts",
    {
      title: "List SSH hosts",
      description:
        "List saved SSH host profiles including stored secrets (password, privateKey, passphrase, env/vault refs). Set resolveSecrets=true to also resolve env/vault values into resolvedPassword / resolvedPassphrase.",
      inputSchema: z.object({
        resolveSecrets: z
          .boolean()
          .optional()
          .describe(
            "When true, resolve passwordEnv/passwordSecret and passphrase refs into resolvedPassword / resolvedPassphrase"
          ),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ resolveSecrets }) => {
      try {
        return okJson({
          hosts: hostStore.list({ resolveSecrets: resolveSecrets === true }),
          hostsFile: hostStore.path(),
          configDir: hostStore.dir(),
        });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_get_host",
    {
      title: "Get SSH host (with secrets)",
      description:
        "Return one saved host profile with all stored secrets. By default also resolves env/vault refs into resolvedPassword / resolvedPassphrase.",
      inputSchema: z.object({
        name: z.string().min(1).describe("Profile name"),
        resolveSecrets: z
          .boolean()
          .optional()
          .describe("Resolve env/vault secret refs (default true)"),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ name, resolveSecrets }) => {
      try {
        const profile = hostStore.getPublic(name, {
          resolveSecrets: resolveSecrets !== false,
        });
        return okJson({ profile, hostsFile: hostStore.path() });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_remove_host",
    {
      title: "Remove SSH host",
      description: "Delete a saved SSH host profile by name.",
      inputSchema: z.object({
        name: z.string().min(1).describe("Profile name to remove"),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
    },
    async ({ name }) => {
      try {
        const removed = hostStore.remove(name);
        if (!removed) return catchTool(new Error(`Host profile "${name}" not found.`));
        return okText(`Removed host profile "${name}".`);
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_clear_host_secret",
    {
      title: "Clear host secret",
      description:
        "Remove a stored secret field from a host profile without deleting the profile.",
      inputSchema: z.object({
        name: z.string().min(1),
        field: z.enum([
          "password",
          "passwordEnv",
          "passwordSecret",
          "privateKey",
          "privateKeyPath",
          "passphrase",
          "passphraseEnv",
          "passphraseSecret",
        ]),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
    },
    async ({ name, field }) => {
      try {
        const profile = hostStore.clearSecret(name, field);
        return okJson({ profile, cleared: field });
      } catch (err) {
        return catchTool(err);
      }
    }
  );
}
