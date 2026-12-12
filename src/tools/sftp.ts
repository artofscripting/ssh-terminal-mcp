import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { MAX_SFTP_READ_BYTES } from "../constants.js";
import { sshManager } from "../ssh/manager.js";
import { catchTool, okJson, okText } from "../util/response.js";
import { truncateMiddle } from "../util/text.js";

export function registerSftpTools(server: McpServer): void {
  server.registerTool(
    "sftp_list",
    {
      title: "List remote directory",
      description: "List files and directories on the remote host via SFTP.",
      inputSchema: z.object({
        connectionId: z.string().min(1),
        path: z.string().min(1).describe("Remote directory path"),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ connectionId, path }) => {
      try {
        const entries = await sshManager.listRemote(connectionId, path);
        return okJson({ path, entries });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "sftp_read",
    {
      title: "Read remote file",
      description: `Read a remote text file via SFTP (capped at ${MAX_SFTP_READ_BYTES} bytes).`,
      inputSchema: z.object({
        connectionId: z.string().min(1),
        path: z.string().min(1),
        maxBytes: z.number().int().positive().max(MAX_SFTP_READ_BYTES).optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ connectionId, path, maxBytes }) => {
      try {
        const result = await sshManager.readRemote(connectionId, path, { maxBytes });
        return okJson({
          path,
          bytes: result.bytes,
          truncated: result.truncated,
          content: truncateMiddle(result.content, 100_000),
        });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "sftp_write",
    {
      title: "Write remote file",
      description: "Write text content to a remote file via SFTP (creates or overwrites).",
      inputSchema: z.object({
        connectionId: z.string().min(1),
        path: z.string().min(1),
        content: z.string(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ connectionId, path, content }) => {
      try {
        const result = await sshManager.writeRemote(connectionId, path, content);
        return okJson({ path, ...result });
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "sftp_download",
    {
      title: "Download remote file",
      description: "Download a remote file to a local path via SFTP.",
      inputSchema: z.object({
        connectionId: z.string().min(1),
        remotePath: z.string().min(1),
        localPath: z.string().min(1).describe("Local destination path (~ expanded)"),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ connectionId, remotePath, localPath }) => {
      try {
        const result = await sshManager.download(connectionId, remotePath, localPath);
        return okJson(result);
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "sftp_upload",
    {
      title: "Upload local file",
      description: "Upload a local file to the remote host via SFTP.",
      inputSchema: z.object({
        connectionId: z.string().min(1),
        localPath: z.string().min(1).describe("Local source path (~ expanded)"),
        remotePath: z.string().min(1),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ connectionId, localPath, remotePath }) => {
      try {
        const result = await sshManager.upload(connectionId, localPath, remotePath);
        return okJson(result);
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "sftp_mkdir",
    {
      title: "Create remote directory",
      description: "Create a remote directory via SFTP (recursive by default).",
      inputSchema: z.object({
        connectionId: z.string().min(1),
        path: z.string().min(1),
        recursive: z.boolean().optional().describe("Default true"),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ connectionId, path, recursive }) => {
      try {
        await sshManager.mkdir(connectionId, path, recursive ?? true);
        return okText(`Created remote directory ${path}`);
      } catch (err) {
        return catchTool(err);
      }
    }
  );

  server.registerTool(
    "sftp_remove",
    {
      title: "Remove remote path",
      description: "Remove a remote file or directory via SFTP. Set recursive=true for non-empty directories.",
      inputSchema: z.object({
        connectionId: z.string().min(1),
        path: z.string().min(1),
        recursive: z.boolean().optional(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ connectionId, path, recursive }) => {
      try {
        await sshManager.remove(connectionId, path, recursive ?? false);
        return okText(`Removed ${path}`);
      } catch (err) {
        return catchTool(err);
      }
    }
  );
}
