import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { NextFunction, Request, Response } from "express";
import { CONFIG_DIR } from "../constants.js";
import { auditLog } from "../logging/logger.js";

export const API_KEY_FILE = path.join(CONFIG_DIR, "api-key");
export const API_KEY_ENV = "SSH_TERMINAL_MCP_API_KEY";

function ensureConfigDir(): void {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
}

function timingSafeEqualString(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) {
    // Still do a compare to reduce trivial timing leaks on length.
    crypto.timingSafeEqual(ba, ba);
    return false;
  }
  return crypto.timingSafeEqual(ba, bb);
}

/** Load API key from env, else from file, else generate and persist. */
export function loadOrCreateApiKey(): { key: string; source: "env" | "file" | "generated" } {
  const fromEnv = process.env[API_KEY_ENV]?.trim();
  if (fromEnv) {
    return { key: fromEnv, source: "env" };
  }

  ensureConfigDir();
  if (fs.existsSync(API_KEY_FILE)) {
    const key = fs.readFileSync(API_KEY_FILE, "utf8").trim();
    if (key) return { key, source: "file" };
  }

  const key = crypto.randomBytes(32).toString("base64url");
  fs.writeFileSync(API_KEY_FILE, `${key}\n`, { encoding: "utf8", mode: 0o600 });
  try {
    fs.chmodSync(API_KEY_FILE, 0o600);
  } catch {
    // Windows may ignore mode
  }
  return { key, source: "generated" };
}

export function extractApiKey(req: Request): string | undefined {
  const auth = req.headers.authorization;
  if (typeof auth === "string") {
    const m = auth.match(/^Bearer\s+(.+)$/i);
    if (m?.[1]) return m[1].trim();
  }
  const header = req.headers["x-api-key"];
  if (typeof header === "string" && header.trim()) return header.trim();
  if (Array.isArray(header) && header[0]?.trim()) return header[0].trim();

  // Allow query param for EventSource (browsers can't set custom headers).
  const q = req.query?.api_key;
  if (typeof q === "string" && q.trim()) return q.trim();
  return undefined;
}

export function createApiKeyMiddleware(expectedKey: string) {
  return function requireApiKey(
    req: Request,
    res: Response,
    next: NextFunction
  ): void {
    const provided = extractApiKey(req);
    if (!provided || !timingSafeEqualString(provided, expectedKey)) {
      // Security audit: record the denied attempt — never the attempted key.
      auditLog.log({
        event: "auth.denied",
        category: "server",
        level: "warning",
        outcome: "error",
        summary: `API key rejected · ${req.method} ${req.path}`,
        target: {
          method: req.method,
          path: req.path,
          ip: req.ip,
          keyProvided: Boolean(provided),
        },
      });
      res.setHeader("WWW-Authenticate", 'Bearer realm="ssh-terminal-mcp"');
      res.status(401).json({
        error: "unauthorized",
        message:
          "Missing or invalid API key. Send Authorization: Bearer <key> or X-API-Key: <key>.",
      });
      return;
    }
    next();
  };
}
