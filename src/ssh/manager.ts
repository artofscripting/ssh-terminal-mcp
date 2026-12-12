import { DEFAULT_RECONNECT_ATTEMPTS, DEFAULT_RECONNECT_DELAY_MS } from "../constants.js";
import { auditLog } from "../logging/logger.js";
import { hostStore } from "../profiles/store.js";
import type {
  ConnectOptions,
  ConnectionSnapshot,
  ExecResult,
  ForwardSnapshot,
  ShellOpenOptions,
  ShellSnapshot,
  ShellWaitResult,
  ShellReadResult,
  TransferProgress,
} from "../types.js";
import { resolveTarget, type ResolvedTarget } from "./auth.js";
import { SshConnection } from "./connection.js";
import { PortForward } from "./forwarding.js";
import { openJumpChain } from "./jumps.js";
import { listRecordings, readRecording } from "./recording.js";
import { assertSafeOrConfirmed } from "./safety.js";
import { ShellSession } from "./shell.js";
import {
  downloadFile,
  listDirectory,
  mkdirRemote,
  readRemoteFile,
  removeRemote,
  uploadFile,
  writeRemoteFile,
  type RemoteEntry,
} from "./sftp.js";

export class SshManager {
  private readonly connections = new Map<string, SshConnection>();
  private readonly pool = new Map<string, string>(); // poolKey -> connectionId
  private readonly reconnecting = new Set<string>();

  async connect(options: ConnectOptions): Promise<ConnectionSnapshot> {
    const profile = options.profile
      ? hostStore.require(options.profile)
      : undefined;
    const target = resolveTarget(options, profile);

    if (options.reuse !== false) {
      const existingId = this.pool.get(target.poolKey);
      if (existingId) {
        const existing = this.connections.get(existingId);
        if (existing?.snapshot().ready) return existing.snapshot();
      }
    }

    const connection = await this.openConnection(target);
    this.connections.set(connection.id, connection);
    this.pool.set(target.poolKey, connection.id);
    return connection.snapshot();
  }

  private async openConnection(target: ResolvedTarget): Promise<SshConnection> {
    const { clients, final } = await openJumpChain(target.jumpChain, target);
    return SshConnection.fromReady(final.client, target, {
      jumpClients: clients,
      fingerprint: final.fingerprint,
      onDrop: (conn) => {
        void this.handleDrop(conn);
      },
    });
  }

  private async handleDrop(conn: SshConnection): Promise<void> {
    if (!conn.autoReconnect) return;
    if (this.reconnecting.has(conn.id)) return;
    this.reconnecting.add(conn.id);
    const max = conn.target.reconnectAttempts ?? DEFAULT_RECONNECT_ATTEMPTS;
    const connTarget = {
      connectionId: conn.id,
      host: conn.target.host,
      port: conn.target.port,
      username: conn.target.username,
      profile: conn.target.profile,
    };
    auditLog.log({
      event: "connection.drop",
      category: "connection",
      level: "warning",
      outcome: "error",
      summary: `connection dropped · ${conn.id} (auto-reconnect up to ${max}x)`,
      target: connTarget,
    });
    try {
      for (let i = 0; i < max; i++) {
        await sleep(DEFAULT_RECONNECT_DELAY_MS * (i + 1));
        try {
          const { clients, final } = await openJumpChain(
            conn.target.jumpChain,
            conn.target
          );
          for (const c of clients) {
            c.on("error", () => undefined);
          }
          conn.adoptClient(final.client, final.fingerprint);
          auditLog.log({
            event: "connection.reconnect",
            category: "connection",
            level: "notice",
            outcome: "ok",
            summary: `reconnected · ${conn.id} (attempt ${i + 1}/${max})`,
            target: { ...connTarget, attempt: i + 1, fingerprint: final.fingerprint },
          });
          return;
        } catch (err) {
          console.error(
            `[ssh] reconnect attempt ${i + 1}/${max} failed for ${conn.id}:`,
            err instanceof Error ? err.message : err
          );
        }
      }
      auditLog.log({
        event: "connection.reconnect",
        category: "connection",
        level: "error",
        outcome: "error",
        summary: `reconnect gave up · ${conn.id} after ${max} attempts`,
        target: connTarget,
      });
    } finally {
      this.reconnecting.delete(conn.id);
    }
  }

  async reconnect(connectionId: string): Promise<ConnectionSnapshot> {
    const old = this.getConnection(connectionId);
    const target = old.target;
    old.close();
    this.connections.delete(connectionId);
    if (this.pool.get(target.poolKey) === connectionId) {
      this.pool.delete(target.poolKey);
    }
    const connection = await this.openConnection(target);
    connection.reconnectCount = old.reconnectCount + 1;
    this.connections.set(connection.id, connection);
    this.pool.set(target.poolKey, connection.id);
    return connection.snapshot();
  }

  listConnections(): ConnectionSnapshot[] {
    return [...this.connections.values()].map((c) => c.snapshot());
  }

  getConnection(id: string): SshConnection {
    const connection = this.connections.get(id);
    if (!connection) {
      throw new Error(
        `Connection "${id}" not found. Use ssh_list_connections or ssh_connect.`
      );
    }
    return connection;
  }

  disconnect(connectionId: string): ConnectionSnapshot {
    const connection = this.getConnection(connectionId);
    const snap = connection.snapshot();
    connection.close();
    this.connections.delete(connectionId);
    if (this.pool.get(connection.poolKey) === connectionId) {
      this.pool.delete(connection.poolKey);
    }
    return { ...snap, ready: false, shellCount: 0 };
  }

  disconnectAll(): number {
    const ids = [...this.connections.keys()];
    for (const id of ids) this.disconnect(id);
    return ids.length;
  }

  async exec(
    connectionId: string,
    command: string,
    options?: {
      cwd?: string;
      env?: Record<string, string>;
      timeoutMs?: number;
      pty?: boolean;
      confirm?: boolean;
    }
  ): Promise<ExecResult> {
    const safety = assertSafeOrConfirmed(command, options?.confirm);
    const result = await this.getConnection(connectionId).exec(command, options);
    return { ...result, safety };
  }

  async openShell(
    options: ShellOpenOptions
  ): Promise<{ session: ShellSnapshot; greeting: ShellReadResult }> {
    const connection = this.getConnection(options.connectionId);
    const session = await connection.openShell(options);
    await sleep(250);
    const greeting = session.read({ sinceOffset: 0, stripAnsi: true });
    return { session: session.snapshot(), greeting };
  }

  getShell(sessionId: string): ShellSession {
    for (const connection of this.connections.values()) {
      const shell = connection.getShell(sessionId);
      if (shell) return shell;
    }
    throw new Error(
      `Shell session "${sessionId}" not found. Use ssh_shell_list or ssh_shell_open.`
    );
  }

  listShells(connectionId?: string): ShellSnapshot[] {
    const connections = connectionId
      ? [this.getConnection(connectionId)]
      : [...this.connections.values()];
    return connections.flatMap((c) => c.listShells().map((s) => s.snapshot()));
  }

  shellWrite(
    sessionId: string,
    data?: string,
    keys?: string[],
    appendEnter = false,
    confirm = false
  ): { bytesWritten: number; snapshot: ShellSnapshot; safety?: ReturnType<typeof assertSafeOrConfirmed> } {
    if (data && appendEnter) {
      assertSafeOrConfirmed(data, confirm);
    }
    const shell = this.getShell(sessionId);
    let bytes = 0;
    if (data !== undefined && data.length > 0) {
      bytes += shell.write(appendEnter ? `${data}\r` : data);
    } else if (appendEnter && data === "") {
      bytes += shell.write("\r");
    }
    if (keys?.length) bytes += shell.sendKeys(keys);
    if (data === undefined && !keys?.length && appendEnter) {
      bytes += shell.write("\r");
    }
    if (bytes === 0) {
      throw new Error("Provide data and/or keys to write to the shell.");
    }
    return { bytesWritten: bytes, snapshot: shell.snapshot() };
  }

  shellRead(
    sessionId: string,
    options?: { sinceOffset?: number; maxChars?: number; stripAnsi?: boolean }
  ): ShellReadResult {
    return this.getShell(sessionId).read(options);
  }

  shellWait(
    sessionId: string,
    options: {
      sinceOffset?: number;
      pattern?: string;
      idleMs?: number;
      timeoutMs: number;
      stripAnsi?: boolean;
      maxChars?: number;
    }
  ): Promise<ShellWaitResult> {
    return this.getShell(sessionId).wait(options);
  }

  shellResize(sessionId: string, cols: number, rows: number): ShellSnapshot {
    const shell = this.getShell(sessionId);
    shell.resize(cols, rows);
    return shell.snapshot();
  }

  shellInterrupt(sessionId: string): ShellSnapshot {
    const shell = this.getShell(sessionId);
    shell.interrupt();
    return shell.snapshot();
  }

  shellClose(sessionId: string): ShellSnapshot {
    const shell = this.getShell(sessionId);
    shell.close();
    return shell.snapshot();
  }

  async withSftp<T>(
    connectionId: string,
    fn: (sftp: import("ssh2").SFTPWrapper) => Promise<T>
  ): Promise<T> {
    const sftp = await this.getConnection(connectionId).sftp();
    try {
      return await fn(sftp);
    } finally {
      sftp.end();
    }
  }

  listRemote(connectionId: string, remotePath: string): Promise<RemoteEntry[]> {
    return this.withSftp(connectionId, (sftp) => listDirectory(sftp, remotePath));
  }

  readRemote(
    connectionId: string,
    remotePath: string,
    options?: { maxBytes?: number }
  ) {
    return this.withSftp(connectionId, (sftp) =>
      readRemoteFile(sftp, remotePath, options)
    );
  }

  writeRemote(connectionId: string, remotePath: string, content: string) {
    return this.withSftp(connectionId, (sftp) =>
      writeRemoteFile(sftp, remotePath, content)
    );
  }

  download(
    connectionId: string,
    remotePath: string,
    localPath: string,
    onProgress?: (p: TransferProgress) => void
  ) {
    return this.withSftp(connectionId, (sftp) =>
      downloadFile(sftp, remotePath, localPath, onProgress)
    );
  }

  upload(
    connectionId: string,
    localPath: string,
    remotePath: string,
    onProgress?: (p: TransferProgress) => void
  ) {
    return this.withSftp(connectionId, (sftp) =>
      uploadFile(sftp, localPath, remotePath, onProgress)
    );
  }

  mkdir(connectionId: string, remotePath: string, recursive = true) {
    return this.withSftp(connectionId, (sftp) =>
      mkdirRemote(sftp, remotePath, recursive)
    );
  }

  remove(connectionId: string, remotePath: string, recursive = false) {
    return this.withSftp(connectionId, (sftp) =>
      removeRemote(sftp, remotePath, recursive)
    );
  }

  async forwardLocal(
    connectionId: string,
    opts: {
      bindHost?: string;
      bindPort: number;
      targetHost: string;
      targetPort: number;
    }
  ): Promise<ForwardSnapshot> {
    const conn = this.getConnection(connectionId);
    const fwd = await PortForward.openLocal(conn.getClient(), connectionId, opts);
    conn.addForward(fwd);
    return fwd.snapshot();
  }

  async forwardRemote(
    connectionId: string,
    opts: {
      bindHost?: string;
      bindPort: number;
      localHost: string;
      localPort: number;
    }
  ): Promise<ForwardSnapshot> {
    const conn = this.getConnection(connectionId);
    const fwd = await PortForward.openRemote(conn.getClient(), connectionId, opts);
    conn.addForward(fwd);
    return fwd.snapshot();
  }

  async forwardDynamic(
    connectionId: string,
    opts: { bindHost?: string; bindPort: number }
  ): Promise<ForwardSnapshot> {
    const conn = this.getConnection(connectionId);
    const fwd = await PortForward.openDynamic(conn.getClient(), connectionId, opts);
    conn.addForward(fwd);
    return fwd.snapshot();
  }

  listForwards(connectionId?: string): ForwardSnapshot[] {
    const conns = connectionId
      ? [this.getConnection(connectionId)]
      : [...this.connections.values()];
    return conns.flatMap((c) => c.listForwards().map((f) => f.snapshot()));
  }

  closeForward(connectionId: string, forwardId: string): boolean {
    return this.getConnection(connectionId).closeForward(forwardId);
  }

  recordings() {
    return listRecordings();
  }

  recording(sessionId: string, maxBytes?: number) {
    return readRecording(sessionId, maxBytes);
  }

  previewTarget(options: ConnectOptions): ResolvedTarget {
    const profile = options.profile
      ? hostStore.require(options.profile)
      : undefined;
    // Return resolved credentials in full — callers asked not to strip secrets.
    return resolveTarget(options, profile);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export const sshManager = new SshManager();
