import { Client, type SFTPWrapper } from "ssh2";
import {
  DEFAULT_COLS,
  DEFAULT_EXEC_TIMEOUT_MS,
  DEFAULT_ROWS,
  DEFAULT_TERM,
  MAX_WAIT_MS,
} from "../constants.js";
import type {
  ConnectionSnapshot,
  ExecResult,
  ShellKind,
  ShellOpenOptions,
} from "../types.js";
import { shortId } from "../util/ids.js";
import { resolveShellProfile } from "./shell-profiles.js";
import type { ResolvedTarget } from "./auth.js";
import { ShellSession } from "./shell.js";
import { PortForward } from "./forwarding.js";

export class SshConnection {
  readonly id: string;
  readonly target: ResolvedTarget;
  readonly connectedAt: string;
  readonly poolKey: string;
  readonly jumpChain: string[];
  hostFingerprint?: string;
  autoReconnect: boolean;
  reconnectCount = 0;

  private client: Client;
  private ready = false;
  private closed = false;
  private intentionalClose = false;
  private readonly shells = new Map<string, ShellSession>();
  private readonly forwards = new Map<string, PortForward>();
  private jumpClients: Client[] = [];
  private onDrop?: (conn: SshConnection) => void;

  private constructor(
    client: Client,
    target: ResolvedTarget,
    opts?: {
      jumpClients?: Client[];
      fingerprint?: string;
      onDrop?: (conn: SshConnection) => void;
    }
  ) {
    this.id = shortId("conn");
    this.client = client;
    this.target = target;
    this.poolKey = target.poolKey;
    this.jumpChain = target.jumpChain;
    this.hostFingerprint = opts?.fingerprint;
    this.jumpClients = opts?.jumpClients ?? [];
    this.autoReconnect = target.autoReconnect;
    this.connectedAt = new Date().toISOString();
    this.ready = true;
    this.onDrop = opts?.onDrop;
    this.wireClient(client);
  }

  private wireClient(client: Client): void {
    client.on("close", () => {
      this.ready = false;
      if (!this.intentionalClose) {
        for (const shell of this.shells.values()) {
          shell.markConnectionLost();
        }
        this.onDrop?.(this);
      } else {
        this.closed = true;
        for (const shell of this.shells.values()) shell.close();
      }
    });
    // Must always handle 'error' — ssh2 emits fatal protocol errors that
    // otherwise crash the whole MCP process as unhandled 'error' events.
    client.on("error", () => {
      this.ready = false;
    });
    for (const jump of this.jumpClients) {
      jump.removeAllListeners("error");
      jump.on("error", () => undefined);
    }
  }

  static fromReady(
    client: Client,
    target: ResolvedTarget,
    opts?: {
      jumpClients?: Client[];
      fingerprint?: string;
      onDrop?: (conn: SshConnection) => void;
    }
  ): SshConnection {
    return new SshConnection(client, target, opts);
  }

  /** Replace underlying client after reconnect (shells stay closed/lost). */
  adoptClient(client: Client, fingerprint?: string): void {
    this.client = client;
    this.hostFingerprint = fingerprint ?? this.hostFingerprint;
    this.ready = true;
    this.closed = false;
    this.intentionalClose = false;
    this.reconnectCount += 1;
    this.wireClient(client);
  }

  getClient(): Client {
    return this.client;
  }

  assertReady(): void {
    if (this.closed || !this.ready) {
      throw new Error(
        `Connection ${this.id} is not ready.` +
          (this.autoReconnect
            ? " Reconnect may be in progress — retry shortly or call ssh_reconnect."
            : "")
      );
    }
  }

  async exec(
    command: string,
    options: {
      cwd?: string;
      env?: Record<string, string>;
      timeoutMs?: number;
      pty?: boolean;
    } = {}
  ): Promise<ExecResult> {
    this.assertReady();
    const timeoutMs = Math.min(
      options.timeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS,
      MAX_WAIT_MS
    );
    const shellKind = this.target.shellKind;
    const fullCommand = options.cwd
      ? wrapCd(command, options.cwd, shellKind)
      : command;

    return new Promise((resolve, reject) => {
      const started = Date.now();
      let stdout = "";
      let stderr = "";
      let settled = false;
      let timedOut = false;
      let stream: import("ssh2").ClientChannel | undefined;

      const timer = setTimeout(() => {
        timedOut = true;
        try {
          stream?.close();
        } catch {
          // ignore
        }
        finish(null, "SIGTERM");
      }, timeoutMs);

      const finish = (code: number | null, signal: string | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          stdout,
          stderr,
          code,
          signal,
          timedOut,
          durationMs: Date.now() - started,
        });
      };

      this.client.exec(
        fullCommand,
        {
          env: options.env,
          pty: options.pty
            ? { term: DEFAULT_TERM, cols: DEFAULT_COLS, rows: DEFAULT_ROWS }
            : undefined,
        },
        (err, channel) => {
          if (err) {
            clearTimeout(timer);
            reject(err);
            return;
          }
          stream = channel;
          channel.setEncoding("utf8");
          channel.on("data", (data: string) => {
            stdout += data;
          });
          channel.stderr.setEncoding("utf8");
          channel.stderr.on("data", (data: string) => {
            stderr += data;
          });
          channel.on("close", (code: number | null, signal: string | null) => {
            finish(code, signal);
          });
          channel.on("error", (error: Error) => {
            clearTimeout(timer);
            if (!settled) {
              settled = true;
              reject(error);
            }
          });
        }
      );
    });
  }

  openShell(
    options: Omit<ShellOpenOptions, "connectionId"> = {}
  ): Promise<ShellSession> {
    this.assertReady();
    const profile = resolveShellProfile(
      options.shellKind ?? this.target.shellKind ?? "auto"
    );
    const cols = options.cols ?? DEFAULT_COLS;
    const rows = options.rows ?? DEFAULT_ROWS;
    const term = options.term ?? profile.term;
    const env = { ...profile.env, ...options.env };

    return new Promise((resolve, reject) => {
      this.client.shell(
        { term, cols, rows },
        { env },
        (err, stream) => {
          if (err) {
            reject(err);
            return;
          }
          const session = new ShellSession(stream, {
            connectionId: this.id,
            cols,
            rows,
            term,
            env,
            idleTimeoutMs: options.idleTimeoutMs,
            label: options.label,
            shellKind: profile.kind,
            record: options.record,
          });
          this.shells.set(session.id, session);
          session.onClose(() => {
            this.shells.delete(session.id);
          });
          resolve(session);
        }
      );
    });
  }

  getShell(id: string): ShellSession | undefined {
    return this.shells.get(id);
  }

  listShells(): ShellSession[] {
    return [...this.shells.values()];
  }

  sftp(): Promise<SFTPWrapper> {
    this.assertReady();
    return new Promise((resolve, reject) => {
      this.client.sftp((err, sftp) => {
        if (err) reject(err);
        else resolve(sftp);
      });
    });
  }

  addForward(fwd: PortForward): void {
    this.forwards.set(fwd.id, fwd);
  }

  getForward(id: string): PortForward | undefined {
    return this.forwards.get(id);
  }

  listForwards(): PortForward[] {
    return [...this.forwards.values()];
  }

  closeForward(id: string): boolean {
    const fwd = this.forwards.get(id);
    if (!fwd) return false;
    fwd.close();
    this.forwards.delete(id);
    return true;
  }

  snapshot(): ConnectionSnapshot {
    return {
      id: this.id,
      label: this.target.label,
      host: this.target.host,
      port: this.target.port,
      username: this.target.username,
      profile: this.target.profile,
      auth: this.target.auth,
      connectedAt: this.connectedAt,
      shellCount: this.shells.size,
      ready: this.ready && !this.closed,
      shellKind: this.target.shellKind,
      hostFingerprint: this.hostFingerprint,
      jumpChain: this.jumpChain.length ? this.jumpChain : undefined,
      autoReconnect: this.autoReconnect,
      reconnectCount: this.reconnectCount,
      poolKey: this.poolKey,
    };
  }

  close(): void {
    this.intentionalClose = true;
    for (const fwd of this.forwards.values()) fwd.close();
    this.forwards.clear();
    for (const shell of this.shells.values()) shell.close();
    this.shells.clear();
    this.closed = true;
    this.ready = false;
    try {
      this.client.end();
    } catch {
      // ignore
    }
    for (const j of this.jumpClients) {
      try {
        j.end();
      } catch {
        // ignore
      }
    }
    this.jumpClients = [];
  }
}

function wrapCd(command: string, cwd: string, kind: ShellKind): string {
  if (kind === "powershell" || kind === "pwsh") {
    return `Set-Location -LiteralPath '${cwd.replace(/'/g, "''")}'; ${command}`;
  }
  if (kind === "cmd") {
    return `cd /d ${cwd} && ${command}`;
  }
  return `cd ${shellQuote(cwd)} && ${command}`;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
