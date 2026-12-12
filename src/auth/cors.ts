import type { NextFunction, Request, Response } from "express";

export const CORS_ORIGINS_ENV = "SSH_TERMINAL_CORS_ORIGINS";

const ALLOW_METHODS = "GET, POST, DELETE, OPTIONS";
const ALLOW_HEADERS =
  "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID";
const EXPOSE_HEADERS = "Mcp-Session-Id";
const MAX_AGE = "86400";

/** Parse comma-separated origins from env. Empty / unset → CORS disabled. */
export function parseCorsOrigins(
  raw: string | undefined = process.env[CORS_ORIGINS_ENV]
): string[] {
  if (!raw?.trim()) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Hostnames for MCP Express Origin validation (port-agnostic).
 * Always includes localhost-class hosts so non-browser clients and local
 * tools keep working when CORS is enabled.
 */
export function corsOriginHostnames(origins: string[]): string[] {
  const hosts = new Set<string>(["localhost", "127.0.0.1", "[::1]"]);
  for (const entry of origins) {
    if (entry === "*") continue;
    try {
      const u = new URL(entry);
      const host = u.hostname;
      if (!host) continue;
      // URL.hostname strips brackets from IPv6; restore for MCP allowlist.
      if (host.includes(":") && !host.startsWith("[")) {
        hosts.add(`[${host}]`);
      } else {
        hosts.add(host);
      }
    } catch {
      // ignore invalid entries
    }
  }
  return [...hosts];
}

function resolveAllowOrigin(
  req: Request,
  allowedOrigins: string[]
): string | undefined {
  if (allowedOrigins.length === 0) return undefined;
  if (allowedOrigins.includes("*")) return "*";

  const origin = req.headers.origin;
  if (typeof origin !== "string" || !origin) return undefined;
  if (allowedOrigins.includes(origin)) return origin;
  return undefined;
}

/** Set CORS response headers when the request Origin is allowed. */
export function applyCorsHeaders(
  req: Request,
  res: Response,
  allowedOrigins: string[]
): boolean {
  const allowOrigin = resolveAllowOrigin(req, allowedOrigins);
  if (!allowOrigin) return false;

  res.setHeader("Access-Control-Allow-Origin", allowOrigin);
  res.setHeader("Access-Control-Allow-Methods", ALLOW_METHODS);
  res.setHeader("Access-Control-Allow-Headers", ALLOW_HEADERS);
  res.setHeader("Access-Control-Expose-Headers", EXPOSE_HEADERS);
  res.setHeader("Access-Control-Max-Age", MAX_AGE);
  // Do not set Access-Control-Allow-Credentials (bearer token, not cookies).
  if (allowOrigin !== "*") {
    res.append("Vary", "Origin");
  }
  return true;
}

/** Middleware: attach CORS headers on real responses; never ends the request. */
export function createCorsMiddleware(allowedOrigins: string[]) {
  return function corsMiddleware(
    req: Request,
    res: Response,
    next: NextFunction
  ): void {
    applyCorsHeaders(req, res, allowedOrigins);
    next();
  };
}

/**
 * OPTIONS /mcp preflight: no API key required.
 * Returns 204; CORS headers only when Origin is allowlisted (or *).
 */
export function handleMcpPreflight(allowedOrigins: string[]) {
  return function mcpPreflight(req: Request, res: Response): void {
    applyCorsHeaders(req, res, allowedOrigins);
    res.status(204).end();
  };
}
