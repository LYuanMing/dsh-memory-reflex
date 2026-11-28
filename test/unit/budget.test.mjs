import test from "node:test";
import assert from "node:assert/strict";
import { BudgetController } from "../../core/budget/controller.mjs";
import { makeConfig } from "../helpers.mjs";

test("per-injection cap", () => {
  const b = new BudgetController(makeConfig(), { contextWindow: 100000 });
  assert.throws(() => b.reserveInjection({ sessionId: "s", txnId: "t", tokens: 601, turn: 1, step: 1 }), /maxTokensPerInjection/);
});

test("turn cap counts pending reservations", () => {
  const b = new BudgetController(makeConfig(), { contextWindow: 100000 });
  b.reserveInjection({ sessionId: "s", txnId: "t1", tokens: 600, turn: 1, step: 1 });
  b.reserveInjection({ sessionId: "s", txnId: "t2", tokens: 600, turn: 1, step: 2 });
  assert.throws(() => b.reserveInjection({ sessionId: "s", txnId: "t3", tokens: 1, turn: 1, step: 3 }), /maxTokensPerTurn/);
});

test("session cap is ratio of context window and pending counts", () => {
  const b = new BudgetController(makeConfig({ budgets: { sessionRatio: 0.03 } }), { contextWindow: 10000 });
  b.reserveInjection({ sessionId: "s", txnId: "t1", tokens: 200, turn: 1, step: 1 });
  b.commit("t1", "s");
  assert.throws(() => b.reserveInjection({ sessionId: "s", txnId: "t2", tokens: 200, turn: 1, step: 2 }), /sessionRatio/);
});

test("release returns budget", () => {
  const b = new BudgetController(makeConfig(), { contextWindow: 100000 });
  b.reserveInjection({ sessionId: "s", txnId: "t1", tokens: 600, turn: 1, step: 1 });
  b.release("t1", "s");
  assert.equal(b.pendingTokens("s"), 0);
  assert.doesNotThrow(() => b.reserveInjection({ sessionId: "s", txnId: "t2", tokens: 600, turn: 1, step: 1 }));
});

test("tier2 calls are capped per step and per turn", () => {
  const b = new BudgetController(makeConfig(), { contextWindow: 100000 });
  b.reserveTier2("s", 1, 1);
  assert.throws(() => b.reserveTier2("s", 1, 1), /tier2PerStep/);
  b.reserveTier2("s", 1, 2);
  b.reserveTier2("s", 1, 3);
  b.reserveTier2("s", 1, 4);
  assert.throws(() => b.reserveTier2("s", 1, 5), /tier2PerTurn/);
});

test("tier2 session cap survives a turn reset", () => {
  const b = new BudgetController(makeConfig({ budgets: { tier2PerTurn: 4, tier2PerSession: 2 } }), { contextWindow: 100000 });
  b.reserveTier2("s", 1, 1);
  b.reserveTier2("s", 2, 1);
  assert.throws(() => b.reserveTier2("s", 3, 1), /tier2PerSession/);
});

test("http calls per need are capped", () => {
  const b = new BudgetController(makeConfig(), { contextWindow: 100000 });
  b.reserveHttp("s", "n");
  b.reserveHttp("s", "n");
  b.reserveHttp("s", "n");
  assert.throws(() => b.reserveHttp("s", "n"), /httpCallsPerNeed/);
});

test("only one bounded sync backend call per turn", () => {
  const b = new BudgetController(makeConfig(), { contextWindow: 100000 });
  assert.equal(b.reserveSync("s", 1, "need-a"), 1);
  assert.throws(() => b.reserveSync("s", 1, "need-b"), /syncBackendCalls/);
  assert.equal(b.syncUsed("s"), 1);
  assert.equal(b.reserveSync("s", 2, "need-c"), 1, "a new turn gets a fresh sync allowance");
  assert.equal(b.syncUsed("s"), 1);
});
