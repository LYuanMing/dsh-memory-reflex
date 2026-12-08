import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { J2Budget } from "../j2-budget.mjs";

const ROOT = path.resolve(import.meta.dirname, "../../../..");
const J2 = path.join(ROOT, "docs/joint/j2");
const PROXY = path.join(J2, "j2-completion-proxy.mjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "j2-proxy-budget-"));
const ledgerPath = path.join(tmp, "ledger.json");
const callLog = path.join(tmp, "calls.jsonl");
const runId = "r-proxy-test";
const budget = new J2Budget(ledgerPath);
budget.startRun(runId);

let upstreamCount = 0;
const upstream = http.createServer((req, res) => {
  upstreamCount++;
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const huge = "A".repeat(20000);
  res.write("data: " + JSON.stringify({ choices: [{ delta: { content: huge } }] }) + "\n\n");
  res.end("data: [DONE]\n\n");
});
await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
const upstreamPort = upstream.address().port;

function startProxy(port) {
  const child = spawn(process.execPath, [PROXY], {
    cwd: ROOT,
    env: {
      ...process.env,
      J2_PROXY_PORT: String(port),
      J2_TASK_LEDGER: ledgerPath,
      J2_RUN_ID: runId,
      J2_CALL_LOG: callLog,
      J2_UPSTREAM: "http://127.0.0.1:" + upstreamPort + "/v1",
      J2_OPENCODE_SESSION: "zero-call-proxy-test",
      OPENCODE_GO_2_API_KEY: "test-key-not-used"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  return child;
}
async function waitHealth(port, child) {
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error("proxy exited: " + child.exitCode);
    try {
      const r = await fetch("http://127.0.0.1:" + port + "/health");
      if (r.ok) return await r.json();
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("proxy health timeout");
}
async function request(port) {
  const r = await fetch("http://127.0.0.1:" + port + "/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer test-key-not-used" },
    body: JSON.stringify({ model: "deepseek-v4.1-flash", messages: [{ role: "user", content: "say x" }], stream: true, max_tokens: 4096, temperature: 0 })
  });
  const text = await r.text();
  return { status: r.status, text };
}
async function waitSettled() {
  for (let i = 0; i < 100; i++) {
    const b = J2Budget.load(ledgerPath);
    const calls = b.ledger.calls.filter((c) => c.runId === runId);
    if (calls.length && calls.every((c) => c.status !== "reserved")) return b;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("settle timeout");
}

const port1 = 1981;
const p1 = startProxy(port1);
const h1 = await waitHealth(port1, p1);
const resp1 = await request(port1);
const b1 = await waitSettled();
p1.kill();
const calls1 = b1.ledger.calls.filter((c) => c.runId === runId && c.id !== "filler");
const first = calls1[0];
const totals1 = b1.totals();

// Add a settled filler that leaves less than a new full reservation.
const remainingAfterFirst = 60000 - b1.totals().chargedTokens;
const fillerTokens = Math.max(1, remainingAfterFirst - 100);
b1.reserve({ id: "filler", runId, kind: "test", estimatedTokens: fillerTokens });
b1.record("filler", { status: "ok", tokens: { total: fillerTokens } });

const port2 = 1982;
const p2 = startProxy(port2);
const h2 = await waitHealth(port2, p2);
const resp2 = await request(port2);
p2.kill();
const b2 = await waitSettled();
const refused = b2.ledger.calls.find((c) => c.id.startsWith("call-" + runId) && c.status === "reserved" && c.estimatedTokens > 0);

const result = {
  schema: "j2-proxy-budget-entry-test-v1",
  generatedAt: new Date().toISOString(),
  scope: { newRealModelCalls: 0, upstream: "local fake SSE, no external network" },
  first: {
    status: resp1.status,
    sseBytes: resp1.text.length,
    upstreamCount,
    call: first,
    totals: totals1,
    checks: {
      settled: first?.status === "ok",
      usageMissing: first?.tokens?.unknown === true,
      chargedReservationNotSseLength: first?.tokens?.total === first?.estimatedTokens,
      chargedAtLeastMaxOutput: (first?.tokens?.total ?? 0) >= 4096,
      notSseLength: first?.tokens?.total !== Math.ceil(resp1.text.length / 4)
    }
  },
  refusal: {
    status: resp2.status,
    body: resp2.text.slice(0, 300),
    upstreamCount,
    checks: {
      refusedBeforeUpstream: resp2.status === 429 && upstreamCount === 1,
      noUpstreamCallForRefusedRequest: upstreamCount === 1
    }
  },
  ledger: { path: ledgerPath, calls: b2.ledger.calls.filter((c) => c.runId === runId) },
  verdict: {
    usageFallbackConservative: first?.tokens?.unknown === true && first?.tokens?.total === first?.estimatedTokens,
    preRequestRefusalWorks: resp2.status === 429 && upstreamCount === 1,
    pass: resp1.status === 200 && first?.tokens?.unknown === true && first?.tokens?.total === first?.estimatedTokens && resp2.status === 429 && upstreamCount === 1
  }
};
fs.writeFileSync(path.join(J2, "J2_BUDGET_ENTRY_TEST.json"), JSON.stringify(result, null, 2) + "\n");
upstream.close();
console.log(JSON.stringify({ verdict: result.verdict, first: { status: resp1.status, tokens: first?.tokens, estimated: first?.estimatedTokens, sse: resp1.text.length }, refusal: { status: resp2.status, upstreamCount } }, null, 2));
