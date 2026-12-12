import fs from "node:fs";
import path from "node:path";
import { RECORDINGS_DIR } from "../constants.js";

export class SessionRecorder {
  readonly filePath: string;
  private stream: fs.WriteStream;

  constructor(sessionId: string) {
    fs.mkdirSync(RECORDINGS_DIR, { recursive: true });
    this.filePath = path.join(RECORDINGS_DIR, `${sessionId}.log`);
    this.stream = fs.createWriteStream(this.filePath, { flags: "a" });
    this.writeMeta("open", { sessionId, at: new Date().toISOString() });
  }

  private writeMeta(kind: string, data: unknown): void {
    this.stream.write(
      `\n## ${kind} ${JSON.stringify(data)}\n`
    );
  }

  input(data: string): void {
    this.stream.write(`\n<< ${JSON.stringify(data)}\n`);
  }

  output(data: string): void {
    this.stream.write(data);
  }

  close(reason?: string): void {
    this.writeMeta("close", { at: new Date().toISOString(), reason });
    this.stream.end();
  }
}

export function listRecordings(): Array<{
  sessionId: string;
  path: string;
  size: number;
  mtime: string;
}> {
  if (!fs.existsSync(RECORDINGS_DIR)) return [];
  return fs
    .readdirSync(RECORDINGS_DIR)
    .filter((f) => f.endsWith(".log"))
    .map((f) => {
      const p = path.join(RECORDINGS_DIR, f);
      const st = fs.statSync(p);
      return {
        sessionId: f.replace(/\.log$/, ""),
        path: p,
        size: st.size,
        mtime: st.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.mtime.localeCompare(a.mtime));
}

export function readRecording(
  sessionId: string,
  maxBytes = 200_000
): { path: string; content: string; truncated: boolean } {
  const p = path.join(RECORDINGS_DIR, `${sessionId}.log`);
  if (!fs.existsSync(p)) throw new Error(`Recording not found for ${sessionId}`);
  const buf = fs.readFileSync(p);
  const truncated = buf.length > maxBytes;
  const slice = truncated ? buf.subarray(buf.length - maxBytes) : buf;
  return { path: p, content: slice.toString("utf8"), truncated };
}
