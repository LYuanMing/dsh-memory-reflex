import test from "node:test";
import assert from "node:assert/strict";
import { InjectionTransactions } from "../../core/inject/transaction.mjs";

test("prepared -> submitted -> persisted", () => {
  const t = new InjectionTransactions({ pendingTtlSteps: 2 });
  const txn = t.prepare({ sessionId: "s", need: { id: "n1" }, facts: [{ id: "F001" }], tokens: 100, step: 1, turn: 1, text: "x", messageId: "m1" });
  assert.equal(txn.state, "prepared");
  assert.equal(t.submitted("m1").state, "submitted");
  const p = t.persisted({ messageId: "m1", seq: 7 });
  assert.equal(p.state, "persisted");
  assert.equal(p.seq, 7);
});

test("expire returns only unpersisted transactions past ttl", () => {
  const t = new InjectionTransactions({ pendingTtlSteps: 2 });
  t.prepare({ sessionId: "s", need: { id: "n1" }, facts: [], tokens: 10, step: 1, turn: 1, text: "a", messageId: "m1" });
  t.prepare({ sessionId: "s", need: { id: "n2" }, facts: [], tokens: 10, step: 1, turn: 1, text: "b", messageId: "m2" });
  t.persisted({ messageId: "m2", seq: 3 });
  assert.equal(t.expire(4).length, 1);
  assert.equal(t.byMessageId.has("m1"), false);
  assert.equal(t.byMessageId.has("m2"), true);
});
