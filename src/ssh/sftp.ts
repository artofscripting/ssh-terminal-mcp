import fs from "node:fs";
import path from "node:path";
import type { SFTPWrapper } from "ssh2";
import { MAX_SFTP_READ_BYTES } from "../constants.js";
import { expandHome } from "../util/text.js";

export interface RemoteEntry {
  name: string;
  path: string;
  type: "file" | "directory" | "symlink" | "other";
  size: number;
  modifyTime: number;
  accessTime: number;
}

function entryType(longname: string, mode?: number): RemoteEntry["type"] {
  if (longname.startsWith("d") || (mode !== undefined && (mode & 0o170000) === 0o040000)) {
    return "directory";
  }
  if (longname.startsWith("l") || (mode !== undefined && (mode & 0o170000) === 0o120000)) {
    return "symlink";
  }
  if (longname.startsWith("-") || (mode !== undefined && (mode & 0o170000) === 0o100000)) {
    return "file";
  }
  return "other";
}

export function listDirectory(
  sftp: SFTPWrapper,
  remotePath: string
): Promise<RemoteEntry[]> {
  return new Promise((resolve, reject) => {
    sftp.readdir(remotePath, (err, list) => {
      if (err) {
        reject(err);
        return;
      }
      const entries = list
        .map((item) => ({
          name: item.filename,
          path: path.posix.join(remotePath, item.filename),
          type: entryType(item.longname, item.attrs.mode),
          size: item.attrs.size ?? 0,
          modifyTime: item.attrs.mtime ?? 0,
          accessTime: item.attrs.atime ?? 0,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      resolve(entries);
    });
  });
}

export function readRemoteFile(
  sftp: SFTPWrapper,
  remotePath: string,
  options: { maxBytes?: number; encoding?: BufferEncoding } = {}
): Promise<{ content: string; bytes: number; truncated: boolean }> {
  const maxBytes = Math.min(options.maxBytes ?? MAX_SFTP_READ_BYTES, MAX_SFTP_READ_BYTES);
  return new Promise((resolve, reject) => {
    sftp.stat(remotePath, (statErr, stats) => {
      if (statErr) {
        reject(statErr);
        return;
      }
      const truncated = (stats.size ?? 0) > maxBytes;
      const chunks: Buffer[] = [];
      let total = 0;
      const stream = sftp.createReadStream(remotePath, {
        start: 0,
        end: maxBytes - 1,
      });
      stream.on("data", (chunk: Buffer) => {
        total += chunk.length;
        chunks.push(chunk);
      });
      stream.on("error", reject);
      stream.on("end", () => {
        const buf = Buffer.concat(chunks, total);
        resolve({
          content: buf.toString(options.encoding ?? "utf8"),
          bytes: total,
          truncated,
        });
      });
    });
  });
}

export function writeRemoteFile(
  sftp: SFTPWrapper,
  remotePath: string,
  content: string,
  options: { encoding?: BufferEncoding; mode?: number } = {}
): Promise<{ bytes: number }> {
  return new Promise((resolve, reject) => {
    const buf = Buffer.from(content, options.encoding ?? "utf8");
    const stream = sftp.createWriteStream(remotePath, {
      mode: options.mode ?? 0o644,
    });
    stream.on("error", reject);
    stream.on("close", () => resolve({ bytes: buf.length }));
    stream.end(buf);
  });
}

export function downloadFile(
  sftp: SFTPWrapper,
  remotePath: string,
  localPath: string,
  onProgress?: (p: {
    transferred: number;
    total?: number;
    percent?: number;
    path: string;
    direction: "upload" | "download";
  }) => void
): Promise<{ bytes: number; localPath: string; progress?: Array<{ transferred: number; total?: number; percent?: number }> }> {
  const dest = expandHome(localPath);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const samples: Array<{ transferred: number; total?: number; percent?: number }> = [];
  return new Promise((resolve, reject) => {
    sftp.fastGet(
      remotePath,
      dest,
      {
        step: (totalTransferred, _chunk, total) => {
          const percent =
            total > 0 ? Math.round((totalTransferred / total) * 1000) / 10 : undefined;
          const sample = { transferred: totalTransferred, total, percent };
          samples.push(sample);
          onProgress?.({
            ...sample,
            path: remotePath,
            direction: "download",
          });
        },
      },
      (err) => {
        if (err) {
          reject(err);
          return;
        }
        const bytes = fs.statSync(dest).size;
        resolve({ bytes, localPath: dest, progress: samples.slice(-5) });
      }
    );
  });
}

export function uploadFile(
  sftp: SFTPWrapper,
  localPath: string,
  remotePath: string,
  onProgress?: (p: {
    transferred: number;
    total?: number;
    percent?: number;
    path: string;
    direction: "upload" | "download";
  }) => void
): Promise<{ bytes: number; remotePath: string; progress?: Array<{ transferred: number; total?: number; percent?: number }> }> {
  const src = expandHome(localPath);
  if (!fs.existsSync(src)) {
    return Promise.reject(new Error(`Local file not found: ${src}`));
  }
  const bytes = fs.statSync(src).size;
  const samples: Array<{ transferred: number; total?: number; percent?: number }> = [];
  return new Promise((resolve, reject) => {
    sftp.fastPut(
      src,
      remotePath,
      {
        step: (totalTransferred, _chunk, total) => {
          const percent =
            total > 0 ? Math.round((totalTransferred / total) * 1000) / 10 : undefined;
          const sample = { transferred: totalTransferred, total, percent };
          samples.push(sample);
          onProgress?.({
            ...sample,
            path: remotePath,
            direction: "upload",
          });
        },
      },
      (err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve({ bytes, remotePath, progress: samples.slice(-5) });
      }
    );
  });
}

export function removeRemote(
  sftp: SFTPWrapper,
  remotePath: string,
  recursive = false
): Promise<void> {
  return new Promise((resolve, reject) => {
    sftp.stat(remotePath, async (statErr, stats) => {
      if (statErr) {
        reject(statErr);
        return;
      }
      const isDir = (stats.mode & 0o170000) === 0o040000;
      if (!isDir) {
        sftp.unlink(remotePath, (err) => (err ? reject(err) : resolve()));
        return;
      }
      if (!recursive) {
        sftp.rmdir(remotePath, (err) => (err ? reject(err) : resolve()));
        return;
      }
      try {
        const entries = await listDirectory(sftp, remotePath);
        for (const entry of entries) {
          await removeRemote(sftp, entry.path, true);
        }
        sftp.rmdir(remotePath, (err) => (err ? reject(err) : resolve()));
      } catch (err) {
        reject(err);
      }
    });
  });
}

export function mkdirRemote(
  sftp: SFTPWrapper,
  remotePath: string,
  recursive = true
): Promise<void> {
  if (!recursive) {
    return new Promise((resolve, reject) => {
      sftp.mkdir(remotePath, (err) => (err ? reject(err) : resolve()));
    });
  }
  const parts = remotePath.split("/").filter(Boolean);
  let current = remotePath.startsWith("/") ? "/" : "";
  return (async () => {
    for (const part of parts) {
      current = current.endsWith("/") ? `${current}${part}` : `${current}/${part}`;
      if (current === "/") continue;
      await new Promise<void>((resolve, reject) => {
        sftp.mkdir(current, (err) => {
          if (!err) {
            resolve();
            return;
          }
          // Directory may already exist — confirm with stat.
          sftp.stat(current, (statErr) => {
            if (statErr) reject(err);
            else resolve();
          });
        });
      });
    }
  })();
}
