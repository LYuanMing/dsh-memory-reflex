import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { CallBudget, CallBudgetExceeded } from "../../eval/lib/call-budget.mjs";

const tempLedger = () => join(mkdtempSync(join(tmpdir(), "reflex-budget-")), "ledger.json");

test("allows exactly the configured number of calls and blocks the next", () => {
  const path = tempLedger();
  const budget = new CallBudget(path, { policy: { maxCalls: 2, maxTokens: 1000 } });
  budget.reserve({ id: "c1", kind: "semantic" });
  budget.record("c1", { status: "ok", tokens: { total: 10 } });
  budget.reserve({ id: "c2", kind: "semantic" });
  budget.record("c2", { status: "ok", tokens: { total: 10 } });
  assert.equal(budget.canStart().code, "call_cap");
  assert.throws(() => budget.reserve({ id: "c3", kind: "semantic" }), (err) => err instanceof CallBudgetExceeded && err.code === "call_cap");
  assert.equal(budget.usedCalls(), 2);
});

test("failed calls count and missing usage is unknown, never zero", () => {
  const path = tempLedger();
  const budget = new CallBudget(path, { policy: { maxCalls: 20, maxTokens: 1000 } });
  budget.reserve({ id: "bad", kind: "semantic", estimatedTokens: 120 });
  budget.record("bad", { status: "failed", detail: "timeout" });
  const t = budget.totals();
  assert.equal(t.calls, 1);
  assert.equal(t.committedTokens, 120);
  assert.equal(t.unknownTokenCalls, 1);
  assert.equal(t.totalUsageVerified, false);
});

test("duplicate call id is rejected instead of double counting", () => {
  const path = tempLedger();
  const budget = new CallBudget(path, { policy: { maxCalls: 20, maxTokens: 1000 } });
  budget.reserve({ id: "same", kind: "semantic" });
  assert.throws(() => budget.reserve({ id: "same", kind: "semantic" }), (err) => err.code === "duplicate_id");
  assert.equal(budget.usedCalls(), 1);
});

test("token cap blocks a call even when call slots remain", () => {
  const path = tempLedger();
  const budget = new CallBudget(path, { policy: { maxCalls: 20, maxTokens: 1000 } });
  budget.reserve({ id: "c1", kind: "semantic" });
  budget.record("c1", { status: "ok", tokens: { total: 900 } });
  assert.equal(budget.canStart({ estimatedTokens: 101 }).code, "token_cap");
  assert.throws(() => budget.reserve({ id: "c2", kind: "semantic", estimatedTokens: 101 }), (err) => err.code === "token_cap");
});

test("reserved calls count before a response and survive reload", () => {
  const path = tempLedger();
  const first = new CallBudget(path, { policy: { maxCalls: 20, maxTokens: 1000 } });
  first.reserve({ id: "inflight", kind: "semantic", estimatedTokens: 400 });
  assert.equal(first.totals().committedTokens, 400);
  const second = CallBudget.load(path);
  assert.equal(second.usedCalls(), 1);
  assert.equal(second.totals().reservedTokens, 400);
  assert.equal(JSON.parse(readFileSync(path, "utf8")).calls[0].status, "reserved");
});

test("observed totals can be marked verified only explicitly", () => {
  const path = tempLedger();
  const budget = new CallBudget(path, { policy: { maxCalls: 20, maxTokens: 1000 } });
  budget.reserve({ id: "c1", kind: "semantic" });
  budget.record("c1", { status: "ok", tokens: { total: 10 } });
  assert.equal(budget.totals().totalUsageVerified, false);
  budget.setVerification("all_calls_observed", true);
  assert.equal(budget.totals().totalUsageVerified, true);
});
