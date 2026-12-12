import fs from "node:fs";
import type { ConnectConfig } from "ssh2";
import {
  DEFAULT_HOST_KEY_POLICY,
  DEFAULT_PORT,
  type HostKeyPolicy,
} from "../constants.js";
import { registerSecret } from "../logging/redact.js";
import { secretVault } from "../secrets/vault.js";
import type { AuthMethod, ConnectOptions, HostProfile, ShellKind } from "../types.js";
import { detectAuthMethods } from "../profiles/store.js";
import { expandHome } from "../util/text.js";
import { expandEnvRefs, readEnvSecret } from "../util/env-expand.js";
import { createHostVerifier } from "./known-hosts.js";
import { sshConfigToConnectHints } from "./ssh-config.js";

export interface ResolvedTarget {
  host: string;
  port: number;
  username: string;
  password?: string;
  privateKey?: string | Buffer;
  passphrase?: string;
  agent?: string;
  readyTimeout: number;
  keepaliveInterval: number;
  profile?: string;
  label?: string;
  /** Comma-separated or list of jump hops (profile names or host specs). */
  jumpChain: string[];
  auth: AuthMethod[];
  hostKeyPolicy: HostKeyPolicy;
  acceptHostFingerprint?: string;
  shellKind: ShellKind;
  autoReconnect: boolean;
  reconnectAttempts: number;
  poolKey: string;
}

function loadPrivateKey(
  inline?: string,
  keyPath?: string
): string | Buffer | undefined {
  if (inline?.trim()) return expandEnvRefs(inline);
  if (keyPath?.trim()) {
    const resolved = expandHome(expandEnvRefs(keyPath.trim()));
    if (!fs.existsSync(resolved)) {
      throw new Error(`Private key file not found: ${resolved}`);
    }
    return fs.readFileSync(resolved);
  }
  return undefined;
}

function resolveSecret(opts: {
  inline?: string;
  envName?: string;
  secretName?: string;
}): string | undefined {
  if (opts.inline !== undefined && opts.inline !== "") {
    return expandEnvRefs(opts.inline);
  }
  if (opts.envName) return readEnvSecret(opts.envName);
  if (opts.secretName) return secretVault.get(opts.secretName);
  return undefined;
}

function parseJumpChain(jump?: string): string[] {
  if (!jump?.trim()) return [];
  return jump
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function poolKeyFor(host: string, port: number, username: string): string {
  return `${username}@${host}:${port}`.toLowerCase();
}

export function resolveTarget(
  options: ConnectOptions,
  profile?: HostProfile
): ResolvedTarget {
  let merged: ConnectOptions = { ...options };

  if (options.sshConfigHost) {
    const hints = sshConfigToConnectHints(options.sshConfigHost);
    merged = {
      ...hints,
      ...merged,
      host: merged.host ?? hints.host,
      port: merged.port ?? hints.port,
      username: merged.username ?? hints.username,
      privateKeyPath: merged.privateKeyPath ?? hints.privateKeyPath,
      jumpHost: merged.jumpHost ?? hints.jumpHost,
      useAgent: merged.useAgent ?? hints.useAgent,
      label: merged.label ?? options.sshConfigHost,
    };
  }

  const host = (merged.host ?? profile?.host)?.trim();
  const username = (merged.username ?? profile?.username)?.trim();
  if (!host) throw new Error("host is required (or provide a profile / sshConfigHost).");
  if (!username) throw new Error("username is required (or provide a profile / sshConfigHost).");

  const password = resolveSecret({
    inline: merged.password ?? profile?.password,
    envName: merged.passwordEnv ?? profile?.passwordEnv,
    secretName: merged.passwordSecret ?? profile?.passwordSecret,
  });
  const passphrase = resolveSecret({
    inline: merged.passphrase ?? profile?.passphrase,
    envName: merged.passphraseEnv ?? profile?.passphraseEnv,
    secretName: merged.passphraseSecret ?? profile?.passphraseSecret,
  });
  const privateKey = loadPrivateKey(
    merged.privateKey ?? profile?.privateKey,
    merged.privateKeyPath ?? profile?.privateKeyPath
  );
  const useAgent =
    merged.useAgent ??
    profile?.useAgent ??
    (!password && !privateKey);

  const agent =
    useAgent && process.env.SSH_AUTH_SOCK
      ? process.env.SSH_AUTH_SOCK
      : undefined;

  if (!password && !privateKey && !agent) {
    throw new Error(
      "No authentication method available. Provide password / passwordEnv / passwordSecret, privateKey/privateKeyPath, or SSH agent (SSH_AUTH_SOCK)."
    );
  }

  // Register resolved credentials so they are scrubbed from audit logs even if
  // they later surface inside command output (e.g. a user cats a config file).
  registerSecret(password, "password");
  registerSecret(passphrase, "passphrase");
  if (typeof privateKey === "string") registerSecret(privateKey, "privatekey");
  else if (Buffer.isBuffer(privateKey)) registerSecret(privateKey.toString("utf8"), "privatekey");

  const port = merged.port ?? profile?.port ?? DEFAULT_PORT;
  const jumpChain = parseJumpChain(merged.jumpHost ?? profile?.jumpHost);
  const auth = detectAuthMethods({
    password,
    privateKey: privateKey ? "set" : undefined,
    privateKeyPath: merged.privateKeyPath ?? profile?.privateKeyPath,
    useAgent: Boolean(agent) || Boolean(useAgent),
  });

  return {
    host,
    port,
    username,
    password,
    privateKey,
    passphrase,
    agent,
    readyTimeout: merged.readyTimeoutMs ?? profile?.readyTimeoutMs ?? 20_000,
    keepaliveInterval:
      merged.keepaliveIntervalMs ?? profile?.keepaliveIntervalMs ?? 15_000,
    profile: merged.profile ?? profile?.name,
    label:
      merged.label ??
      merged.profile ??
      merged.sshConfigHost ??
      profile?.name,
    jumpChain,
    auth,
    hostKeyPolicy:
      merged.hostKeyPolicy ??
      profile?.hostKeyPolicy ??
      DEFAULT_HOST_KEY_POLICY,
    acceptHostFingerprint: merged.acceptHostFingerprint,
    shellKind: merged.shellKind ?? profile?.shellKind ?? "auto",
    autoReconnect: merged.autoReconnect !== false,
    reconnectAttempts: merged.reconnectAttempts ?? 3,
    poolKey: poolKeyFor(host, port, username),
  };
}

export function toConnectConfig(
  target: ResolvedTarget,
  extras?: { sock?: NodeJS.ReadableStream }
): ConnectConfig & { _hostKey?: ReturnType<typeof createHostVerifier> } {
  const hostKey = createHostVerifier(
    target.host,
    target.port,
    target.hostKeyPolicy,
    target.acceptHostFingerprint
  );

  const config: ConnectConfig = {
    host: extras?.sock ? undefined : target.host,
    port: extras?.sock ? undefined : target.port,
    username: target.username,
    readyTimeout: target.readyTimeout,
    keepaliveInterval: target.keepaliveInterval,
    tryKeyboard: false,
    hostVerifier: (key: Buffer) => {
      try {
        return hostKey.hostVerifier(key);
      } catch (err) {
        (config as { __hostKeyError?: Error }).__hostKeyError =
          err instanceof Error ? err : new Error(String(err));
        return false;
      }
    },
    sock: extras?.sock as ConnectConfig["sock"],
  };
  if (target.password) config.password = target.password;
  if (target.privateKey) config.privateKey = target.privateKey;
  if (target.passphrase) config.passphrase = target.passphrase;
  if (target.agent) config.agent = target.agent;

  return Object.assign(config, { _hostKey: hostKey });
}

export function takeHostKeyError(config: ConnectConfig): Error | undefined {
  const err = (config as { __hostKeyError?: Error }).__hostKeyError;
  delete (config as { __hostKeyError?: Error }).__hostKeyError;
  return err;
}
