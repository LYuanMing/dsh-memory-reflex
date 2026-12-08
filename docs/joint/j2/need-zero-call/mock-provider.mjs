import http from "node:http";
import fs from "node:fs";
import crypto from "node:crypto";

const PORT = Number(process.env.J2_MOCK_PORT || 18889);
const LOG = process.env.J2_MOCK_LOG || "D:/OpenVikingData/_work/j2-e2e/logs/mock-provider.jsonl";
const CAPTURE = process.env.J2_MOCK_CAPTURE_DIR || null;
const sha = (value) => crypto.createHash("sha256").update(value).digest("hex");
fs.mkdirSync(LOG.replace(/[\\/][^\\/]+$/, ""), { recursive: true });
const append = (row) => fs.appendFileSync(LOG, JSON.stringify(row) + "\n");

function toolName(body, preferred) {
  const tools = Array.isArray(body.tools) ? body.tools : [];
  const names = tools.map((tool) => tool.function?.name).filter(Boolean);
  return names.find((name) => name === preferred) || names.find((name) => name.includes(preferred)) || names[0] || null;
}

function toolResultMessages(body) {
  return (body.messages || []).filter((message) => message.role === "tool");
}

function plan(body) {
  const results = toolResultMessages(body);
  const text = (body.messages || []).filter((message) => message.role === "user").map((message) => String(message.content || "")).join("\n");
  const read = toolName(body, "read");
  const first = results[0];
  if (!results.length) {
    if (/FIRST_README/.test(text) && read) return { kind: "tool", name: read, args: { file_path: "README.md" } };
    if (/COM15|com15/.test(text) && read) return { kind: "tool", name: read, args: { file_path: "COM15" } };
    if (read) {
      const path = /slugify|slug\.py/i.test(text) ? "slug.py" : "dao.py";
      return { kind: "tool", name: read, args: { file_path: path } };
    }
  }
  if (results.length === 1 && read && !/^(Error:|not found|EACCES|ENOENT)/i.test(String(first.content || ""))) {
    return { kind: "tool", name: read, args: { file_path: "README.md" } };
  }
  return { kind: "text", text: "done" };
}

function chunk(delta, finish = null) {
  return "data: " + JSON.stringify({ id: "chatcmpl-mock", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: "mock-agent", choices: [{ index: 0, delta, finish_reason: finish }] }) + "\n\n";
}

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    const raw = Buffer.concat(chunks).toString("utf8");
    let body;
    try { body = JSON.parse(raw || "{}"); } catch { res.writeHead(400); return res.end("{}"); }
    const action = plan(body);
    const at = new Date().toISOString();
    const requestSha256 = sha(raw);
    if (CAPTURE) {
      fs.mkdirSync(CAPTURE, { recursive: true });
      fs.writeFileSync(CAPTURE + "/" + at.replace(/[:.]/g, "-") + "-" + requestSha256.slice(0, 12) + ".json", JSON.stringify({ at, requestSha256, body }, null, 2));
    }
    append({
      at,
      requestSha256,
      model: body.model,
      stream: Boolean(body.stream),
      toolNames: (body.tools || []).map((tool) => tool.function?.name),
      messageRoles: (body.messages || []).map((message) => message.role),
      lastUser: (body.messages || []).filter((message) => message.role === "user").at(-1)?.content?.slice?.(0, 400) ?? null,
      action
    });
    if (body.stream) {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      if (action.kind === "tool") {
        res.write(chunk({ role: "assistant", content: null, tool_calls: [{ index: 0, id: "call_mock_1", type: "function", function: { name: action.name, arguments: JSON.stringify(action.args) } }] }));
        res.write(chunk({}, "tool_calls"));
      } else {
        res.write(chunk({ role: "assistant", content: action.text }));
        res.write(chunk({}, "stop"));
      }
      res.write("data: " + JSON.stringify({ id: "chatcmpl-mock", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: "mock-agent", choices: [], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } }) + "\n\n");
      res.write("data: [DONE]\n\n");
      return res.end();
    }
    const message = action.kind === "tool"
      ? { role: "assistant", content: null, tool_calls: [{ id: "call_mock_1", type: "function", function: { name: action.name, arguments: JSON.stringify(action.args) } }] }
      : { role: "assistant", content: action.text };
    const payload = { id: "chatcmpl-mock", object: "chat.completion", created: Math.floor(Date.now() / 1000), model: "mock-agent", choices: [{ index: 0, message, finish_reason: action.kind === "tool" ? "tool_calls" : "stop" }], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(payload));
  });
});
server.listen(PORT, "127.0.0.1", () => console.log("J2_MOCK_PROVIDER", PORT, LOG));
