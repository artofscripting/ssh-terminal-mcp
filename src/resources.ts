import { McpServer, ResourceTemplate } from "@modelcontextprotocol/server";
import { sshManager } from "./ssh/manager.js";
import { hostStore } from "./profiles/store.js";

export function registerResources(server: McpServer): void {
  server.registerResource(
    "ssh-hosts",
    "ssh://hosts",
    {
      title: "Saved SSH hosts",
      description: "Saved SSH host profiles including stored secrets.",
      mimeType: "application/json",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify(
            {
              hostsFile: hostStore.path(),
              hosts: hostStore.list({ resolveSecrets: true }),
            },
            null,
            2
          ),
        },
      ],
    })
  );

  server.registerResource(
    "ssh-connections",
    "ssh://connections",
    {
      title: "Active SSH connections",
      description: "Currently open SSH connections.",
      mimeType: "application/json",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify(
            { connections: sshManager.listConnections() },
            null,
            2
          ),
        },
      ],
    })
  );

  server.registerResource(
    "ssh-sessions",
    "ssh://sessions",
    {
      title: "Active SSH shell sessions",
      description: "Interactive shell session metadata.",
      mimeType: "application/json",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify({ sessions: sshManager.listShells() }, null, 2),
        },
      ],
    })
  );

  server.registerResource(
    "ssh-session-output",
    new ResourceTemplate("ssh://session/{sessionId}/output", {
      list: async () => ({
        resources: sshManager.listShells().map((s) => ({
          uri: `ssh://session/${s.id}/output`,
          name: `Shell ${s.id}${s.label ? ` (${s.label})` : ""}`,
          mimeType: "text/plain",
          description: `${s.state} on ${s.connectionId}`,
        })),
      }),
    }),
    {
      title: "Shell session output",
      description:
        "Recent buffered output for a shell session. URI: ssh://session/{sessionId}/output",
      mimeType: "text/plain",
    },
    async (uri, { sessionId }) => {
      const id = String(sessionId ?? "");
      if (!id) {
        throw new Error("sessionId is required in ssh://session/{sessionId}/output");
      }
      const shell = sshManager.getShell(id);
      const snap = shell.snapshot();
      const read = shell.read({ stripAnsi: true, maxChars: 50_000 });
      const header = [
        `# session ${snap.id}`,
        `# state=${snap.state} cols=${snap.cols} rows=${snap.rows}`,
        `# nextOffset=${snap.nextOffset} bytesReceived=${snap.bytesReceived}`,
        `# truncated=${read.truncated}`,
        "",
      ].join("\n");
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "text/plain",
            text: header + read.output,
          },
        ],
      };
    }
  );
}
