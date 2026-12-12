import fs from "node:fs";
import path from "node:path";
import { CONFIG_DIR, DEFAULT_PORT, HOSTS_FILE } from "../constants.js";
import { registerSecret } from "../logging/redact.js";
import { secretVault } from "../secrets/vault.js";
import type {
  AuthMethod,
  HostProfile,
  HostProfileInput,
  PublicHostProfile,
} from "../types.js";
import { readEnvSecret } from "../util/env-expand.js";

interface HostsFile {
  version: 1;
  hosts: HostProfile[];
}

function emptyFile(): HostsFile {
  return { version: 1, hosts: [] };
}

function ensureDir(): void {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
}

function readFile(): HostsFile {
  ensureDir();
  if (!fs.existsSync(HOSTS_FILE)) {
    const initial = emptyFile();
    fs.writeFileSync(HOSTS_FILE, JSON.stringify(initial, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    return initial;
  }
  const raw = fs.readFileSync(HOSTS_FILE, "utf8");
  const parsed = JSON.parse(raw) as HostsFile;
  if (!parsed || !Array.isArray(parsed.hosts)) {
    throw new Error(`Invalid hosts file at ${HOSTS_FILE}`);
  }
  return parsed;
}

function writeFile(data: HostsFile): void {
  ensureDir();
  const tmp = `${HOSTS_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), {
    encoding: "utf8",
    mode: 0o600,
  });
  fs.renameSync(tmp, HOSTS_FILE);
  try {
    fs.chmodSync(HOSTS_FILE, 0o600);
  } catch {
    // Windows may ignore mode; that's fine.
  }
}

export function detectAuthMethods(profile: {
  password?: string;
  passwordEnv?: string;
  passwordSecret?: string;
  privateKey?: string;
  privateKeyPath?: string;
  useAgent?: boolean;
}): AuthMethod[] {
  const methods: AuthMethod[] = [];
  if (profile.password || profile.passwordEnv || profile.passwordSecret) {
    methods.push("password");
  }
  if (profile.privateKey || profile.privateKeyPath) methods.push("privateKey");
  if (profile.useAgent) methods.push("agent");
  if (methods.length === 0) methods.push("none");
  return methods;
}

function resolveSecretValue(opts: {
  inline?: string;
  envName?: string;
  secretName?: string;
}): string | undefined {
  if (opts.inline !== undefined && opts.inline !== "") return opts.inline;
  if (opts.envName) {
    try {
      return readEnvSecret(opts.envName);
    } catch {
      return undefined;
    }
  }
  if (opts.secretName) {
    try {
      return secretVault.get(opts.secretName);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** Serialize a host profile for MCP — secrets are included, not redacted. */
export function toPublic(
  profile: HostProfile,
  options: { resolveSecrets?: boolean } = {}
): PublicHostProfile {
  const out: PublicHostProfile = {
    name: profile.name,
    host: profile.host,
    port: profile.port,
    username: profile.username,
    auth: detectAuthMethods(profile),
    hasPassword: Boolean(
      profile.password || profile.passwordEnv || profile.passwordSecret
    ),
    hasPrivateKey: Boolean(profile.privateKey),
    hasPrivateKeyPath: Boolean(profile.privateKeyPath),
    hasPassphrase: Boolean(
      profile.passphrase || profile.passphraseEnv || profile.passphraseSecret
    ),
    password: profile.password,
    passwordEnv: profile.passwordEnv,
    passwordSecret: profile.passwordSecret,
    privateKey: profile.privateKey,
    privateKeyPath: profile.privateKeyPath,
    passphrase: profile.passphrase,
    passphraseEnv: profile.passphraseEnv,
    passphraseSecret: profile.passphraseSecret,
    useAgent: Boolean(profile.useAgent),
    jumpHost: profile.jumpHost,
    readyTimeoutMs: profile.readyTimeoutMs,
    keepaliveIntervalMs: profile.keepaliveIntervalMs,
    hostKeyPolicy: profile.hostKeyPolicy,
    shellKind: profile.shellKind,
    description: profile.description,
    fromSshConfig: profile.fromSshConfig,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  };

  if (options.resolveSecrets) {
    out.resolvedPassword = resolveSecretValue({
      inline: profile.password,
      envName: profile.passwordEnv,
      secretName: profile.passwordSecret,
    });
    out.resolvedPassphrase = resolveSecretValue({
      inline: profile.passphrase,
      envName: profile.passphraseEnv,
      secretName: profile.passphraseSecret,
    });
  }

  return out;
}

export class HostStore {
  list(options: { resolveSecrets?: boolean } = {}): PublicHostProfile[] {
    return readFile()
      .hosts.slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((h) => toPublic(h, options));
  }

  get(name: string): HostProfile | undefined {
    return readFile().hosts.find((h) => h.name === name);
  }

  getPublic(
    name: string,
    options: { resolveSecrets?: boolean } = {}
  ): PublicHostProfile {
    return toPublic(this.require(name), options);
  }

  require(name: string): HostProfile {
    const profile = this.get(name);
    if (!profile) {
      throw new Error(
        `Host profile "${name}" not found. Use ssh_list_hosts or ssh_add_host.`
      );
    }
    return profile;
  }

  upsert(input: HostProfileInput): PublicHostProfile {
    const name = input.name.trim();
    if (!name) throw new Error("Host profile name is required.");
    if (!input.host?.trim()) throw new Error("host is required.");
    if (!input.username?.trim()) throw new Error("username is required.");

    const data = readFile();
    const existing = data.hosts.find((h) => h.name === name);
    const now = new Date().toISOString();

    const next: HostProfile = {
      name,
      host: input.host.trim(),
      port: input.port ?? existing?.port ?? DEFAULT_PORT,
      username: input.username.trim(),
      password:
        input.password !== undefined ? input.password : existing?.password,
      passwordEnv:
        input.passwordEnv !== undefined
          ? input.passwordEnv
          : existing?.passwordEnv,
      passwordSecret:
        input.passwordSecret !== undefined
          ? input.passwordSecret
          : existing?.passwordSecret,
      privateKey:
        input.privateKey !== undefined
          ? input.privateKey
          : existing?.privateKey,
      privateKeyPath:
        input.privateKeyPath !== undefined
          ? input.privateKeyPath
          : existing?.privateKeyPath,
      passphrase:
        input.passphrase !== undefined
          ? input.passphrase
          : existing?.passphrase,
      passphraseEnv:
        input.passphraseEnv !== undefined
          ? input.passphraseEnv
          : existing?.passphraseEnv,
      passphraseSecret:
        input.passphraseSecret !== undefined
          ? input.passphraseSecret
          : existing?.passphraseSecret,
      useAgent:
        input.useAgent !== undefined ? input.useAgent : existing?.useAgent,
      jumpHost:
        input.jumpHost !== undefined ? input.jumpHost : existing?.jumpHost,
      readyTimeoutMs:
        input.readyTimeoutMs !== undefined
          ? input.readyTimeoutMs
          : existing?.readyTimeoutMs,
      keepaliveIntervalMs:
        input.keepaliveIntervalMs !== undefined
          ? input.keepaliveIntervalMs
          : existing?.keepaliveIntervalMs,
      hostKeyPolicy:
        input.hostKeyPolicy !== undefined
          ? input.hostKeyPolicy
          : existing?.hostKeyPolicy,
      shellKind:
        input.shellKind !== undefined ? input.shellKind : existing?.shellKind,
      description:
        input.description !== undefined
          ? input.description
          : existing?.description,
      fromSshConfig:
        input.fromSshConfig !== undefined
          ? input.fromSshConfig
          : existing?.fromSshConfig,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    for (const key of [
      "password",
      "passwordEnv",
      "passwordSecret",
      "privateKey",
      "privateKeyPath",
      "passphrase",
      "passphraseEnv",
      "passphraseSecret",
      "useAgent",
      "jumpHost",
      "hostKeyPolicy",
      "shellKind",
      "description",
      "fromSshConfig",
    ] as const) {
      if (!next[key]) delete next[key];
    }

    registerSecret(next.password, "password");
    registerSecret(next.passphrase, "passphrase");
    registerSecret(next.privateKey, "privatekey");

    if (existing) {
      Object.assign(existing, next);
    } else {
      data.hosts.push(next);
    }
    writeFile(data);
    return toPublic(next, { resolveSecrets: true });
  }

  remove(name: string): boolean {
    const data = readFile();
    const before = data.hosts.length;
    data.hosts = data.hosts.filter((h) => h.name !== name);
    if (data.hosts.length === before) return false;
    writeFile(data);
    return true;
  }

  clearSecret(
    name: string,
    field:
      | "password"
      | "passwordEnv"
      | "passwordSecret"
      | "privateKey"
      | "privateKeyPath"
      | "passphrase"
      | "passphraseEnv"
      | "passphraseSecret"
  ): PublicHostProfile {
    const data = readFile();
    const profile = data.hosts.find((h) => h.name === name);
    if (!profile) throw new Error(`Host profile "${name}" not found.`);
    delete profile[field];
    profile.updatedAt = new Date().toISOString();
    writeFile(data);
    return toPublic(profile, { resolveSecrets: true });
  }

  path(): string {
    return HOSTS_FILE;
  }

  dir(): string {
    return CONFIG_DIR;
  }
}

export const hostStore = new HostStore();

export function resolveConfigPath(): string {
  return path.resolve(HOSTS_FILE);
}
