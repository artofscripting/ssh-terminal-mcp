#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { SERVER_NAME, SERVER_VERSION } from "./constants.js";
import { startHttpServer } from "./http.js";
import { createServer } from "./server.js";
import { sshManager } from "./ssh/manager.js";

const transport = (process.env.TRANSPORT ?? "http").toLowerCase();

// ssh2 can emit late fatal errors; never let one take down the MCP process.
process.on("uncaughtException", (err) => {
  console.error("[uncaughtException]", err);
});
process.on("unhandledRejection", (err) => {
  console.error("[unhandledRejection]", err);
});

async function main(): Promise<void> {
  if (transport === "stdio") {
    const handle = serveStdio(createServer);
    const shutdown = () => {
      try {
        sshManager.disconnectAll();
      } catch {
        // ignore
      }
      void handle.close();
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
    console.error(`${SERVER_NAME} v${SERVER_VERSION} running on stdio`);
    return;
  }

  const { close } = await startHttpServer({
    host: process.env.HOST ?? "127.0.0.1",
    port: Number(process.env.PORT ?? 5500),
  });

  const shutdown = () => {
    void close().finally(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack ?? err.message : err);
  process.exit(1);
});
