import http from "node:http";
import fs from "node:fs";
import crypto from "node:crypto";

const port = Number(process.env.MOCK_PORT);
const capture = process.env.MOCK_CAPTURE;
const workspace = process.env.P13_WORKSPACE;
const sha = (value) => crypto.createHash("sha256").update(value).digest("hex");
fs.mkdirSync(capture, { recursive: true });

function chunk(delta, finish = null) {
  return "data: " + JSON.stringify({
    id: "chatcmpl-p13", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000),
    model: "mock-agent", choices: [{ index: 0, delta, finish_reason: finish }]
  }) + "\n\n";
}

const longFile = workspace + "/docs/long.md";
const wideFile = workspace + "/docs/wide.md";
const targetFile = workspace + "/docs/target.md";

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
    fs.writeFileSync(capture + "/" + at + "-" + sha(raw).slice(0, 12) + ".json", JSON.stringify({
      at, index: seq, requestSha256: sha(raw), tools,
      toolMessages: toolMessages.map((message) => String(message.content || "").slice(0, 1200)),
      body
    }, null, 2));
    let action = { kind: "text", text: "done" };
    const n = toolMessages.length;
    if (n === 0) action = { kind: "tool", name: "read", args: { file_path: longFile, limit: 500 } };
    else if (n === 1) action = { kind: "tool", name: "read", args: { file_path: wideFile, limit: 10 } };
    else if (n === 2) action = { kind: "tool", name: "memory_grep", args: { pattern: "ES 时刻", path: workspace + "/docs/target.md" } };
    else if (n === 3) action = { kind: "tool", name: "read", args: { file_path: targetFile, offset: 1, limit: 40 } };
    else if (n === 4) action = { kind: "tool", name: "read", args: { file_path: targetFile, offset: 41, limit: 40 } };
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    if (action.kind === "tool") {
      res.write(chunk({ role: "assistant", content: null, tool_calls: [{ index: 0, id: "call_p13_" + seq, type: "function", function: { name: action.name, arguments: JSON.stringify(action.args) } }] }));
      res.write(chunk({}, "tool_calls"));
    } else {
      res.write(chunk({ role: "assistant", content: action.text }));
      res.write(chunk({}, "stop"));
    }
    res.write("data: " + JSON.stringify({ id: "chatcmpl-p13", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: "mock-agent", choices: [], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } }) + "\n\n");
    res.write("data: [DONE]\n\n");
    res.end();
  });
});
server.listen(port, "127.0.0.1", () => console.log("P13_MOCK_READY", port));
