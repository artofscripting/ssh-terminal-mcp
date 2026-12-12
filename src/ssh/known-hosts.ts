import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_HOST_KEY_POLICY,
  KNOWN_HOSTS_FILE,
  OPENSSH_KNOWN_HOSTS,
  type HostKeyPolicy,
} from "../constants.js";
import { expandHome } from "../util/text.js";

export interface HostKeyInfo {
  host: string;
  port: number;
  keyType: string;
  fingerprintSha256: string;
  base64Key: string;
}

function hostPortToken(host: string, port: number): string {
  return port === 22 ? host : `[${host}]:${port}`;
}

function fingerprint(key: Buffer): string {
  return crypto.createHash("sha256").update(key).digest("base64").replace(/=+$/, "");
}

function ensureFile(file: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, "", { mode: 0o600 });
  }
}

function parseKnownHostsLine(line: string): {
  markers: string[];
  hosts: string[];
  type: string;
  key: string;
} | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  const parts = trimmed.split(/\s+/);
  if (parts.length < 3) return null;
  let idx = 0;
  const markers: string[] = [];
  if (parts[0]?.startsWith("@")) {
    markers.push(parts[0]);
    idx = 1;
  }
  const hosts = (parts[idx] ?? "").split(",");
  const type = parts[idx + 1] ?? "";
  const key = parts[idx + 2] ?? "";
  if (!type || !key) return null;
  return { markers, hosts, type, key };
}

function readFiles(): string[] {
  const files = [KNOWN_HOSTS_FILE, OPENSSH_KNOWN_HOSTS];
  const lines: string[] = [];
  for (const file of files) {
    const resolved = expandHome(file);
    if (!fs.existsSync(resolved)) continue;
    lines.push(...fs.readFileSync(resolved, "utf8").split(/\r?\n/));
  }
  return lines;
}

export function lookupHostKey(
  host: string,
  port: number,
  keyType?: string
): { fingerprintSha256: string; type: string; key: string } | undefined {
  const token = hostPortToken(host, port);
  for (const line of readFiles()) {
    const parsed = parseKnownHostsLine(line);
    if (!parsed) continue;
    if (parsed.markers.includes("@revoked")) continue;
    if (keyType && parsed.type !== keyType) continue;
    if (!parsed.hosts.includes(token) && !parsed.hosts.includes(host)) continue;
    try {
      const buf = Buffer.from(parsed.key, "base64");
      return {
        fingerprintSha256: fingerprint(buf),
        type: parsed.type,
        key: parsed.key,
      };
    } catch {
      continue;
    }
  }
  return undefined;
}

export function pinHostKey(info: HostKeyInfo): void {
  ensureFile(KNOWN_HOSTS_FILE);
  const token = hostPortToken(info.host, info.port);
  const existing = fs.readFileSync(KNOWN_HOSTS_FILE, "utf8").split(/\r?\n/);
  const filtered = existing.filter((line) => {
    const parsed = parseKnownHostsLine(line);
    if (!parsed) return line.trim().length > 0;
    const hits =
      parsed.hosts.includes(token) || parsed.hosts.includes(info.host);
    return !(hits && parsed.type === info.keyType);
  });
  filtered.push(`${token} ${info.keyType} ${info.base64Key}`);
  fs.writeFileSync(KNOWN_HOSTS_FILE, filtered.filter(Boolean).join("\n") + "\n", {
    mode: 0o600,
  });
}

export class HostKeyRejectedError extends Error {
  readonly info: HostKeyInfo;
  readonly reason: "mismatch" | "unknown" | "ask";

  constructor(reason: "mismatch" | "unknown" | "ask", info: HostKeyInfo, message: string) {
    super(message);
    this.name = "HostKeyRejectedError";
    this.reason = reason;
    this.info = info;
  }
}

/**
 * Build an ssh2 hostVerifier from policy.
 * Returns the verified fingerprint string when accepted.
 */
export function createHostVerifier(
  host: string,
  port: number,
  policy: HostKeyPolicy = DEFAULT_HOST_KEY_POLICY,
  acceptFingerprint?: string
): {
  hostVerifier: (key: Buffer) => boolean;
  getFingerprint: () => string | undefined;
  getKeyType: () => string | undefined;
} {
  let fp: string | undefined;
  let keyType: string | undefined;

  const hostVerifier = (key: Buffer): boolean => {
    fp = fingerprint(key);
    // ssh2 does not always pass type here; infer from length heuristics is weak —
    // store as ssh-ed25519/ssh-rsa unknown and let pin use ssh-rsa fallback label.
    keyType = keyType ?? "ssh-unknown";
    const base64Key = key.toString("base64");
    const info: HostKeyInfo = {
      host,
      port,
      keyType,
      fingerprintSha256: fp,
      base64Key,
    };

    if (policy === "insecure") return true;

    if (acceptFingerprint && normalizeFp(acceptFingerprint) === normalizeFp(fp)) {
      pinHostKey({ ...info, keyType: "ssh-ed25519" });
      return true;
    }

    const known = lookupHostKey(host, port);
    if (known) {
      if (normalizeFp(known.fingerprintSha256) === normalizeFp(fp)) {
        keyType = known.type;
        return true;
      }
      throw new HostKeyRejectedError(
        "mismatch",
        { ...info, keyType: known.type },
        `HOST KEY MISMATCH for ${host}:${port}. Expected SHA256:${known.fingerprintSha256}, got SHA256:${fp}. Aborting (possible MITM).`
      );
    }

    if (policy === "strict") {
      throw new HostKeyRejectedError(
        "unknown",
        info,
        `Unknown host key for ${host}:${port} (SHA256:${fp}). Pin it with ssh_hostkey_accept or set policy accept-new.`
      );
    }

    if (policy === "ask") {
      throw new HostKeyRejectedError(
        "ask",
        info,
        `New host key for ${host}:${port}: SHA256:${fp}. Re-call ssh_connect with acceptHostFingerprint="${fp}" or use ssh_hostkey_accept.`
      );
    }

    // accept-new
    pinHostKey({ ...info, keyType: "ssh-ed25519" });
    return true;
  };

  return {
    hostVerifier,
    getFingerprint: () => fp,
    getKeyType: () => keyType,
  };
}

function normalizeFp(fp: string): string {
  return fp.replace(/^SHA256:/i, "").replace(/=+$/, "").trim();
}

export function listPinnedHosts(): Array<{
  hostToken: string;
  type: string;
  fingerprintSha256: string;
}> {
  ensureFile(KNOWN_HOSTS_FILE);
  const out: Array<{ hostToken: string; type: string; fingerprintSha256: string }> = [];
  for (const line of fs.readFileSync(KNOWN_HOSTS_FILE, "utf8").split(/\r?\n/)) {
    const parsed = parseKnownHostsLine(line);
    if (!parsed) continue;
    try {
      const buf = Buffer.from(parsed.key, "base64");
      out.push({
        hostToken: parsed.hosts.join(","),
        type: parsed.type,
        fingerprintSha256: fingerprint(buf),
      });
    } catch {
      // skip
    }
  }
  return out;
}
