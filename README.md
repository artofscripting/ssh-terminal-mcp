# SSH Terminal MCP

An extensive [Model Context Protocol](https://modelcontextprotocol.io) server that gives agents real SSH terminals: password and key authentication, persistent interactive PTY sessions, output monitoring, one-shot exec, jump hosts, and SFTP.

## Features

- **Auth**: password, private key (inline or file path), encrypted-key passphrase, SSH agent (`SSH_AUTH_SOCK`)
- **Host profiles**: saved in `~/.ssh-terminal-mcp/hosts.json` (mode `600`)
- **Connections**: multiple concurrent SSH connections, optional bastion/`jumpHost`
- **Interactive shells**: open/monitor/write/resize/interrupt/close with buffered output offsets
- **Monitoring**: `ssh_shell_wait` blocks on regex pattern, idle quiet period, timeout, or close
- **Exec**: one-shot remote commands with timeout / optional PTY
- **SFTP**: list, read, write, upload, download, mkdir, remove
- **Resources**: `ssh://hosts`, `ssh://connections`, `ssh://sessions`, `ssh://session/{id}/output`
- **HTTPS / TLS**: optional — tick a box at setup (or set `SSH_TERMINAL_MCP_TLS=1`) and the endpoint is served over TLS; a self-signed cert is generated and reused, or bring your own cert + key
- **Audit logging**: every tool call, connection event and web-terminal write streamed to a **syslog** server (UDP/TCP, RFC 5424/3164) with a robust secret filter — passwords, keys and tokens are replaced by an MD5 so nothing sensitive leaves the box ([details](docs/LOGGING.md))

## Requirements

- Node.js **20.3+**
- Network access to your SSH targets

## Install / run

```bash
npm install
npm run build
npm start
```

### Windows installer (recommended)

A single self-contained installer — **`SSH-Terminal-MCP-Setup-<version>.exe`** — bundles the entire Node runtime (embedded via a Single Executable Application), so the target machine needs **no Node.js, npm, or source checkout**. Double-click it, approve the UAC prompt, pick a bind address / port / optional CORS origins, and it:

- installs `ssh-terminal-mcp.exe` to `C:\Program Files\ssh-terminal\`,
- registers and starts the auto-start Windows service `ssh-terminal` (via WinSW),
- lets the server generate its API key on first start, then shows it and writes `connect-info.txt` with ready-to-paste client config,
- cleanly upgrades a prior install (including the older `install.ps1` layout) and uninstalls from **Settings → Apps**.

**Build the installer** (needs Node, [Inno Setup 6](https://jrsoftware.org/isdl.php), `winget install --id JRSoftware.InnoSetup -e`):

```powershell
npm install
npm run build:installer
# -> dist-installer\SSH-Terminal-MCP-Setup-1.5.0.exe
```

The build pipeline (tsc → esbuild bundle → Node SEA → WinSW → Inno Setup) lives in [`scripts/build-installer.ps1`](scripts/build-installer.ps1) and [`installer/ssh-terminal-mcp.iss`](installer/ssh-terminal-mcp.iss).

### Windows service (from source)

Alternatively, install straight from a source checkout (uses your system Node + WinSW, UAC prompt):

```powershell
.\install.ps1
```

Or double-click `install.cmd`. Optional: `-Port 5500`, `-CorsOrigins "http://localhost:5173"`, `-ApiKey "..."`.

| Path | Purpose |
| --- | --- |
| `C:\Program Files\ssh-terminal\mcp-server.exe` | Service wrapper |
| `C:\Program Files\ssh-terminal\logs\` | Service logs |
| `C:\ProgramData\ssh-terminal\` | Config + API key |

Uninstall:

```powershell
.\uninstall.ps1
```

Service id: `ssh-terminal`.

By default this serves **Streamable HTTP** on:

| URL | Purpose |
| --- | --- |
| http://127.0.0.1:5500/mcp | MCP endpoint (**API key required**) |
| http://127.0.0.1:5500/docs | How-to-use documentation (public) |
| http://127.0.0.1:5500/terminal | Live terminal UI (enter API key in page) |
| http://127.0.0.1:5500/health | Health JSON (public; no session details) |

### API key

HTTP routes for MCP and terminal stream/write require an API key:

- `Authorization: Bearer <key>` or `X-API-Key: <key>`
- EventSource / browser: `?api_key=<key>`

Set `SSH_TERMINAL_MCP_API_KEY`, or leave unset and the server generates one into `~/.ssh-terminal-mcp/api-key` on first start (printed on stderr).

Development (TypeScript directly):

```bash
npm run dev
```

stdio instead of HTTP:

```bash
TRANSPORT=stdio npm start
```

## Cursor / MCP client config

**HTTP (recommended)** — start the server first (`npm start`), then:

```json
{
  "mcpServers": {
    "ssh-terminal": {
      "type": "http",
      "url": "http://127.0.0.1:5500/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_API_KEY"
      }
    }
  }
}
```

**stdio** (client spawns the process; no HTTP API key):

```json
{
  "mcpServers": {
    "ssh-terminal": {
      "command": "node",
      "args": ["D:/Projects/SSH Terminal MCP/dist/index.js"],
      "env": { "TRANSPORT": "stdio" }
    }
  }
}
```

Optional env:

| Variable | Meaning |
| --- | --- |
| `TRANSPORT` | `http` (default) or `stdio` |
| `HOST` | Bind address (default `127.0.0.1`) |
| `PORT` | HTTP port (default `5500`) |
| `SSH_TERMINAL_MCP_API_KEY` | API key for HTTP MCP/terminal (auto-generated if unset) |
| `SSH_TERMINAL_CORS_ORIGINS` | Comma-separated browser origins allowed to call `/mcp` (CORS; default off) |
| `SSH_TERMINAL_MCP_HOME` | Override config directory (default `~/.ssh-terminal-mcp`) |
| `SSH_AUTH_SOCK` | SSH agent socket for agent auth |

### Browser CORS

The installer and `install.ps1` default to `SSH_TERMINAL_CORS_ORIGINS=https://artofscripting.github.io` (the AI-Cyber-Operator GitHub Pages host). Run directly from source and it is unset (CORS off) unless you set it. To let a SPA call Streamable HTTP `/mcp` cross-origin:

```bash
SSH_TERMINAL_CORS_ORIGINS=https://artofscripting.github.io,http://localhost:5173
```

- Match is on the **origin only** — scheme + host + port, never the path. `https://artofscripting.github.io` covers every page on that host (`/AI-Cyber-Operator/`, `/AI-Cyber-Operator/index.html`, `/AI-Cyber-Operator/standalone.html`, …). Do **not** include a path or trailing slash, or it will never match the browser's `Origin` header.
- `OPTIONS /mcp` returns **204** without an API key (preflight).
- Allowed origins get `Access-Control-Allow-Origin` (echoed), methods `GET, POST, DELETE, OPTIONS`, and `Access-Control-Expose-Headers: Mcp-Session-Id` (required so the client can read the session id after initialize).
- `GET` / `POST` / `DELETE` still require the bearer API key. Do not set `Access-Control-Allow-Credentials`.
- Keep the allowlist tight: the API key will live in the browser app’s storage.

## HTTPS (TLS)

The Windows installer has a **"Serve the MCP server over HTTPS (TLS)"** checkbox. From source or a service XML, set env vars:

```bash
SSH_TERMINAL_MCP_TLS=1                              # enable HTTPS
# optional — bring your own cert (PEM); otherwise a self-signed one is used:
SSH_TERMINAL_MCP_TLS_CERT=/path/fullchain.pem
SSH_TERMINAL_MCP_TLS_KEY=/path/privkey.pem
```

- **Why:** a browser app served over HTTPS (e.g. GitHub Pages) is blocked by the browser from calling a plaintext `http://` endpoint on a LAN host (mixed content). Serving the MCP endpoint over HTTPS fixes that. (Calls to `http://localhost`/`127.0.0.1` are exempt, so TLS is mainly needed when binding to a routable address.)
- **Self-signed:** when enabled without a cert/key, a self-signed certificate (SAN: the bind host + `localhost` + `127.0.0.1`, valid 10 years) is generated once into `tls-cert.pem` / `tls-key.pem` in the data dir and reused. Browsers show a one-time warning — open `https://<host>:<port>/health` and trust it, or import the cert.
- **Bring your own:** point `…_TLS_CERT` / `…_TLS_KEY` at a real CA-issued cert (e.g. an internal CA or Let's Encrypt) for warning-free TLS.
- When HTTPS is on, update your client config URLs to `https://…` (the transport is still MCP Streamable HTTP; only the scheme changes).

## Audit logging (syslog)

Point the server at a syslog collector and it streams one structured JSON event per action — tool calls, their results, connection drops/reconnects, web-terminal writes, and server start/stop — with **secrets stripped before they leave the process**. Each stripped value is replaced by `[REDACTED:<kind>:md5:<hex>]`, so a collector can correlate the same secret across events for research without ever seeing it.

The Windows installer asks for the syslog server and transport on its config page. From source or a service XML, set env vars:

```bash
SSH_TERMINAL_MCP_SYSLOG=udp://10.0.0.5:514     # or tcp://logs.example:601
# or discrete:
SSH_TERMINAL_MCP_SYSLOG_HOST=10.0.0.5
SSH_TERMINAL_MCP_SYSLOG_PORT=514               # default 514
SSH_TERMINAL_MCP_SYSLOG_PROTOCOL=udp           # udp (default) | tcp
SSH_TERMINAL_MCP_SYSLOG_FORMAT=rfc5424         # rfc5424 (default) | rfc3164
SSH_TERMINAL_MCP_SYSLOG_FACILITY=local0        # name or 0..23
```

Logging is **off** unless a syslog host (or `SSH_TERMINAL_MCP_LOG_STDERR=1`, or `SSH_TERMINAL_MCP_AUDIT_FILE=<path>`) is configured. The secret filter combines a known-secret registry (the API key, every stored/resolved credential and vault value), secret-field redaction, and pattern detection (PEM/OpenSSH keys, JWTs, provider API keys, URL credentials, `Authorization` headers, `key=value` assignments). Full event schema, every env var, and the redaction model are in **[docs/LOGGING.md](docs/LOGGING.md)**.

## Typical workflow

1. **Save a host** (key or password):

```json
{
  "name": "prod",
  "host": "10.0.0.5",
  "username": "ubuntu",
  "privateKeyPath": "~/.ssh/id_ed25519",
  "passphrase": "optional-if-key-encrypted"
}
```

Tool: `ssh_add_host`

2. **Connect**: `ssh_connect` with `{ "profile": "prod" }` → `connectionId`

3. **Interactive terminal**:
   - `ssh_shell_open` `{ "connectionId": "..." }` → `sessionId` + greeting
   - `ssh_shell_write` `{ "sessionId": "...", "data": "htop", "appendEnter": true }`
   - `ssh_shell_wait` `{ "sessionId": "...", "idleMs": 300 }` or a `pattern`
   - `ssh_shell_read` with `sinceOffset` for incremental monitoring
   - `ssh_shell_interrupt` / `ssh_shell_close` as needed

4. **Or one-shot**: `ssh_exec` `{ "connectionId": "...", "command": "uname -a" }`

5. **Convenience**: `ssh_shell_run` writes a command + Enter and waits for idle/pattern while preserving shell state.

## Tools

### Hosts

| Tool | Purpose |
| --- | --- |
| `ssh_add_host` | Create/update profile (password / key / agent / jump) |
| `ssh_list_hosts` | List profiles (secrets redacted) |
| `ssh_remove_host` | Delete profile |
| `ssh_clear_host_secret` | Clear one secret field |

### Connections

| Tool | Purpose |
| --- | --- |
| `ssh_connect` | Open connection (profile and/or inline credentials) |
| `ssh_disconnect` | Close one connection + its shells |
| `ssh_disconnect_all` | Close everything |
| `ssh_list_connections` | Active connections |

### Exec / shells

| Tool | Purpose |
| --- | --- |
| `ssh_exec` | One-shot command |
| `ssh_shell_open` | Start interactive PTY |
| `ssh_shell_write` | Send text / named keys |
| `ssh_shell_read` | Read buffer (incremental via `sinceOffset`) |
| `ssh_shell_wait` | **Monitor** until pattern / idle / timeout / close |
| `ssh_shell_run` | Write command + wait for completion |
| `ssh_shell_resize` | Change PTY size |
| `ssh_shell_interrupt` | Ctrl-C |
| `ssh_shell_close` | Close one shell |
| `ssh_shell_list` | List shells |
| `ssh_shell_status` | Session metadata |

### SFTP

| Tool | Purpose |
| --- | --- |
| `sftp_list` / `sftp_read` / `sftp_write` | Browse and edit remote files |
| `sftp_upload` / `sftp_download` | Transfer files |
| `sftp_mkdir` / `sftp_remove` | Directory / path management |

## Named keys for `ssh_shell_write`

`enter`, `tab`, `escape`, `backspace`, `delete`, `up`, `down`, `left`, `right`, `home`, `end`, `pageup`, `pagedown`, `f1`–`f12`, `ctrl-c`, `ctrl-d`, `ctrl-z`, `ctrl-l`, `ctrl-a`, `ctrl-e`, `ctrl-u`, `ctrl-k`, `ctrl-w`

## Security notes

- Host passwords and private keys stored via `ssh_add_host` live in `hosts.json`. Keep that directory private; prefer `privateKeyPath` over inline keys when possible.
- Inline credentials passed only to `ssh_connect` are not persisted.
- This server can run arbitrary remote commands — only enable it for trusted agent sessions.
- Audit logs are filtered for secrets before they are sent to syslog (see [docs/LOGGING.md](docs/LOGGING.md)). The filter is defense-in-depth, not a guarantee: keep the syslog channel on a trusted network, and prefer TCP to a host you control for anything crossing untrusted links.

## License

MIT
