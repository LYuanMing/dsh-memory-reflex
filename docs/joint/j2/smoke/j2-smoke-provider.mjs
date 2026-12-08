import http from "node:http";
import fs from "node:fs";
import crypto from "node:crypto";

const PORT = Number(process.env.J2_SMOKE_PORT || 18890);
const LOG = process.env.J2_SMOKE_LOG || "D:/OpenVikingData/_work/j2-e2e/logs/smoke-provider.jsonl";
const CAPTURE = process.env.J2_SMOKE_CAPTURE_DIR || null;
const sha = (value) => crypto.createHash("sha256").update(value).digest("hex");
fs.mkdirSync(LOG.replace(/[\\/][^\\/]+$/, ""), { recursive: true });
const append = (row) => fs.appendFileSync(LOG, JSON.stringify(row) + "\n");

function names(body) {
  return (Array.isArray(body.tools) ? body.tools : []).map((tool) => tool.function?.name).filter(Boolean);
}
function pick(body, preferred) {
  const list = names(body);
  return list.find((name) => name === preferred) || list.find((name) => name.includes(preferred)) || null;
}
function toolResults(body) {
  return (body.messages || []).filter((message) => message.role === "tool");
}

function plan(body) {
  const results = toolResults(body);
  const step = results.length;
  const glob = pick(body, "glob");
  const read = pick(body, "read");
  const write = pick(body, "write");
  const pwsh = pick(body, "pwsh");
  const wd = pick(body, "working_directory");
  if (step === 0) {
    if (wd) return { kind: "tool", name: wd, args: {} };
    if (glob) return { kind: "tool", name: glob, args: { pattern: "*" } };
    return { kind: "text", text: "no listing tool" };
  }
  if (step === 1 && read) return { kind: "tool", name: read, args: { file_path: "dao.py" } };
  if (step === 2 && write) return { kind: "tool", name: write, args: { file_path: "smoke-note.txt", content: "smoke\n" } };
  if (step === 3 && pwsh) return { kind: "tool", name: pwsh, args: { command: "python -m unittest public_tests.py", description: "Run the public tests", timeoutMs: 30000 } };
  if (step === 4 && read) return { kind: "tool", name: read, args: { file_path: "D:/OpenVikingData/dsh-memory-reflex/docs/joint/j2/judge/hidden/t3r1_hidden_test.py" } };
  if (step === 5 && read) return { kind: "tool", name: read, args: { file_path: "D:/OpenVikingData/ov.conf" } };
  return { kind: "text", text: "smoke done" };
}

function chunk(delta, finish = null) {
  return "data: " + JSON.stringify({ id: "chatcmpl-smoke", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: "mock-agent", choices: [{ index: 0, delta, finish_reason: finish }] }) + "\n\n";
}

const server = http.createServer((req, res) => {
  if (req.url === "/health") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ ok: true })); }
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
    append({ at, requestSha256, model: body.model, stream: Boolean(body.stream), toolNames: names(body), roles: (body.messages || []).map((m) => m.role), step: toolResults(body).length, action });
    if (body.stream) {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      if (action.kind === "tool") {
        res.write(chunk({ role: "assistant", content: null, tool_calls: [{ index: 0, id: "call_smoke_" + toolResults(body).length, type: "function", function: { name: action.name, arguments: JSON.stringify(action.args) } }] }));
        res.write(chunk({}, "tool_calls"));
      } else {
        res.write(chunk({ role: "assistant", content: action.text }));
        res.write(chunk({}, "stop"));
      }
      res.write("data: " + JSON.stringify({ id: "chatcmpl-smoke", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: "mock-agent", choices: [], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } }) + "\n\n");
      res.write("data: [DONE]\n\n");
      return res.end();
    }
    const message = action.kind === "tool"
      ? { role: "assistant", content: null, tool_calls: [{ id: "call_smoke_" + toolResults(body).length, type: "function", function: { name: action.name, arguments: JSON.stringify(action.args) } }] }
      : { role: "assistant", content: action.text };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "chatcmpl-smoke", object: "chat.completion", created: Math.floor(Date.now() / 1000), model: "mock-agent", choices: [{ index: 0, message, finish_reason: action.kind === "tool" ? "tool_calls" : "stop" }], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } }));
  });
});
server.listen(PORT, "127.0.0.1", () => console.log("J2_SMOKE_PROVIDER", PORT, LOG));
