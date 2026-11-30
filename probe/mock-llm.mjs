import http from "node:http";
import { appendFileSync } from "node:fs";

const PORT = Number(process.env.MOCK_PORT || 18081);
const LOG = process.env.MOCK_LOG || "D:/OpenVikingData/_work/probe/mock-requests.jsonl";
const MODEL = "mock-agent";
let n = 0;

const TOOL_COMMAND = process.env.MOCK_TOOL_COMMAND || "echo probe-ok";
const TOOL_COMMAND_2 = process.env.MOCK_TOOL_COMMAND_2 || TOOL_COMMAND;
const TOOL_COMMAND_3 = process.env.MOCK_TOOL_COMMAND_3 || TOOL_COMMAND_2;
const TOOL_DESCRIPTION = process.env.MOCK_TOOL_DESCRIPTION || "Run probe echo";
const makeToolCall = (command, id) => ({
  id,
  type: "function",
  function: { name: "pwsh", arguments: JSON.stringify({ command, description: TOOL_DESCRIPTION }) },
});
const toolCall = makeToolCall(TOOL_COMMAND, "call_probe_1");
const toolCall2 = makeToolCall(TOOL_COMMAND_2, "call_probe_2");
const toolCall3 = makeToolCall(TOOL_COMMAND_3, "call_probe_3");
const compactionToolCall = makeToolCall(process.env.MOCK_COMPACTION_TOOL_COMMAND || "echo checkpoint-ok", "call_probe_after_compaction");

function lastText(messages) {
  const last = messages[messages.length - 1];
  if (!last) return "";
  if (typeof last.content === "string") return last.content;
  if (Array.isArray(last.content)) return last.content.map((c) => c?.text ?? "").join("\n");
  return "";
}

function bodyFor(messages, stream) {
  if (lastText(messages).includes("compaction engine")) {
    const extra = process.env.MOCK_COMPACTION_CONTEXT || "";
    return { content: "## Primary Request and Intent\n- probe request\n\n## Key Technical Concepts\n- probe\n\n## Files and Code\n- (none)\n\n## Errors and Fixes\n- (none)\n\n## Pending Jobs\n- (none)\n\n## Current Work\n- probe\n\n## Next Step\n- continue\n\n## Critical Context\n- probe checkpoint" + (extra ? "\n- " + extra : ""), toolCalls: null };
  }
  const lastRole = messages[messages.length - 1]?.role;
  if (process.env.MOCK_TOOL_ONCE_PER_TURN === "1" && lastRole !== "tool" && lastRole !== "tool_result") {
    return { content: null, toolCalls: [compactionToolCall] };
  }
  const hasCheckpoint = (messages || []).some(m => typeof m.content === "string" && m.content.includes("automatically generated checkpoint"));
  const toolCount = (messages || []).filter(m => m.role === "tool" || m.role === "tool_result").length;
  if (hasCheckpoint) {
    if (toolCount === 0) return { content: null, toolCalls: [compactionToolCall] };
    return { content: "done", toolCalls: null };
  }
  const maxTools = Number(process.env.MOCK_MAX_TOOLS || 2);
  if (toolCount >= maxTools) return { content: "done", toolCalls: null };
  if (toolCount === 1) return { content: null, toolCalls: [toolCall2] };
  if (toolCount === 2) return { content: null, toolCalls: [toolCall3] };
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
    const hasTool = messages.some(m => m.role === "tool" || m.role === "tool_result");
    const promptTokens = hasTool ? 112000 : 100;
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
        usage: { prompt_tokens: promptTokens, completion_tokens: 10, total_tokens: promptTokens + 10 },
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
    send({ ...base, choices: [], usage: { prompt_tokens: promptTokens, completion_tokens: 10, total_tokens: promptTokens + 10 } });
    res.write("data: [DONE]\n\n");
    res.end();
  });
});

server.listen(PORT, "127.0.0.1", () => console.log("mock-llm listening " + PORT));
