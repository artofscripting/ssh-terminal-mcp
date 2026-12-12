export function renderTerminalHtml(baseUrl: string, sessionId?: string): string {
  const sid = sessionId ?? "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>SSH Terminal${sid ? ` — ${sid}` : ""}</title>
  <style>
    :root { --bg:#0b1220; --fg:#d7e3f4; --muted:#8aa0b8; --accent:#3d9cf0; --panel:#121a2b; }
    * { box-sizing: border-box; }
    body { margin:0; background:var(--bg); color:var(--fg); font-family: ui-monospace, Consolas, monospace; }
    header { display:flex; gap:0.75rem; align-items:center; flex-wrap:wrap; padding:0.75rem 1rem; background:var(--panel); border-bottom:1px solid #243249; }
    header a { color:var(--accent); }
    input, button { font: inherit; }
    input { background:#0a101c; color:var(--fg); border:1px solid #2a3a4f; border-radius:8px; padding:0.4rem 0.6rem; min-width:12rem; }
    button { background:var(--accent); color:#041018; border:0; border-radius:8px; padding:0.4rem 0.75rem; font-weight:600; cursor:pointer; }
    #out { white-space: pre-wrap; padding:1rem; min-height:70vh; overflow:auto; line-height:1.35; }
    .muted { color:var(--muted); font-size:0.85rem; }
  </style>
</head>
<body>
  <header>
    <strong>SSH Terminal</strong>
    <input id="apiKey" type="password" placeholder="API key" autocomplete="off" />
    <input id="session" placeholder="sessionId (sh_…)" value="${sid}" />
    <button id="attach">Attach</button>
    <input id="cmd" placeholder="type command…" style="flex:1" />
    <button id="send">Send</button>
    <a href="/docs">docs</a>
    <span class="muted" id="status">idle</span>
  </header>
  <pre id="out"></pre>
  <script>
    const out = document.getElementById('out');
    const status = document.getElementById('status');
    const keyInput = document.getElementById('apiKey');
    const stored = sessionStorage.getItem('ssh_terminal_api_key') || new URLSearchParams(location.search).get('api_key') || '';
    if (stored) keyInput.value = stored;
    let es;
    let nextOffset = 0;
    function apiKey() {
      const k = keyInput.value.trim();
      if (k) sessionStorage.setItem('ssh_terminal_api_key', k);
      return k;
    }
    function attach() {
      const id = document.getElementById('session').value.trim();
      const key = apiKey();
      if (!id) return;
      if (!key) { status.textContent = 'API key required'; return; }
      if (es) es.close();
      out.textContent = '';
      nextOffset = 0;
      status.textContent = 'connecting…';
      const q = '?api_key=' + encodeURIComponent(key);
      es = new EventSource('${baseUrl}/terminal/stream/' + encodeURIComponent(id) + q);
      es.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'snapshot') {
            out.textContent = msg.output || '';
            nextOffset = msg.nextOffset || 0;
          } else if (msg.type === 'chunk') {
            out.textContent += msg.output || '';
            nextOffset = msg.nextOffset || nextOffset;
          } else if (msg.type === 'error') {
            status.textContent = msg.message;
          }
          out.scrollTop = out.scrollHeight;
          status.textContent = 'live · offset ' + nextOffset;
        } catch (e) { status.textContent = String(e); }
      };
      es.onerror = () => { status.textContent = 'stream error / closed (check API key)'; };
      history.replaceState(null, '', '/terminal/' + encodeURIComponent(id));
    }
    async function send() {
      const id = document.getElementById('session').value.trim();
      const data = document.getElementById('cmd').value;
      const key = apiKey();
      if (!id || !data) return;
      if (!key) { status.textContent = 'API key required'; return; }
      status.textContent = 'sending…';
      const res = await fetch('${baseUrl}/terminal/write', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + key
        },
        body: JSON.stringify({ sessionId: id, data, appendEnter: true })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) status.textContent = json.error || ('send failed (' + res.status + ')');
      else { document.getElementById('cmd').value = ''; status.textContent = 'sent'; }
    }
    document.getElementById('attach').onclick = attach;
    document.getElementById('send').onclick = send;
    document.getElementById('cmd').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') send();
    });
    if (${sid ? "true" : "false"} && keyInput.value.trim()) attach();
  </script>
</body>
</html>`;
}
