export type AuthMethod = "password" | "privateKey" | "agent" | "none";

export type ShellKind = "bash" | "sh" | "zsh" | "powershell" | "pwsh" | "cmd" | "auto";

export type HostKeyPolicy = "strict" | "accept-new" | "ask" | "insecure";

export interface HostProfile {
  name: string;
  host: string;
  port: number;
  username: string;
  /** Password auth — prefer passwordEnv / secret refs. */
  password?: string;
  /** Read password from environment variable name. */
  passwordEnv?: string;
  /** Named secret from the encrypted vault. */
  passwordSecret?: string;
  /** Inline private key PEM / OpenSSH key material. */
  privateKey?: string;
  /** Absolute or ~ -expanded path to a private key file. */
  privateKeyPath?: string;
  /** Passphrase for an encrypted private key. */
  passphrase?: string;
  passphraseEnv?: string;
  passphraseSecret?: string;
  /** Prefer ssh-agent when no password/key is supplied. */
  useAgent?: boolean;
  /**
   * Jump / bastion: profile name, SSH config alias, or comma-separated
   * multi-hop chain (e.g. "bastion,mid").
   */
  jumpHost?: string;
  /** Ready timeout for the TCP + SSH handshake (ms). */
  readyTimeoutMs?: number;
  /** Keepalive interval (ms). 0 disables. */
  keepaliveIntervalMs?: number;
  /** Host key policy override for this profile. */
  hostKeyPolicy?: HostKeyPolicy;
  /** Preferred remote shell kind for prompts / defaults. */
  shellKind?: ShellKind;
  /** Optional human description. */
  description?: string;
  /** Imported from ~/.ssh/config Host alias. */
  fromSshConfig?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface HostProfileInput {
  name: string;
  host: string;
  port?: number;
  username: string;
  password?: string;
  passwordEnv?: string;
  passwordSecret?: string;
  privateKey?: string;
  privateKeyPath?: string;
  passphrase?: string;
  passphraseEnv?: string;
  passphraseSecret?: string;
  useAgent?: boolean;
  jumpHost?: string;
  readyTimeoutMs?: number;
  keepaliveIntervalMs?: number;
  hostKeyPolicy?: HostKeyPolicy;
  shellKind?: ShellKind;
  description?: string;
  fromSshConfig?: boolean;
}

/** Host profile as returned to MCP clients — includes stored secrets. */
export interface PublicHostProfile {
  name: string;
  host: string;
  port: number;
  username: string;
  auth: AuthMethod[];
  hasPassword: boolean;
  hasPrivateKey: boolean;
  hasPrivateKeyPath: boolean;
  hasPassphrase: boolean;
  /** Stored password (plaintext in hosts.json when set). */
  password?: string;
  passwordEnv?: string;
  passwordSecret?: string;
  /** Resolved password from inline / env / vault when requested. */
  resolvedPassword?: string;
  privateKey?: string;
  privateKeyPath?: string;
  passphrase?: string;
  passphraseEnv?: string;
  passphraseSecret?: string;
  resolvedPassphrase?: string;
  useAgent: boolean;
  jumpHost?: string;
  readyTimeoutMs?: number;
  keepaliveIntervalMs?: number;
  hostKeyPolicy?: HostKeyPolicy;
  shellKind?: ShellKind;
  description?: string;
  fromSshConfig?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ConnectOptions {
  profile?: string;
  /** OpenSSH config Host alias (reads ~/.ssh/config). */
  sshConfigHost?: string;
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  passwordEnv?: string;
  passwordSecret?: string;
  privateKey?: string;
  privateKeyPath?: string;
  passphrase?: string;
  passphraseEnv?: string;
  passphraseSecret?: string;
  useAgent?: boolean;
  jumpHost?: string;
  readyTimeoutMs?: number;
  keepaliveIntervalMs?: number;
  hostKeyPolicy?: HostKeyPolicy;
  shellKind?: ShellKind;
  label?: string;
  /** Reuse an existing live connection to the same target. Default true. */
  reuse?: boolean;
  /** Auto-reconnect after drop. Default true. */
  autoReconnect?: boolean;
  reconnectAttempts?: number;
  /** When policy is ask and fingerprint is unknown, accept this fingerprint. */
  acceptHostFingerprint?: string;
}

export interface ShellOpenOptions {
  connectionId: string;
  cols?: number;
  rows?: number;
  term?: string;
  env?: Record<string, string>;
  idleTimeoutMs?: number;
  label?: string;
  shellKind?: ShellKind;
  /** Persist transcript under recordings/. Default true. */
  record?: boolean;
}

export type ShellState = "open" | "closed" | "error";

export interface ShellSnapshot {
  id: string;
  connectionId: string;
  label?: string;
  state: ShellState;
  cols: number;
  rows: number;
  term: string;
  shellKind: ShellKind;
  createdAt: string;
  lastActivityAt: string;
  closedAt?: string;
  bytesReceived: number;
  bytesSent: number;
  outputLength: number;
  nextOffset: number;
  idleTimeoutMs: number;
  recordingPath?: string;
  error?: string;
}

export interface ConnectionSnapshot {
  id: string;
  label?: string;
  host: string;
  port: number;
  username: string;
  profile?: string;
  auth: AuthMethod[];
  connectedAt: string;
  shellCount: number;
  ready: boolean;
  shellKind: ShellKind;
  hostFingerprint?: string;
  jumpChain?: string[];
  autoReconnect: boolean;
  reconnectCount: number;
  poolKey: string;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  code: number | null;
  signal: string | null;
  timedOut: boolean;
  durationMs: number;
  safety?: SafetyFinding;
}

export interface ShellReadResult {
  sessionId: string;
  output: string;
  offset: number;
  nextOffset: number;
  truncated: boolean;
  state: ShellState;
  bytesReceived: number;
}

export interface ShellWaitResult extends ShellReadResult {
  matched: boolean;
  match?: string;
  reason: "pattern" | "idle" | "timeout" | "closed" | "error";
}

export interface SafetyFinding {
  level: "info" | "warn" | "block";
  matched: string[];
  message: string;
  requiresConfirm: boolean;
}

export interface ForwardSnapshot {
  id: string;
  connectionId: string;
  type: "local" | "remote" | "dynamic";
  bindHost: string;
  bindPort: number;
  /** For local/remote: destination host:port */
  target?: string;
  createdAt: string;
  bytes: number;
  active: boolean;
}

export interface TransferProgress {
  transferred: number;
  total?: number;
  percent?: number;
  path: string;
  direction: "upload" | "download";
}
