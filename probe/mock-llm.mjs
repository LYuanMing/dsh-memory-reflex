import http from "node:http";
import { appendFileSync } from "node:fs";

const PORT = Number(process.env.MOCK_PORT || 18081);
const LOG = process.env.MOCK_LOG || "D:/OpenVikingData/_work/probe/mock-requests.jsonl";
const MODEL = "mock-agent";
let n = 0;

const toolCall = {
  id: "call_probe_1",
  type: "function",
  function: { name: "pwsh", arguments: JSON.stringify({ command: "echo probe-ok", description: "Run probe echo" }) },
};

function bodyFor(messages, stream) {
  const hasTool = (messages || []).some(m => m.role === "tool" || m.role === "tool_result");
  if (hasTool) return { content: "done", toolCalls: null };
  return { content: null, toolCalls: [toolCall] };
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (req.method === "GET" && url.pathname.endsWith("/models")) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ object: "list", data: [{ id: MODEL, object: "model", owned_by: "mock" }] }));
    return;
  }
  if (req.method !== "POST" || !url.pathname.endsWith("/chat/completions")) {
    res.writeHead(404); res.end(); return;
  }
  let raw = "";
  req.on("data", c => raw += c);
  req.on("end", () => {
    let body = {};
    try { body = JSON.parse(raw); } catch {}
    const messages = body.messages || [];
    const stream = body.stream === true;
    const { content, toolCalls } = bodyFor(messages, stream);
    try {
      appendFileSync(LOG, JSON.stringify({
        i: ++n, stream, model: body.model,
        roles: messages.map(m => m.role + (m.tool_calls ? "+tc" : "")),
        toolsOffered: (body.tools || []).length,
        chosen: toolCalls ? "tool" : "text",
      }) + "\n");
    } catch {}
    const id = "chatcmpl-mock-" + n;
    const created = Math.floor(Date.now() / 1000);
    if (!stream) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        id, object: "chat.completion", created, model: MODEL,
        choices: [{
          index: 0,
          message: { role: "assistant", content, tool_calls: toolCalls || undefined },
          finish_reason: toolCalls ? "tool_calls" : "stop",
        }],
        usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 },
      }));
      return;
    }
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    const send = (obj) => res.write("data: " + JSON.stringify(obj) + "\n\n");
    const base = { id, object: "chat.completion.chunk", created, model: MODEL };
    send({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }] });
    if (toolCalls) {
      send({ ...base, choices: [{ index: 0, delta: { tool_calls: toolCalls.map((tc, i) => ({ index: i, ...tc })) }, finish_reason: null }] });
      send({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
    } else {
      send({ ...base, choices: [{ index: 0, delta: { content }, finish_reason: null }] });
      send({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
    }
    res.write("data: [DONE]\n\n");
    res.end();
  });
});

server.listen(PORT, "127.0.0.1", () => console.log("mock-llm listening " + PORT));
