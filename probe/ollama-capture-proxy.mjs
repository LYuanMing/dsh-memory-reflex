import http from "node:http";
import { createWriteStream, mkdirSync } from "node:fs";

const PORT = Number(process.env.CAPTURE_PORT ?? 18110);
const UPSTREAM = process.env.CAPTURE_UPSTREAM ?? "http://127.0.0.1:11434";
const LOG = process.env.CAPTURE_LOG ?? "D:/OpenVikingData/_work/ollama-requests.jsonl";
mkdirSync(LOG.replace(/[\\/][^\\/]+$/, ""), { recursive: true });
const out = createWriteStream(LOG, { flags: "a" });

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(chunks);
    let parsed = null;
    try { parsed = JSON.parse(body.toString("utf8")); } catch { /* not JSON */ }
    out.write(JSON.stringify({
      ts: new Date().toISOString(), method: req.method, url: req.url,
      bodyBytes: body.length, model: parsed?.model ?? null,
      stream: parsed?.stream ?? null,
      messages: Array.isArray(parsed?.messages)
        ? parsed.messages.map((m) => ({ role: m.role, chars: String(m.content ?? "").length, text: String(m.content ?? "").slice(0, 12000) }))
        : null
    }) + "\n");
    const target = new URL(req.url, UPSTREAM);
    const up = http.request({
      hostname: target.hostname, port: target.port, path: target.pathname + target.search,
      method: req.method, headers: { ...req.headers, host: target.host }
    }, (ur) => {
      res.writeHead(ur.statusCode ?? 502, ur.headers);
      ur.pipe(res);
    });
    up.on("error", (error) => {
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: String(error?.message ?? error) }));
    });
    up.end(body);
  });
});
server.listen(PORT, "127.0.0.1", () => console.log("capture-proxy " + PORT + " -> " + UPSTREAM));
