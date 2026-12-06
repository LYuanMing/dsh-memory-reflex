import test from "node:test";
import assert from "node:assert/strict";
import { SessionKnowledge } from "../../core/state/session-knowledge.mjs";
import { canonicalAssertionKey } from "../../core/facts/identity.mjs";
import { coverageSignature, renderedCoverageSignature } from "../../core/facts/coverage.mjs";
import { ContextKnowledge, contextUnitsFromMessages } from "../../core/context/awareness.mjs";

function fact(over = {}) {
  return {
    id: "F" + (over.nativeId ?? "F001"),
    nativeId: "F001",
    sourceUri: "viking://user/admin/memories/topics/alpha/device.md",
    scopeUri: "viking://user/admin/memories/topics/alpha/",
    statement: "the watchdog timeout is 30000 ms",
    evidenceLevel: "verified",
    revision: "rev-1",
    ...over
  };
}

function context(text) {
  return new ContextKnowledge({
    units: contextUnitsFromMessages([{ id: "m1", role: "user", source: { kind: "user" }, content: [{ text }] }])
  });
}

test("same statement with a new condition is not fully known", () => {
  const knowledge = new SessionKnowledge({ sessionId: "s1" });
  knowledge.add({ id: "t1" }, [fact()]);
  const candidate = fact({ conditions: ["only when the device is cold booting"] });
  const assessed = knowledge.assess(candidate);
  assert.equal(assessed.known, false);
  assert.equal(assessed.coverage, "condition_missing");
  assert.equal(assessed.reason, "conditions_changed");
  assert.ok(assessed.changes.some((c) => c.field === "conditions"));
});

test("same statement with an added exception is only partially known", () => {
  const knowledge = new SessionKnowledge({ sessionId: "s1" });
  knowledge.add({ id: "t1" }, [fact()]);
  const assessed = knowledge.assess(fact({ exceptions: ["does not apply to rev 2"] }));
  assert.equal(assessed.known, false);
  assert.equal(assessed.coverage, "partially_known");
  assert.equal(assessed.reason, "exceptions_changed");
});

test("recommendation versus measured evidence is a substantive evidence change", () => {
  const knowledge = new SessionKnowledge({ sessionId: "s1" });
  knowledge.add({ id: "t1" }, [fact({ evidenceLevel: "unverified", tags: ["建议"] })]);
  const assessed = knowledge.assess(fact({ evidenceLevel: "verified", tags: ["实测"] }));
  assert.equal(assessed.known, false);
  assert.equal(assessed.coverage, "evidence_insufficient");
  assert.equal(assessed.reason, "evidence_changed");
});

test("assumption versus verified result is not suppressed", () => {
  const knowledge = new SessionKnowledge({ sessionId: "s1" });
  knowledge.add({ id: "t1" }, [fact({ evidenceLevel: "assumption" })]);
  const assessed = knowledge.assess(fact({ evidenceLevel: "verified" }));
  assert.equal(assessed.known, false);
  assert.equal(assessed.reason, "evidence_changed");
});

test("a format-only revision with an equal semantic signature is still known", () => {
  const knowledge = new SessionKnowledge({ sessionId: "s1" });
  knowledge.add({ id: "t1" }, [fact({ revision: "rev-1" })]);
  assert.equal(knowledge.isKnown(fact({ revision: "rev-2" })), true);
});

test("a shared factUid with a different assertion does not cover its sibling", () => {
  const knowledge = new SessionKnowledge({ sessionId: "s1" });
  knowledge.add({ id: "t1" }, [fact({ factUid: "uid-shared" })]);
  assert.equal(knowledge.isKnown(fact({ factUid: "uid-shared", statement: "the watchdog timeout applies to cold boot" })), false);
});

test("an explicit uri equal to the scope is still not a source identity", () => {
  const scope = "viking://user/admin/memories/topics/openviking/";
  const a = fact({ sourceUri: undefined, uri: scope, scopeUri: scope, statement: "同一句话。" });
  assert.equal(canonicalAssertionKey(a), null);
});

test("a directory prefix above the scope is not a source identity", () => {
  const scope = "viking://user/admin/memories/topics/openviking/";
  const a = fact({ sourceUri: undefined, uri: "viking://user/admin/memories/topics/", scopeUri: scope, statement: "同一句话。" });
  assert.equal(canonicalAssertionKey(a), null);
});

test("scopeUri alone is not a source identity", () => {
  const a = fact({ sourceUri: undefined, scopeUri: "viking://user/admin/memories/topics/openviking/", statement: "同一句话。" });
  const b = fact({ sourceUri: undefined, scopeUri: "viking://user/admin/memories/topics/openviking/", statement: "同一句话。" });
  assert.equal(canonicalAssertionKey(a), null);
  const knowledge = new SessionKnowledge({ sessionId: "s" });
  assert.equal(knowledge.add({ id: "t" }, [a]), 0);
  assert.equal(knowledge.isKnown(b), false);
});

test("explicit topicUri remains an explicit source claim", () => {
  const a = fact({ sourceUri: undefined, topicUri: "viking://user/admin/memories/topics/alpha/device.md", statement: "same" });
  const b = fact({ sourceUri: undefined, topicUri: "viking://user/admin/memories/topics/alpha/device.md", statement: "same" });
  assert.equal(canonicalAssertionKey(a), canonicalAssertionKey(b));
  assert.notEqual(canonicalAssertionKey(a), null);
});

test("a deterministic context unit can prove knowledge never injected by Reflex", () => {
  const knowledge = new SessionKnowledge({ sessionId: "s1" });
  const ctx = context("the watchdog timeout is 30000 ms");
  const assessed = knowledge.assess(fact(), { contextKnowledge: ctx });
  assert.equal(assessed.known, true);
  assert.equal(assessed.source, "effective_context");
  assert.equal(assessed.reason, "context_fully_known");
});

test("a context conflict overrides a positive ledger entry", () => {
  const knowledge = new SessionKnowledge({ sessionId: "s1" });
  knowledge.add({ id: "t1" }, [fact()]);
  const assessed = knowledge.assess(fact(), { contextKnowledge: context("the watchdog timeout is 60000 ms") });
  assert.equal(assessed.known, false);
  assert.equal(assessed.coverage, "conflicted");
  assert.equal(assessed.source, "effective_context");
});

test("pressure is a recheck signal, not proof of loss", () => {
  const knowledge = new SessionKnowledge({ sessionId: "s1" });
  knowledge.add({ id: "t1" }, [fact()]);
  const ctx = context("the watchdog timeout is 30000 ms");
  const assessed = knowledge.assess(fact(), { pressureRatio: 0.9, contextKnowledge: ctx });
  assert.equal(assessed.known, true);
  assert.equal(assessed.reason, "context_fully_known_under_pressure");
});

test("an evicted ledger entry is unknown, not silently absent", () => {
  const knowledge = new SessionKnowledge({ sessionId: "s1", maxRecords: 1 });
  const first = fact();
  knowledge.add({ id: "t1" }, [first]);
  knowledge.add({ id: "t2" }, [fact({ nativeId: "F002", sourceUri: "viking://user/admin/memories/topics/beta/device.md", statement: "the watchdog reset is 5 s" })]);
  const assessed = knowledge.assess(first);
  assert.equal(assessed.known, false);
  assert.equal(assessed.coverage, "visibility_unknown");
  assert.equal(assessed.reason, "ledger_evicted");
  assert.equal(knowledge.summary().evicted, 1);
});

test("omitted statement and conditions are not counted as rendered coverage", () => {
  const full = fact({ conditions: ["cold boot", "battery only"], exceptions: ["not rev 2"] });
  const rendered = renderedCoverageSignature(full, {
    statementVisible: false,
    conditions: ["cold boot"],
    exceptions: [],
    evidenceLevel: true,
    evidenceStatus: true,
    lifecycleStatus: true
  });
  assert.equal(rendered.statement, "");
  assert.deepEqual(rendered.conditions, ["cold boot"]);
  assert.deepEqual(rendered.exceptions, []);
});

test("a candidate with conditions that were not rendered is not fully known", () => {
  const knowledge = new SessionKnowledge({ sessionId: "s1" });
  const full = fact({ conditions: ["cold boot", "battery only"] });
  // The injected message rendered only the first condition. The second one was
  // in the fact metadata but never visible to the model.
  knowledge.add({ id: "t1", facts: [{ ...full, renderedCoverage: {
    statementVisible: true, conditions: ["cold boot"], exceptions: [],
    evidenceLevel: true, evidenceStatus: true, lifecycleStatus: true
  } }] });
  const assessed = knowledge.assess(full);
  assert.equal(assessed.known, false);
  assert.equal(assessed.coverage, "condition_missing");
  assert.equal(assessed.reason, "conditions_changed");
});

test("the semantic signature is stable and ignores revision", () => {
  const a = coverageSignature(fact({ revision: "r1" }));
  const b = coverageSignature(fact({ revision: "r2" }));
  assert.deepEqual(a, b);
});
