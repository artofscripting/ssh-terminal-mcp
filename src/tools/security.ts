import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { secretVault } from "../secrets/vault.js";
import {
  listPinnedHosts,
  lookupHostKey,
  pinHostKey,
} from "../ssh/known-hosts.js";
import { sshManager } from "../ssh/manager.js";
import {
  getSafetySettings,
  updateSafetySettings,
} from "../ssh/safety.js";
import { catchTool, okJson, okText } from "../util/response.js";

export function registerSecurityTools(server: McpServer): void {
  server.registerTool(
    "ssh_hostkey_list",
    {
      title: "List pinned host keys",
      description: "List host keys pinned in the MCP known_hosts file.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async () => {
      try {
        return okJson({ hosts: listPinnedHosts() });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_hostkey_lookup",
    {
      title: "Lookup host key",
      description: "Look up a known host key fingerprint for host:port.",
      inputSchema: z.object({
        host: z.string().min(1),
        port: z.number().int().min(1).max(65535).optional(),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ host, port }) => {
      try {
        const found = lookupHostKey(host, port ?? 22);
        return okJson({ host, port: port ?? 22, found: found ?? null });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_hostkey_accept",
    {
      title: "Pin host key",
      description:
        "Pin a host key fingerprint into known_hosts. Use after an ask/unknown host key rejection. Provide base64 key material from the error when available, or reconnect with acceptHostFingerprint.",
      inputSchema: z.object({
        host: z.string().min(1),
        port: z.number().int().optional(),
        fingerprintSha256: z.string().min(1),
        keyType: z.string().optional().describe("e.g. ssh-ed25519, ssh-rsa"),
        base64Key: z
          .string()
          .optional()
          .describe("Raw host key base64; required to persist a real known_hosts entry"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (args) => {
      try {
        if (!args.base64Key) {
          return okJson({
            pinned: false,
            message:
              "Provide base64Key to persist. Alternatively call ssh_connect with acceptHostFingerprint set to the SHA256 fingerprint from the error (policy accept-new/ask).",
            fingerprintSha256: args.fingerprintSha256,
          });
        }
        pinHostKey({
          host: args.host,
          port: args.port ?? 22,
          keyType: args.keyType ?? "ssh-ed25519",
          fingerprintSha256: args.fingerprintSha256.replace(/^SHA256:/i, ""),
          base64Key: args.base64Key,
        });
        return okText(
          `Pinned ${args.host}:${args.port ?? 22} SHA256:${args.fingerprintSha256}`
        );
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_secret_set",
    {
      title: "Store secret in vault",
      description:
        "Store a named secret in the local encrypted vault (machine-bound). Reference it from hosts via passwordSecret / passphraseSecret.",
      inputSchema: z.object({
        name: z.string().min(1),
        value: z.string().min(1),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ name, value }) => {
      try {
        secretVault.set(name, value);
        return okJson({ stored: name, vault: secretVault.path() });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_secret_list",
    {
      title: "List vault secrets",
      description:
        "List secrets in the encrypted vault. By default returns names only; set includeValues=true to return decrypted values.",
      inputSchema: z.object({
        includeValues: z
          .boolean()
          .optional()
          .describe("When true, include decrypted secret values"),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ includeValues }) => {
      try {
        const names = secretVault.list();
        if (!includeValues) {
          return okJson({ secrets: names, vault: secretVault.path() });
        }
        const secrets = Object.fromEntries(
          names.map((name) => [name, secretVault.get(name)])
        );
        return okJson({ secrets, vault: secretVault.path() });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_secret_get",
    {
      title: "Get vault secret",
      description: "Retrieve a decrypted secret value from the encrypted vault by name.",
      inputSchema: z.object({
        name: z.string().min(1).describe("Secret name"),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ name }) => {
      try {
        return okJson({
          name,
          value: secretVault.get(name),
          vault: secretVault.path(),
        });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_secret_remove",
    {
      title: "Remove vault secret",
      description: "Delete a named secret from the encrypted vault.",
      inputSchema: z.object({ name: z.string().min(1) }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    async ({ name }) => {
      try {
        const removed = secretVault.remove(name);
        if (!removed) return catchTool(new Error(`Secret "${name}" not found.`));
        return okText(`Removed secret "${name}".`);
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_safety_get",
    {
      title: "Get safety settings",
      description: "Show destructive-command guard settings (enabled, allowlist, denylist).",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async () => okJson(getSafetySettings())
  );

  server.registerTool(
    "ssh_safety_set",
    {
      title: "Update safety settings",
      description:
        "Enable/disable destructive-command guards and update allowlist/denylist substrings.",
      inputSchema: z.object({
        enabled: z.boolean().optional(),
        allowlist: z.array(z.string()).optional(),
        denylist: z.array(z.string()).optional(),
      }),
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async (args) => {
      try {
        return okJson(updateSafetySettings(args));
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_recording_list",
    {
      title: "List session recordings",
      description: "List shell transcript recordings under the recordings directory.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async () => {
      try {
        return okJson({ recordings: sshManager.recordings() });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_recording_read",
    {
      title: "Read session recording",
      description: "Read a shell transcript by session id.",
      inputSchema: z.object({
        sessionId: z.string().min(1),
        maxBytes: z.number().int().positive().optional(),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ sessionId, maxBytes }) => {
      try {
        return okJson(sshManager.recording(sessionId, maxBytes));
      } catch (err) {
        return catchTool(err);
      }
    }
  );
}
