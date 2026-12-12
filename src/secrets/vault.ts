import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import { CONFIG_DIR, SECRETS_FILE } from "../constants.js";
import { registerSecret } from "../logging/redact.js";

interface VaultFile {
  version: 1;
  salt: string;
  secrets: Record<string, { iv: string; tag: string; data: string }>;
}

/**
 * Key material must stay stable across interactive runs and the Windows
 * service. Services often run as SYSTEM, so prefer an explicit vault user
 * (set at install time) over os.userInfo().username.
 */
function machineKeyMaterial(): string {
  const username =
    process.env.SSH_TERMINAL_MCP_VAULT_USER?.trim() ||
    process.env.USERNAME?.trim() ||
    os.userInfo().username;
  return [
    os.hostname(),
    username,
    process.env.SSH_TERMINAL_MCP_VAULT_KEY ?? "ssh-terminal-mcp-local-vault",
  ].join("|");
}

function deriveKey(salt: Buffer): Buffer {
  return crypto.scryptSync(machineKeyMaterial(), salt, 32);
}

function ensureDir(): void {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
}

function readVault(): VaultFile {
  ensureDir();
  if (!fs.existsSync(SECRETS_FILE)) {
    const salt = crypto.randomBytes(16).toString("base64");
    const initial: VaultFile = { version: 1, salt, secrets: {} };
    writeVault(initial);
    return initial;
  }
  return JSON.parse(fs.readFileSync(SECRETS_FILE, "utf8")) as VaultFile;
}

function writeVault(data: VaultFile): void {
  ensureDir();
  const tmp = `${SECRETS_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, SECRETS_FILE);
  try {
    fs.chmodSync(SECRETS_FILE, 0o600);
  } catch {
    // Windows may ignore mode
  }
}

export class SecretVault {
  set(name: string, value: string): void {
    const keyName = name.trim();
    if (!keyName) throw new Error("Secret name is required.");
    registerSecret(value, "vault-value");
    const vault = readVault();
    const key = deriveKey(Buffer.from(vault.salt, "base64"));
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const enc = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    vault.secrets[keyName] = {
      iv: iv.toString("base64"),
      tag: tag.toString("base64"),
      data: enc.toString("base64"),
    };
    writeVault(vault);
  }

  get(name: string): string {
    const vault = readVault();
    const entry = vault.secrets[name.trim()];
    if (!entry) throw new Error(`Secret "${name}" not found in vault.`);
    const key = deriveKey(Buffer.from(vault.salt, "base64"));
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(entry.iv, "base64")
    );
    decipher.setAuthTag(Buffer.from(entry.tag, "base64"));
    const out = Buffer.concat([
      decipher.update(Buffer.from(entry.data, "base64")),
      decipher.final(),
    ]);
    const value = out.toString("utf8");
    registerSecret(value, "vault-value");
    return value;
  }

  has(name: string): boolean {
    return Boolean(readVault().secrets[name.trim()]);
  }

  list(): string[] {
    return Object.keys(readVault().secrets).sort();
  }

  remove(name: string): boolean {
    const vault = readVault();
    if (!(name.trim() in vault.secrets)) return false;
    delete vault.secrets[name.trim()];
    writeVault(vault);
    return true;
  }

  path(): string {
    return SECRETS_FILE;
  }
}

export const secretVault = new SecretVault();
