import { createServer } from "node:http";
import { writeFileSync, appendFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
const out = resolve(process.argv[2] ?? "D:/OpenVikingData/_work/ov-stub-conflict/requests.jsonl");
const port = Number(process.argv[3] ?? 18090);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, "");
const scope = "viking://user/admin/memories/topics/openviking/";
const uri = scope + "stub-context-state-topic.md";
const scenario = process.env.STUB_SCENARIO ?? "partial";
const contextText = scenario === "partial"
  ? ["# stub-context-state-topic", "", "## Facts", "- F001 [结论；已验证] OpenViking 的 max_concurrent 需要配置。"].join("\n")
  : scenario === "equivalent"
    ? ["# stub-context-state-topic", "", "## Facts", "- F001 [结论；已验证] OpenViking 的 max_concurrent 默认值是 2。"].join("\n")
    : ["# stub-context-state-topic", "", "## Facts", "- F001 [结论；已验证] OpenViking 的 max_concurrent：2。"].join("\n");
const factText = scenario === "partial"
  ? ["# stub-context-state-topic", "", "## Facts", "- F002 [结论；已验证] OpenViking 的 max_concurrent：2（默认值）。"].join("\n")
  : scenario === "equivalent"
    ? ["# stub-context-state-topic", "", "## Facts", "- F002 [结论；已验证] OpenViking 的 max_concurrent：2（默认值）。"].join("\n")
    : ["# stub-context-state-topic", "", "## Facts", "- F002 [结论；已验证] 如果启用 VLM，OpenViking 的 max_concurrent：2（默认值）。"].join("\n");
function body(req) { return new Promise((r) => { let d = ""; req.on("data", (c) => { d += c; }); req.on("end", () => r(d)); }); }
const server = createServer(async (req, res) => {
  const raw = await body(req);
  let parsed = null; try { parsed = raw ? JSON.parse(raw) : null; } catch {}
  appendFileSync(out, JSON.stringify({ ts: new Date().toISOString(), method: req.method, path: req.url, body: parsed, bytes: raw.length }) + "\n");
  const send = (obj) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  const path = String(req.url ?? "");
  if (path.startsWith("/api/v1/system/status")) return send({ status: "ok", result: { version: "stub", user: "admin", space: "admin" } });
  if (path.startsWith("/api/v1/skills")) return send({ status: "ok", result: [] });
  if (path.startsWith("/api/v1/fs/ls")) return send({ status: "ok", result: { items: [] } });
  if (path.startsWith("/api/v1/search/search")) return send({ status: "ok", result: { memories: [{ uri, level: "abstract", score: 0.91, abstract: contextText, content: contextText }] } });
  if (path.startsWith("/api/v1/search/find")) {
    const text = port === 18091 ? factText : contextText;
    return send({ status: "ok", result: { memories: [{ uri, level: "abstract", score: 0.91, abstract: text, content: text }] } });
  }
  if (path.startsWith("/api/v1/content/read")) return send({ status: "ok", result: port === 18091 ? factText : contextText, docRevision: "stub-conflict-rev-1" });
  if (path.startsWith("/api/v1/sessions")) {
    if (req.method === "POST") return send({ status: "ok", result: { session_id: "stub-session", id: "stub-session", messages: [] } });
    return send({ status: "ok", result: { session_id: "stub-session", messages: [] } });
  }
  return send({ status: "ok", result: {} });
});
server.listen(port, "127.0.0.1", () => console.log("ov-stub-context-state listening", port, out));
