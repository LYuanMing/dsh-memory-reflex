import http from "node:http";
import fs from "node:fs";
import crypto from "node:crypto";

const port = Number(process.env.MOCK_PORT);
const capture = process.env.MOCK_CAPTURE;
const scenario = process.env.MOCK_SCENARIO;
const sha = (value) => crypto.createHash("sha256").update(value).digest("hex");
fs.mkdirSync(capture, { recursive: true });

function chunk(delta, finish = null) {
  return "data: " + JSON.stringify({
    id: "chatcmpl-need", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000),
    model: "mock-agent", choices: [{ index: 0, delta, finish_reason: finish }]
  }) + "\n\n";
}

let seq = 0;
const server = http.createServer((req, res) => {
  const parts = [];
  req.on("data", (data) => parts.push(data));
  req.on("end", () => {
    seq += 1;
    const raw = Buffer.concat(parts).toString("utf8");
    let body; try { body = JSON.parse(raw || "{}"); } catch { res.writeHead(400); return res.end("{}"); }
    const tools = (body.tools || []).map((tool) => tool.function?.name).filter(Boolean);
    const toolMessages = (body.messages || []).filter((message) => message.role === "tool");
    const at = new Date().toISOString().replace(/[:.]/g, "-");
    const file = at + "-" + sha(raw).slice(0, 12) + ".json";
    fs.writeFileSync(capture + "/" + file, JSON.stringify({
      at, index: seq, requestSha256: sha(raw), tools,
      toolMessages: toolMessages.map((message) => String(message.content || "").slice(0, 600)),
      body
    }, null, 2));
    let action = { kind: "text", text: "done" };
    if (scenario === "error" && toolMessages.length === 0 && tools.includes("pwsh")) {
      action = { kind: "tool", name: "pwsh", args: { description: "run a script that fails", command: "node -e \"const x = undefined; x.map(v => v)\"" } };
    }
    if (scenario === "capability" && toolMessages.length === 0 && tools.includes("memory_recall")) {
      action = { kind: "tool", name: "memory_recall", args: { query: "HI2821 TSCH 精准定时 历史决定 限制", limit: 4 } };
    }
    if ((scenario === "recall" || scenario === "recall_permission") && toolMessages.length === 0 && tools.includes("memory_recall")) {
      action = { kind: "tool", name: "memory_recall", args: { query: "Hi2821 射频引擎 应用指定 ES 时刻 发射 边界", limit: 4 } };
    }
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    if (action.kind === "tool") {
      res.write(chunk({ role: "assistant", content: null, tool_calls: [{ index: 0, id: "call_need_" + seq, type: "function", function: { name: action.name, arguments: JSON.stringify(action.args) } }] }));
      res.write(chunk({}, "tool_calls"));
    } else {
      res.write(chunk({ role: "assistant", content: action.text }));
      res.write(chunk({}, "stop"));
    }
    res.write("data: " + JSON.stringify({ id: "chatcmpl-need", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: "mock-agent", choices: [], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } }) + "\n\n");
    res.write("data: [DONE]\n\n");
    res.end();
  });
});
server.listen(port, "127.0.0.1", () => console.log("MOCK_READY", port, scenario));
