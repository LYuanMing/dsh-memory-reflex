import http from "node:http";
import fs from "node:fs";
import crypto from "node:crypto";
const PORT = Number(process.env.TOGGLE_MOCK_PORT || 18890);
const LOG = process.env.TOGGLE_MOCK_LOG || "D:/OpenVikingData/_work/reflex-toggle-home/mock.jsonl";
const CAPTURE = process.env.TOGGLE_MOCK_CAPTURE_DIR || "D:/OpenVikingData/_work/reflex-toggle-home/capture";
const SCENARIO = process.env.TOGGLE_MOCK_SCENARIO || "fail_once";
const BLOCK_AT = Number(process.env.TOGGLE_MOCK_BLOCK_AT || 0);
const SIGNAL = process.env.TOGGLE_MOCK_SIGNAL_DIR || "";
const sha = (v) => crypto.createHash("sha256").update(v).digest("hex");
fs.mkdirSync(CAPTURE, { recursive: true });
const append = (row) => fs.appendFileSync(LOG, JSON.stringify(row) + "\n");
function toolName(body, preferred) {
  const names = (Array.isArray(body.tools) ? body.tools : []).map((t) => t.function?.name).filter(Boolean);
  return names.find((n) => n === preferred) || names.find((n) => n.includes(preferred)) || names[0] || null;
}
function plan(body, requestIndex) {
  const toolMessages = (body.messages || []).filter((m) => m.role === "tool");
  const userText = (body.messages || []).filter((m) => m.role === "user").map((m) => String(m.content || "")).join("\n");
  const pwsh = toolName(body, "pwsh");
  const read = toolName(body, "read");
  if (SCENARIO === "notes_success" && toolMessages.length === 0 && read) {
    return { kind: "tool", name: read, args: { file_path: "NOTES.txt" } };
  }
  if ((SCENARIO === "fail_once" || SCENARIO === "fail_twice") && toolMessages.length === 0 && pwsh) {
    return { kind: "tool", name: pwsh, args: { description: "Simulate the recorded COM15 failure", command: "throw 'COM15 burn failed: access denied (E7)'" } };
  }
  if (SCENARIO === "fail_twice" && toolMessages.length === 1 && pwsh) {
    return { kind: "tool", name: pwsh, args: { description: "Repeat the recorded COM15 failure", command: "throw 'COM15 burn failed: access denied (E7)'" } };
  }
  return { kind: "text", text: "done" };
}
function chunk(delta, finish = null) {
  return "data: " + JSON.stringify({ id: "chatcmpl-toggle", object: "chat.completion.chunk", created: Math.floor(Date.now()/1000), model: "mock-agent", choices: [{ index: 0, delta, finish_reason: finish }] }) + "\n\n";
}
async function waitForRelease(index) {
  if (!SIGNAL || index !== BLOCK_AT) return;
  const ready = SIGNAL + "/ready-" + index;
  const go = SIGNAL + "/go-" + index;
  fs.mkdirSync(SIGNAL, { recursive: true });
  fs.writeFileSync(ready, String(Date.now()));
  while (!fs.existsSync(go)) await new Promise((r) => setTimeout(r, 100));
}
let requestSeq = 0;
const server = http.createServer((req, res) => {
  const parts = [];
  req.on("data", (d) => parts.push(d));
  req.on("end", async () => {
    requestSeq += 1;
    const index = requestSeq;
    const raw = Buffer.concat(parts).toString("utf8");
    let body; try { body = JSON.parse(raw || "{}"); } catch { res.writeHead(400); return res.end("{}"); }
    const action = plan(body, index);
    const at = new Date().toISOString();
    const requestSha256 = sha(raw);
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !/authorization|api-key|cookie/i.test(k)));
    const file = at.replace(/[:.]/g, "-") + "-" + requestSha256.slice(0, 12) + ".json";
    fs.mkdirSync(CAPTURE, { recursive: true });
    fs.writeFileSync(CAPTURE + "/" + file, JSON.stringify({ at, index, requestSha256, headers, body }, null, 2));
    append({ at, index, file, requestSha256, model: body.model, stream: Boolean(body.stream), messageRoles: (body.messages || []).map((m) => m.role), action });
    await waitForRelease(index);
    if (!body.stream) {
      const message = action.kind === "tool" ? { role: "assistant", content: null, tool_calls: [{ id: "call_toggle_" + index, type: "function", function: { name: action.name, arguments: JSON.stringify(action.args) } }] } : { role: "assistant", content: action.text };
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ id: "chatcmpl-toggle", object: "chat.completion", created: Math.floor(Date.now()/1000), model: "mock-agent", choices: [{ index: 0, message, finish_reason: action.kind === "tool" ? "tool_calls" : "stop" }], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } }));
    }
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    if (action.kind === "tool") {
      res.write(chunk({ role: "assistant", content: null, tool_calls: [{ index: 0, id: "call_toggle_" + index, type: "function", function: { name: action.name, arguments: JSON.stringify(action.args) } }] }));
      res.write(chunk({}, "tool_calls"));
    } else {
      res.write(chunk({ role: "assistant", content: action.text }));
      res.write(chunk({}, "stop"));
    }
    res.write("data: " + JSON.stringify({ id: "chatcmpl-toggle", object: "chat.completion.chunk", created: Math.floor(Date.now()/1000), model: "mock-agent", choices: [], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } }) + "\n\n");
    res.write("data: [DONE]\n\n");
    res.end();
  });
});
server.listen(PORT, "127.0.0.1", () => console.log("TOGGLE_MOCK_PROVIDER", PORT, SCENARIO, CAPTURE));
