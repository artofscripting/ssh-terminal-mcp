const base = "http://127.0.0.1:5500/mcp";

const res = await fetch(base, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  },
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "t", version: "0" },
    },
  }),
});

console.error("status", res.status);
console.error("headers", Object.fromEntries(res.headers.entries()));
const text = await res.text();
console.error("body length", text.length);
console.error(text.slice(0, 2000));
