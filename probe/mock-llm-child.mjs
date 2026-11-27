import http from "node:http";
import { appendFileSync } from "node:fs";

const PORT = Number(process.env.MOCK_PORT || 18082);
const LOG = "D:/OpenVikingData/_work/probe/child-mock.jsonl";
const MODEL = "mock-agent";
let n = 0;

const textOf = (m) => typeof m?.content === "string" ? m.content : (Array.isArray(m?.content) ? m.content.map((c) => c?.text ?? "").join("\n") : "");

function bodyFor(body) {
  const messages = body.messages || [];
  const all = messages.map(textOf).join("\n");
  const tools = body.tools || [];
  const names = tools.map((t) => t?.function?.name ?? t?.name).filter(Boolean);
  const subName = names.find((x) => /subagent/i.test(x));
  if (/CHILD-TASK/.test(all)) return { content: "child-done", toolCalls: null, names, subName };
  const toolMessages = messages.filter((m) => m.role === "tool" || m.role === "tool_result");
  if (toolMessages.length > 0) return { content: "parent-done", toolCalls: null, names, subName };
  if (/SUBAGENT-TASK/.test(all) && subName) {
    return {
      content: null,
      toolCalls: [{
        id: "call_child_1", type: "function",
        function: { name: subName, arguments: JSON.stringify({ description: "child isolation probe", prompt: "CHILD-TASK: reply with child-done" }) }
      }],
      names, subName
    };
  }
  return { content: "fallback-done", toolCalls: null, names, subName };
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (req.method === "GET" && url.pathname.endsWith("/models")) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ object: "list", data: [{ id: MODEL, object: "model", owned_by: "mock" }] }));
    return;
  }
  if (req.method !== "POST" || !url.pathname.endsWith("/chat/completions")) { res.writeHead(404); res.end(); return; }
  let raw = "";
  req.on("data", (c) => raw += c);
  req.on("end", () => {
    let body = {};
    try { body = JSON.parse(raw); } catch {}
    const out = bodyFor(body);
    const stream = body.stream === true;
    try {
      appendFileSync(LOG, JSON.stringify({ i: ++n, stream, roles: (body.messages || []).map((m) => m.role + (m.tool_calls ? "+tc" : "")), tools: out.names, subName: out.subName, chosen: out.toolCalls ? "tool" : "text", content: out.content }) + "\n");
    } catch {}
    const id = "chatcmpl-child-" + n;
    const created = Math.floor(Date.now() / 1000);
    const usage = { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 };
    if (!stream) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id, object: "chat.completion", created, model: MODEL, choices: [{ index: 0, message: { role: "assistant", content: out.content, tool_calls: out.toolCalls || undefined }, finish_reason: out.toolCalls ? "tool_calls" : "stop" }], usage }));
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    const send = (obj) => res.write("data: " + JSON.stringify(obj) + "\n\n");
    const base = { id, object: "chat.completion.chunk", created, model: MODEL };
    send({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }] });
    if (out.toolCalls) {
      send({ ...base, choices: [{ index: 0, delta: { tool_calls: out.toolCalls.map((tc, k) => ({ index: k, ...tc })) }, finish_reason: null }] });
      send({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
    } else {
      send({ ...base, choices: [{ index: 0, delta: { content: out.content }, finish_reason: null }] });
      send({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
    }
    send({ ...base, choices: [], usage });
    res.write("data: [DONE]\n\n");
    res.end();
  });
});
server.listen(PORT, "127.0.0.1", () => console.log("child-mock listening " + PORT));
