import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { OPENSSH_CONFIG } from "../constants.js";
import { expandHome } from "../util/text.js";

export interface SshConfigHost {
  alias: string;
  hostName?: string;
  user?: string;
  port?: number;
  identityFile?: string[];
  proxyJump?: string;
  proxyCommand?: string;
  forwardAgent?: boolean;
  requestTTY?: string;
  remoteCommand?: string;
  extras: Record<string, string>;
}

function tokenize(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur) {
        out.push(cur);
        cur = "";
      }
      continue;
    }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

function matchPattern(pattern: string, alias: string): boolean {
  // Very small glob: * and ?
  const re = new RegExp(
    "^" +
      pattern
        .split("")
        .map((c) => {
          if (c === "*") return ".*";
          if (c === "?") return ".";
          return c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
        })
        .join("") +
      "$",
    "i"
  );
  return re.test(alias);
}

export function parseSshConfig(content: string): SshConfigHost[] {
  const hosts: SshConfigHost[] = [];
  let current: SshConfigHost | null = null;

  const flush = () => {
    if (current) hosts.push(current);
    current = null;
  };

  for (const raw of content.split(/\r?\n/)) {
    const line = raw.replace(/\s#.*$/, "").trim();
    if (!line || line.startsWith("#")) continue;
    const tokens = tokenize(line);
    if (tokens.length < 2) continue;
    const key = tokens[0]!.toLowerCase();
    const value = tokens.slice(1).join(" ");

    if (key === "host") {
      flush();
      // Take first pattern as alias label for listing; patterns kept in extras
      const patterns = tokens.slice(1);
      current = {
        alias: patterns[0] ?? value,
        extras: { hostPatterns: patterns.join(" ") },
      };
      continue;
    }
    if (key === "include") {
      // Best-effort include of a single path (no glob expansion beyond ~)
      const includePath = expandHome(value.replace(/^~(?=$|[\\/])/, os.homedir()));
      if (fs.existsSync(includePath) && fs.statSync(includePath).isFile()) {
        hosts.push(...parseSshConfig(fs.readFileSync(includePath, "utf8")));
      }
      continue;
    }
    if (!current) continue;

    switch (key) {
      case "hostname":
        current.hostName = value;
        break;
      case "user":
        current.user = value;
        break;
      case "port":
        current.port = Number(value);
        break;
      case "identityfile":
        current.identityFile = [...(current.identityFile ?? []), expandHome(value)];
        break;
      case "proxyjump":
        current.proxyJump = value;
        break;
      case "proxycommand":
        current.proxyCommand = value;
        break;
      case "forwardagent":
        current.forwardAgent = /^yes$/i.test(value);
        break;
      case "requesttty":
        current.requestTTY = value;
        break;
      case "remotecommand":
        current.remoteCommand = value;
        break;
      default:
        current.extras[key] = value;
        break;
    }
  }
  flush();
  return hosts;
}

export function loadSshConfig(filePath = OPENSSH_CONFIG): SshConfigHost[] {
  const resolved = expandHome(filePath);
  if (!fs.existsSync(resolved)) return [];
  return parseSshConfig(fs.readFileSync(resolved, "utf8"));
}

export function resolveSshConfigHost(
  alias: string,
  filePath = OPENSSH_CONFIG
): SshConfigHost | undefined {
  const all = loadSshConfig(filePath);
  // Prefer exact Host alias match first
  const exact = all.find((h) => h.alias.toLowerCase() === alias.toLowerCase());
  if (exact) return exact;
  for (const h of all) {
    const patterns = (h.extras.hostPatterns ?? h.alias).split(/\s+/);
    if (patterns.some((p) => matchPattern(p, alias))) return h;
  }
  return undefined;
}

export function listSshConfigHosts(filePath = OPENSSH_CONFIG): Array<{
  alias: string;
  hostName?: string;
  user?: string;
  port?: number;
  identityFile?: string;
  proxyJump?: string;
}> {
  return loadSshConfig(filePath)
    .filter((h) => h.alias && !h.alias.includes("*") && !h.alias.includes("?"))
    .map((h) => ({
      alias: h.alias,
      hostName: h.hostName,
      user: h.user,
      port: h.port,
      identityFile: h.identityFile?.[0],
      proxyJump: h.proxyJump,
    }));
}

export function sshConfigToConnectHints(alias: string): {
  host: string;
  port?: number;
  username?: string;
  privateKeyPath?: string;
  jumpHost?: string;
  useAgent?: boolean;
} {
  const entry = resolveSshConfigHost(alias);
  if (!entry) {
    throw new Error(
      `SSH config host "${alias}" not found in ${path.join(os.homedir(), ".ssh", "config")}`
    );
  }
  return {
    host: entry.hostName ?? alias,
    port: entry.port,
    username: entry.user,
    privateKeyPath: entry.identityFile?.[0],
    jumpHost: entry.proxyJump,
    useAgent: entry.forwardAgent,
  };
}
