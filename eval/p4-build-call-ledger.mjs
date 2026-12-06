import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { CallBudget } from "./lib/call-budget.mjs";

const root = resolve(import.meta.dirname, "..");
const runPath = resolve(root, "eval/results/p4-semantic-live/run-2026-12-06T11-39-45-227Z.json");
const sessionDir = resolve(root, "eval/results/p4-isolation/home/storages/session_projcache/sessions");
const outPath = resolve(root, "docs/P4_CALL_BUDGET_LEDGER.json");
const run = JSON.parse(readFileSync(runPath, "utf8"));
const hash = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");

const calls = [];
const add = (id, kind, status, total, evidence, extra = {}) => calls.push({
  id, kind, status, tokens: { total, unknown: total === null, estimated: Boolean(extra.estimated), allocationEstimated: Boolean(extra.allocationEstimated) },
  evidence, detail: extra.detail ?? null, at: extra.at ?? null
});

for (let i = 1; i <= 7; i++) {
  add("semantic-cal-" + String(i).padStart(2, "0"), "semantic_calibration", "failed", 546, "docs/P4_SEMANTIC_JUDGMENT_RESULT.md#calibration", {
    estimated: true,
    detail: ["json_truncation", "json_truncation", "malformed_confidence", "malformed_confidence", "empty_content_reasoning_budget", "fail_open_no_detail", "fail_open_no_detail"][i - 1]
  });
}
add("semantic-cal-08", "semantic_calibration", "ok", 774, "docs/P4_SEMANTIC_JUDGMENT_RESULT.md#calibration", { detail: "successful calibration; split input/output unavailable" });
for (const row of run.rows.filter((r) => r.call)) {
  add("semantic-" + row.id, "semantic_formal", row.call.status === "ok" ? "ok" : "failed", row.call.usage?.total_tokens ?? null, "eval/results/p4-semantic-live/run-2026-12-06T11-39-45-227Z.json#" + row.id, {
    detail: "prompt=" + (row.call.usage?.prompt_tokens ?? "?") + ",completion=" + (row.call.usage?.completion_tokens ?? "?")
  });
}
add("smoke-isolation-01", "isolation_smoke", "ok", 6455, "eval/results/p4-isolation/home/storages/session_projcache/sessions/session-081143fe-fb71-4923-bd41-81d1abbe8c9e.json", { detail: "headless ISOLATION_OK smoke" });

const sessions = [
  ["session-27bff9dd-cded-4966-865b-3c5065882cc0.json", 5, 51168, [10233, 10233, 10234, 10234, 10234]],
  ["session-b91e62aa-448a-434c-a406-878faad0b9af.json", 2, 13666, [6833, 6833]],
  ["session-e28e5d2c-da17-42ce-86d0-45e8ffc1a34c.json", 2, 13933, [6966, 6967]]
];
for (const [file, count, total, split] of sessions) {
  const base = file.replace("session-", "").replace(".json", "").slice(0, 8);
  for (let i = 0; i < count; i++) {
    add("headless-" + base + "-" + (i + 1), "headless_orchestration", "ok", split[i], "eval/results/p4-isolation/home/storages/session_projcache/sessions/" + file, {
      allocationEstimated: true,
      detail: "session total " + total + " split equally across " + count + " assistant calls"
    });
  }
}

const observed = calls.reduce((n, c) => n + (c.tokens.total ?? 0), 0);
const byKind = {};
for (const c of calls) {
  byKind[c.kind] ??= { calls: 0, tokens: 0, failed: 0, unknownTokens: 0 };
  byKind[c.kind].calls++;
  byKind[c.kind].tokens += c.tokens.total ?? 0;
  if (c.status === "failed") byKind[c.kind].failed++;
  if (c.tokens.unknown) byKind[c.kind].unknownTokens++;
}
const policy = { maxCalls: 20, maxTokens: 150000, scope: "all real model calls in the P4-B experiment, including calibration, isolation smoke and headless orchestration" };
const ledger = {
  schemaVersion: 1,
  kind: "p4-call-budget-ledger",
  generatedAt: new Date().toISOString(),
  policy,
  state: calls.length > policy.maxCalls ? "EXCEEDED" : "within",
  stateReason: calls.length + " observed real model calls vs cap " + policy.maxCalls,
  newCallsBlocked: calls.length >= policy.maxCalls,
  totals: {
    calls: calls.length,
    observedTokens: observed,
    semanticCalls: byKind.semantic_formal.calls + byKind.semantic_calibration.calls,
    semanticTokens: byKind.semantic_formal.tokens + byKind.semantic_calibration.tokens,
    overByCalls: Math.max(0, calls.length - policy.maxCalls),
    remainingCalls: Math.max(0, policy.maxCalls - calls.length),
    totalUsageVerified: false
  },
  breakdown: byKind,
  difference: {
    formalCap: 20,
    semanticOnly: { calls: 18, tokens: 12693, note: "18/20 is a subcategory, not a budget pass" },
    fullObserved: { calls: 28, tokens: observed },
    callsOver: 8,
    explanation: "The authorized cap covered all real model calls. Calibration, isolation smoke and headless orchestration were real model calls and were not excluded by the authorization."
  },
  unverified: [
    "Title-generation model calls and any provider-side retries are not present in the four session stores; total_usage_not_verified.",
    "Calibration failures have no recorded usage; each is carried at the observed estimate of 546 input tokens, never at zero.",
    "Semantic calibration success reports a 774-token total without an input/output split.",
    "Headless session totals are exact, but per-assistant-call splits are evenly estimated and marked allocationEstimated."
  ],
  enforcement: {
    module: "eval/lib/call-budget.mjs",
    test: "test/unit/call-budget.test.mjs",
    behavior: "reserve() blocks at call cap and token cap; failed calls remain counted; duplicate ids rejected; unknown usage never becomes zero"
  },
  evidence: {
    semanticRun: { path: "eval/results/p4-semantic-live/run-2026-12-06T11-39-45-227Z.json", sha256: hash(runPath) },
    sessions: sessions.map(([file]) => ({ path: "eval/results/p4-isolation/home/storages/session_projcache/sessions/" + file, sha256: hash(resolve(sessionDir, file)) }))
  },
  calls
};
writeFileSync(outPath, JSON.stringify(ledger, null, 2) + "\n");
console.log(JSON.stringify({ out: outPath, state: ledger.state, totals: ledger.totals, breakdown: ledger.breakdown }, null, 2));
