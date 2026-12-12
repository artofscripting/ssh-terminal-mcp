import crypto from "node:crypto";

/**
 * Secret detection + redaction for audit logs.
 *
 * Three reinforcing layers so a secret is scrubbed no matter where it appears
 * (tool arguments, tool results, or echoed inside free-text command output):
 *
 *   1. Known-secret registry  — exact values the server has seen (the API key,
 *      stored / resolved host credentials, vault values, inline connect creds).
 *      Scanned as substrings, so a password is redacted even if a user `cat`s a
 *      file that contains it.
 *   2. Secret-field redaction  — object keys that always carry raw secrets
 *      (password, passphrase, privateKey, authorization, apiKey, ...) have their
 *      values replaced regardless of content. Reference fields that only name a
 *      secret (passwordEnv, passwordSecret, ...) are deliberately NOT redacted.
 *   3. Pattern detection       — regexes for well-known secret shapes (PEM/OpenSSH
 *      private keys, JWTs, provider API keys, URL credentials, `key=value`
 *      assignments, Authorization headers) plus an optional entropy heuristic.
 *
 * Every redaction leaves an MD5 of the original secret in place
 * (`[REDACTED:<kind>:md5:<hex>]`) so the same secret can be correlated across
 * logs for later research without exposing the value itself.
 */

/** Secrets shorter than this are ignored by the registry to avoid over-redaction. */
const MIN_REGISTERED_SECRET_LEN = 5;

/** value -> placeholder. Holds plaintext in-process (already held as live creds). */
const knownSecrets = new Map<string, string>();

function md5(value: string): string {
  return crypto.createHash("md5").update(value, "utf8").digest("hex");
}

/** `[REDACTED:<kind>:md5:<hex>]` — the MD5 is a stable, non-reversible handle. */
export function secretPlaceholder(value: string, kind = "secret"): string {
  return `[REDACTED:${kind}:md5:${md5(value)}]`;
}

const PLACEHOLDER_RE = /\[REDACTED:[a-z0-9_-]+:md5:[0-9a-f]{32}\]/gi;

/** Record a known-secret literal so it is scrubbed everywhere it later appears. */
export function registerSecret(value: unknown, kind = "secret"): void {
  if (typeof value !== "string") return;
  for (const variant of new Set([value, value.trim()])) {
    if (variant.length < MIN_REGISTERED_SECRET_LEN) continue;
    if (PLACEHOLDER_RE.test(variant)) continue;
    PLACEHOLDER_RE.lastIndex = 0;
    if (!knownSecrets.has(variant)) {
      knownSecrets.set(variant, secretPlaceholder(variant, kind));
    }
  }
}

export function registerSecrets(values: Iterable<unknown>, kind?: string): void {
  for (const v of values) registerSecret(v, kind);
}

/** Test / reset helper. */
export function _clearKnownSecrets(): void {
  knownSecrets.clear();
}

export function knownSecretCount(): number {
  return knownSecrets.size;
}

// ---------------------------------------------------------------------------
// Secret-bearing object keys
// ---------------------------------------------------------------------------

/**
 * Keys whose *value* is always a raw secret. Compared after lowercasing and
 * stripping `_`/`-`, so `private_key`, `privateKey` and `private-key` all match.
 * Reference-only fields (passwordEnv, passwordSecret, passphraseEnv,
 * passphraseSecret) normalise to names NOT in this set and are left intact.
 */
const SECRET_FIELD_SET = new Set<string>([
  "password",
  "passwd",
  "passphrase",
  "privatekey",
  "privatekeyraw",
  "resolvedpassword",
  "resolvedpassphrase",
  "secretvalue",
  "authorization",
  "apikey",
  "accesstoken",
  "refreshtoken",
  "idtoken",
  "sessiontoken",
  "bearer",
  "credential",
  "credentials",
  "accesskey",
  "secretkey",
  "secretaccesskey",
]);

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[_-]/g, "");
}

function isSecretKey(key: string, extra?: Set<string>): boolean {
  const k = normalizeKey(key);
  return SECRET_FIELD_SET.has(k) || (extra ? extra.has(k) : false);
}

// ---------------------------------------------------------------------------
// Pattern detectors
// ---------------------------------------------------------------------------

type Detector = {
  kind: string;
  re: RegExp;
  /** Custom replacer; default replaces the whole match with a placeholder. */
  replace?: (match: string, ...groups: string[]) => string;
};

const DETECTORS: Detector[] = [
  // Private key blocks (PEM / OpenSSH / PGP) — match first; they are multi-line.
  {
    kind: "private-key",
    re: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----/g,
  },
  {
    kind: "pgp-private-key",
    re: /-----BEGIN PGP PRIVATE KEY BLOCK-----[\s\S]*?-----END PGP PRIVATE KEY BLOCK-----/g,
  },
  // JSON Web Tokens.
  {
    kind: "jwt",
    re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  },
  // Provider API keys / tokens (prefixed → high confidence).
  { kind: "anthropic-key", re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { kind: "openai-key", re: /\bsk-proj-[A-Za-z0-9_-]{20,}/g },
  { kind: "openai-key", re: /\bsk-[A-Za-z0-9]{20,}/g },
  { kind: "github-token", re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g },
  { kind: "github-token", re: /\bgithub_pat_[A-Za-z0-9_]{22,}\b/g },
  { kind: "gitlab-token", re: /\bglpat-[A-Za-z0-9_-]{20,}\b/g },
  { kind: "slack-token", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { kind: "google-api-key", re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: "google-oauth", re: /\bya29\.[A-Za-z0-9_-]{20,}/g },
  { kind: "aws-access-key-id", re: /\b(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA|A3T)[0-9A-Z]{12,}\b/g },
  { kind: "stripe-key", re: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}\b/g },
  { kind: "npm-token", re: /\bnpm_[A-Za-z0-9]{36}\b/g },
  // URL embedded credentials: keep scheme + user, redact the password.
  {
    kind: "url-credentials",
    re: /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+):([^\s/@]{3,})@/gi,
    replace: (_m, prefix: string, pass: string) =>
      `${prefix}:${secretPlaceholder(pass, "url-credentials")}@`,
  },
  // Authorization: Bearer / Basic <token>
  {
    kind: "authorization-header",
    re: /\b(Authorization\s*[:=]\s*)(Bearer|Basic|Token)\s+([A-Za-z0-9._~+/=-]{8,})/gi,
    replace: (_m, prefix: string, scheme: string, token: string) =>
      `${prefix}${scheme} ${secretPlaceholder(token, "authorization-header")}`,
  },
  // Generic `key = value` / `key: value` assignments in free text / output.
  {
    kind: "assignment",
    re: /\b((?:pass(?:word|wd|phrase)?|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|auth[_-]?token|client[_-]?secret)\s*[:=]\s*)(["']?)([^\s"',;]{4,})\2/gi,
    replace: (_m, prefix: string, quote: string, value: string) =>
      `${prefix}${quote}${secretPlaceholder(value, "assignment")}${quote}`,
  },
];

/** Shannon entropy in bits/char. */
function shannonEntropy(s: string): number {
  const counts = new Map<string, number>();
  for (const ch of s) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let e = 0;
  for (const c of counts.values()) {
    const p = c / s.length;
    e -= p * Math.log2(p);
  }
  return e;
}

/** Opt-in: redact lone high-entropy tokens (off by default — output may hold hashes). */
const ENTROPY_TOKEN_RE = /\b[A-Za-z0-9+/=_-]{24,}\b/g;

function applyDetectors(segment: string): string {
  let out = segment;
  for (const d of DETECTORS) {
    d.re.lastIndex = 0;
    out = out.replace(d.re, (match: string, ...rest: unknown[]) => {
      // rest = [...captureGroups, offset, wholeString]; drop the last two.
      const groups = rest.slice(0, -2).map((g) => (g == null ? "" : String(g)));
      return d.replace
        ? d.replace(match, ...groups)
        : secretPlaceholder(match, d.kind);
    });
  }
  return out;
}

function applyEntropy(segment: string): string {
  ENTROPY_TOKEN_RE.lastIndex = 0;
  return segment.replace(ENTROPY_TOKEN_RE, (m) => {
    const classes =
      (/[a-z]/.test(m) ? 1 : 0) +
      (/[A-Z]/.test(m) ? 1 : 0) +
      (/[0-9]/.test(m) ? 1 : 0) +
      (/[+/=_-]/.test(m) ? 1 : 0);
    if (classes >= 3 && shannonEntropy(m) >= 4.0) {
      return secretPlaceholder(m, "high-entropy");
    }
    return m;
  });
}

/** Run `fn` only on the parts of `s` that are not already a `[REDACTED:…]` placeholder. */
function outsidePlaceholders(s: string, fn: (seg: string) => string): string {
  PLACEHOLDER_RE.lastIndex = 0;
  if (!PLACEHOLDER_RE.test(s)) return fn(s);
  PLACEHOLDER_RE.lastIndex = 0;
  let out = "";
  let last = 0;
  for (const m of s.matchAll(PLACEHOLDER_RE)) {
    const idx = m.index ?? 0;
    out += fn(s.slice(last, idx)) + m[0];
    last = idx + m[0].length;
  }
  out += fn(s.slice(last));
  return out;
}

/** Scrub a single string: known secrets first, then patterns, preserving existing placeholders. */
export function redactString(input: string, entropy = false): string {
  if (!input) return input;
  let s = input;

  // 1. Known secrets (exact substring).
  if (knownSecrets.size > 0) {
    for (const [value, placeholder] of knownSecrets) {
      if (s.includes(value)) s = s.split(value).join(placeholder);
    }
  }

  // 2. Shape detectors, outside any existing placeholder.
  s = outsidePlaceholders(s, applyDetectors);

  // 3. Optional entropy pass, outside placeholders made above too.
  if (entropy) s = outsidePlaceholders(s, applyEntropy);

  return s;
}

export interface RedactOptions {
  /** Max length for any string leaf; longer values are truncated with a marker. */
  maxStringLen?: number;
  /** Extra object keys (normalised) to treat as secret-bearing for this payload. */
  extraSecretKeys?: Set<string>;
  /** Enable the entropy heuristic. */
  entropy?: boolean;
  /** Max recursion depth. */
  maxDepth?: number;
}

function truncate(s: string, max?: number): string {
  if (!max || s.length <= max) return s;
  return `${s.slice(0, max)}…[+${s.length - max} chars]`;
}

/** Replace every string under a known-secret key with a placeholder, keeping structure/keys. */
function redactSecretSubtree(value: unknown, kind: string): unknown {
  if (typeof value === "string") {
    registerSecret(value, kind);
    return secretPlaceholder(value, kind);
  }
  if (Array.isArray(value)) return value.map((v) => redactSecretSubtree(v, kind));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = redactSecretSubtree(v, kind);
    return out;
  }
  return value;
}

/** Deep-redact any JSON-serialisable value. Returns a redacted clone. */
export function redactValue(value: unknown, opts: RedactOptions = {}, depth = 0): unknown {
  const maxDepth = opts.maxDepth ?? 10;
  if (depth > maxDepth) return "[…max-depth…]";

  if (typeof value === "string") {
    return truncate(redactString(value, opts.entropy), opts.maxStringLen);
  }
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((v) => redactValue(v, opts, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    if (isSecretKey(key, opts.extraSecretKeys)) {
      out[key] = redactSecretSubtree(v, normalizeKey(key));
    } else {
      out[key] = redactValue(v, opts, depth + 1);
    }
  }
  return out;
}
