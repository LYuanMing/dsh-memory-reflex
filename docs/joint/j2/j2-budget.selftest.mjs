import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { J2Budget, J2BudgetExceeded } from "./j2-budget.mjs";

const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "j2-budget-"));
  return { dir, path: join(dir, "ledger.json") };
};
const at = (iso) => Date.parse(iso);
const expectCode = (fn, code) => assert.throws(fn, (err) => err instanceof J2BudgetExceeded && err.code === code);

// 8 runs, 9th refused.
{
  const { dir, path } = temp();
  const budget = new J2Budget(path, { now: () => at("2026-12-07T00:00:00Z") });
  for (let i = 1; i <= 8; i++) {
    budget.startRun("r" + i);
    budget.endRun("r" + i);
  }
  expectCode(() => budget.startRun("r9"), "run_cap");
  rmSync(dir, { recursive: true, force: true });
}

// 20 calls per run, 21st refused.
{
  const { dir, path } = temp();
  const budget = new J2Budget(path, { now: () => at("2026-12-07T00:00:00Z") });
  budget.startRun("r1");
  for (let i = 1; i <= 20; i++) {
    budget.reserve({ id: "c" + i, runId: "r1", kind: "task", estimatedTokens: 10 });
    budget.record("c" + i, { status: "ok", tokens: { total: 10 } });
  }
  expectCode(() => budget.reserve({ id: "c21", runId: "r1", kind: "task", estimatedTokens: 10 }), "per_run_call_cap");
  rmSync(dir, { recursive: true, force: true });
}

// 60k per run: an in-flight reservation is counted before the request.
{
  const { dir, path } = temp();
  const budget = new J2Budget(path, { now: () => at("2026-12-07T00:00:00Z") });
  budget.startRun("r1");
  budget.reserve({ id: "big", runId: "r1", kind: "task", estimatedTokens: 59900 });
  expectCode(() => budget.reserve({ id: "over", runId: "r1", kind: "task", estimatedTokens: 200 }), "per_run_token_cap");
  budget.record("big", { status: "ok", tokens: { total: 59900 } });
  rmSync(dir, { recursive: true, force: true });
}

// Overall 160 call cap, independent of per-run cap.
{
  const { dir, path } = temp();
  const budget = new J2Budget(path, { now: () => at("2026-12-07T00:00:00Z"), policy: { maxCalls: 2, perRunMaxCalls: 20 } });
  budget.startRun("r1");
  for (let i = 1; i <= 2; i++) {
    budget.reserve({ id: "c" + i, runId: "r1", kind: "task", estimatedTokens: 10 });
    budget.record("c" + i, { status: "ok", tokens: { total: 10 } });
  }
  expectCode(() => budget.reserve({ id: "c3", runId: "r1", kind: "task", estimatedTokens: 10 }), "overall_call_cap");
  rmSync(dir, { recursive: true, force: true });
}

// 10-minute per-run wall clock.
{
  const { dir, path } = temp();
  let now = at("2026-12-07T00:00:00Z");
  const budget = new J2Budget(path, { now: () => now });
  budget.startRun("r1");
  now += 600001;
  expectCode(() => budget.reserve({ id: "late", runId: "r1", kind: "task", estimatedTokens: 10 }), "per_run_wall_clock");
  rmSync(dir, { recursive: true, force: true });
}

// 90-minute overall wall clock.
{
  const { dir, path } = temp();
  let now = at("2026-12-07T00:00:00Z");
  const budget = new J2Budget(path, { now: () => now });
  budget.startRun("r1");
  budget.endRun("r1");
  now += 5400001;
  budget.startRun("r2");
  expectCode(() => budget.reserve({ id: "late", runId: "r2", kind: "task", estimatedTokens: 10 }), "overall_wall_clock");
  rmSync(dir, { recursive: true, force: true });
}

// Missing usage is counted as the estimate and marked unknown, never zero.
{
  const { dir, path } = temp();
  const budget = new J2Budget(path, { now: () => at("2026-12-07T00:00:00Z") });
  budget.startRun("r1");
  budget.reserve({ id: "bad", runId: "r1", kind: "task", estimatedTokens: 120 });
  budget.record("bad", { status: "failed", detail: "timeout" });
  assert.equal(budget.totals().committedTokens, 120);
  assert.equal(budget.totals().unknownTokenCalls, 1);
  rmSync(dir, { recursive: true, force: true });
}

// An explicitly unknown total is charged the supplied conservative total, not dropped.
{
  const { dir, path } = temp();
  const budget = new J2Budget(path, { now: () => at("2026-12-07T00:00:00Z") });
  budget.startRun("r1");
  budget.reserve({ id: "unknown-total", runId: "r1", kind: "task", estimatedTokens: 120 });
  budget.record("unknown-total", { status: "ok", tokens: { total: 120, unknown: true, estimated: true } });
  assert.equal(budget.totals().observedTokens, 0);
  assert.equal(budget.totals().chargedTokens, 120);
  assert.equal(budget.totals().committedTokens, 120);
  assert.equal(budget.totals().unknownTokenCalls, 1);
  rmSync(dir, { recursive: true, force: true });
}

// A zero/absent estimate cannot reserve: the gate must know the maximum cost.
{
  const { dir, path } = temp();
  const budget = new J2Budget(path, { now: () => at("2026-12-07T00:00:00Z") });
  budget.startRun("r1");
  expectCode(() => budget.reserve({ id: "zero", runId: "r1", kind: "task", estimatedTokens: 0 }), "missing_estimate");
  expectCode(() => budget.reserve({ id: "nan", runId: "r1", kind: "task" }), "missing_estimate");
  rmSync(dir, { recursive: true, force: true });
}

// A call can settle only once; a duplicate settle cannot hide spend.
{
  const { dir, path } = temp();
  const budget = new J2Budget(path, { now: () => at("2026-12-07T00:00:00Z") });
  budget.startRun("r1");
  budget.reserve({ id: "once", runId: "r1", kind: "task", estimatedTokens: 50 });
  budget.record("once", { status: "ok", tokens: { total: 40 } });
  expectCode(() => budget.record("once", { status: "ok", tokens: { total: 40 } }), "already_settled");
  assert.equal(budget.totals().committedTokens, 40);
  rmSync(dir, { recursive: true, force: true });
}

// Cache hits are counted separately and never consume model-call budget.
{
  const { dir, path } = temp();
  const budget = new J2Budget(path, { now: () => at("2026-12-07T00:00:00Z") });
  budget.startRun("r1");
  budget.recordCacheHit({ id: "hit", kind: "embedding", count: 3 });
  assert.equal(budget.totals().calls, 0);
  assert.equal(budget.totals().cacheHits, 3);
  rmSync(dir, { recursive: true, force: true });
}

// A memory-retrieval budget of zero is meaningful: this run authorizes no
// memory tool calls at all. Other caps must remain positive.
{
  const { dir, path } = temp();
  const budget = new J2Budget(path, { policy: { perRunMaxMemoryRetrievals: 0 } });
  assert.equal(budget.policy.perRunMaxMemoryRetrievals, 0);
  assert.throws(() => new J2Budget(path, { policy: { perRunMaxMemoryRetrievals: -1 } }), /invalid J2 policy value/);
  assert.throws(() => new J2Budget(path, { policy: { perRunMaxCalls: 0 } }), /invalid J2 policy value/);
  rmSync(dir, { recursive: true, force: true });
}

// Persisted policy is authoritative on reload: 4/80/240000/2400000 must not
// fall back to the wider defaults (8/160/480000/5400000).
{
  const { dir, path } = temp();
  const narrow = { maxRuns: 4, maxCalls: 80, maxTokens: 240000, maxWallClockMs: 2400000 };
  const first = new J2Budget(path, { policy: narrow, now: () => at("2026-12-07T00:00:00Z") });
  first.save();
  const loaded = J2Budget.load(path, { now: () => at("2026-12-07T00:00:00Z") });
  assert.equal(loaded.policy.maxRuns, 4);
  assert.equal(loaded.policy.maxCalls, 80);
  assert.equal(loaded.policy.maxTokens, 240000);
  assert.equal(loaded.policy.maxWallClockMs, 2400000);
  for (let i = 1; i <= 4; i++) {
    loaded.startRun("r" + i);
    loaded.endRun("r" + i);
  }
  expectCode(() => loaded.startRun("r5"), "run_cap");
  rmSync(dir, { recursive: true, force: true });
}

// An explicit wider policy cannot widen a saved narrower authorization.
{
  const { dir, path } = temp();
  const saved = new J2Budget(path, { policy: { maxRuns: 4, maxCalls: 80, maxTokens: 240000, maxWallClockMs: 2400000 } });
  saved.save();
  const loaded = J2Budget.load(path, { policy: { maxRuns: 8, maxCalls: 160, maxTokens: 480000, maxWallClockMs: 5400000 } });
  assert.equal(loaded.policy.maxRuns, 4);
  assert.equal(loaded.policy.maxCalls, 80);
  assert.equal(loaded.policy.maxTokens, 240000);
  assert.equal(loaded.policy.maxWallClockMs, 2400000);
  assert.equal(loaded.policyConflict, true);
  rmSync(dir, { recursive: true, force: true });
}

// An explicit narrower policy is adopted over the saved wider one.
{
  const { dir, path } = temp();
  const saved = new J2Budget(path, { policy: { maxRuns: 8, maxCalls: 160, maxTokens: 480000, maxWallClockMs: 5400000 } });
  saved.save();
  const loaded = J2Budget.load(path, { policy: { maxRuns: 4, maxCalls: 80, maxTokens: 240000, maxWallClockMs: 2400000 } });
  assert.equal(loaded.policy.maxRuns, 4);
  assert.equal(loaded.policy.maxCalls, 80);
  rmSync(dir, { recursive: true, force: true });
}

// A second process that opens a wide policy against a narrow on-disk ledger
// adopts the narrower policy while holding the lock.
{
  const { dir, path } = temp();
  const narrow = new J2Budget(path, { policy: { maxRuns: 4, maxCalls: 80, maxTokens: 240000, maxWallClockMs: 2400000 } });
  narrow.save();
  const wide = new J2Budget(path, { policy: { maxRuns: 8, maxCalls: 160, maxTokens: 480000, maxWallClockMs: 5400000 } });
  assert.equal(wide.policy.maxRuns, 8);
  wide.startRun("r1");
  assert.equal(wide.policy.maxRuns, 4);
  assert.equal(wide.policy.maxCalls, 80);
  rmSync(dir, { recursive: true, force: true });
}

// Actual usage above the reservation is saved in full, flagged, and stops
// every later request instead of being truncated to look compliant.
{
  const { dir, path } = temp();
  const budget = new J2Budget(path, { now: () => at("2026-12-07T00:00:00Z") });
  budget.startRun("r1");
  budget.reserve({ id: "over", runId: "r1", kind: "task", estimatedTokens: 50 });
  const call = budget.record("over", { status: "ok", tokens: { total: 60 } });
  assert.equal(call.tokens.total, 60);
  assert.deepEqual(call.budgetViolation, ["reservation_exceeded"]);
  assert.equal(budget.totals().chargedTokens, 60);
  assert.equal(budget.totals().budgetViolation.callId, "over");
  expectCode(() => budget.reserve({ id: "next", runId: "r1", kind: "task", estimatedTokens: 10 }), "budget_violation");
  const reloaded = J2Budget.load(path);
  assert.equal(reloaded.totals().chargedTokens, 60);
  assert.equal(reloaded.canStart({ runId: "r1", estimatedTokens: 10 }).code, "budget_violation");
  rmSync(dir, { recursive: true, force: true });
}

// Remaining wall clock is the tighter of overall and per-run windows.
{
  const { dir, path } = temp();
  let now = at("2026-12-07T00:00:00Z");
  const budget = new J2Budget(path, { now: () => now, policy: { perRunMaxWallClockMs: 1000, maxWallClockMs: 5000 } });
  budget.startRun("r1");
  now += 400;
  assert.equal(budget.remainingMs("r1"), 600);
  now += 700;
  assert.equal(budget.remainingMs("r1"), 0);
  rmSync(dir, { recursive: true, force: true });
}

// Tool-call sub-cap: the 26th call is refused and marks a violation.
{
  const { dir, path } = temp();
  const budget = new J2Budget(path, { now: () => at("2026-12-07T00:00:00Z"), policy: { perRunMaxToolCalls: 25 } });
  budget.startRun("r1");
  const first = budget.observeToolCalls({ runId: "r1", toolCalls: Array.from({ length: 24 }, (_, i) => "tool" + i) });
  assert.equal(first.ok, true);
  assert.equal(first.toolCalls, 24);
  const over = budget.observeToolCalls({ runId: "r1", toolCalls: ["tool24", "tool25"] });
  assert.equal(over.ok, false);
  assert.equal(over.code, "per_run_tool_call_cap");
  assert.equal(budget.totals().budgetViolation.violations[0], "per_run_tool_call_cap");
  expectCode(() => budget.reserve({ id: "after", runId: "r1", kind: "task", estimatedTokens: 10 }), "budget_violation");
  rmSync(dir, { recursive: true, force: true });
}

// Memory-retrieval sub-cap counts OpenViking tool calls separately.
{
  const { dir, path } = temp();
  const budget = new J2Budget(path, { now: () => at("2026-12-07T00:00:00Z"), policy: { perRunMaxMemoryRetrievals: 12 } });
  budget.startRun("r1");
  const first = budget.observeToolCalls({ runId: "r1", toolCalls: Array.from({ length: 11 }, () => "mcp__openviking__search") });
  assert.equal(first.ok, true);
  assert.equal(first.memoryRetrievals, 11);
  const over = budget.observeToolCalls({ runId: "r1", toolCalls: ["mcp__openviking__find", "mcp__openviking__read", "read"] });
  assert.equal(over.ok, false);
  assert.equal(over.code, "per_run_memory_retrieval_cap");
  assert.equal(over.memoryRetrievals, 13);
  rmSync(dir, { recursive: true, force: true });
}

// Prompt and completion sub-caps are checked before the request reservation.
{
  const { dir, path } = temp();
  const budget = new J2Budget(path, { now: () => at("2026-12-07T00:00:00Z"), policy: { perRunMaxPromptTokens: 50000, perRunMaxCompletionTokens: 10000 } });
  budget.startRun("r1");
  budget.reserve({ id: "p1", runId: "r1", kind: "completion", estimatedTokens: 49900, estimatedPromptTokens: 49900, estimatedCompletionTokens: 100 });
  budget.record("p1", { status: "ok", tokens: { total: 49900, prompt: 49900, completion: 100 } });
  expectCode(() => budget.reserve({ id: "p2", runId: "r1", kind: "completion", estimatedTokens: 200, estimatedPromptTokens: 200, estimatedCompletionTokens: 100 }), "per_run_prompt_token_cap");
  budget.endRun("r1");
  const b2 = new J2Budget(path, { now: () => at("2026-12-07T00:00:00Z") });
  b2.startRun("r2");
  b2.reserve({ id: "c1", runId: "r2", kind: "completion", estimatedTokens: 9900, estimatedPromptTokens: 100, estimatedCompletionTokens: 9900 });
  b2.record("c1", { status: "ok", tokens: { total: 9900, prompt: 100, completion: 9900 } });
  expectCode(() => b2.reserve({ id: "c2", runId: "r2", kind: "completion", estimatedTokens: 200, estimatedPromptTokens: 100, estimatedCompletionTokens: 200 }), "per_run_completion_token_cap");
  rmSync(dir, { recursive: true, force: true });
}

// Model-request sub-cap is separate from total ledger calls (embeddings).
{
  const { dir, path } = temp();
  const budget = new J2Budget(path, { now: () => at("2026-12-07T00:00:00Z"), policy: { perRunMaxCalls: 40, perRunMaxModelRequests: 2 } });
  budget.startRun("r1");
  for (let i = 1; i <= 2; i++) {
    budget.reserve({ id: "m" + i, runId: "r1", kind: "completion", estimatedTokens: 10 });
    budget.record("m" + i, { status: "ok", tokens: { total: 10, prompt: 8, completion: 2 } });
  }
  budget.reserve({ id: "emb", runId: "r1", kind: "embedding", estimatedTokens: 10 });
  budget.record("emb", { status: "ok", tokens: { total: 10, prompt: 10, completion: 0 } });
  expectCode(() => budget.reserve({ id: "m3", runId: "r1", kind: "completion", estimatedTokens: 10 }), "per_run_model_request_cap");
  rmSync(dir, { recursive: true, force: true });
}

// Concurrent reservations cannot both pass when maxConcurrentCalls is reached.
{
  const { dir, path } = temp();
  const budget = new J2Budget(path, { now: () => at("2026-12-07T00:00:00Z"), policy: { maxConcurrentCalls: 2 } });
  budget.startRun("r1");
  budget.reserve({ id: "a", runId: "r1", kind: "completion", estimatedTokens: 10 });
  budget.reserve({ id: "b", runId: "r1", kind: "completion", estimatedTokens: 10 });
  expectCode(() => budget.reserve({ id: "c", runId: "r1", kind: "completion", estimatedTokens: 10 }), "concurrent_call_cap");
  rmSync(dir, { recursive: true, force: true });
}

console.log("J2_BUDGET_SELFTEST_PASS");