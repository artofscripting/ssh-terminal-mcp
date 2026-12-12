/**
 * Character-oriented ring buffer with monotonic offsets for incremental reads.
 * Offsets count characters since session start (including discarded prefix).
 */
export class OutputBuffer {
  private chunks: string[] = [];
  private length = 0;
  private discarded = 0;
  private readonly limit: number;

  constructor(limit: number) {
    this.limit = limit;
  }

  append(chunk: string): void {
    if (!chunk) return;
    this.chunks.push(chunk);
    this.length += chunk.length;
    this.trim();
  }

  /** Absolute end offset (next unread character after the latest append). */
  get nextOffset(): number {
    return this.discarded + this.length;
  }

  get size(): number {
    return this.length;
  }

  /**
   * Read from an absolute offset.
   * If the requested offset was discarded, returns from the oldest retained data
   * and sets truncated=true.
   */
  read(fromOffset = 0, maxChars?: number): {
    text: string;
    offset: number;
    nextOffset: number;
    truncated: boolean;
  } {
    const startAbs = Math.max(fromOffset, this.discarded);
    const truncated = fromOffset < this.discarded;
    const relativeStart = startAbs - this.discarded;
    const full = this.chunks.join("");
    let text = full.slice(relativeStart);
    if (typeof maxChars === "number" && maxChars >= 0 && text.length > maxChars) {
      text = text.slice(0, maxChars);
    }
    return {
      text,
      offset: startAbs,
      nextOffset: startAbs + text.length,
      truncated,
    };
  }

  snapshot(maxChars = 8000): string {
    const full = this.chunks.join("");
    if (full.length <= maxChars) return full;
    return full.slice(-maxChars);
  }

  private trim(): void {
    if (this.length <= this.limit) return;
    const full = this.chunks.join("");
    const keep = full.slice(-this.limit);
    const dropped = full.length - keep.length;
    this.chunks = keep ? [keep] : [];
    this.length = keep.length;
    this.discarded += dropped;
  }
}
