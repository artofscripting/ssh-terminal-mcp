export interface DocParam {
  name: string;
  type: string;
  required?: boolean;
  description: string;
}

export interface DocTool {
  name: string;
  title: string;
  description: string;
  when: string;
  params: DocParam[];
  example: string;
  returns?: string;
}

export interface DocGroup {
  id: string;
  title: string;
  summary: string;
  tools: DocTool[];
}

export const DOC_GROUPS: DocGroup[] = [
  {
    id: "hosts",
    title: "Host profiles",
    summary:
      "Save reusable SSH targets. Prefer privateKeyPath / passwordEnv / passwordSecret over storing raw passwords when you can.",
    tools: [
      {
        name: "ssh_add_host",
        title: "Add or update SSH host",
        description:
          "Create or update a named host profile. Supports password, env/vault secret refs, private key (inline or path), passphrase, agent, jump chains, host-key policy, and shell kind.",
        when: "Before connecting, when you want a reusable named target.",
        params: [
          { name: "name", type: "string", required: true, description: "Unique profile name" },
          { name: "host", type: "string", required: true, description: "Hostname or IP" },
          { name: "username", type: "string", required: true, description: "SSH username" },
          { name: "port", type: "number", description: "SSH port (default 22)" },
          { name: "password", type: "string", description: "Password (prefer passwordEnv/Secret)" },
          { name: "passwordEnv", type: "string", description: "Env var holding the password" },
          { name: "passwordSecret", type: "string", description: "Vault secret name for password" },
          { name: "privateKey", type: "string", description: "Inline PEM/OpenSSH key" },
          { name: "privateKeyPath", type: "string", description: "Path to key file (~ expanded)" },
          { name: "passphrase", type: "string", description: "Encrypted key passphrase" },
          { name: "passphraseEnv", type: "string", description: "Env var for passphrase" },
          { name: "passphraseSecret", type: "string", description: "Vault secret for passphrase" },
          { name: "useAgent", type: "boolean", description: "Use SSH agent (SSH_AUTH_SOCK)" },
          { name: "jumpHost", type: "string", description: "Bastion profile/alias or hop1,hop2 chain" },
          { name: "hostKeyPolicy", type: "enum", description: "strict | accept-new | ask | insecure" },
          { name: "shellKind", type: "enum", description: "bash | sh | zsh | powershell | pwsh | cmd | auto" },
          { name: "description", type: "string", description: "Optional notes" },
        ],
        example: `{
  "name": "prod",
  "host": "10.0.0.5",
  "username": "ubuntu",
  "privateKeyPath": "~/.ssh/id_ed25519",
  "jumpHost": "bastion",
  "hostKeyPolicy": "accept-new"
}`,
        returns: "Full profile including secrets + hosts file path",
      },
      {
        name: "ssh_list_hosts",
        title: "List SSH hosts",
        description:
          "List saved profiles including stored secrets (password, privateKey, passphrase, env/vault refs). Optional resolveSecrets fills resolvedPassword / resolvedPassphrase.",
        when: "To see what profiles exist before connecting.",
        params: [
          {
            name: "resolveSecrets",
            type: "boolean",
            description: "Resolve env/vault refs into resolvedPassword / resolvedPassphrase",
          },
        ],
        example: `{ "resolveSecrets": true }`,
        returns: "hosts[] (with secrets), hostsFile, configDir",
      },
      {
        name: "ssh_get_host",
        title: "Get SSH host (with secrets)",
        description:
          "Return one host profile with all stored secrets; resolves env/vault refs by default.",
        when: "Need the password/key/passphrase for a named profile.",
        params: [
          { name: "name", type: "string", required: true, description: "Profile name" },
          {
            name: "resolveSecrets",
            type: "boolean",
            description: "Resolve env/vault refs (default true)",
          },
        ],
        example: `{ "name": "miniserver" }`,
        returns: "profile with password/privateKey/passphrase and resolved* fields",
      },
      {
        name: "ssh_remove_host",
        title: "Remove SSH host",
        description: "Delete a saved profile by name.",
        when: "When a host is no longer needed.",
        params: [
          { name: "name", type: "string", required: true, description: "Profile name" },
        ],
        example: `{ "name": "prod" }`,
      },
      {
        name: "ssh_clear_host_secret",
        title: "Clear host secret",
        description: "Remove one secret field from a profile without deleting the profile.",
        when: "Rotating credentials or scrubbing plaintext secrets.",
        params: [
          { name: "name", type: "string", required: true, description: "Profile name" },
          {
            name: "field",
            type: "enum",
            required: true,
            description: "password | privateKey | privateKeyPath | passphrase",
          },
        ],
        example: `{ "name": "prod", "field": "password" }`,
      },
    ],
  },
  {
    id: "config",
    title: "OpenSSH config",
    summary: "Read and import Host entries from ~/.ssh/config (IdentityFile, ProxyJump, User, Port).",
    tools: [
      {
        name: "ssh_config_list",
        title: "List ~/.ssh/config hosts",
        description: "List non-wildcard Host aliases from your OpenSSH config.",
        when: "Discover aliases already defined on this machine.",
        params: [],
        example: `{}`,
      },
      {
        name: "ssh_config_show",
        title: "Show SSH config host",
        description: "Resolve one alias to connection hints (host, user, key, jump).",
        when: "Inspect what an alias will expand to.",
        params: [
          { name: "alias", type: "string", required: true, description: "Host alias from ssh config" },
        ],
        example: `{ "alias": "prod-web" }`,
      },
      {
        name: "ssh_config_import",
        title: "Import SSH config host",
        description:
          "Copy one alias into MCP host profiles (key path / agent / ProxyJump — no passwords).",
        when: "You want a saved MCP profile that mirrors ~/.ssh/config.",
        params: [
          { name: "alias", type: "string", required: true, description: "SSH config Host alias" },
          { name: "name", type: "string", description: "Profile name (default = alias)" },
        ],
        example: `{ "alias": "prod-web", "name": "prod" }`,
      },
      {
        name: "ssh_config_import_all",
        title: "Import all SSH config hosts",
        description: "Import all concrete Host aliases (skips entries without User).",
        when: "Bulk bootstrap from an existing SSH setup.",
        params: [
          { name: "prefix", type: "string", description: "Optional name prefix for imported profiles" },
        ],
        example: `{ "prefix": "ssh-" }`,
      },
    ],
  },
  {
    id: "connections",
    title: "Connections",
    summary:
      "Open pooled SSH sessions. Keep the returned connectionId for exec, shells, SFTP, and forwards.",
    tools: [
      {
        name: "ssh_connect",
        title: "Connect over SSH",
        description:
          "Authenticate with profile, sshConfigHost, and/or inline credentials. Supports multi-hop jumps, host-key policy, pooling (reuse), and auto-reconnect.",
        when: "First step before exec/shell/SFTP/forward tools.",
        params: [
          { name: "profile", type: "string", description: "Saved host profile name" },
          { name: "sshConfigHost", type: "string", description: "~/.ssh/config Host alias" },
          { name: "host", type: "string", description: "Hostname/IP override" },
          { name: "port", type: "number", description: "Port override" },
          { name: "username", type: "string", description: "Username override" },
          { name: "password / passwordEnv / passwordSecret", type: "string", description: "Password auth" },
          { name: "privateKey / privateKeyPath", type: "string", description: "Key auth" },
          { name: "passphrase / passphraseEnv / passphraseSecret", type: "string", description: "Key passphrase" },
          { name: "useAgent", type: "boolean", description: "Prefer SSH agent" },
          { name: "jumpHost", type: "string", description: "bastion or hop1,hop2,hop3" },
          { name: "hostKeyPolicy", type: "enum", description: "strict | accept-new | ask | insecure" },
          { name: "acceptHostFingerprint", type: "string", description: "Pin this SHA256 fingerprint" },
          { name: "shellKind", type: "enum", description: "Remote shell profile hint" },
          { name: "reuse", type: "boolean", description: "Reuse pooled connection (default true)" },
          { name: "autoReconnect", type: "boolean", description: "Reconnect after drop (default true)" },
          { name: "label", type: "string", description: "Friendly label" },
        ],
        example: `{ "profile": "prod" }
// or
{ "sshConfigHost": "prod-web" }
// or
{ "host": "192.168.1.10", "username": "root", "passwordEnv": "LAB_SSH_PASSWORD" }`,
        returns: "connection object with connectionId, fingerprint, jumpChain, poolKey",
      },
      {
        name: "ssh_reconnect",
        title: "Reconnect SSH",
        description: "Force reopen the SSH session. Existing shells are not restored.",
        when: "Connection dropped or hung; shells need to be reopened afterward.",
        params: [
          { name: "connectionId", type: "string", required: true, description: "Connection to reopen" },
        ],
        example: `{ "connectionId": "conn_ab12" }`,
      },
      {
        name: "ssh_disconnect",
        title: "Disconnect SSH",
        description: "Close one connection plus its shells and port forwards.",
        when: "Done with a host.",
        params: [
          { name: "connectionId", type: "string", required: true, description: "Connection id" },
        ],
        example: `{ "connectionId": "conn_ab12" }`,
      },
      {
        name: "ssh_disconnect_all",
        title: "Disconnect all SSH",
        description: "Tear down every active connection.",
        when: "Reset the server session state.",
        params: [],
        example: `{}`,
      },
      {
        name: "ssh_list_connections",
        title: "List SSH connections",
        description: "Show live connections with fingerprint, jump chain, pool key, reconnect count.",
        when: "Find a connectionId or check health.",
        params: [],
        example: `{}`,
      },
    ],
  },
  {
    id: "shells",
    title: "Interactive shells",
    summary:
      "Real PTY sessions that keep cwd/env/processes. Prefer ssh_shell_run for normal commands; use write/wait for interactive or long jobs.",
    tools: [
      {
        name: "ssh_shell_open",
        title: "Open interactive SSH shell",
        description:
          "Start a persistent PTY. Returns sessionId and greeting/prompt. Optional recording to ~/.ssh-terminal-mcp/recordings/.",
        when: "Anytime you need stateful interaction (cd, prompts, TUIs, multi-step).",
        params: [
          { name: "connectionId", type: "string", required: true, description: "From ssh_connect" },
          { name: "cols", type: "number", description: "Terminal columns (default 120)" },
          { name: "rows", type: "number", description: "Terminal rows (default 40)" },
          { name: "term", type: "string", description: "TERM value" },
          { name: "env", type: "object", description: "Extra environment variables" },
          { name: "idleTimeoutMs", type: "number", description: "Auto-close idle shell (0=never)" },
          { name: "shellKind", type: "enum", description: "bash/powershell/cmd/…" },
          { name: "record", type: "boolean", description: "Write transcript (default true)" },
          { name: "label", type: "string", description: "Friendly label" },
        ],
        example: `{ "connectionId": "conn_ab12", "shellKind": "bash" }`,
        returns: "session + greeting (output, nextOffset)",
      },
      {
        name: "ssh_shell_write",
        title: "Write to SSH shell",
        description:
          "Send text and/or named keys. appendEnter presses Return. Risky commands may require confirm=true.",
        when: "Typing into the session, answering prompts, sending Ctrl-C via keys.",
        params: [
          { name: "sessionId", type: "string", required: true, description: "From ssh_shell_open" },
          { name: "data", type: "string", description: "Text (supports \\n \\r \\t \\e \\xNN)" },
          { name: "keys", type: "string[]", description: "Named keys: enter, tab, up, ctrl-c, …" },
          { name: "appendEnter", type: "boolean", description: "Append Enter after data" },
          { name: "confirm", type: "boolean", description: "Bypass safety warn/block for this send" },
        ],
        example: `{ "sessionId": "sh_1a2b", "data": "ls -la", "appendEnter": true }
// keys only:
{ "sessionId": "sh_1a2b", "keys": ["ctrl-c"] }`,
      },
      {
        name: "ssh_shell_read",
        title: "Read SSH shell output",
        description:
          "Non-blocking read of the output buffer. Pass sinceOffset=previous nextOffset for incremental monitoring.",
        when: "Poll for new output without waiting.",
        params: [
          { name: "sessionId", type: "string", required: true, description: "Shell id" },
          { name: "sinceOffset", type: "number", description: "Absolute offset to read from" },
          { name: "maxChars", type: "number", description: "Cap returned characters" },
          { name: "stripAnsi", type: "boolean", description: "Strip colors (default true)" },
        ],
        example: `{ "sessionId": "sh_1a2b", "sinceOffset": 1200 }`,
        returns: "output, offset, nextOffset, truncated, state",
      },
      {
        name: "ssh_shell_wait",
        title: "Monitor SSH shell output",
        description:
          "Block until pattern match, idle quiet period, timeout, or close. Default sinceOffset is current end (new output only).",
        when: "After starting a long command or waiting for a prompt.",
        params: [
          { name: "sessionId", type: "string", required: true, description: "Shell id" },
          { name: "sinceOffset", type: "number", description: "Start offset (default=current end)" },
          { name: "pattern", type: "string", description: "JS regex (multiline) to match" },
          { name: "idleMs", type: "number", description: "Succeed after this quiet period" },
          { name: "timeoutMs", type: "number", description: "Max wait (default 15000)" },
          { name: "stripAnsi", type: "boolean", description: "Strip ANSI (default true)" },
          { name: "maxChars", type: "number", description: "Cap returned output" },
        ],
        example: `{
  "sessionId": "sh_1a2b",
  "pattern": "done|error|\\\\$",
  "timeoutMs": 120000
}`,
        returns: "output chunk + reason (pattern|idle|timeout|closed|error) + matched",
      },
      {
        name: "ssh_shell_run",
        title: "Run command in SSH shell",
        description:
          "Write command+Enter, then wait for idle (or pattern). Preserves shell state unlike ssh_exec.",
        when: "Most normal remote commands in an open shell.",
        params: [
          { name: "sessionId", type: "string", required: true, description: "Shell id" },
          { name: "command", type: "string", required: true, description: "Command text" },
          { name: "pattern", type: "string", description: "Optional completion regex" },
          { name: "idleMs", type: "number", description: "Quiet period (default 500)" },
          { name: "timeoutMs", type: "number", description: "Max wait" },
          { name: "confirm", type: "boolean", description: "Acknowledge risky command" },
          { name: "stripAnsi", type: "boolean", description: "Strip ANSI" },
        ],
        example: `{ "sessionId": "sh_1a2b", "command": "cd /var/log && tail -n 20 syslog" }`,
      },
      {
        name: "ssh_shell_resize",
        title: "Resize SSH shell",
        description: "Change PTY rows/cols (needed for some full-screen apps).",
        when: "Before htop/vim or after client size changes.",
        params: [
          { name: "sessionId", type: "string", required: true, description: "Shell id" },
          { name: "cols", type: "number", required: true, description: "Columns" },
          { name: "rows", type: "number", required: true, description: "Rows" },
        ],
        example: `{ "sessionId": "sh_1a2b", "cols": 160, "rows": 50 }`,
      },
      {
        name: "ssh_shell_interrupt",
        title: "Interrupt SSH shell",
        description: "Send Ctrl-C (SIGINT).",
        when: "Cancel a running foreground process.",
        params: [
          { name: "sessionId", type: "string", required: true, description: "Shell id" },
        ],
        example: `{ "sessionId": "sh_1a2b" }`,
      },
      {
        name: "ssh_shell_close",
        title: "Close SSH shell",
        description: "Close one shell; parent connection stays open.",
        when: "Finished with that PTY.",
        params: [
          { name: "sessionId", type: "string", required: true, description: "Shell id" },
        ],
        example: `{ "sessionId": "sh_1a2b" }`,
      },
      {
        name: "ssh_shell_list",
        title: "List SSH shells",
        description: "List shell sessions, optionally filtered by connection.",
        when: "Recover a sessionId.",
        params: [
          { name: "connectionId", type: "string", description: "Optional filter" },
        ],
        example: `{ "connectionId": "conn_ab12" }`,
      },
      {
        name: "ssh_shell_status",
        title: "SSH shell status",
        description: "Metadata: state, size, offsets, recording path, errors.",
        when: "Debug a stuck or closed session.",
        params: [
          { name: "sessionId", type: "string", required: true, description: "Shell id" },
        ],
        example: `{ "sessionId": "sh_1a2b" }`,
      },
    ],
  },
  {
    id: "exec",
    title: "One-shot exec",
    summary: "Non-interactive commands that do not keep shell state between calls.",
    tools: [
      {
        name: "ssh_exec",
        title: "Run remote command",
        description:
          "Execute a single remote command. Optional cwd/env/pty/timeout. Safety guard may require confirm=true for risky commands.",
        when: "Simple one-off commands where you do not need a persistent shell.",
        params: [
          { name: "connectionId", type: "string", required: true, description: "Connection id" },
          { name: "command", type: "string", required: true, description: "Command to run" },
          { name: "confirm", type: "boolean", description: "Required for reboot/shutdown/rm -rf/etc." },
          { name: "force", type: "boolean", description: "Alias for confirm=true" },
          { name: "cwd", type: "string", description: "Remote working directory" },
          { name: "env", type: "object", description: "Environment variables" },
          { name: "timeoutMs", type: "number", description: "Timeout (default 60000)" },
          { name: "pty", type: "boolean", description: "Allocate a PTY" },
          { name: "stripAnsi", type: "boolean", description: "Strip colors (default true)" },
        ],
        example: `{ "connectionId": "conn_ab12", "command": "uname -a" }
// risky:
{ "connectionId": "conn_ab12", "command": "sudo reboot", "confirm": true }`,
        returns: "stdout, stderr, code, timedOut, durationMs, safety?",
      },
      {
        name: "ssh_system_reboot",
        title: "Reboot remote host",
        description:
          "Dedicated reboot tool. Requires confirm=true so clients that hide optional flags still show an explicit acknowledgement. Default command: sudo reboot.",
        when: "After patching or when you intentionally need to restart the host.",
        params: [
          { name: "connectionId", type: "string", required: true, description: "Connection id" },
          { name: "confirm", type: "literal true", required: true, description: "Must be true" },
          { name: "command", type: "string", description: "Override (default sudo reboot)" },
          { name: "timeoutMs", type: "number", description: "Timeout" },
        ],
        example: `{ "connectionId": "conn_ab12", "confirm": true }`,
        returns: "reboot result; connection will drop",
      },
    ],
  },
  {
    id: "sftp",
    title: "SFTP / files",
    summary: "Browse and transfer files over the existing SSH connection.",
    tools: [
      {
        name: "sftp_list",
        title: "List remote directory",
        description: "List files/dirs with type, size, mtime.",
        when: "Explore the remote filesystem.",
        params: [
          { name: "connectionId", type: "string", required: true, description: "Connection id" },
          { name: "path", type: "string", required: true, description: "Remote directory" },
        ],
        example: `{ "connectionId": "conn_ab12", "path": "/var/log" }`,
      },
      {
        name: "sftp_read",
        title: "Read remote file",
        description: "Read a remote text file (size-capped).",
        when: "Inspect config/logs without downloading.",
        params: [
          { name: "connectionId", type: "string", required: true, description: "Connection id" },
          { name: "path", type: "string", required: true, description: "Remote file path" },
          { name: "maxBytes", type: "number", description: "Read cap" },
        ],
        example: `{ "connectionId": "conn_ab12", "path": "/etc/os-release" }`,
      },
      {
        name: "sftp_write",
        title: "Write remote file",
        description: "Create/overwrite a remote text file.",
        when: "Push small configs or scripts.",
        params: [
          { name: "connectionId", type: "string", required: true, description: "Connection id" },
          { name: "path", type: "string", required: true, description: "Remote file path" },
          { name: "content", type: "string", required: true, description: "File contents" },
        ],
        example: `{
  "connectionId": "conn_ab12",
  "path": "/tmp/hello.txt",
  "content": "hello\\n"
}`,
      },
      {
        name: "sftp_download",
        title: "Download remote file",
        description: "Download to a local path; returns byte count and progress samples.",
        when: "Pull binaries/logs to the MCP host machine.",
        params: [
          { name: "connectionId", type: "string", required: true, description: "Connection id" },
          { name: "remotePath", type: "string", required: true, description: "Remote source" },
          { name: "localPath", type: "string", required: true, description: "Local destination (~ ok)" },
        ],
        example: `{
  "connectionId": "conn_ab12",
  "remotePath": "/var/log/syslog",
  "localPath": "~/Downloads/syslog"
}`,
      },
      {
        name: "sftp_upload",
        title: "Upload local file",
        description: "Upload from local disk; returns progress samples.",
        when: "Deploy a local file to the remote host.",
        params: [
          { name: "connectionId", type: "string", required: true, description: "Connection id" },
          { name: "localPath", type: "string", required: true, description: "Local source (~ ok)" },
          { name: "remotePath", type: "string", required: true, description: "Remote destination" },
        ],
        example: `{
  "connectionId": "conn_ab12",
  "localPath": "./deploy.sh",
  "remotePath": "/tmp/deploy.sh"
}`,
      },
      {
        name: "sftp_mkdir",
        title: "Create remote directory",
        description: "Create a directory (recursive by default).",
        when: "Prepare remote paths before upload.",
        params: [
          { name: "connectionId", type: "string", required: true, description: "Connection id" },
          { name: "path", type: "string", required: true, description: "Remote directory" },
          { name: "recursive", type: "boolean", description: "Default true" },
        ],
        example: `{ "connectionId": "conn_ab12", "path": "/tmp/app/data" }`,
      },
      {
        name: "sftp_remove",
        title: "Remove remote path",
        description: "Delete a file or directory. Use recursive=true for non-empty dirs.",
        when: "Cleanup remote artifacts.",
        params: [
          { name: "connectionId", type: "string", required: true, description: "Connection id" },
          { name: "path", type: "string", required: true, description: "Remote path" },
          { name: "recursive", type: "boolean", description: "Recurse into directories" },
        ],
        example: `{ "connectionId": "conn_ab12", "path": "/tmp/hello.txt" }`,
      },
    ],
  },
  {
    id: "forwarding",
    title: "Port forwarding",
    summary: "Tunnel TCP through an active SSH connection (local, remote, or SOCKS).",
    tools: [
      {
        name: "ssh_forward_local",
        title: "Local port forward (-L)",
        description: "Listen locally and forward to remoteHost:remotePort via SSH.",
        when: "Reach a remote DB/HTTP service as localhost on the MCP machine.",
        params: [
          { name: "connectionId", type: "string", required: true, description: "Connection id" },
          { name: "bindPort", type: "number", required: true, description: "Local listen port (0=ephemeral)" },
          { name: "targetHost", type: "string", required: true, description: "Destination host (from remote's view)" },
          { name: "targetPort", type: "number", required: true, description: "Destination port" },
          { name: "bindHost", type: "string", description: "Local bind address (default 127.0.0.1)" },
        ],
        example: `{
  "connectionId": "conn_ab12",
  "bindPort": 5432,
  "targetHost": "127.0.0.1",
  "targetPort": 5432
}`,
      },
      {
        name: "ssh_forward_remote",
        title: "Remote port forward (-R)",
        description: "Ask the server to listen remotely and forward to a local host:port.",
        when: "Expose a local service to the remote network.",
        params: [
          { name: "connectionId", type: "string", required: true, description: "Connection id" },
          { name: "bindPort", type: "number", required: true, description: "Remote listen port" },
          { name: "localHost", type: "string", required: true, description: "Local target host" },
          { name: "localPort", type: "number", required: true, description: "Local target port" },
          { name: "bindHost", type: "string", description: "Remote bind address" },
        ],
        example: `{
  "connectionId": "conn_ab12",
  "bindPort": 8080,
  "localHost": "127.0.0.1",
  "localPort": 3000
}`,
      },
      {
        name: "ssh_forward_dynamic",
        title: "Dynamic SOCKS forward (-D)",
        description: "Open a local SOCKS5 proxy through the SSH connection.",
        when: "Browse or proxy arbitrary TCP via the remote host.",
        params: [
          { name: "connectionId", type: "string", required: true, description: "Connection id" },
          { name: "bindPort", type: "number", required: true, description: "Local SOCKS port (0=ephemeral)" },
          { name: "bindHost", type: "string", description: "Local bind address" },
        ],
        example: `{ "connectionId": "conn_ab12", "bindPort": 1080 }`,
      },
      {
        name: "ssh_forward_list",
        title: "List port forwards",
        description: "List active forwards and byte counters.",
        when: "Find a forwardId or confirm tunnels.",
        params: [
          { name: "connectionId", type: "string", description: "Optional filter" },
        ],
        example: `{}`,
      },
      {
        name: "ssh_forward_close",
        title: "Close port forward",
        description: "Stop one forward by id.",
        when: "Done tunneling.",
        params: [
          { name: "connectionId", type: "string", required: true, description: "Connection id" },
          { name: "forwardId", type: "string", required: true, description: "From ssh_forward_list" },
        ],
        example: `{ "connectionId": "conn_ab12", "forwardId": "fwd_9f3c" }`,
      },
    ],
  },
  {
    id: "security",
    title: "Host keys, secrets, safety, recordings",
    summary: "Trust on first use / pinning, encrypted vault, destructive-command guards, and session transcripts.",
    tools: [
      {
        name: "ssh_hostkey_list",
        title: "List pinned host keys",
        description: "Show fingerprints stored in the MCP known_hosts file.",
        when: "Audit which hosts are trusted.",
        params: [],
        example: `{}`,
      },
      {
        name: "ssh_hostkey_lookup",
        title: "Lookup host key",
        description: "Find a known key for host:port.",
        when: "Check whether a host is already pinned.",
        params: [
          { name: "host", type: "string", required: true, description: "Hostname/IP" },
          { name: "port", type: "number", description: "Default 22" },
        ],
        example: `{ "host": "10.0.0.5", "port": 22 }`,
      },
      {
        name: "ssh_hostkey_accept",
        title: "Pin host key",
        description:
          "Persist a host key. Prefer reconnecting with acceptHostFingerprint when you only have the SHA256 string.",
        when: "After an ask/unknown host-key rejection.",
        params: [
          { name: "host", type: "string", required: true, description: "Hostname/IP" },
          { name: "port", type: "number", description: "Port" },
          { name: "fingerprintSha256", type: "string", required: true, description: "SHA256 fingerprint" },
          { name: "keyType", type: "string", description: "ssh-ed25519 / ssh-rsa / …" },
          { name: "base64Key", type: "string", description: "Raw key material to write into known_hosts" },
        ],
        example: `{
  "host": "10.0.0.5",
  "fingerprintSha256": "AAAA…",
  "base64Key": "AAAAC3NzaC1lZDI1NTE5…"
}`,
      },
      {
        name: "ssh_secret_set",
        title: "Store secret in vault",
        description: "Save a named secret in the machine-bound encrypted vault.",
        when: "Avoid plaintext passwords in hosts.json.",
        params: [
          { name: "name", type: "string", required: true, description: "Secret name" },
          { name: "value", type: "string", required: true, description: "Secret value" },
        ],
        example: `{ "name": "lab-root", "value": "••••••••" }`,
      },
      {
        name: "ssh_secret_list",
        title: "List vault secret names",
        description:
          "List vault secrets. Set includeValues=true to return decrypted values.",
        when: "See what secrets exist for passwordSecret refs.",
        params: [
          {
            name: "includeValues",
            type: "boolean",
            description: "Include decrypted values",
          },
        ],
        example: `{ "includeValues": true }`,
      },
      {
        name: "ssh_secret_get",
        title: "Get vault secret",
        description: "Retrieve one decrypted vault secret by name.",
        when: "Need the raw value behind a passwordSecret / passphraseSecret ref.",
        params: [
          { name: "name", type: "string", required: true, description: "Secret name" },
        ],
        example: `{ "name": "lab-root" }`,
        returns: "name, value",
      },
      {
        name: "ssh_secret_remove",
        title: "Remove vault secret",
        description: "Delete a vault entry.",
        when: "Rotating or retiring a secret.",
        params: [
          { name: "name", type: "string", required: true, description: "Secret name" },
        ],
        example: `{ "name": "lab-root" }`,
      },
      {
        name: "ssh_safety_get",
        title: "Get safety settings",
        description: "Show whether destructive-command guards are enabled and the allow/deny lists.",
        when: "Inspect current policy.",
        params: [],
        example: `{}`,
      },
      {
        name: "ssh_safety_set",
        title: "Update safety settings",
        description: "Enable/disable guards; set allowlist/denylist substrings.",
        when: "Tune which commands warn or block.",
        params: [
          { name: "enabled", type: "boolean", description: "Master switch" },
          { name: "allowlist", type: "string[]", description: "Substrings always allowed" },
          { name: "denylist", type: "string[]", description: "Substrings always blocked" },
        ],
        example: `{ "enabled": true, "denylist": ["drop database"] }`,
      },
      {
        name: "ssh_recording_list",
        title: "List session recordings",
        description: "List shell transcripts under the recordings directory.",
        when: "Audit what an agent typed/received.",
        params: [],
        example: `{}`,
      },
      {
        name: "ssh_recording_read",
        title: "Read session recording",
        description: "Read a transcript by session id.",
        when: "Review a specific shell session.",
        params: [
          { name: "sessionId", type: "string", required: true, description: "Shell session id" },
          { name: "maxBytes", type: "number", description: "Tail/cap size" },
        ],
        example: `{ "sessionId": "sh_1a2b" }`,
      },
    ],
  },
];

export const DOC_RESOURCES = [
  {
    uri: "ssh://hosts",
    description: "Saved host profiles including stored secrets.",
  },
  {
    uri: "ssh://connections",
    description: "Active SSH connections.",
  },
  {
    uri: "ssh://sessions",
    description: "Interactive shell session metadata.",
  },
  {
    uri: "ssh://session/{sessionId}/output",
    description: "Recent buffered output for one shell (subscribe for updates).",
  },
];

export const DOC_NAMED_KEYS = [
  "enter", "tab", "escape", "backspace", "delete",
  "up", "down", "left", "right", "home", "end", "pageup", "pagedown",
  "f1–f12", "ctrl-c", "ctrl-d", "ctrl-z", "ctrl-l", "ctrl-a", "ctrl-e", "ctrl-u", "ctrl-k", "ctrl-w",
];
