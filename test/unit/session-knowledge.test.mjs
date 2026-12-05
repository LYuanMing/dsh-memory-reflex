import test from "node:test";
import assert from "node:assert/strict";
import { normalizeConfig } from "../../core/config/schema.mjs";
import { SessionKnowledge } from "../../core/state/session-knowledge.mjs";
import { mergeRanked } from "../../core/retrieval/rank.mjs";

function fact(over = {}) {
  return {
    id: "F" + (over.nativeId ?? "F001"),
    nativeId: "F001",
    sourceUri: "viking://user/admin/memories/topics/alpha/device.md",
    scopeUri: "viking://user/admin/memories/topics/alpha/",
    statement: "the watchdog timeout is 30000 ms",
    revision: "rev-1",
    ...over
  };
}

test("session dedup requires deterministic context awareness", () => {
  assert.equal(normalizeConfig({ scope: { project: "x" } }).sessionDedup.enabled, false);
  assert.throws(
    () => normalizeConfig({ scope: { project: "x" }, sessionDedup: { enabled: true } }),
    /requires context.awareness.enabled/
  );
  assert.doesNotThrow(() => normalizeConfig({
    scope: { project: "x" },
    context: { awareness: { enabled: true } },
    sessionDedup: { enabled: true }
  }));
  assert.throws(
    () => normalizeConfig({ scope: { project: "x" }, sessionDedup: { requestEvidence: "verified" } }),
    /surface_inferred|unverified/
  );
});

test("the same local F id in two topics is not the same assertion", () => {
  const knowledge = new SessionKnowledge({ sessionId: "s1" });
  knowledge.add({ id: "t1", seq: 1 }, [fact()]);
  const other = fact({ sourceUri: "viking://user/admin/memories/topics/beta/" });
  assert.equal(knowledge.isKnown(other), false);
  assert.equal(knowledge.coverageOf(other), "unknown");
  assert.equal(knowledge.summary().uniqueAssertions, 1);
});

test("a revision change without a statement change is still known", () => {
  const knowledge = new SessionKnowledge({ sessionId: "s1" });
  knowledge.add({ id: "t1", seq: 1 }, [fact({ revision: "rev-1" })]);
  assert.equal(knowledge.isKnown(fact({ revision: "rev-2" })), true);
  assert.equal(knowledge.summary().fully_known, 1);
});

test("a changed statement is a different assertion", () => {
  const knowledge = new SessionKnowledge({ sessionId: "s1" });
  knowledge.add({ id: "t1", seq: 1 }, [fact()]);
  const changed = fact({ statement: "the watchdog timeout is 60000 ms", revision: "rev-2" });
  assert.equal(knowledge.isKnown(changed), false);
});

test("one factUid with two assertions does not cover the second statement", () => {
  const knowledge = new SessionKnowledge({ sessionId: "s1" });
  knowledge.add({ id: "t1", seq: 1 }, [fact({ factUid: "uid-shared" })]);
  const sibling = fact({ factUid: "uid-shared", statement: "the watchdog timeout applies only to cold boot" });
  assert.equal(knowledge.isKnown(sibling), false);
});

test("high context pressure degrades coverage to visibility_unknown", () => {
  const knowledge = new SessionKnowledge({ sessionId: "s1" });
  knowledge.add({ id: "t1", seq: 1 }, [fact()]);
  assert.equal(knowledge.isKnown(fact(), { pressureRatio: 0.84 }), true);
  const assessed = knowledge.assess(fact(), { pressureRatio: 0.9 });
  assert.equal(assessed.known, false);
  assert.equal(assessed.coverage, "visibility_unknown");
  assert.equal(assessed.reason, "context_pressure");
});

test("compaction makes the assertion visibility_unknown, not silently known", () => {
  const knowledge = new SessionKnowledge({ sessionId: "s1" });
  knowledge.add({ id: "t1", seq: 10, needIds: ["n1", "n2"] }, [fact()]);
  assert.equal(knowledge.isKnown(fact()), true);
  assert.equal(knowledge.markCompacted(1, 20, 3), 1);
  const assessed = knowledge.assess(fact());
  assert.equal(assessed.known, false);
  assert.equal(assessed.coverage, "visibility_unknown");
  assert.equal(assessed.reason, "not_currently_visible");
  assert.equal(knowledge.summary().visibility_unknown, 1);
});

test("a compacted tombstone survives hydrate", () => {
  const restored = new SessionKnowledge({ sessionId: "s1" });
  restored.hydrate([{ id: "t1", seq: 10, compacted: true, facts: [fact()] }]);
  assert.equal(restored.summary().records, 1);
  assert.equal(restored.isKnown(fact()), false);
  assert.equal(restored.coverageOf(fact()), "visibility_unknown");
});

test("shadow knowledge cannot suppress a real session need", () => {
  const real = new SessionKnowledge({ sessionId: "s1" });
  const shadow = new SessionKnowledge({ sessionId: "shadow:s1" });
  shadow.add({ id: "shadow-1" }, [fact()], { visible: true });
  assert.equal(shadow.isKnown(fact()), true);
  assert.equal(real.isKnown(fact()), false);
});

test("multi-need ownership is retained and the index is bounded", () => {
  const knowledge = new SessionKnowledge({ sessionId: "s1", maxRecords: 2 });
  knowledge.add({ id: "t1", needIds: ["n1", "n2"] }, [fact()]);
  assert.deepEqual(knowledge.records[0].needIds, ["n1", "n2"]);
  knowledge.add({ id: "t2" }, [fact({ sourceUri: "viking://user/admin/memories/topics/beta/" })]);
  knowledge.add({ id: "t3" }, [fact({ sourceUri: "viking://user/admin/memories/topics/gamma/" })]);
  const summary = knowledge.summary();
  assert.equal(summary.records, 2);
  assert.equal(summary.uniqueAssertions, 2);
  assert.equal(knowledge.isKnown(fact()), false);
});

test("unverified evidence is visible but not fully known", () => {
  const knowledge = new SessionKnowledge({ sessionId: "s1" });
  knowledge.add({ id: "t1", seq: 1, requestEvidence: "unverified" }, [fact()]);
  assert.equal(knowledge.isKnown(fact()), false);
  assert.equal(knowledge.coverageOf(fact()), "visibility_unknown");
});

test("verified evidence requires explicit isolated observation", () => {
  const knowledge = new SessionKnowledge({ sessionId: "s1", requestEvidence: "verified" });
  knowledge.add({ id: "t1", seq: 1, requestEvidence: "verified" }, [fact()]);
  assert.equal(knowledge.records[0].requestEvidence, "surface_inferred");
  knowledge.add({ id: "t2", seq: 2 }, [fact({ sourceUri: "viking://user/admin/memories/topics/beta/" })], { requestEvidence: "verified", verifiedEvidence: true });
  assert.equal(knowledge.records.find((r) => r.txnId === "t2").requestEvidence, "verified");
});

test("candidate merge keeps F001 from two topics as two assertions", () => {
  const need = { id: "n1", question: "watchdog timeout", entities: ["watchdog"], gap: { type: "parameter" }, structure: {} };
  const a = fact({ sourceUri: "viking://user/admin/memories/topics/alpha/" });
  const b = fact({ sourceUri: "viking://user/admin/memories/topics/beta/" });
  const merged = mergeRanked([], [a, b], { max: 10, need });
  assert.equal(merged.length, 2);
  assert.notEqual(merged[0].sourceUri, merged[1].sourceUri);
});

test("knowledge without a canonical source URI is never merged or suppressed", () => {
  const a = fact({ sourceUri: "", scopeUri: "", statement: "同一句。" });
  const b = fact({ sourceUri: "", scopeUri: "", statement: "同一句。" });
  const knowledge = new SessionKnowledge({ sessionId: "s" });
  assert.equal(knowledge.add({ id: "t", facts: [a] }, [a]), 0);
  assert.equal(knowledge.isKnown(b), false);
});
