import type { ServerNotifier } from "@modelcontextprotocol/server";

let notifier: ServerNotifier | undefined;
const outputListeners = new Set<(sessionId: string, chunk: string, nextOffset: number) => void>();

export function setMcpNotifier(n: ServerNotifier | undefined): void {
  notifier = n;
}

export function notifySessionUpdated(sessionId: string): void {
  notifier?.resourceUpdated(`ssh://session/${sessionId}/output`);
  notifier?.resourcesChanged();
}

export function onShellOutput(
  listener: (sessionId: string, chunk: string, nextOffset: number) => void
): () => void {
  outputListeners.add(listener);
  return () => outputListeners.delete(listener);
}

export function emitShellOutput(
  sessionId: string,
  chunk: string,
  nextOffset: number
): void {
  for (const listener of outputListeners) {
    try {
      listener(sessionId, chunk, nextOffset);
    } catch {
      // ignore listener errors
    }
  }
  notifySessionUpdated(sessionId);
}
