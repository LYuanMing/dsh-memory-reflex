import http from "node:http";
import fs from "node:fs";
import crypto from "node:crypto";
import { J2Budget, J2BudgetExceeded } from "./j2-budget.mjs";

const PORT = Number(process.env.J2_PROXY_PORT || 1973);
const LEDGER = process.env.J2_TASK_LEDGER;
const RUN_ID = process.env.J2_RUN_ID;
const UPSTREAM = process.env.J2_UPSTREAM || "https://opencode.ai/inference/go/v1";
const CALL_LOG = process.env.J2_CALL_LOG || "D:/OpenVikingData/dsh-memory-reflex/docs/joint/j2/evidence/completion_calls.jsonl";
const MAX_OUTPUT = 4096;
const MODEL = "deepseek-v4.1-flash";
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
  const path = "C:/Users/LYM/.dsh/.credentials.yaml";
  const text = fs.readFileSync(path, "utf8");
  const match = text.match(/^\s*OPENCODE_GO_2_API_KEY:\s*(.+)\s*$/m);
  if (!match) throw new Error("OPENCODE_GO_2_API_KEY is unavailable");
  return match[1].trim().replace(/^["']|["']$/g, "");
}
const KEY = apiKey();
const OPENCODE_SESSION = process.env.J2_OPENCODE_SESSION || crypto.randomUUID();
const sha = (value) => crypto.createHash("sha256").update(String(value)).digest("hex");
const append = (row) => fs.appendFileSync(CALL_LOG, JSON.stringify(row) + "\n");
let seq = 0;

function estimate(body) {
  // Reserve from the complete request body, not only messages+tools. This is
  // still a character heuristic, but it includes response_format and every
  // other field the upstream sees, plus a fixed safety margin.
  const chars = JSON.stringify(body).length;
  const prompt = Math.max(1, Math.ceil(chars / 4) + 64);
  const maxOut = Math.max(1, Math.min(MAX_OUTPUT, Number(body.max_tokens || body.max_completion_tokens || MAX_OUTPUT)));
  return { prompt, maxOut, total: prompt + maxOut };
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { "content-type": "application/json", "content-length": Buffer.byteLength(body), "x-j2-budget": "blocked" });
  res.end(body);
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
    body.temperature = 0;
    body.max_tokens = MAX_OUTPUT;
    delete body.max_completion_tokens;
    if (body.stream) {
      body.stream_options = { ...(body.stream_options || {}), include_usage: true };
    }
    const est = estimate(body);
    const callId = "call-" + RUN_ID + "-" + String(++seq).padStart(3, "0") + "-" + Date.now();
    try {
      budget.reserve({
        id: callId,
        runId: RUN_ID,
        kind: "completion",
        estimatedTokens: est.total,
        source: "dsh-headless",
        meta: { model: MODEL, maxOutput: est.maxOut, promptEstimate: est.prompt, stream: Boolean(body.stream), messages: body.messages?.length ?? 0, tools: body.tools?.length ?? 0 }
      });
    } catch (error) {
      append({ at: new Date().toISOString(), runId: RUN_ID, callId, event: "refused_before_upstream", code: error?.code || "budget", message: String(error?.message || error), estimate: est });
      return sendJson(res, 429, { error: { type: "j2_budget_exceeded", code: error?.code || "budget", message: String(error?.message || error) } });
    }

    const started = Date.now();
    const target = UPSTREAM.replace(/\/$/, "") + req.url.replace(/^\/v1/, "");
    let upstream;
    try {
      upstream = await fetch(target, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: body.stream ? "text/event-stream" : "application/json",
          authorization: "Bearer " + KEY,
          "x-opencode-session": OPENCODE_SESSION,
          "user-agent": "j2-budget-proxy/1"
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(130000)
      });
    } catch (error) {
      try { budget.record(callId, { status: "failed", latencyMs: Date.now() - started, detail: { error: String(error?.message || error).slice(0, 200) } }); } catch { /* ignore */ }
      append({ at: new Date().toISOString(), runId: RUN_ID, callId, event: "upstream_error", code: "network", message: String(error?.message || error).slice(0, 300), estimate: est });
      return sendJson(res, 502, { error: { message: "upstream network error", code: "j2_upstream_network" } });
    }

    const contentType = upstream.headers.get("content-type") || "application/json";
    if (!upstream.ok) {
      const text = await upstream.text();
      try { budget.record(callId, { status: "failed", latencyMs: Date.now() - started, detail: { upstreamStatus: upstream.status } }); } catch { /* ignore */ }
      append({ at: new Date().toISOString(), runId: RUN_ID, callId, event: "upstream_http_error", status: upstream.status, bodySha256: sha(text), bodyPrefix: text.slice(0, 160), estimate: est });
      res.writeHead(upstream.status, { "content-type": contentType });
      return res.end(text);
    }

    if (!body.stream) {
      const text = await upstream.text();
      let usage = null;
      try { usage = JSON.parse(text).usage || null; } catch { /* ignore */ }
      const exact = usage && (Number.isFinite(Number(usage.total_tokens)) || Number.isFinite(Number(usage.prompt_tokens)));
      const total = exact && Number.isFinite(Number(usage.total_tokens)) ? Number(usage.total_tokens)
        : exact ? Number(usage.prompt_tokens) + Number(usage.completion_tokens || 0)
        : est.total;
      try {
        budget.record(callId, {
          status: "ok",
          tokens: exact ? { total, prompt: usage?.prompt_tokens ?? null, completion: usage?.completion_tokens ?? null } : { total, unknown: true, estimated: true },
          latencyMs: Date.now() - started,
          detail: { exactUsage: Boolean(exact), fallback: exact ? null : "reservation_total" }
        });
      } catch (error) { append({ at: new Date().toISOString(), runId: RUN_ID, callId, event: "settle_error", message: String(error?.message || error) }); }
      append({ at: new Date().toISOString(), runId: RUN_ID, callId, event: "completed", status: 200, usage, total, exactUsage: Boolean(exact), fallback: exact ? null : "reservation_total", estimate: est, latencyMs: Date.now() - started });
      res.writeHead(200, { "content-type": contentType });
      return res.end(text);
    }

    res.writeHead(200, { "content-type": contentType, "cache-control": "no-cache", connection: "keep-alive" });
    let text = "";
    let usage = null;
    let settled = false;
    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const piece = decoder.decode(value, { stream: true });
        text += piece;
        res.write(piece);
        for (const line of piece.split(/\r?\n/)) {
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (!data || data === "[DONE]") continue;
          try {
            const parsed = JSON.parse(data);
            if (parsed.usage && Number.isFinite(Number(parsed.usage.total_tokens))) usage = parsed.usage;
          } catch { /* partial event across chunks is retried on the next write */ }
        }
      }
      res.end();
    } catch (error) {
      append({ at: new Date().toISOString(), runId: RUN_ID, callId, event: "stream_error", message: String(error?.message || error).slice(0, 200) });
    } finally {
      const exact = usage && (Number.isFinite(Number(usage.total_tokens)) || Number.isFinite(Number(usage.prompt_tokens)));
      // Never derive billable tokens from SSE text length: it includes framing
      // and can exceed max_tokens. Missing usage is charged the full reservation
      // and marked unknown, so the next request cannot silently exceed the cap.
      const total = exact && Number.isFinite(Number(usage.total_tokens)) ? Number(usage.total_tokens)
        : exact ? Number(usage.prompt_tokens) + Number(usage.completion_tokens || 0)
        : est.total;
      try {
        budget.record(callId, {
          status: "ok",
          tokens: exact ? { total, prompt: usage.prompt_tokens ?? null, completion: usage.completion_tokens ?? null } : { total, unknown: true, estimated: true },
          latencyMs: Date.now() - started,
          detail: { exactUsage: Boolean(exact), fallback: exact ? null : "reservation_total" }
        });
        settled = true;
      } catch (error) {
        append({ at: new Date().toISOString(), runId: RUN_ID, callId, event: "settle_error", message: String(error?.message || error) });
      }
      append({ at: new Date().toISOString(), runId: RUN_ID, callId, event: "completed", status: 200, stream: true, usage, total, exactUsage: Boolean(exact), fallback: exact ? null : "reservation_total", estimate: est, settled, latencyMs: Date.now() - started });
    }
  });
});

server.listen(PORT, "127.0.0.1", () => console.log("J2_COMPLETION_PROXY", PORT, RUN_ID, "upstream", UPSTREAM));
