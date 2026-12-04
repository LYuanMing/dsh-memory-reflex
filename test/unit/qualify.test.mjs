import test from "node:test";
import assert from "node:assert/strict";
import { qualifySelectedFacts, staleLifecycle } from "../../core/select/qualify.mjs";

const fact = (over = {}) => ({
  id: "F-index", nativeId: "F001", sourceUri: "viking://user/topic-verify/memories/topics/ovtest/alpha.md",
  scopeUri: "viking://user/topic-verify/memories/topics/ovtest/",
  statement: "Ollama 服务端 timeout=900 秒。", origin: "fact-index", ...over
});
const group = (facts, needId = "need-1") => ({ need: { id: needId }, facts });

test("a stale selected FactIndex row drops the whole group", async () => {
  const selected = fact();
  const out = await qualifySelectedFacts({
    groups: [group([selected])],
    resolve: async () => ({ facts: [{ lifecycleStatus: "superseded", eligibilityStatus: "ineligible" }] })
  });
  assert.equal(out.groups.length, 0);
  assert.equal(out.dropped.length, 1);
  assert.equal(out.dropped[0].factId, "F-index");
  assert.equal(out.changed, true);
});

test("a current selected row receives the resolved lifecycle", async () => {
  const selected = fact();
  const out = await qualifySelectedFacts({
    groups: [group([selected])],
    resolve: async () => ({ facts: [{ lifecycleStatus: "current", eligibilityStatus: "eligible",
      ksc: { knowledgeKey: "kk:test", assertionId: "asrt-1", lifecycle: { status: "current", basis: "explicit_authoritative" } } }] })
  });
  assert.equal(out.groups.length, 1);
  assert.equal(out.groups[0].facts[0].ksc.assertionId, "asrt-1");
  assert.equal(out.groups[0].facts[0].lifecycleStatus, "current");
  assert.equal(out.annotated, 1);
});

test("an unresolved or failed row is kept for the ordinary validity gate", async () => {
  const kept = await qualifySelectedFacts({ groups: [group([fact()])], resolve: async () => ({ facts: [] }) });
  assert.equal(kept.groups.length, 1);
  assert.equal(kept.changed, false);
  const failed = await qualifySelectedFacts({ groups: [group([fact()])], resolve: async () => { throw new Error("offline"); } });
  assert.equal(failed.groups.length, 1);
  assert.equal(failed.dropped.length, 0);
});

test("fact-api and already-qualified rows are not resolved again", async () => {
  let calls = 0;
  const out = await qualifySelectedFacts({
    groups: [group([fact({ origin: "fact-api" }), fact({ ksc: { assertionId: "asrt-x" } })])],
    resolve: async () => { calls++; return { facts: [] }; }
  });
  assert.equal(calls, 0);
  assert.equal(out.groups[0].facts.length, 2);
});

test("staleLifecycle recognises ineligible and successor rows", () => {
  assert.equal(staleLifecycle({ lifecycleStatus: "superseded" }), true);
  assert.equal(staleLifecycle({ eligibilityStatus: "ineligible" }), true);
  assert.equal(staleLifecycle({ ksc: { supersession: { supersededBy: ["asrt-2"] } } }), true);
  assert.equal(staleLifecycle({ lifecycleStatus: "current", eligibilityStatus: "eligible" }), false);
});
