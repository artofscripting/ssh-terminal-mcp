import { Client, type ConnectConfig } from "ssh2";
import { hostStore } from "../profiles/store.js";
import {
  resolveTarget,
  takeHostKeyError,
  toConnectConfig,
  type ResolvedTarget,
} from "./auth.js";
import { sshConfigToConnectHints } from "./ssh-config.js";

function resolveHopTarget(hop: string): ResolvedTarget {
  // profile name?
  const profile = hostStore.get(hop);
  if (profile) return resolveTarget({}, profile);

  // user@host[:port] or host[:port]
  const m = hop.match(/^(?:([^@]+)@)?([^:]+)(?::(\d+))?$/);
  if (m) {
    try {
      const hints = sshConfigToConnectHints(hop);
      return resolveTarget({
        host: hints.host,
        port: hints.port,
        username: hints.username,
        privateKeyPath: hints.privateKeyPath,
        useAgent: hints.useAgent ?? true,
      });
    } catch {
      // fall through to literal
    }
    return resolveTarget({
      host: m[2],
      port: m[3] ? Number(m[3]) : 22,
      username: m[1] || process.env.USER || process.env.USERNAME || "root",
      useAgent: true,
    });
  }

  throw new Error(`Cannot resolve jump hop "${hop}"`);
}

function connectClient(
  target: ResolvedTarget,
  sock?: NodeJS.ReadableStream
): Promise<{ client: Client; fingerprint?: string }> {
  return new Promise((resolve, reject) => {
    const client = new Client();
    const config = toConnectConfig(target, sock ? { sock } : undefined) as ConnectConfig & {
      _hostKey?: { getFingerprint: () => string | undefined };
    };

    let settled = false;
    const onReady = () => {
      if (settled) return;
      settled = true;
      client.removeListener("ready", onReady);
      client.removeListener("error", onConnectError);
      // Keep a permanent sink so later drops never become unhandled 'error' crashes.
      client.on("error", () => undefined);
      resolve({
        client,
        fingerprint: config._hostKey?.getFingerprint(),
      });
    };
    const onConnectError = (err: Error) => {
      if (settled) return;
      settled = true;
      client.removeListener("ready", onReady);
      client.removeListener("error", onConnectError);
      client.on("error", () => undefined);
      const hostErr = takeHostKeyError(config);
      try {
        client.end();
      } catch {
        // ignore
      }
      reject(hostErr ?? err);
    };

    client.once("ready", onReady);
    client.once("error", onConnectError);
    client.connect(config);
  });
}

/**
 * Open a multi-hop jump chain and return the final tunnel sock + clients to keep alive.
 * hops are intermediate bastions; `finalTarget` is the destination.
 */
export async function openJumpChain(
  hops: string[],
  finalTarget: ResolvedTarget
): Promise<{
  clients: Client[];
  final: { client: Client; fingerprint?: string };
}> {
  if (hops.length === 0) {
    const final = await connectClient(finalTarget);
    return { clients: [], final };
  }

  const clients: Client[] = [];
  try {
    let current = await connectClient(resolveHopTarget(hops[0]!));
    clients.push(current.client);

    for (let i = 1; i < hops.length; i++) {
      const nextTarget = resolveHopTarget(hops[i]!);
      const stream = await forwardOut(
        current.client,
        nextTarget.host,
        nextTarget.port
      );
      current = await connectClient(nextTarget, stream);
      clients.push(current.client);
    }

    const finalStream = await forwardOut(
      current.client,
      finalTarget.host,
      finalTarget.port
    );
    const final = await connectClient(finalTarget, finalStream);
    return { clients, final };
  } catch (err) {
    for (const c of clients) {
      try {
        c.end();
      } catch {
        // ignore
      }
    }
    throw err;
  }
}

function forwardOut(
  client: Client,
  host: string,
  port: number
): Promise<NodeJS.ReadableStream> {
  return new Promise((resolve, reject) => {
    client.forwardOut("127.0.0.1", 0, host, port, (err, stream) => {
      if (err) reject(err);
      else resolve(stream);
    });
  });
}
