import { createServer } from "node:http";
import { writeFileSync, appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

// Stub OpenViking endpoint for the official-plugin <-> Reflex coexistence probe.
// It records every request so we can prove (a) both plugins talk to the same
// server, (b) the official capture does or does not include Reflex's block.
const out = resolve(process.argv[2] ?? "D:/OpenVikingData/_work/ov-stub/requests.jsonl");
const port = Number(process.argv[3] ?? 18087);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, "");

const scope = "viking://user/admin/memories/topics/openviking/";
const topicUri = scope + "stub-topic.md";
const abstract = process.env.OV_STUB_ABSTRACT_FILE
  ? readFileSync(process.env.OV_STUB_ABSTRACT_FILE, "utf8")
  : [
  "# stub-topic",
  "",
  "## Facts",
  "- F001 [观察；静态代码核对] Reflex 的注入块只能由 pre-step 决策书落盘，官方插件必须跳过 plugin:dsh-memory-reflex 合成消息。",
  "- F002 [结论；已验证] 同一条 user/message 不能被两个记忆插件重复摄取。",
  "- F003 [结论；已验证] 官方插件在 source.kind 为 plugin:dsh-memory-reflex 时跳过该消息，不写入摄取队列。",
  "- F004 [观察；静态代码核对] 该跳过规则同时适用于 autoCapture 与 profile 注入，条件是 source.kind 不是 user 或 tool。",
  "- F005 [结论；已验证] 合成消息指的是 source.kind 为 plugin 前缀的 user-role 消息，官方插件必须跳过，不写入摄取队列。",
  "- F006 [结论；已验证] COM15 打开失败的常见原因是串口被另一个进程占用，先释放占用再重试。",
  "- F007 [观察；静态代码核对] 该串口占用判断只适用于 Windows 上的 COM 端口，不适用于网络端口。"
].join("\n");

function body(req) {
  return new Promise((resolveBody) => {
    let data = "";
    req.on("data", (c) => { data += c; });
    req.on("end", () => resolveBody(data));
  });
}

const server = createServer(async (req, res) => {
  const raw = await body(req);
  const auth = String(req.headers.authorization ?? "");
  let parsed = null;
  try { parsed = raw ? JSON.parse(raw) : null; } catch { parsed = null; }
  appendFileSync(out, JSON.stringify({
    ts: new Date().toISOString(),
    method: req.method,
    path: req.url,
    authKind: auth.startsWith("Bearer stub") ? "stub" : auth ? "other" : "none",
    body: parsed,
    bytes: raw.length
  }) + "\n");
  const send = (obj) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  const path = String(req.url ?? "");
  if (path.startsWith("/api/v1/system/status")) return send({ status: "ok", result: { version: "stub", user: "admin", space: "admin" } });
  if (path.startsWith("/api/v1/skills")) return send({ status: "ok", result: [] });
  if (path.startsWith("/api/v1/fs/ls")) return send({ status: "ok", result: { items: [] } });
  if (path.startsWith("/api/v1/search/search") || path.startsWith("/api/v1/search/find")) {
    return send({ status: "ok", result: { memories: [{ uri: topicUri, level: "abstract", score: 0.91, abstract, content: abstract }] } });
  }
  if (path.startsWith("/api/v1/content/read")) return send({ status: "ok", result: abstract, docRevision: "stub-rev-1" });
  if (path.startsWith("/api/v1/sessions")) {
    if (req.method === "POST") return send({ status: "ok", result: { session_id: "stub-session", id: "stub-session", messages: [] } });
    return send({ status: "ok", result: { session_id: "stub-session", messages: [] } });
  }
  return send({ status: "ok", result: {} });
});

server.listen(port, "127.0.0.1", () => console.log("ov-stub listening", port, out));
