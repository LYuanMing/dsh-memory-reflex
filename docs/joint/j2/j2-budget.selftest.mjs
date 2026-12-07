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
    budget.reserve({ id: "c" + i, runId: "r1", kind: "task", estimatedTokens: 1 });
    budget.record("c" + i, { status: "ok", tokens: { total: 1 } });
  }
  expectCode(() => budget.reserve({ id: "c21", runId: "r1", kind: "task", estimatedTokens: 1 }), "per_run_call_cap");
  rmSync(dir, { recursive: true, force: true });
}

// 60k per run, one 59.9k call plus a 200-token reservation refuses before sending.
{
  const { dir, path } = temp();
  const budget = new J2Budget(path, { now: () => at("2026-12-07T00:00:00Z") });
  budget.startRun("r1");
  budget.reserve({ id: "big", runId: "r1", kind: "task", estimatedTokens: 59900 });
  budget.record("big", { status: "ok", tokens: { total: 59900 } });
  expectCode(() => budget.reserve({ id: "over", runId: "r1", kind: "task", estimatedTokens: 200 }), "per_run_token_cap");
  rmSync(dir, { recursive: true, force: true });
}

// Overall 160 call cap, independent of per-run cap.
{
  const { dir, path } = temp();
  const budget = new J2Budget(path, { now: () => at("2026-12-07T00:00:00Z"), policy: { maxCalls: 2, perRunMaxCalls: 20 } });
  budget.startRun("r1");
  for (let i = 1; i <= 2; i++) {
    budget.reserve({ id: "c" + i, runId: "r1", kind: "task" });
    budget.record("c" + i, { status: "ok", tokens: { total: 1 } });
  }
  expectCode(() => budget.reserve({ id: "c3", runId: "r1", kind: "task" }), "overall_call_cap");
  rmSync(dir, { recursive: true, force: true });
}

// 10-minute per-run wall clock.
{
  const { dir, path } = temp();
  let now = at("2026-12-07T00:00:00Z");
  const budget = new J2Budget(path, { now: () => now });
  budget.startRun("r1");
  now += 600001;
  expectCode(() => budget.reserve({ id: "late", runId: "r1", kind: "task" }), "per_run_wall_clock");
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
  expectCode(() => budget.reserve({ id: "late", runId: "r2", kind: "task" }), "overall_wall_clock");
  rmSync(dir, { recursive: true, force: true });
}

// Missing usage is counted as estimated and marked unknown, never zero.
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

console.log("J2_BUDGET_SELFTEST_PASS");
