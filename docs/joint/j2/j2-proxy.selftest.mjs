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

const post = (port, body, signal) => fetch("http://127.0.0.1:" + port + "/v1/chat/completions", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
  signal
});

const baseBody = (stream = true) => ({
  model: "deepseek-v4.1-flash",
  messages: [{ role: "user", content: "hello" }],
  temperature: 0,
  max_tokens: 100,
  stream
});

const temp = mkdtempSync(join(tmpdir(), "j2-proxy-"));
const ledgerPath = join(temp, "ledger.json");
const callLog = join(temp, "calls.jsonl");
const captureDir = join(temp, "capture");
const budget = new J2Budget(ledgerPath, { policy: { maxRuns: 4, maxCalls: 80, maxTokens: 240000, maxWallClockMs: 2400000, perRunMaxTokens: 600000, perRunMaxPromptTokens: 100000, perRunMaxCompletionTokens: 100000, perRunMaxToolCalls: 100, perRunMaxMemoryRetrievals: 50 } });
budget.startRun("r1");
budget.save();

const seen = [];
const upstream = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    seen.push(body);
    if (body.messages?.[0]?.content === "http-error") {
      res.writeHead(500, { "content-type": "application/json" });
      return res.end('{"error":{"message":"boom"}}');
    }
    if (body.messages?.[0]?.content === "non-stream") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 } }));
    }
    if (body.messages?.[0]?.content === "missing-usage") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write('data: {"choices":[{"delta":{"content":"hi"}}]}\n\n');
      return res.end("data: [DONE]\n\n");
    }
    if (body.messages?.[0]?.content === "null-usage") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write('data: {"choices":[{"delta":{"content":"hi"}}],"usage":{"prompt_tokens":null,"completion_tokens":null,"total_tokens":null}}\n\n');
      return res.end("data: [DONE]\n\n");
    }
    if (body.messages?.[0]?.content === "interrupted") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n');
      return setTimeout(() => res.destroy(), 20);
    }
    if (body.messages?.[0]?.content === "big-usage") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write('data: {"usage":{"prompt_tokens":90000,"completion_tokens":10000,"total_tokens":100000}}\n\n');
      return res.end("data: [DONE]\n\n");
    }
    // Split one UTF-8 code point and one JSON event across chunks.
    const full = Buffer.from('data: {"choices":[{"delta":{"content":"你好"}}]}\n\ndata: {"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}\n\ndata: [DONE]\n\n', "utf8");
    const cut = full.indexOf(Buffer.from("你", "utf8")) + 1;
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(full.subarray(0, cut));
    setTimeout(() => {
      res.write(full.subarray(cut, full.length - 8));
      setTimeout(() => res.end(full.subarray(full.length - 8)), 10);
    }, 10);
  });
});
await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
const upstreamPort = upstream.address().port;
const proxyPort = await freePort();
const proxy = spawn(process.execPath, ["docs/joint/j2/j2-completion-proxy.mjs"], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    J2_TASK_LEDGER: ledgerPath,
    J2_RUN_ID: "r1",
    J2_PROXY_PORT: String(proxyPort),
    J2_UPSTREAM: "http://127.0.0.1:" + upstreamPort + "/v1",
    J2_CALL_LOG: callLog,
    J2_CAPTURE_DIR: captureDir,
    OPENCODE_GO_2_API_KEY: "test-key",
    J2_OPENCODE_SESSION: "test-session"
  },
  stdio: ["ignore", "pipe", "pipe"]
});
await waitFor(proxy, "J2_COMPLETION_PROXY");

try {
  const split = await post(proxyPort, baseBody(true));
  assert.equal(split.status, 200);
  const splitText = await split.text();
  assert.match(splitText, /你好/);
  assert.match(splitText, /\[DONE\]/);

  const nonStream = await post(proxyPort, { ...baseBody(false), messages: [{ role: "user", content: "non-stream" }] });
  assert.equal(nonStream.status, 200);
  assert.equal((await nonStream.json()).usage.total_tokens, 10);

  const missing = await post(proxyPort, { ...baseBody(true), messages: [{ role: "user", content: "missing-usage" }] });
  assert.equal(missing.status, 200);
  await missing.text();

  const nullUsage = await post(proxyPort, { ...baseBody(true), messages: [{ role: "user", content: "null-usage" }] });
  assert.equal(nullUsage.status, 200);
  await nullUsage.text();

  const interrupted = await post(proxyPort, { ...baseBody(true), messages: [{ role: "user", content: "interrupted" }] });
  assert.equal(interrupted.status, 200);
  await interrupted.text().catch(() => "");

  const mismatch = await post(proxyPort, { ...baseBody(true), model: "other-model" });
  assert.equal(mismatch.status, 400);
  assert.equal((await mismatch.json()).error.code, "model_mismatch");

  const reasoning = await post(proxyPort, { ...baseBody(true), reasoning_effort: "medium" });
  assert.equal(reasoning.status, 400);
  assert.equal((await reasoning.json()).error.code, "reasoning_not_none");

  const httpError = await post(proxyPort, { ...baseBody(true), messages: [{ role: "user", content: "http-error" }] });
  assert.equal(httpError.status, 500);
  await httpError.text();

  const big = await post(proxyPort, { ...baseBody(true), messages: [{ role: "user", content: "big-usage" }] });
  assert.equal(big.status, 200);
  await big.text();

  const blocked = await post(proxyPort, baseBody(true));
  assert.equal(blocked.status, 429);
  const blockedBody = await blocked.json();
  assert.equal(blockedBody.error.code, "budget_violation");

  await new Promise((resolve) => setTimeout(resolve, 300));
  const ledger = JSON.parse(readFileSync(ledgerPath, "utf8"));
  const byContent = new Map();
  for (const call of ledger.calls) byContent.set(call.meta?.requestSha256 ?? call.id, call);
  const okCalls = ledger.calls.filter((call) => call.status === "ok");
  const failedCalls = ledger.calls.filter((call) => call.status === "failed");
  assert.ok(okCalls.length >= 3);
  assert.ok(failedCalls.length >= 2);
  const exact = ledger.calls.find((call) => call.tokens?.total === 15 && !call.tokens?.unknown);
  assert.ok(exact, "exact usage 15 must be recorded");
  const missingCall = ledger.calls.find((call) => call.detail?.fallback === "reservation_total" && call.usageMissing);
  assert.ok(missingCall, "missing usage must charge the reservation and mark unknown");
  assert.ok(ledger.calls.some((call) => call.tokens?.total === 100000 && call.budgetViolation?.includes("reservation_exceeded")));
  assert.equal(ledger.budgetViolation?.violations?.[0], "reservation_exceeded");
  assert.ok(ledger.calls.some((call) => call.detail?.interrupted === true));
  assert.ok(ledger.calls.some((call) => call.detail?.streamCompleted === true));
  assert.equal(seen.filter((body) => body.model === "other-model").length, 0);
  assert.ok(readFileSync(callLog, "utf8").includes("refused_before_upstream"));
  assert.ok(readFileSync(join(captureDir, ledger.calls[0].id + ".request.json"), "utf8").includes("hello"));
} finally {
  proxy.kill("SIGTERM");
  await new Promise((resolve) => setTimeout(resolve, 300));
  upstream.close();
  rmSync(temp, { recursive: true, force: true });
}
console.log("J2_PROXY_SELFTEST_PASS");
