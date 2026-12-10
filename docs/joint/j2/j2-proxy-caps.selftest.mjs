import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { J2Budget } from "./j2-budget.mjs";

const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.listen(0, "127.0.0.1", () => {
    const port = server.address().port;
    server.close(() => resolve(port));
  });
  server.on("error", reject);
});

const waitFor = (child, needle, timeoutMs = 15000) => new Promise((resolve, reject) => {
  let out = "";
  let err = "";
  const timer = setTimeout(() => reject(new Error("timeout waiting for " + needle + "\nstdout:\n" + out + "\nstderr:\n" + err)), timeoutMs);
  child.stdout.on("data", (chunk) => {
    out += chunk.toString();
    if (out.includes(needle)) { clearTimeout(timer); resolve(out); }
  });
  child.stderr.on("data", (chunk) => { err += chunk.toString(); });
  child.on("exit", (code) => { clearTimeout(timer); reject(new Error("proxy exited " + code + "\nstdout:\n" + out + "\nstderr:\n" + err)); });
});

const sse = (payload) => "data: " + JSON.stringify(payload) + "\n\ndata: [DONE]\n\n";

async function startProxy(policy) {
  const temp = mkdtempSync(join(tmpdir(), "j2-proxy-caps-"));
  const ledgerPath = join(temp, "ledger.json");
  const callLog = join(temp, "calls.jsonl");
  const budget = new J2Budget(ledgerPath, { policy: { maxRuns: 4, maxCalls: 80, maxTokens: 240000, maxWallClockMs: 2400000, perRunMaxTokens: 60000, ...policy } });
  budget.startRun("r1");
  budget.save();

  const seen = [];
  const upstream = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      seen.push(body);
      const marker = String(body.messages?.[0]?.content || "");
      if (marker.startsWith("tools:")) {
        const count = Number(marker.split(":")[1]);
        const calls = Array.from({ length: count }, (_, i) => ({
          index: i, id: "call-" + i, type: "function",
          function: { name: "read", arguments: "{}" }
        }));
        res.writeHead(200, { "content-type": "text/event-stream" });
        return res.end(sse({ choices: [{ delta: { tool_calls: calls } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }));
      }
      if (marker.startsWith("memory:")) {
        const count = Number(marker.split(":")[1]);
        const calls = Array.from({ length: count }, (_, i) => ({
          index: i, id: "mem-" + i, type: "function",
          function: { name: "mcp__openviking__search", arguments: "{}" }
        }));
        res.writeHead(200, { "content-type": "text/event-stream" });
        return res.end(sse({ choices: [{ delta: { tool_calls: calls } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }));
      }
      if (marker.startsWith("usage:")) {
        const [prompt, completion] = marker.split(":").slice(1).map(Number);
        res.writeHead(200, { "content-type": "text/event-stream" });
        return res.end(sse({ choices: [{ delta: { content: "ok" } }], usage: { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion } }));
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      return res.end(sse({ choices: [{ delta: { content: "ok" } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }));
    });
  });
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const upstreamPort = upstream.address().port;
  const proxyPort = await freePort();
  const child = spawn(process.execPath, ["docs/joint/j2/j2-completion-proxy.mjs"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      J2_TASK_LEDGER: ledgerPath,
      J2_RUN_ID: "r1",
      J2_PROXY_PORT: String(proxyPort),
      J2_UPSTREAM: "http://127.0.0.1:" + upstreamPort + "/v1",
      J2_CALL_LOG: callLog,
      OPENCODE_GO_2_API_KEY: "test-key",
      J2_OPENCODE_SESSION: "caps-test"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  await waitFor(child, "J2_COMPLETION_PROXY");
  const post = (content, maxTokens = 100) => fetch("http://127.0.0.1:" + proxyPort + "/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "deepseek-v4.1-flash", messages: [{ role: "user", content }], temperature: 0, max_tokens: maxTokens, stream: true })
  });
  return {
    seen, ledger: () => JSON.parse(readFileSync(ledgerPath, "utf8")), post,
    stop: async () => {
      child.kill("SIGTERM");
      await new Promise((resolve) => setTimeout(resolve, 200));
      upstream.close();
      rmSync(temp, { recursive: true, force: true });
    }
  };
}

{
  const env = await startProxy({ perRunMaxToolCalls: 3 });
  try {
    assert.equal((await env.post("tools:2")).status, 200);
    const blocked = await env.post("tools:2");
    assert.equal(blocked.status, 429);
    assert.equal((await blocked.json()).error.code, "per_run_tool_call_cap");
    assert.equal(env.seen.length, 2, "the blocked tool call was still sent upstream, but never forwarded to the client");
    const ledger = env.ledger();
    assert.equal(ledger.runs[0].toolCalls, 4);
    assert.equal(ledger.calls.at(-1).detail.budgetBlocked, "per_run_tool_call_cap");
  } finally { await env.stop(); }
}

{
  const env = await startProxy({ perRunMaxMemoryRetrievals: 2 });
  try {
    assert.equal((await env.post("memory:1")).status, 200);
    assert.equal((await env.post("memory:1")).status, 200);
    const blocked = await env.post("memory:1");
    assert.equal(blocked.status, 429);
    assert.equal((await blocked.json()).error.code, "per_run_memory_retrieval_cap");
    assert.equal(env.ledger().runs[0].memoryRetrievals, 3);
  } finally { await env.stop(); }
}

{
  const env = await startProxy({ perRunMaxPromptTokens: 1500 });
  try {
    assert.equal((await env.post("usage:10:5")).status, 200);
    const blocked = await env.post("x".repeat(8000));
    assert.equal(blocked.status, 429);
    assert.equal((await blocked.json()).error.code, "per_run_prompt_token_cap");
    assert.equal(env.seen.length, 1, "prompt-cap request must not reach upstream");
  } finally { await env.stop(); }
}

{
  const env = await startProxy({ perRunMaxCompletionTokens: 200 });
  try {
    assert.equal((await env.post("usage:10:100", 100)).status, 200);
    assert.equal((await env.post("usage:10:100", 100)).status, 200);
    const blocked = await env.post("usage:10:100", 100);
    assert.equal(blocked.status, 429);
    assert.equal((await blocked.json()).error.code, "per_run_completion_token_cap");
    assert.equal(env.seen.length, 2, "completion-cap request must not reach upstream");
  } finally { await env.stop(); }
}

{
  const env = await startProxy({ perRunMaxModelRequests: 2 });
  try {
    assert.equal((await env.post("usage:10:5")).status, 200);
    assert.equal((await env.post("usage:10:5")).status, 200);
    const blocked = await env.post("usage:10:5");
    assert.equal(blocked.status, 429);
    assert.equal((await blocked.json()).error.code, "per_run_model_request_cap");
    assert.equal(env.seen.length, 2, "model-request-cap request must not reach upstream");
  } finally { await env.stop(); }
}

console.log("J2_PROXY_CAPS_SELFTEST_PASS");
