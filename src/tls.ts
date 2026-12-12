import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import selfsigned from "selfsigned";
import { CONFIG_DIR } from "./constants.js";

export const TLS_ENABLED_ENV = "SSH_TERMINAL_MCP_TLS";
export const TLS_CERT_ENV = "SSH_TERMINAL_MCP_TLS_CERT";
export const TLS_KEY_ENV = "SSH_TERMINAL_MCP_TLS_KEY";

const CERT_FILE = path.join(CONFIG_DIR, "tls-cert.pem");
const KEY_FILE = path.join(CONFIG_DIR, "tls-key.pem");

export interface TlsConfig {
  cert: string | Buffer;
  key: string | Buffer;
  /** How the material was obtained. */
  source: "provided" | "self-signed";
  /** Path the self-signed cert is persisted at (for user inspection / trust). */
  certPath?: string;
}

function envBool(name: string): boolean {
  const v = process.env[name]?.trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes" || v === "on";
}

/** Build SANs so the cert validates for localhost, 127.0.0.1 and the bind host. */
function altNames(host: string): Array<Record<string, unknown>> {
  const names: Array<Record<string, unknown>> = [
    { type: 2, value: "localhost" },
    { type: 7, ip: "127.0.0.1" },
  ];
  const h = host.trim();
  if (h && h !== "0.0.0.0" && h !== "::" && h !== "127.0.0.1" && h !== "localhost") {
    if (net.isIP(h)) names.push({ type: 7, ip: h });
    else names.push({ type: 2, value: h });
  }
  return names;
}

function commonNameFor(host: string): string {
  const h = host.trim();
  if (!h || h === "0.0.0.0" || h === "::") return "localhost";
  return h;
}

function generateSelfSigned(host: string): { cert: string; key: string } {
  const pems = selfsigned.generate([{ name: "commonName", value: commonNameFor(host) }], {
    days: 3650,
    keySize: 2048,
    algorithm: "sha256",
    extensions: [
      { name: "basicConstraints", cA: false },
      {
        name: "keyUsage",
        digitalSignature: true,
        keyEncipherment: true,
      },
      { name: "extKeyUsage", serverAuth: true },
      { name: "subjectAltName", altNames: altNames(host) },
    ],
  });
  return { cert: pems.cert, key: pems.private };
}

function writeSecret(file: string, data: string): void {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(file, data, { encoding: "utf8", mode: 0o600 });
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // Windows may ignore mode
  }
}

/**
 * Resolve TLS material, or `undefined` when HTTPS is off.
 *
 * - If a cert AND key path are configured, those are used (bring your own CA).
 * - Else, if TLS is enabled, a self-signed cert is generated once and persisted
 *   in the data dir, then reused on every restart.
 */
export function resolveTls(host: string): TlsConfig | undefined {
  const certPath = process.env[TLS_CERT_ENV]?.trim();
  const keyPath = process.env[TLS_KEY_ENV]?.trim();

  if (certPath && keyPath) {
    return {
      cert: fs.readFileSync(certPath),
      key: fs.readFileSync(keyPath),
      source: "provided",
      certPath,
    };
  }

  if (!envBool(TLS_ENABLED_ENV)) return undefined;

  if (fs.existsSync(CERT_FILE) && fs.existsSync(KEY_FILE)) {
    return {
      cert: fs.readFileSync(CERT_FILE, "utf8"),
      key: fs.readFileSync(KEY_FILE, "utf8"),
      source: "self-signed",
      certPath: CERT_FILE,
    };
  }

  const { cert, key } = generateSelfSigned(host);
  writeSecret(CERT_FILE, cert);
  writeSecret(KEY_FILE, key);
  return { cert, key, source: "self-signed", certPath: CERT_FILE };
}
