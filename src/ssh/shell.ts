import type { ClientChannel } from "ssh2";
import {
  DEFAULT_COLS,
  DEFAULT_ROWS,
  DEFAULT_SHELL_IDLE_MS,
  DEFAULT_TERM,
  OUTPUT_BUFFER_LIMIT,
} from "../constants.js";
import { emitShellOutput } from "../events.js";
import type {
  ShellKind,
  ShellOpenOptions,
  ShellReadResult,
  ShellSnapshot,
  ShellState,
  ShellWaitResult,
} from "../types.js";
import { OutputBuffer } from "../util/buffer.js";
import { shortId } from "../util/ids.js";
import { stripAnsi } from "../util/ansi.js";
import { decodeControlEscapes, resolveKey } from "../util/text.js";
import { SessionRecorder } from "./recording.js";

export class ShellSession {
  readonly id: string;
  readonly connectionId: string;
  readonly label?: string;
  readonly term: string;
  readonly shellKind: ShellKind;
  readonly createdAt: string;
  readonly idleTimeoutMs: number;
  readonly recordingPath?: string;

  private stream: ClientChannel;
  private buffer: OutputBuffer;
  private state: ShellState = "open";
  private cols: number;
  private rows: number;
  private lastActivityAt: string;
  private closedAt?: string;
  private error?: string;
  private bytesReceived = 0;
  private bytesSent = 0;
  private idleTimer?: NodeJS.Timeout;
  private readonly waiters = new Set<() => void>();
  private readonly onCloseCallbacks = new Set<() => void>();
  private recorder?: SessionRecorder;

  constructor(stream: ClientChannel, options: ShellOpenOptions) {
    this.id = shortId("sh");
    this.connectionId = options.connectionId;
    this.label = options.label;
    this.term = options.term ?? DEFAULT_TERM;
    this.shellKind = options.shellKind ?? "auto";
    this.cols = options.cols ?? DEFAULT_COLS;
    this.rows = options.rows ?? DEFAULT_ROWS;
    this.idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_SHELL_IDLE_MS;
    this.createdAt = new Date().toISOString();
    this.lastActivityAt = this.createdAt;
    this.stream = stream;
    this.buffer = new OutputBuffer(OUTPUT_BUFFER_LIMIT);

    if (options.record !== false) {
      this.recorder = new SessionRecorder(this.id);
      this.recordingPath = this.recorder.filePath;
    }

    stream.setEncoding("utf8");
    stream.on("data", (data: string) => this.onOutput(data));
    stream.stderr?.setEncoding("utf8");
    stream.stderr?.on("data", (data: string) => this.onOutput(data));
    stream.on("close", () => this.markClosed());
    stream.on("error", (err: Error) => {
      this.error = err.message;
      this.state = "error";
      this.markClosed();
    });

    this.resetIdleTimer();
  }

  private onOutput(data: string): void {
    this.bytesReceived += Buffer.byteLength(data, "utf8");
    this.buffer.append(data);
    this.recorder?.output(data);
    this.touch();
    this.notifyWaiters();
    emitShellOutput(this.id, data, this.buffer.nextOffset);
  }

  private touch(): void {
    this.lastActivityAt = new Date().toISOString();
    this.resetIdleTimer();
  }

  private resetIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    if (this.idleTimeoutMs <= 0 || this.state !== "open") return;
    this.idleTimer = setTimeout(() => {
      this.error = `Idle timeout after ${this.idleTimeoutMs}ms`;
      this.close();
    }, this.idleTimeoutMs);
    this.idleTimer.unref?.();
  }

  private notifyWaiters(): void {
    for (const wake of [...this.waiters]) wake();
  }

  private markClosed(): void {
    if (this.state === "closed") return;
    if (this.state !== "error") this.state = "closed";
    this.closedAt = new Date().toISOString();
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.recorder?.close(this.error);
    this.recorder = undefined;
    this.notifyWaiters();
    for (const cb of [...this.onCloseCallbacks]) cb();
    this.onCloseCallbacks.clear();
    emitShellOutput(this.id, "", this.buffer.nextOffset);
  }

  markConnectionLost(): void {
    this.error = "SSH connection lost";
    this.state = "error";
    this.markClosed();
  }

  onClose(cb: () => void): void {
    this.onCloseCallbacks.add(cb);
  }

  write(data: string): number {
    this.assertOpen();
    const payload = decodeControlEscapes(data);
    this.stream.write(payload);
    this.bytesSent += Buffer.byteLength(payload, "utf8");
    this.recorder?.input(payload);
    this.touch();
    return payload.length;
  }

  sendKeys(keys: string[]): number {
    let total = 0;
    for (const key of keys) total += this.write(resolveKey(key));
    return total;
  }

  interrupt(): void {
    this.write("\u0003");
  }

  resize(cols: number, rows: number): void {
    this.assertOpen();
    this.cols = cols;
    this.rows = rows;
    this.stream.setWindow(rows, cols, 0, 0);
    this.touch();
  }

  read(options: {
    sinceOffset?: number;
    maxChars?: number;
    stripAnsi?: boolean;
  } = {}): ShellReadResult {
    this.touch();
    const raw = this.buffer.read(options.sinceOffset ?? 0, options.maxChars);
    const output =
      options.stripAnsi === false ? raw.text : stripAnsi(raw.text);
    return {
      sessionId: this.id,
      output,
      offset: raw.offset,
      nextOffset: raw.nextOffset,
      truncated: raw.truncated,
      state: this.state,
      bytesReceived: this.bytesReceived,
    };
  }

  async wait(options: {
    sinceOffset?: number;
    pattern?: string;
    idleMs?: number;
    timeoutMs: number;
    stripAnsi?: boolean;
    maxChars?: number;
  }): Promise<ShellWaitResult> {
    const since = options.sinceOffset ?? this.buffer.nextOffset;
    const started = Date.now();
    let lastChange = Date.now();
    let lastSize = this.buffer.nextOffset;

    const finish = (
      reason: ShellWaitResult["reason"],
      matched = false,
      match?: string
    ): ShellWaitResult => {
      const read = this.read({
        sinceOffset: since,
        maxChars: options.maxChars,
        stripAnsi: options.stripAnsi,
      });
      return { ...read, matched, match, reason };
    };

    if (this.state !== "open") {
      return finish(this.state === "error" ? "error" : "closed");
    }

    let regex: RegExp | undefined;
    if (options.pattern) {
      try {
        regex = new RegExp(options.pattern, "m");
      } catch (err) {
        throw new Error(
          `Invalid pattern: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }

    while (Date.now() - started < options.timeoutMs) {
      if (this.state !== "open") {
        return finish(this.state === "error" ? "error" : "closed");
      }

      const current = this.buffer.read(since);
      const text =
        options.stripAnsi === false ? current.text : stripAnsi(current.text);

      if (regex) {
        const m = text.match(regex);
        if (m) return finish("pattern", true, m[0]);
      }

      if (this.buffer.nextOffset !== lastSize) {
        lastSize = this.buffer.nextOffset;
        lastChange = Date.now();
      } else if (
        options.idleMs &&
        options.idleMs > 0 &&
        Date.now() - lastChange >= options.idleMs &&
        text.length > 0
      ) {
        return finish("idle");
      }

      await this.waitForEvent(
        Math.min(100, options.timeoutMs - (Date.now() - started))
      );
    }

    return finish("timeout");
  }

  private waitForEvent(ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiters.delete(wake);
        resolve();
      }, ms);
      const wake = () => {
        clearTimeout(timer);
        this.waiters.delete(wake);
        resolve();
      };
      this.waiters.add(wake);
    });
  }

  close(): void {
    if (this.state === "closed") return;
    try {
      this.stream.end();
      this.stream.close();
    } catch {
      // ignore
    }
    this.markClosed();
  }

  snapshot(): ShellSnapshot {
    return {
      id: this.id,
      connectionId: this.connectionId,
      label: this.label,
      state: this.state,
      cols: this.cols,
      rows: this.rows,
      term: this.term,
      shellKind: this.shellKind,
      createdAt: this.createdAt,
      lastActivityAt: this.lastActivityAt,
      closedAt: this.closedAt,
      bytesReceived: this.bytesReceived,
      bytesSent: this.bytesSent,
      outputLength: this.buffer.size,
      nextOffset: this.buffer.nextOffset,
      idleTimeoutMs: this.idleTimeoutMs,
      recordingPath: this.recordingPath,
      error: this.error,
    };
  }

  private assertOpen(): void {
    if (this.state !== "open") {
      throw new Error(
        `Shell session ${this.id} is ${this.state}${this.error ? `: ${this.error}` : ""}`
      );
    }
  }
}
