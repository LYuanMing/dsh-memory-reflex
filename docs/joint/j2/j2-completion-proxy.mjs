import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { J2Budget } from "./j2-budget.mjs";

const PORT = Number(process.env.J2_PROXY_PORT || 1973);
const LEDGER = process.env.J2_TASK_LEDGER;
const RUN_ID = process.env.J2_RUN_ID;
const UPSTREAM = (process.env.J2_UPSTREAM || "https://opencode.ai/inference/go/v1").replace(/\/$/, "");
const CALL_LOG = process.env.J2_CALL_LOG || "D:/OpenVikingData/dsh-memory-reflex/docs/joint/j2/evidence/completion_calls.jsonl";
const CAPTURE_DIR = process.env.J2_CAPTURE_DIR || null;
const MAX_OUTPUT = 4096;
const MODEL = "deepseek-v4.1-flash";
const REQUEST_TIMEOUT_MS = Math.max(1000, Math.min(120000, Number(process.env.J2_REQUEST_TIMEOUT_MS || 110000)));
const RESERVATION_MARGIN = Math.max(1, Number(process.env.J2_RESERVATION_MARGIN || 1.15));

if (!LEDGER || !RUN_ID) {
  console.error("J2_TASK_LEDGER and J2_RUN_ID are required");
  process.exit(2);
}
const budget = J2Budget.load(LEDGER);
if (!budget.run(RUN_ID)) {
  console.error("run is not started in ledger: " + RUN_ID);
  process.exit(2);
}
if (budget.run(RUN_ID).status !== "running") {
  console.error("run is not running: " + RUN_ID);
  process.exit(2);
}

function apiKey() {
  if (process.env.OPENCODE_GO_2_API_KEY) return process.env.OPENCODE_GO_2_API_KEY;
  const file = "C:/Users/LYM/.dsh/.credentials.yaml";
  const text = fs.readFileSync(file, "utf8");
  const match = text.match(/^\s*OPENCODE_GO_2_API_KEY:\s*(.+)\s*$/m);
  if (!match) throw new Error("OPENCODE_GO_2_API_KEY is unavailable");
  return match[1].trim().replace(/^["']|["']$/g, "");
}
const KEY = apiKey();
const OPENCODE_SESSION = process.env.J2_OPENCODE_SESSION || crypto.randomUUID();
const sha = (value) => crypto.createHash("sha256").update(String(value)).digest("hex");
const append = (row) => {
  fs.mkdirSync(path.dirname(CALL_LOG), { recursive: true });
  fs.appendFileSync(CALL_LOG, JSON.stringify(row) + "\n");
};
let seq = 0;
const activeControllers = new Set();

function redactString(value) {
  return String(value)
    .replace(/sk-[A-Za-z0-9_-]{16,}/g, "[REDACTED_API_KEY]")
    .replace(/Bearer\s+[A-Za-z0-9._-]{8,}/gi, "Bearer [REDACTED]")
    .replace(/((?:api[_-]?key|token|secret|password|authorization)\s*["']?\s*[:=]\s*["']?)[^"',}\s]+/gi, "$1[REDACTED]");
}

function redact(value, key = "") {
  if (typeof value === "string") {
    if (/^(authorization|api[_-]?key|token|secret|password)$/i.test(key)) return "[REDACTED]";
    return redactString(value);
  }
  if (Array.isArray(value)) return value.map((item) => redact(item));
  if (value && typeof value === "object") {
    const out = {};
    for (const [childKey, child] of Object.entries(value)) out[childKey] = redact(child, childKey);
    return out;
  }
  return value;
}

function capture(callId, suffix, content) {
  if (!CAPTURE_DIR) return;
  try {
    fs.mkdirSync(CAPTURE_DIR, { recursive: true });
    fs.writeFileSync(path.join(CAPTURE_DIR, callId + "." + suffix), content);
  } catch (error) {
    append({ at: new Date().toISOString(), runId: RUN_ID, callId, event: "capture_error", message: String(error?.message || error) });
  }
}

// Empirical token estimate. It is deliberately not described as a hard upper
// bound: the model tokenizer is not available in this process. A settlement
// above the reservation is recorded as a budget violation and stops later
// requests, so a low estimate cannot silently authorize more spend.
function estimateTokens(body) {
  const text = JSON.stringify(body);
  let ascii = 0;
  let nonAscii = 0;
  for (const ch of text) {
    if (ch.codePointAt(0) < 128) ascii++;
    else nonAscii++;
  }
  const prompt = Math.ceil((ascii / 4 + nonAscii * 0.9 + 512) * RESERVATION_MARGIN);
  const maxOut = Math.max(1, Math.min(MAX_OUTPUT, Number(body.max_tokens || MAX_OUTPUT)));
  return {
    prompt,
    maxOut,
    total: prompt + maxOut,
    method: "weighted_codepoints_empirical_not_hard_bound",
    margin: RESERVATION_MARGIN
  };
}

function parseUsage(raw) {
  if (!raw || typeof raw !== "object") return null;
  const int = (value) => (typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && value >= 0 ? value : null);
  const prompt = int(raw.prompt_tokens);
  const completion = int(raw.completion_tokens);
  const total = int(raw.total_tokens);
  if (total !== null) return { total, prompt, completion };
  if (prompt !== null && completion !== null) return { total: prompt + completion, prompt, completion };
  return null;
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { "content-type": "application/json", "content-length": Buffer.byteLength(body), "x-j2-budget": "blocked" });
  res.end(body);
}

class SseParser {
  constructor(onEvent) {
    this.onEvent = onEvent;
    this.buffer = "";
  }
  push(text) {
    this.buffer += text;
    for (;;) {
      const match = this.buffer.match(/\r?\n\r?\n/);
      if (!match) break;
      const raw = this.buffer.slice(0, match.index);
      this.buffer = this.buffer.slice(match.index + match[0].length);
      this.emit(raw);
    }
  }
  end() {
    if (this.buffer.trim()) this.emit(this.buffer);
    this.buffer = "";
  }
  emit(raw) {
    const data = [];
    for (const line of raw.split(/\r?\n/)) {
      if (!line || line.startsWith(":")) continue;
      if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    if (data.length) this.onEvent(data.join("\n"));
  }
}

function isMemoryTool(name) {
  return /openviking/i.test(String(name || "")) || /(^|__)(memory|recall|remember)(__|$)/i.test(String(name || ""));
}

function addToolCall(map, call) {
  if (!call || typeof call !== "object") return;
  const index = Number.isInteger(call.index) ? call.index : map.size;
  let item = map.get(index);
  if (!item) {
    item = { id: null, name: null };
    map.set(index, item);
  }
  if (call.id) item.id = call.id;
  const fn = call.function || call.function_call || {};
  if (fn.name) {
    const name = String(fn.name);
    if (!item.name) item.name = name;
    else if (!item.name.endsWith(name)) item.name += name;
  }
}

function collectToolCalls(parsed, map) {
  for (const choice of parsed?.choices ?? []) {
    for (const call of choice?.delta?.tool_calls ?? []) addToolCall(map, call);
    for (const call of choice?.message?.tool_calls ?? []) addToolCall(map, call);
    const legacy = choice?.delta?.function_call ?? choice?.message?.function_call;
    if (legacy) addToolCall(map, { function: legacy });
  }
}

function toolCallNames(map) {
  return [...map.values()].map((call) => ({ id: call.id, name: call.name }));
}

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", async () => {
    if (req.method === "GET" && (req.url === "/health" || req.url === "/v1/health")) {
      return sendJson(res, 200, { ok: true, runId: RUN_ID, budget: budget.totals() });
    }
    if (req.method !== "POST" || !req.url.includes("/chat/completions")) {
      return sendJson(res, 404, { error: { message: "not_found" } });
    }
    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    } catch {
      return sendJson(res, 400, { error: { message: "invalid_json" } });
    }

    const requested = {
      model: body.model ?? null,
      temperature: body.temperature ?? null,
      maxTokens: body.max_tokens ?? body.max_completion_tokens ?? null,
      reasoningEffort: body.reasoning_effort ?? body.reasoning?.effort ?? null,
      stream: Boolean(body.stream)
    };
    if (body.model !== MODEL) {
      append({ at: new Date().toISOString(), runId: RUN_ID, event: "refused_before_upstream", code: "model_mismatch", requested, expectedModel: MODEL });
      return sendJson(res, 400, { error: { type: "j2_config_error", code: "model_mismatch", message: "expected model " + MODEL } });
    }
    if (requested.reasoningEffort && requested.reasoningEffort !== "none") {
      append({ at: new Date().toISOString(), runId: RUN_ID, event: "refused_before_upstream", code: "reasoning_not_none", requested });
      return sendJson(res, 400, { error: { type: "j2_config_error", code: "reasoning_not_none", message: "reasoning effort must be none" } });
    }

    const existingViolation = budget.violation ?? budget.ledger.budgetViolation;
    if (existingViolation) {
      append({ at: new Date().toISOString(), runId: RUN_ID, event: "refused_before_upstream", code: "budget_violation", violation: existingViolation, requested });
      return sendJson(res, 429, { error: { type: "j2_budget_exceeded", code: "budget_violation", message: "a prior budget violation already stopped this run" } });
    }

    body.temperature = 0;
    delete body.max_completion_tokens;
    const remainingCompletion = budget.remainingCompletionTokens(RUN_ID);
    if (remainingCompletion < 1) {
      append({ at: new Date().toISOString(), runId: RUN_ID, event: "refused_before_upstream", code: "per_run_completion_token_cap", requested });
      return sendJson(res, 429, { error: { type: "j2_budget_exceeded", code: "per_run_completion_token_cap", message: "completion token budget is exhausted" } });
    }
    const requestedMax = Number(requested.maxTokens);
    const boundedMax = Number.isFinite(requestedMax) && requestedMax > 0 ? Math.min(MAX_OUTPUT, requestedMax) : MAX_OUTPUT;
    body.max_tokens = Math.max(1, Math.min(boundedMax, remainingCompletion));
    if (body.stream) body.stream_options = { ...(body.stream_options || {}), include_usage: true };
    const serialized = JSON.stringify(body);
    const requestSha = sha(serialized);
    const est = estimateTokens(body);
    const remaining = budget.remainingMs(RUN_ID);
    if (remaining < 2000) {
      append({ at: new Date().toISOString(), runId: RUN_ID, event: "refused_before_upstream", code: "wall_clock_exhausted", remainingMs: remaining, estimate: est, requestSha256: requestSha, requested });
      return sendJson(res, 429, { error: { type: "j2_budget_exceeded", code: "wall_clock_exhausted", message: "remaining wall clock is too small" } });
    }
    const callId = "call-" + RUN_ID + "-" + String(++seq).padStart(3, "0") + "-" + Date.now();
    try {
      budget.reserve({
        id: callId,
        runId: RUN_ID,
        kind: "completion",
        estimatedTokens: est.total,
        estimatedPromptTokens: est.prompt,
        estimatedCompletionTokens: est.maxOut,
        source: "dsh-headless",
        meta: { model: MODEL, maxOutput: est.maxOut, promptEstimate: est.prompt, promptCap: budget.policy.perRunMaxPromptTokens, completionCap: budget.policy.perRunMaxCompletionTokens, stream: Boolean(body.stream), messages: body.messages?.length ?? 0, tools: body.tools?.length ?? 0, requestSha256: requestSha }
      });
    } catch (error) {
      append({ at: new Date().toISOString(), runId: RUN_ID, callId, event: "refused_before_upstream", code: error?.code || "budget", message: String(error?.message || error), estimate: est, requestSha256: requestSha, requested });
      return sendJson(res, 429, { error: { type: "j2_budget_exceeded", code: error?.code || "budget", message: String(error?.message || error) } });
    }

    const started = Date.now();
    const timeoutMs = Math.max(1000, Math.min(REQUEST_TIMEOUT_MS, remaining - 250));
    const controller = new AbortController();
    activeControllers.add(controller);
    let clientDisconnected = false;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(new Error("upstream_timeout")); }, timeoutMs);
    res.on("close", () => {
      if (!res.writableEnded) {
        clientDisconnected = true;
        controller.abort(new Error("client_disconnected"));
      }
    });
    capture(callId, "request.json", JSON.stringify(redact(body), null, 2));
    append({
      at: new Date().toISOString(), runId: RUN_ID, callId, event: "request", requestSha256: requestSha,
      requested, effective: { model: body.model, temperature: body.temperature, maxTokens: body.max_tokens, reasoningEffort: requested.reasoningEffort ?? "absent", stream: Boolean(body.stream) },
      estimate: est, timeoutMs, remainingMs: remaining, messages: body.messages?.length ?? 0, tools: body.tools?.length ?? 0
    });

    let upstream;
    try {
      upstream = await fetch(UPSTREAM + req.url.replace(/^\/v1/, ""), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: body.stream ? "text/event-stream" : "application/json",
          authorization: "Bearer " + KEY,
          "x-opencode-session": OPENCODE_SESSION,
          "user-agent": "j2-budget-proxy/2"
        },
        body: serialized,
        signal: controller.signal
      });
    } catch (error) {
      clearTimeout(timer);
      activeControllers.delete(controller);
      const status = clientDisconnected ? "failed" : timedOut ? "failed" : "failed";
      try { budget.record(callId, { status, latencyMs: Date.now() - started, detail: { error: String(error?.message || error).slice(0, 200), timedOut, clientDisconnected } }); } catch { /* ignore */ }
      append({ at: new Date().toISOString(), runId: RUN_ID, callId, event: "upstream_error", code: timedOut ? "upstream_timeout" : clientDisconnected ? "client_disconnected" : "network", message: String(error?.message || error).slice(0, 300), estimate: est, requestSha256: requestSha });
      if (!res.headersSent && !res.destroyed) sendJson(res, timedOut ? 504 : 502, { error: { message: "upstream request failed", code: timedOut ? "j2_upstream_timeout" : "j2_upstream_network" } });
      return;
    }

    const contentType = upstream.headers.get("content-type") || "application/json";
    if (!upstream.ok) {
      const text = await upstream.text().catch(() => "");
      clearTimeout(timer);
      activeControllers.delete(controller);
      try { budget.record(callId, { status: "failed", latencyMs: Date.now() - started, detail: { upstreamStatus: upstream.status, responseSha256: sha(text) } }); } catch { /* ignore */ }
      append({ at: new Date().toISOString(), runId: RUN_ID, callId, event: "upstream_http_error", status: upstream.status, bodySha256: sha(text), bodyPrefix: text.slice(0, 160), estimate: est, requestSha256: requestSha });
      if (!res.headersSent && !res.destroyed) {
        res.writeHead(upstream.status, { "content-type": contentType });
        res.end(text);
      }
      return;
    }

    if (!body.stream) {
      let text = "";
      try {
        text = await upstream.text();
      } catch (error) {
        clearTimeout(timer);
        activeControllers.delete(controller);
        try { budget.record(callId, { status: "failed", latencyMs: Date.now() - started, detail: { error: String(error?.message || error).slice(0, 200), timedOut, clientDisconnected } }); } catch { /* ignore */ }
        append({ at: new Date().toISOString(), runId: RUN_ID, callId, event: "upstream_read_error", message: String(error?.message || error).slice(0, 200), estimate: est });
        if (!res.headersSent && !res.destroyed) sendJson(res, 502, { error: { message: "upstream read failed", code: "j2_upstream_read" } });
        return;
      }
      clearTimeout(timer);
      activeControllers.delete(controller);
      let usage = null;
      let parsed = null;
      try { parsed = JSON.parse(text); usage = parseUsage(parsed?.usage); } catch { /* invalid body */ }
      const exact = usage !== null;
      const total = exact ? usage.total : est.total;
      const toolCalls = new Map();
      if (parsed) collectToolCalls(parsed, toolCalls);
      const gate = budget.observeToolCalls({ runId: RUN_ID, toolCalls: toolCallNames(toolCalls), source: "completion_proxy_non_stream" });
      try {
        budget.record(callId, {
          status: parsed ? "ok" : "failed",
          tokens: exact ? { ...usage, unknown: false } : { total, prompt: est.prompt, completion: est.maxOut, unknown: true, estimated: true },
          latencyMs: Date.now() - started,
          detail: { exactUsage: exact, fallback: exact ? null : "reservation_total", timedOut, clientDisconnected, responseSha256: sha(text), toolCallCount: gate.toolCalls, memoryRetrievals: gate.memoryRetrievals, budgetBlocked: gate.ok ? null : gate.code }
        });
      } catch (error) {
        append({ at: new Date().toISOString(), runId: RUN_ID, callId, event: "settle_error", message: String(error?.message || error) });
      }
      append({ at: new Date().toISOString(), runId: RUN_ID, callId, event: "completed", status: gate.ok ? 200 : 429, stream: false, usage, total, exactUsage: exact, fallback: exact ? null : "reservation_total", estimate: est, settled: true, latencyMs: Date.now() - started, requestSha256: requestSha, responseSha256: sha(text), toolCallCount: gate.toolCalls, memoryRetrievals: gate.memoryRetrievals, budgetBlocked: gate.ok ? null : gate.code });
      if (!res.headersSent && !res.destroyed) {
        if (!gate.ok) {
          sendJson(res, 429, { error: { type: "j2_budget_exceeded", code: gate.code, message: "budget exceeded before tool execution" } });
        } else {
          res.writeHead(200, { "content-type": contentType });
          res.end(text);
        }
      }
      return;
    }

    let text = "";
    let usage = null;
    let sawDone = false;
    let parseErrors = 0;
    let streamError = null;
    let readerDone = false;
    const toolCalls = new Map();
    const parser = new SseParser((data) => {
      if (data === "[DONE]") { sawDone = true; return; }
      try {
        const parsed = JSON.parse(data);
        const next = parseUsage(parsed?.usage);
        if (next) usage = next;
        if (parsed?.error) streamError = String(parsed.error?.message || "upstream_stream_error").slice(0, 300);
        collectToolCalls(parsed, toolCalls);
      } catch (error) {
        parseErrors++;
        if (parseErrors <= 5) streamError = "sse_json_parse_error";
      }
    });
    const reader = upstream.body.getReader();
    const decoder = new TextDecoder("utf-8");
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) { readerDone = true; break; }
        const piece = decoder.decode(value, { stream: true });
        text += piece;
        parser.push(piece);
      }
      const tail = decoder.decode();
      if (tail) { text += tail; parser.push(tail); }
      parser.end();
    } catch (error) {
      streamError = String(error?.message || error).slice(0, 300);
      append({ at: new Date().toISOString(), runId: RUN_ID, callId, event: "stream_error", message: streamError, timedOut, clientDisconnected });
    } finally {
      clearTimeout(timer);
      activeControllers.delete(controller);
      const interrupted = timedOut || clientDisconnected || !readerDone;
      const exact = usage !== null;
      const total = exact ? usage.total : est.total;
      const gate = budget.observeToolCalls({ runId: RUN_ID, toolCalls: toolCallNames(toolCalls), source: "completion_proxy_stream" });
      const status = gate.ok ? (streamError || interrupted ? "failed" : "ok") : "ok";
      try {
        budget.record(callId, {
          status,
          tokens: exact ? { ...usage, unknown: false } : { total, prompt: est.prompt, completion: est.maxOut, unknown: true, estimated: true },
          latencyMs: Date.now() - started,
          detail: { stream: true, streamCompleted: sawDone, interrupted, timedOut, clientDisconnected, parseErrors, streamError, exactUsage: exact, fallback: exact ? null : "reservation_total", responseSha256: sha(text), toolCallCount: gate.toolCalls, memoryRetrievals: gate.memoryRetrievals, budgetBlocked: gate.ok ? null : gate.code }
        });
      } catch (error) {
        append({ at: new Date().toISOString(), runId: RUN_ID, callId, event: "settle_error", message: String(error?.message || error) });
      }
      append({ at: new Date().toISOString(), runId: RUN_ID, callId, event: "completed", status: gate.ok ? 200 : 429, stream: true, streamCompleted: sawDone, interrupted, usage, total, exactUsage: exact, fallback: exact ? null : "reservation_total", estimate: est, latencyMs: Date.now() - started, requestSha256: requestSha, responseSha256: sha(text), toolCallCount: gate.toolCalls, memoryRetrievals: gate.memoryRetrievals, budgetBlocked: gate.ok ? null : gate.code });
      capture(callId, "response.sse", text);
      capture(callId, "meta.json", JSON.stringify({ callId, requestSha256: requestSha, responseSha256: sha(text), usage, total, exact, estimate: est, streamCompleted: sawDone, interrupted, streamError, parseErrors, toolCallCount: gate.toolCalls, memoryRetrievals: gate.memoryRetrievals, budgetBlocked: gate.ok ? null : gate.code, requested, effective: { model: body.model, temperature: body.temperature, maxTokens: body.max_tokens, reasoningEffort: requested.reasoningEffort ?? "absent" } }, null, 2));
      if (!res.destroyed && !res.headersSent) {
        if (!gate.ok) {
          sendJson(res, 429, { error: { type: "j2_budget_exceeded", code: gate.code, message: "budget exceeded before tool execution" } });
        } else {
          res.writeHead(200, { "content-type": contentType, "cache-control": "no-cache", connection: "keep-alive" });
          res.end(text);
        }
      } else if (!res.destroyed && !gate.ok) {
        res.end();
      }
    }
  });

});

server.listen(PORT, "127.0.0.1", () => console.log("J2_COMPLETION_PROXY", PORT, RUN_ID, "upstream", UPSTREAM));

function shutdown(signal) {
  console.log("J2_COMPLETION_PROXY_SHUTDOWN", signal);
  for (const controller of activeControllers) {
    try { controller.abort(new Error("proxy_shutdown")); } catch { /* ignore */ }
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
