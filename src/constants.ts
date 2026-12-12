import os from "node:os";
import path from "node:path";

export const SERVER_NAME = "ssh-terminal-mcp";
export const SERVER_VERSION = "1.3.0";

export const DEFAULT_PORT = 22;
export const DEFAULT_COLS = 120;
export const DEFAULT_ROWS = 40;
export const DEFAULT_TERM = "xterm-256color";

/** Max characters retained per shell session output buffer. */
export const OUTPUT_BUFFER_LIMIT = 1_000_000;

/** Idle shells auto-close after this many ms of no read/write activity. */
export const DEFAULT_SHELL_IDLE_MS = 30 * 60 * 1000;

/** Default wait timeout for ssh_shell_wait / monitoring polls. */
export const DEFAULT_WAIT_MS = 15_000;

/** Hard ceiling on wait / exec timeouts. */
export const MAX_WAIT_MS = 10 * 60 * 1000;

export const DEFAULT_EXEC_TIMEOUT_MS = 60_000;

export const MAX_SFTP_READ_BYTES = 2 * 1024 * 1024;

/** Auto-reconnect attempts after unexpected disconnect. */
export const DEFAULT_RECONNECT_ATTEMPTS = 3;
export const DEFAULT_RECONNECT_DELAY_MS = 2_000;

export const CONFIG_DIR =
  process.env.SSH_TERMINAL_MCP_HOME?.trim() ||
  path.join(os.homedir(), ".ssh-terminal-mcp");

export const HOSTS_FILE = path.join(CONFIG_DIR, "hosts.json");
export const SETTINGS_FILE = path.join(CONFIG_DIR, "settings.json");
export const SECRETS_FILE = path.join(CONFIG_DIR, "secrets.enc.json");
export const KNOWN_HOSTS_FILE =
  process.env.SSH_TERMINAL_MCP_KNOWN_HOSTS?.trim() ||
  path.join(CONFIG_DIR, "known_hosts");
export const RECORDINGS_DIR = path.join(CONFIG_DIR, "recordings");

export const OPENSSH_KNOWN_HOSTS = path.join(os.homedir(), ".ssh", "known_hosts");
export const OPENSSH_CONFIG = path.join(os.homedir(), ".ssh", "config");

export type HostKeyPolicy = "strict" | "accept-new" | "ask" | "insecure";

export const DEFAULT_HOST_KEY_POLICY: HostKeyPolicy =
  (process.env.SSH_TERMINAL_MCP_HOST_KEY_POLICY as HostKeyPolicy) ||
  "accept-new";
