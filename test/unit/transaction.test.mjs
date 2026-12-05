import test from "node:test";
import assert from "node:assert/strict";
import { InjectionTransactions } from "../../core/inject/transaction.mjs";
import { InjectionLedger } from "../../core/inject/ledger.mjs";

test("prepared -> submitted -> persisted", () => {
  const t = new InjectionTransactions({ pendingTtlSteps: 2 });
  const txn = t.prepare({ sessionId: "s", need: { id: "n1" }, facts: [{ id: "F001" }], tokens: 100, step: 1, turn: 1, text: "x", messageId: "m1" });
  assert.equal(txn.state, "prepared");
  assert.equal(t.submitted("m1").state, "submitted");
  const p = t.persisted({ messageId: "m1", seq: 7 });
  assert.equal(p.state, "persisted");
  assert.equal(p.seq, 7);
  assert.equal(t.persisted({ messageId: "m1", seq: 8 }), null, "second persisted is idempotent");
  assert.equal(t.submitted("m1").state, "persisted", "submitted cannot regress persisted");
});

test("prepared transactions keep the fact identity consumers need", () => {
  const t = new InjectionTransactions({ pendingTtlSteps: 2 });
  const txn = t.prepare({
    sessionId: "s", need: { id: "n1" }, tokens: 10, step: 1, turn: 1, text: "x", messageId: "m1",
    facts: [{
      id: "Fabc123", nativeId: "F001", factUid: "uid-1", statement: "必须释放 COM15。",
      evidenceLevel: "verified", evidenceStatus: "verified", assertionType: "assertion",
      sourceUri: "viking://user/admin/memories/topics/test-project/a.md",
      scopeUri: "viking://user/admin/memories/topics/test-project/", revision: "rev-1",
      docRevision: "doc-1", apiGeneration: "g1", entities: ["COM15"], conditions: ["v1.4"], exceptions: []
    }]
  });
  assert.equal(txn.facts[0].nativeId, "F001");
  assert.equal(txn.facts[0].revision, "rev-1");
  assert.equal(txn.facts[0].factUid, "uid-1");
  assert.deepEqual(txn.facts[0].entities, ["COM15"]);
  assert.deepEqual(txn.facts[0].conditions, ["v1.4"]);
});

test("a multi-need transaction keeps every charged need", () => {
  const t = new InjectionTransactions();
  const txn = t.prepare({
    sessionId: "s", need: { id: "n1" }, needs: [{ id: "n1" }, { id: "n2" }],
    facts: [], tokens: 10, step: 1, turn: 1, text: "x", messageId: "m1"
  });
  assert.equal(txn.needId, "n1");
  assert.deepEqual(txn.needIds, ["n1", "n2"]);
  const ledger = new InjectionLedger();
  const record = ledger.commit({ ...txn, seq: 4 });
  assert.equal(record.needId, "n1");
  assert.deepEqual(record.needIds, ["n1", "n2"]);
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
