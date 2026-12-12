import net from "node:net";
import type { Client } from "ssh2";
import { shortId } from "../util/ids.js";
import type { ForwardSnapshot } from "../types.js";

export class PortForward {
  readonly id: string;
  readonly connectionId: string;
  readonly type: "local" | "remote" | "dynamic";
  readonly bindHost: string;
  readonly bindPort: number;
  readonly target?: string;
  readonly createdAt: string;
  private bytes = 0;
  private active = true;
  private server?: net.Server;
  private remoteCancel?: () => void;

  private constructor(init: {
    connectionId: string;
    type: "local" | "remote" | "dynamic";
    bindHost: string;
    bindPort: number;
    target?: string;
    server?: net.Server;
    remoteCancel?: () => void;
  }) {
    this.id = shortId("fwd");
    this.connectionId = init.connectionId;
    this.type = init.type;
    this.bindHost = init.bindHost;
    this.bindPort = init.bindPort;
    this.target = init.target;
    this.createdAt = new Date().toISOString();
    this.server = init.server;
    this.remoteCancel = init.remoteCancel;
  }

  static async openLocal(
    client: Client,
    connectionId: string,
    opts: {
      bindHost?: string;
      bindPort: number;
      targetHost: string;
      targetPort: number;
    }
  ): Promise<PortForward> {
    const bindHost = opts.bindHost ?? "127.0.0.1";
    const server = net.createServer((socket) => {
      client.forwardOut(
        socket.remoteAddress ?? "127.0.0.1",
        socket.remotePort ?? 0,
        opts.targetHost,
        opts.targetPort,
        (err, stream) => {
          if (err) {
            socket.destroy();
            return;
          }
          socket.pipe(stream);
          stream.pipe(socket);
          const onData = (buf: Buffer) => {
            fwd.bytes += buf.length;
          };
          socket.on("data", onData);
          stream.on("data", onData);
        }
      );
    });

    const fwd = new PortForward({
      connectionId,
      type: "local",
      bindHost,
      bindPort: opts.bindPort,
      target: `${opts.targetHost}:${opts.targetPort}`,
      server,
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(opts.bindPort, bindHost, () => resolve());
    });

    const addr = server.address();
    if (addr && typeof addr === "object") {
      (fwd as { bindPort: number }).bindPort = addr.port;
    }
    return fwd;
  }

  static async openDynamic(
    client: Client,
    connectionId: string,
    opts: { bindHost?: string; bindPort: number }
  ): Promise<PortForward> {
    const bindHost = opts.bindHost ?? "127.0.0.1";
    // Minimal SOCKS5 (CONNECT only, no auth)
    const server = net.createServer((socket) => {
      socket.once("data", (chunk) => {
        if (chunk[0] !== 0x05) {
          socket.destroy();
          return;
        }
        socket.write(Buffer.from([0x05, 0x00]));
        socket.once("data", (req) => {
          if (req[0] !== 0x05 || req[1] !== 0x01) {
            socket.end(Buffer.from([0x05, 0x07, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
            return;
          }
          const atyp = req[3];
          let host = "";
          let port = 0;
          let offset = 4;
          if (atyp === 0x01) {
            host = `${req[4]}.${req[5]}.${req[6]}.${req[7]}`;
            offset = 8;
          } else if (atyp === 0x03) {
            const len = req[4]!;
            host = req.subarray(5, 5 + len).toString("utf8");
            offset = 5 + len;
          } else {
            socket.end(Buffer.from([0x05, 0x08, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
            return;
          }
          port = (req[offset]! << 8) | req[offset + 1]!;
          client.forwardOut("127.0.0.1", 0, host, port, (err, stream) => {
            if (err) {
              socket.end(Buffer.from([0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
              return;
            }
            socket.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
            socket.pipe(stream);
            stream.pipe(socket);
            const onData = (buf: Buffer) => {
              fwd.bytes += buf.length;
            };
            socket.on("data", onData);
            stream.on("data", onData);
          });
        });
      });
    });

    const fwd = new PortForward({
      connectionId,
      type: "dynamic",
      bindHost,
      bindPort: opts.bindPort,
      server,
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(opts.bindPort, bindHost, () => resolve());
    });
    const addr = server.address();
    if (addr && typeof addr === "object") {
      (fwd as { bindPort: number }).bindPort = addr.port;
    }
    return fwd;
  }

  static async openRemote(
    client: Client,
    connectionId: string,
    opts: {
      bindHost?: string;
      bindPort: number;
      localHost: string;
      localPort: number;
    }
  ): Promise<PortForward> {
    const bindHost = opts.bindHost ?? "127.0.0.1";
    await new Promise<void>((resolve, reject) => {
      client.forwardIn(bindHost, opts.bindPort, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });

    const onTcp = (
      address: string,
      port: number,
      _raddr: string,
      _rport: number,
      accept: () => import("stream").Duplex
      // ssh2 typing
    ) => {
      if (port !== opts.bindPort && address !== bindHost) {
        // still accept configured
      }
      const remote = accept();
      const local = net.connect(opts.localPort, opts.localHost);
      local.pipe(remote);
      remote.pipe(local);
      const onData = (buf: Buffer) => {
        fwd.bytes += buf.length;
      };
      local.on("data", onData);
      remote.on("data", onData);
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (client as any).on("tcp connection", onTcp);

    const fwd = new PortForward({
      connectionId,
      type: "remote",
      bindHost,
      bindPort: opts.bindPort,
      target: `${opts.localHost}:${opts.localPort}`,
      remoteCancel: () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (client as any).removeListener("tcp connection", onTcp);
        client.unforwardIn(bindHost, opts.bindPort, () => undefined);
      },
    });
    return fwd;
  }

  snapshot(): ForwardSnapshot {
    return {
      id: this.id,
      connectionId: this.connectionId,
      type: this.type,
      bindHost: this.bindHost,
      bindPort: this.bindPort,
      target: this.target,
      createdAt: this.createdAt,
      bytes: this.bytes,
      active: this.active,
    };
  }

  close(): void {
    this.active = false;
    try {
      this.server?.close();
    } catch {
      // ignore
    }
    try {
      this.remoteCancel?.();
    } catch {
      // ignore
    }
  }
}
