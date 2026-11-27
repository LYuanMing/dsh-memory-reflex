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

test("http calls per need are capped", () => {
  const b = new BudgetController(makeConfig(), { contextWindow: 100000 });
  b.reserveHttp("s", "n");
  b.reserveHttp("s", "n");
  b.reserveHttp("s", "n");
  assert.throws(() => b.reserveHttp("s", "n"), /httpCallsPerNeed/);
});
