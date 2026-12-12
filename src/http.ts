import { createMcpExpressApp } from "@modelcontextprotocol/express";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler } from "@modelcontextprotocol/server";
import http, { type Server } from "node:http";
import https from "node:https";
import {
  API_KEY_ENV,
  API_KEY_FILE,
  createApiKeyMiddleware,
  loadOrCreateApiKey,
} from "./auth/api-key.js";
import {
  CORS_ORIGINS_ENV,
  corsOriginHostnames,
  createCorsMiddleware,
  handleMcpPreflight,
  parseCorsOrigins,
} from "./auth/cors.js";
import { SERVER_NAME, SERVER_VERSION } from "./constants.js";
import { renderDocsHtml } from "./docs-page.js";
import { onShellOutput, setMcpNotifier } from "./events.js";
import { auditLog, prepareAuditFile } from "./logging/logger.js";
import { registerSecret } from "./logging/redact.js";
import { createServer } from "./server.js";
import { sshManager } from "./ssh/manager.js";
import { renderTerminalHtml } from "./terminal-page.js";
import { resolveTls } from "./tls.js";
import { stripAnsi } from "./util/ansi.js";

export interface HttpListenOptions {
  host?: string;
  port?: number;
}

export async function startHttpServer(
  options: HttpListenOptions = {}
): Promise<{ host: string; port: number; baseUrl: string; close: () => Promise<void> }> {
  const host = options.host ?? process.env.HOST ?? "127.0.0.1";
  const port = Number(options.port ?? process.env.PORT ?? 5500);

  const tls = resolveTls(host);
  const scheme = tls ? "https" : "http";

  prepareAuditFile();
  const { key: apiKey, source } = loadOrCreateApiKey();
  registerSecret(apiKey, "api-key");
  const requireApiKey = createApiKeyMiddleware(apiKey);
  const corsOrigins = parseCorsOrigins();
  const corsMiddleware = createCorsMiddleware(corsOrigins);
  const mcpPreflight = handleMcpPreflight(corsOrigins);

  const mcpHandler = createMcpHandler(createServer, {
    // Keep JSON+SSE so subscriptions/listen can stream resource updates.
  });
  setMcpNotifier(mcpHandler.notify);

  // When CORS origins are configured, widen MCP Origin validation so browser
  // apps on those hosts are not 403'd before our CORS middleware runs.
  const app = createMcpExpressApp({
    host,
    ...(corsOrigins.length > 0
      ? { allowedOrigins: corsOriginHostnames(corsOrigins) }
      : {}),
  });
  const nodeHandler = toNodeHandler(mcpHandler);

  app.get("/", (_req, res) => {
    res.redirect(302, "/docs");
  });

  // Public: docs + minimal health (no session counts).
  app.get("/docs", (req, res) => {
    const proto = (req.headers["x-forwarded-proto"] as string) || scheme;
    const baseUrl = `${proto}://${req.headers.host ?? `${host}:${port}`}`;
    res.type("html").send(renderDocsHtml(baseUrl, { apiKeyRequired: true }));
  });

  app.get("/health", (_req, res) => {
    res.json({
      ok: true,
      name: SERVER_NAME,
      version: SERVER_VERSION,
      auth: "api_key_required",
    });
  });

  // Protected: status with live session info
  app.get("/health/detail", requireApiKey, (_req, res) => {
    res.json({
      ok: true,
      name: SERVER_NAME,
      version: SERVER_VERSION,
      connections: sshManager.listConnections().length,
      shells: sshManager.listShells().length,
      forwards: sshManager.listForwards().length,
    });
  });

  // HTML shell is public; stream + write require the API key (entered in-page).
  app.get("/terminal", (req, res) => {
    const proto = (req.headers["x-forwarded-proto"] as string) || scheme;
    const baseUrl = `${proto}://${req.headers.host ?? `${host}:${port}`}`;
    res.type("html").send(renderTerminalHtml(baseUrl));
  });

  app.get("/terminal/:sessionId", (req, res) => {
    const proto = (req.headers["x-forwarded-proto"] as string) || scheme;
    const baseUrl = `${proto}://${req.headers.host ?? `${host}:${port}`}`;
    res.type("html").send(renderTerminalHtml(baseUrl, req.params.sessionId));
  });

  app.get("/terminal/stream/:sessionId", requireApiKey, (req, res) => {
    const sessionId = req.params.sessionId;
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const send = (payload: unknown) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      const snap = sshManager.shellRead(sessionId, { stripAnsi: true });
      send({
        type: "snapshot",
        output: snap.output,
        nextOffset: snap.nextOffset,
        state: snap.state,
      });
    } catch (err) {
      send({
        type: "error",
        message: err instanceof Error ? err.message : String(err),
      });
    }

    const unsub = onShellOutput((id, chunk, nextOffset) => {
      if (id !== sessionId) return;
      send({
        type: "chunk",
        output: stripAnsi(chunk),
        nextOffset,
      });
    });

    const heartbeat = setInterval(() => {
      res.write(": ping\n\n");
    }, 15000);
    heartbeat.unref?.();

    req.on("close", () => {
      clearInterval(heartbeat);
      unsub();
    });
  });

  app.post("/terminal/write", requireApiKey, (req, res) => {
    try {
      const { sessionId, data, appendEnter } = req.body ?? {};
      if (!sessionId || typeof data !== "string") {
        res.status(400).json({ error: "sessionId and data required" });
        return;
      }
      const result = sshManager.shellWrite(
        String(sessionId),
        data,
        undefined,
        Boolean(appendEnter),
        true
      );
      auditLog.log({
        event: "web.write",
        category: "web",
        tool: "terminal_write",
        outcome: "ok",
        target: { sessionId: String(sessionId) },
        summary: `web terminal write · ${sessionId}`,
        args: { data, appendEnter: Boolean(appendEnter) },
        result: { bytesWritten: result.bytesWritten },
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // Preflight must not require the API key (browsers send OPTIONS bare).
  app.options("/mcp", mcpPreflight);

  app.all("/mcp", corsMiddleware, requireApiKey, (req, res) => {
    void nodeHandler(req, res, req.body);
  });

  const server: Server = await new Promise((resolve, reject) => {
    const s = tls
      ? https.createServer({ cert: tls.cert, key: tls.key }, app)
      : http.createServer(app);
    s.on("error", reject);
    s.listen(port, host, () => resolve(s));
  });

  const baseUrl = `${scheme}://${host}:${port}`;
  console.error(`${SERVER_NAME} v${SERVER_VERSION}`);
  console.error(`  MCP      ${baseUrl}/mcp`);
  console.error(`  Docs     ${baseUrl}/docs`);
  console.error(`  Terminal ${baseUrl}/terminal`);
  console.error(`  Auth     API key required (Bearer or X-API-Key)`);
  if (tls) {
    console.error(
      `  TLS      on (${tls.source}${tls.certPath ? `, cert ${tls.certPath}` : ""})`
    );
  }
  if (corsOrigins.length > 0) {
    console.error(`  CORS     ${CORS_ORIGINS_ENV}=${corsOrigins.join(",")}`);
  } else {
    console.error(`  CORS     off (set ${CORS_ORIGINS_ENV} for browser clients)`);
  }
  if (auditLog.enabled) {
    console.error(`  Audit    syslog ${auditLog.describeTarget()}`);
  }

  auditLog.log({
    event: "server.start",
    category: "server",
    level: "notice",
    summary: `${SERVER_NAME} v${SERVER_VERSION} listening on ${scheme}://${host}:${port}`,
    target: { host, port, transport: "http", tls: Boolean(tls), scheme },
    corsOrigins,
  });
  if (source === "generated") {
    console.error(`  API key  generated and saved to ${API_KEY_FILE}`);
    console.error(`           ${apiKey}`);
    console.error(`  Or set   ${API_KEY_ENV}=…`);
  } else if (source === "file") {
    console.error(`  API key  loaded from ${API_KEY_FILE}`);
  } else {
    console.error(`  API key  loaded from ${API_KEY_ENV}`);
  }

  const close = async () => {
    setMcpNotifier(undefined);
    auditLog.log({
      event: "server.stop",
      category: "server",
      level: "notice",
      summary: `${SERVER_NAME} shutting down`,
    });
    try {
      sshManager.disconnectAll();
    } catch {
      // ignore
    }
    await mcpHandler.close();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    auditLog.close();
  };

  return { host, port, baseUrl, close };
}
