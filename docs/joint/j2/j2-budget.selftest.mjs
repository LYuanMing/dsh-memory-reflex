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

console.log("J2_BUDGET_SELFTEST_PASS");
