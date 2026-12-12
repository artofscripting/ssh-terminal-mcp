import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { sshManager } from "../ssh/manager.js";
import { catchTool, okJson, okText } from "../util/response.js";

export function registerForwardingTools(server: McpServer): void {
  server.registerTool(
    "ssh_forward_local",
    {
      title: "Local port forward (-L)",
      description:
        "Open a local TCP listen port that tunnels to a remote host:port through the SSH connection (ssh -L).",
      inputSchema: z.object({
        connectionId: z.string().min(1),
        bindHost: z.string().optional().describe("Default 127.0.0.1"),
        bindPort: z.number().int().min(0).max(65535).describe("0 = ephemeral"),
        targetHost: z.string().min(1),
        targetPort: z.number().int().min(1).max(65535),
      }),
      annotations: {
        readOnlyHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const forward = await sshManager.forwardLocal(args.connectionId, args);
        return okJson({ forward });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_forward_remote",
    {
      title: "Remote port forward (-R)",
      description:
        "Ask the SSH server to listen remotely and forward connections to a local host:port (ssh -R).",
      inputSchema: z.object({
        connectionId: z.string().min(1),
        bindHost: z.string().optional(),
        bindPort: z.number().int().min(1).max(65535),
        localHost: z.string().default("127.0.0.1"),
        localPort: z.number().int().min(1).max(65535),
      }),
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async (args) => {
      try {
        const forward = await sshManager.forwardRemote(args.connectionId, args);
        return okJson({ forward });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_forward_dynamic",
    {
      title: "Dynamic SOCKS forward (-D)",
      description:
        "Open a local SOCKS5 proxy that dynamically tunnels TCP through the SSH connection (ssh -D).",
      inputSchema: z.object({
        connectionId: z.string().min(1),
        bindHost: z.string().optional(),
        bindPort: z.number().int().min(0).max(65535),
      }),
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async (args) => {
      try {
        const forward = await sshManager.forwardDynamic(args.connectionId, args);
        return okJson({ forward });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_forward_list",
    {
      title: "List port forwards",
      description: "List active local/remote/dynamic forwards.",
      inputSchema: z.object({
        connectionId: z.string().optional(),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ connectionId }) => {
      try {
        return okJson({ forwards: sshManager.listForwards(connectionId) });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "ssh_forward_close",
    {
      title: "Close port forward",
      description: "Close one forward by id.",
      inputSchema: z.object({
        connectionId: z.string().min(1),
        forwardId: z.string().min(1),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    async ({ connectionId, forwardId }) => {
      try {
        const ok = sshManager.closeForward(connectionId, forwardId);
        if (!ok) return catchTool(new Error(`Forward ${forwardId} not found.`));
        return okText(`Closed forward ${forwardId}`);
      } catch (err) {
        return catchTool(err);
      }
    }
  );
}
