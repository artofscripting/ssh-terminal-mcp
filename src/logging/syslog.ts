import dgram from "node:dgram";
import net from "node:net";

export type SyslogProtocol = "udp" | "tcp";
export type SyslogFormat = "rfc5424" | "rfc3164";

export interface SyslogTarget {
  host: string;
  port: number;
  protocol: SyslogProtocol;
  format: SyslogFormat;
  /** Syslog facility 0..23 (default 16 = local0). */
  facility: number;
  appName: string;
  hostname: string;
  /** Max bytes per emitted message (datagram / framed line). */
  maxMessageBytes: number;
}

/** RFC 5424 severities. */
export const SEVERITY = {
  emergency: 0,
  alert: 1,
  critical: 2,
  error: 3,
  warning: 4,
  notice: 5,
  info: 6,
  debug: 7,
} as const;

export type SeverityName = keyof typeof SEVERITY;

const FACILITIES: Record<string, number> = {
  kern: 0,
  user: 1,
  mail: 2,
  daemon: 3,
  auth: 4,
  syslog: 5,
  lpr: 6,
  news: 7,
  uucp: 8,
  cron: 9,
  authpriv: 10,
  ftp: 11,
  local0: 16,
  local1: 17,
  local2: 18,
  local3: 19,
  local4: 20,
  local5: 21,
  local6: 22,
  local7: 23,
};

export function parseFacility(value: string | undefined, fallback = 16): number {
  if (!value) return fallback;
  const trimmed = value.trim().toLowerCase();
  if (trimmed in FACILITIES) return FACILITIES[trimmed];
  const n = Number(trimmed);
  return Number.isInteger(n) && n >= 0 && n <= 23 ? n : fallback;
}

function pri(facility: number, severity: number): number {
  return facility * 8 + severity;
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function rfc3164Timestamp(d: Date): string {
  const day = String(d.getDate()).padStart(2, " ");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${MONTHS[d.getMonth()]} ${day} ${hh}:${mm}:${ss}`;
}

function clampBytes(s: string, maxBytes: number): string {
  if (Buffer.byteLength(s, "utf8") <= maxBytes) return s;
  // Trim by characters until it fits (UTF-8 safe enough for ASCII-heavy logs).
  let out = s;
  while (Buffer.byteLength(out, "utf8") > maxBytes - 1 && out.length > 0) {
    out = out.slice(0, Math.max(0, out.length - Math.ceil((Buffer.byteLength(out, "utf8") - maxBytes) / 2) - 1));
  }
  return `${out}…`;
}

/** Build a full syslog wire frame (without TCP framing) for one message. */
export function formatSyslog(
  target: SyslogTarget,
  severity: number,
  msg: string,
  msgId: string,
  procId: string | number
): string {
  const priVal = pri(target.facility, severity);
  const now = new Date();
  let line: string;
  if (target.format === "rfc3164") {
    const tag = `${target.appName}[${procId}]`;
    line = `<${priVal}>${rfc3164Timestamp(now)} ${target.hostname} ${tag}: ${msg}`;
  } else {
    const ts = now.toISOString();
    const safeMsgId = (msgId || "-").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 32) || "-";
    line = `<${priVal}>1 ${ts} ${target.hostname} ${target.appName} ${procId} ${safeMsgId} - ${msg}`;
  }
  return clampBytes(line, target.maxMessageBytes);
}

/** Fire-and-forget syslog sender. Never throws; logging must not break the server. */
export class SyslogTransport {
  private readonly target: SyslogTarget;
  private udp?: dgram.Socket;
  private tcp?: net.Socket;
  private tcpReady = false;
  private tcpConnecting = false;
  private tcpQueue: string[] = [];
  private reconnectTimer?: NodeJS.Timeout;
  private closed = false;
  private readonly procId: number = process.pid;
  private readonly maxQueue = 2000;

  constructor(target: SyslogTarget) {
    this.target = target;
    if (target.protocol === "udp") this.ensureUdp();
  }

  private ensureUdp(): dgram.Socket {
    if (!this.udp) {
      const type = this.target.host.includes(":") ? "udp6" : "udp4";
      this.udp = dgram.createSocket(type);
      this.udp.on("error", () => {
        // Recreate lazily on next send.
        try {
          this.udp?.close();
        } catch {
          /* ignore */
        }
        this.udp = undefined;
      });
      this.udp.unref?.();
    }
    return this.udp;
  }

  private ensureTcp(): void {
    if (this.tcp || this.tcpConnecting || this.closed) return;
    this.tcpConnecting = true;
    const sock = net.connect({ host: this.target.host, port: this.target.port });
    sock.setKeepAlive(true);
    sock.unref?.();
    sock.on("connect", () => {
      this.tcp = sock;
      this.tcpReady = true;
      this.tcpConnecting = false;
      const queued = this.tcpQueue.splice(0, this.tcpQueue.length);
      for (const line of queued) this.writeTcp(line);
    });
    const fail = () => {
      this.tcpReady = false;
      this.tcpConnecting = false;
      if (this.tcp === sock) this.tcp = undefined;
      try {
        sock.destroy();
      } catch {
        /* ignore */
      }
      this.scheduleReconnect();
    };
    sock.on("error", fail);
    sock.on("close", fail);
  }

  private scheduleReconnect(): void {
    if (this.closed || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      if (this.tcpQueue.length > 0) this.ensureTcp();
    }, 5000);
    this.reconnectTimer.unref?.();
  }

  private writeTcp(line: string): void {
    // LF-delimited (RFC 6587 non-transparent framing); widely accepted.
    try {
      this.tcp?.write(`${line}\n`);
    } catch {
      /* ignore */
    }
  }

  send(severity: number, msg: string, msgId = "-"): void {
    if (this.closed) return;
    const line = formatSyslog(this.target, severity, msg, msgId, this.procId);
    try {
      if (this.target.protocol === "tcp") {
        if (this.tcpReady && this.tcp) {
          this.writeTcp(line);
        } else {
          if (this.tcpQueue.length < this.maxQueue) this.tcpQueue.push(line);
          this.ensureTcp();
        }
        return;
      }
      const buf = Buffer.from(line, "utf8");
      this.ensureUdp().send(buf, 0, buf.length, this.target.port, this.target.host, () => {
        /* ignore send errors */
      });
    } catch {
      /* never throw from logging */
    }
  }

  close(): void {
    this.closed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
    try {
      this.udp?.close();
    } catch {
      /* ignore */
    }
    try {
      this.tcp?.end();
    } catch {
      /* ignore */
    }
    this.udp = undefined;
    this.tcp = undefined;
  }
}
