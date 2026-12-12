import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { hostStore } from "../profiles/store.js";
import {
  listSshConfigHosts,
  resolveSshConfigHost,
  sshConfigToConnectHints,
} from "../ssh/ssh-config.js";
import { catchTool, okJson, okText } from "../util/response.js";

export function registerConfigTools(server: McpServer): void {
  server.registerTool(
    "ssh_config_list",
    {
      title: "List ~/.ssh/config hosts",
      description:
        "List Host entries from OpenSSH config (~/.ssh/config), including IdentityFile and ProxyJump when set.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async () => {
      try {
        return okJson({ hosts: listSshConfigHosts() });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_config_show",
    {
      title: "Show SSH config host",
      description: "Resolve one OpenSSH config Host alias to connection hints.",
      inputSchema: z.object({
        alias: z.string().min(1),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ alias }) => {
      try {
        const entry = resolveSshConfigHost(alias);
        if (!entry) return catchTool(new Error(`SSH config host "${alias}" not found.`));
        return okJson({ alias, entry, hints: sshConfigToConnectHints(alias) });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_config_import",
    {
      title: "Import SSH config host",
      description:
        "Import an OpenSSH config Host alias into saved MCP host profiles (no plaintext passwords — uses IdentityFile / agent / ProxyJump).",
      inputSchema: z.object({
        alias: z.string().min(1),
        name: z
          .string()
          .optional()
          .describe("Profile name to save as (default: the alias)"),
      }),
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ alias, name }) => {
      try {
        const hints = sshConfigToConnectHints(alias);
        if (!hints.username) {
          return catchTool(
            new Error(
              `SSH config host "${alias}" has no User; set User in ~/.ssh/config or pass username via ssh_add_host.`
            )
          );
        }
        const profile = hostStore.upsert({
          name: name?.trim() || alias,
          host: hints.host,
          port: hints.port,
          username: hints.username,
          privateKeyPath: hints.privateKeyPath,
          jumpHost: hints.jumpHost,
          useAgent: hints.useAgent ?? !hints.privateKeyPath,
          fromSshConfig: true,
          description: `Imported from ~/.ssh/config Host ${alias}`,
        });
        return okJson({ imported: true, profile });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_config_import_all",
    {
      title: "Import all SSH config hosts",
      description:
        "Import all non-glob Host aliases from ~/.ssh/config into MCP profiles (skips entries without User).",
      inputSchema: z.object({
        prefix: z.string().optional().describe("Optional name prefix"),
      }),
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    async ({ prefix }) => {
      try {
        const hosts = listSshConfigHosts();
        const imported: string[] = [];
        const skipped: string[] = [];
        for (const h of hosts) {
          try {
            const hints = sshConfigToConnectHints(h.alias);
            if (!hints.username) {
              skipped.push(h.alias);
              continue;
            }
            const name = `${prefix ?? ""}${h.alias}`;
            hostStore.upsert({
              name,
              host: hints.host,
              port: hints.port,
              username: hints.username,
              privateKeyPath: hints.privateKeyPath,
              jumpHost: hints.jumpHost,
              useAgent: hints.useAgent ?? !hints.privateKeyPath,
              fromSshConfig: true,
              description: `Imported from ~/.ssh/config Host ${h.alias}`,
            });
            imported.push(name);
          } catch {
            skipped.push(h.alias);
          }
        }
        return okJson({ imported, skipped });
      } catch (err) {
        return catchTool(err);
      }
    }
  );
}
