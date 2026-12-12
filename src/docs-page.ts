import { SERVER_NAME, SERVER_VERSION } from "./constants.js";
import {
  DOC_GROUPS,
  DOC_NAMED_KEYS,
  DOC_RESOURCES,
  type DocTool,
} from "./docs-catalog.js";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderParams(tool: DocTool): string {
  if (!tool.params.length) {
    return `<p class="muted">No parameters.</p>`;
  }
  const rows = tool.params
    .map(
      (p) => `<tr>
      <td><code>${escapeHtml(p.name)}</code>${p.required ? ' <span class="req">required</span>' : ""}</td>
      <td><code>${escapeHtml(p.type)}</code></td>
      <td>${escapeHtml(p.description)}</td>
    </tr>`
    )
    .join("");
  return `<table class="params">
    <thead><tr><th>Parameter</th><th>Type</th><th>Description</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>`;
}

function renderTool(tool: DocTool): string {
  return `<article class="tool" id="tool-${escapeHtml(tool.name)}">
    <h3><code>${escapeHtml(tool.name)}</code> <span class="tool-title">${escapeHtml(tool.title)}</span></h3>
    <p>${escapeHtml(tool.description)}</p>
    <p><strong>When to use:</strong> ${escapeHtml(tool.when)}</p>
    ${renderParams(tool)}
    <h4>Example</h4>
    <pre>${escapeHtml(tool.example)}</pre>
    ${tool.returns ? `<p class="muted"><strong>Returns:</strong> ${escapeHtml(tool.returns)}</p>` : ""}
  </article>`;
}

function renderGroupNav(): string {
  return DOC_GROUPS.map(
    (g) =>
      `<a href="#${escapeHtml(g.id)}">${escapeHtml(g.title)} <span class="count">${g.tools.length}</span></a>`
  ).join("");
}

function renderGroups(): string {
  return DOC_GROUPS.map((g) => {
    const toc = g.tools
      .map(
        (t) =>
          `<li><a href="#tool-${escapeHtml(t.name)}"><code>${escapeHtml(t.name)}</code></a> — ${escapeHtml(t.title)}</li>`
      )
      .join("");
    return `<section id="${escapeHtml(g.id)}">
      <h2>${escapeHtml(g.title)}</h2>
      <p>${escapeHtml(g.summary)}</p>
      <ul class="tool-toc">${toc}</ul>
      ${g.tools.map(renderTool).join("")}
    </section>`;
  }).join("\n");
}

export function renderDocsHtml(
  baseUrl: string,
  options: { apiKeyRequired?: boolean } = {}
): string {
  const mcpUrl = `${baseUrl}/mcp`;
  const docsUrl = `${baseUrl}/docs`;
  const toolCount = DOC_GROUPS.reduce((n, g) => n + g.tools.length, 0);
  const apiKeyRequired = options.apiKeyRequired !== false;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${SERVER_NAME} — Docs</title>
  <style>
    :root {
      --bg: #0f1419;
      --panel: #1a2332;
      --text: #e7ecf3;
      --muted: #9aa8bc;
      --accent: #3d9cf0;
      --accent-dim: #1e4d7b;
      --border: #2a3a4f;
      --ok: #3ecf8e;
      --code: #0b1220;
      --warn: #e6b35a;
    }
    * { box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    body {
      margin: 0;
      font-family: "Segoe UI", system-ui, sans-serif;
      background: radial-gradient(1200px 600px at 10% -10%, #1a3a5c 0%, transparent 55%),
                  radial-gradient(900px 500px at 100% 0%, #123028 0%, transparent 50%),
                  var(--bg);
      color: var(--text);
      line-height: 1.55;
    }
    a { color: var(--accent); }
    .wrap { max-width: 980px; margin: 0 auto; padding: 2.5rem 1.25rem 4rem; }
    header h1 { margin: 0 0 0.35rem; font-size: 1.85rem; letter-spacing: -0.02em; }
    header p { margin: 0; color: var(--muted); }
    .badge {
      display: inline-block; margin-top: 0.75rem; padding: 0.2rem 0.55rem;
      border: 1px solid var(--border); border-radius: 999px; font-size: 0.8rem; color: var(--ok);
      background: rgba(62, 207, 142, 0.08);
    }
    nav.top, nav.groups {
      display: flex; flex-wrap: wrap; gap: 0.55rem; margin: 1.35rem 0 1.5rem;
    }
    nav a {
      text-decoration: none; padding: 0.4rem 0.75rem; border-radius: 8px;
      border: 1px solid var(--border); background: var(--panel); color: var(--text); font-size: 0.88rem;
    }
    nav a:hover { border-color: var(--accent); }
    nav .count {
      display: inline-block; min-width: 1.2rem; text-align: center;
      margin-left: 0.25rem; color: var(--muted); font-size: 0.78rem;
    }
    section {
      background: color-mix(in srgb, var(--panel) 88%, transparent);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 1.25rem 1.35rem;
      margin-bottom: 1rem;
    }
    h2 { margin: 0 0 0.75rem; font-size: 1.2rem; }
    h3 { margin: 0 0 0.5rem; font-size: 1.02rem; }
    h4 { margin: 0.85rem 0 0.35rem; font-size: 0.9rem; color: #c9d7ea; }
    p, li { color: #d5deea; }
    code, pre {
      font-family: ui-monospace, "Cascadia Code", Consolas, monospace;
      font-size: 0.84rem;
    }
    code {
      background: var(--code); padding: 0.12rem 0.35rem; border-radius: 5px;
      border: 1px solid var(--border);
    }
    pre {
      background: var(--code); border: 1px solid var(--border); border-radius: 10px;
      padding: 0.9rem 1rem; overflow-x: auto; color: #dbe7f7;
    }
    table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
    th, td { text-align: left; padding: 0.4rem 0.45rem; border-bottom: 1px solid var(--border); vertical-align: top; }
    th { color: var(--muted); font-weight: 600; }
    .params { margin: 0.6rem 0 0.2rem; }
    .endpoint {
      display: flex; gap: 0.6rem; align-items: center; flex-wrap: wrap;
      margin: 0.75rem 0; padding: 0.65rem 0.8rem; border-radius: 10px;
      background: var(--code); border: 1px solid var(--accent-dim);
    }
    .method {
      font-size: 0.75rem; font-weight: 700; letter-spacing: 0.04em;
      padding: 0.15rem 0.4rem; border-radius: 5px; background: var(--accent-dim); color: #9fd0ff;
    }
    ol, ul { padding-left: 1.2rem; }
    .tool-toc { margin: 0.4rem 0 1rem; }
    .tool {
      border-top: 1px solid var(--border);
      padding: 1rem 0 0.35rem;
      margin-top: 0.85rem;
    }
    .tool-title { color: var(--muted); font-weight: 500; font-size: 0.92rem; margin-left: 0.35rem; }
    .req {
      color: var(--warn); font-size: 0.72rem; font-weight: 700;
      text-transform: uppercase; letter-spacing: 0.03em;
    }
    .muted { color: var(--muted); font-size: 0.9rem; }
    .search {
      width: 100%; margin: 0 0 1rem; padding: 0.65rem 0.8rem;
      border-radius: 10px; border: 1px solid var(--border);
      background: var(--code); color: var(--text); font: inherit;
    }
    footer { margin-top: 2rem; color: var(--muted); font-size: 0.85rem; }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <h1>${SERVER_NAME}</h1>
      <p>Complete tool reference for persistent SSH terminals — auth, shells, monitoring, SFTP, forwards, and safety.</p>
      <span class="badge">v${SERVER_VERSION} · ${toolCount} tools${apiKeyRequired ? " · API key required" : ""}</span>
    </header>

    <nav class="top">
      <a href="#endpoints">Endpoints</a>
      <a href="#auth">API key</a>
      <a href="#connect-client">Connect client</a>
      <a href="#workflow">Workflow</a>
      <a href="#tools-index">Tools</a>
      <a href="#resources">Resources</a>
      <a href="#keys">Named keys</a>
      <a href="#security-notes">Security</a>
      <a href="${baseUrl}/terminal">Live terminal</a>
    </nav>

    <section id="endpoints">
      <h2>Endpoints</h2>
      <div class="endpoint"><span class="method">MCP</span> <code>${mcpUrl}</code> <span class="muted">(API key)</span></div>
      <div class="endpoint"><span class="method">DOCS</span> <code>${docsUrl}</code></div>
      <div class="endpoint"><span class="method">UI</span> <code>${baseUrl}/terminal</code> <span class="muted">(enter API key in page)</span></div>
      <div class="endpoint"><span class="method">HEALTH</span> <code>${baseUrl}/health</code></div>
    </section>

    <section id="auth">
      <h2>API key authentication</h2>
      <p>All MCP and terminal routes require an API key. Send either:</p>
      <ul>
        <li><code>Authorization: Bearer &lt;key&gt;</code></li>
        <li><code>X-API-Key: &lt;key&gt;</code></li>
        <li>For browser EventSource only: <code>?api_key=&lt;key&gt;</code></li>
      </ul>
      <p>Set the key with env <code>SSH_TERMINAL_MCP_API_KEY</code>, or let the server generate one into <code>~/.ssh-terminal-mcp/api-key</code> on first start (printed on stderr).</p>
      <pre># example curl
curl -s -X POST ${mcpUrl} \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json, text/event-stream" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'</pre>
      <h3>Browser CORS</h3>
      <p>Opt-in via <code>SSH_TERMINAL_CORS_ORIGINS</code> (comma-separated full origins, e.g. <code>http://localhost:5173,https://my-app.example</code>). Default off.</p>
      <ul>
        <li><code>OPTIONS /mcp</code> returns 204 without an API key (preflight).</li>
        <li>Allowed origins get echoed <code>Access-Control-Allow-Origin</code>, methods <code>GET, POST, DELETE, OPTIONS</code>, and <code>Access-Control-Expose-Headers: Mcp-Session-Id</code>.</li>
        <li>Real <code>GET</code>/<code>POST</code>/<code>DELETE</code> still require the bearer token.</li>
      </ul>
    </section>

    <section id="connect-client">
      <h2>Connect a client</h2>
      <h3>Claude Code / Cursor (HTTP)</h3>
      <pre>{
  "mcpServers": {
    "ssh-terminal": {
      "type": "http",
      "url": "${mcpUrl}",
      "headers": {
        "Authorization": "Bearer YOUR_API_KEY"
      }
    }
  }
}</pre>
      <p class="muted">Claude Code: <code>claude mcp add --transport http ssh-terminal ${mcpUrl} --header "Authorization: Bearer YOUR_API_KEY"</code></p>
      <h3>VS Code MCP</h3>
      <pre>{
  "servers": {
    "ssh-terminal": {
      "type": "http",
      "url": "${mcpUrl}",
      "headers": {
        "Authorization": "Bearer YOUR_API_KEY"
      }
    }
  }
}</pre>
      <h3>stdio</h3>
      <pre>{
  "mcpServers": {
    "ssh-terminal": {
      "command": "node",
      "args": ["…/dist/index.js"],
      "env": { "TRANSPORT": "stdio" }
    }
  }
}</pre>
    </section>

    <section id="workflow">
      <h2>Recommended workflow</h2>
      <ol>
        <li><strong>Discover / save a host</strong> — <code>ssh_config_import</code> or <code>ssh_add_host</code> (password, key path, env, or vault secret).</li>
        <li><strong>Connect</strong> — <code>ssh_connect</code> with <code>{"profile":"…"}</code> or <code>{"sshConfigHost":"…"}</code>. Keep <code>connectionId</code>.</li>
        <li><strong>If host key is unknown</strong> — policy <code>ask</code> returns the fingerprint; reconnect with <code>acceptHostFingerprint</code> or use <code>ssh_hostkey_accept</code>.</li>
        <li><strong>Interactive work</strong> — <code>ssh_shell_open</code> → <code>ssh_shell_run</code> / <code>ssh_shell_write</code> + <code>ssh_shell_wait</code>. Poll with <code>ssh_shell_read</code> using <code>nextOffset</code>.</li>
        <li><strong>One-shot</strong> — <code>ssh_exec</code> when you do not need shell state.</li>
        <li><strong>Files</strong> — <code>sftp_*</code>. <strong>Tunnels</strong> — <code>ssh_forward_*</code>.</li>
        <li><strong>Risky commands</strong> — safety may require <code>confirm: true</code>.</li>
        <li><strong>Clean up</strong> — <code>ssh_shell_close</code> then <code>ssh_disconnect</code>.</li>
      </ol>
      <h3>Password host</h3>
      <pre>ssh_secret_set { "name": "lab-root", "value": "…" }
ssh_add_host {
  "name": "lab",
  "host": "192.168.1.50",
  "username": "root",
  "passwordSecret": "lab-root"
}
ssh_connect { "profile": "lab" }</pre>
      <h3>Key + jump</h3>
      <pre>ssh_add_host {
  "name": "prod",
  "host": "10.0.0.5",
  "username": "ubuntu",
  "privateKeyPath": "~/.ssh/id_ed25519",
  "jumpHost": "bastion,mid"
}
ssh_connect { "profile": "prod" }
ssh_shell_open { "connectionId": "conn_…" }
ssh_shell_run { "sessionId": "sh_…", "command": "uname -a" }</pre>
      <h3>Monitor a long command</h3>
      <pre>ssh_shell_write { "sessionId": "sh_…", "data": "apt update", "appendEnter": true }
ssh_shell_wait  { "sessionId": "sh_…", "pattern": "done|error|\\\\$", "timeoutMs": 120000 }
ssh_shell_read  { "sessionId": "sh_…", "sinceOffset": 0 }</pre>
    </section>

    <section id="tools-index">
      <h2>Tools (${toolCount})</h2>
      <p class="muted">Filter by name or keyword. Each tool below includes description, when to use it, parameters, and an example payload.</p>
      <input class="search" id="tool-filter" type="search" placeholder="Filter tools… e.g. shell, sftp, forward, hostkey" />
      <nav class="groups">${renderGroupNav()}</nav>
    </section>

    ${renderGroups()}

    <section id="resources">
      <h2>Resources</h2>
      <table>
        <thead><tr><th>URI</th><th>Description</th></tr></thead>
        <tbody>
          ${DOC_RESOURCES.map(
            (r) =>
              `<tr><td><code>${escapeHtml(r.uri)}</code></td><td>${escapeHtml(r.description)}</td></tr>`
          ).join("")}
        </tbody>
      </table>
      <p class="muted">Shell output resources can receive <code>notifications/resources/updated</code> while a client is subscribed.</p>
    </section>

    <section id="keys">
      <h2>Named keys for <code>ssh_shell_write</code></h2>
      <p>Pass in the <code>keys</code> array (order preserved):</p>
      <p>${DOC_NAMED_KEYS.map((k) => `<code>${escapeHtml(k)}</code>`).join(" ")}</p>
      <pre>{ "sessionId": "sh_…", "keys": ["ctrl-c"] }
{ "sessionId": "sh_…", "keys": ["up", "enter"] }</pre>
    </section>

    <section id="security-notes">
      <h2>Security notes</h2>
      <ul>
        <li>HTTP MCP/terminal routes require an API key (<code>SSH_TERMINAL_MCP_API_KEY</code> or <code>~/.ssh-terminal-mcp/api-key</code>).</li>
        <li>Host profiles may return passwords/keys — treat the API key as full access to those secrets.</li>
        <li>CORS is off by default. If you enable <code>SSH_TERMINAL_CORS_ORIGINS</code>, keep the list tight: the bearer token will live in that page’s storage.</li>
        <li>Config lives under <code>~/.ssh-terminal-mcp/</code> (hosts, known_hosts, vault, recordings, api-key).</li>
        <li>Prefer <code>privateKeyPath</code>, <code>passwordEnv</code>, or <code>passwordSecret</code> when practical.</li>
        <li>Default host-key policy is <code>accept-new</code>. Use <code>strict</code> in sensitive environments.</li>
        <li>Destructive-looking commands are warned/blocked unless <code>confirm: true</code> (see <code>ssh_safety_*</code>).</li>
        <li>Bind is localhost-only by default. Never expose without the API key (and prefer not exposing at all).</li>
      </ul>
    </section>

    <footer>
      ${SERVER_NAME} v${SERVER_VERSION} · ${toolCount} tools · <a href="${docsUrl}">${docsUrl}</a>
    </footer>
  </div>
  <script>
    const input = document.getElementById('tool-filter');
    const tools = [...document.querySelectorAll('article.tool')];
    const sections = [...document.querySelectorAll('section[id]')].filter(s =>
      s.querySelector('article.tool')
    );
    input.addEventListener('input', () => {
      const q = input.value.trim().toLowerCase();
      for (const tool of tools) {
        const hay = tool.textContent.toLowerCase();
        tool.classList.toggle('hidden', q && !hay.includes(q));
      }
      for (const section of sections) {
        const visible = [...section.querySelectorAll('article.tool')].some(t => !t.classList.contains('hidden'));
        section.classList.toggle('hidden', q && !visible);
      }
    });
  </script>
</body>
</html>`;
}
