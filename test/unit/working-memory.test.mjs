import test from "node:test";
import assert from "node:assert/strict";
import { AgentState } from "../../core/state/store.mjs";
import { markCompacted, transitionNeed, transitionTask, trimWorkingMemory } from "../../core/state/working-memory.mjs";
import { makeConfig, makeFact } from "../helpers.mjs";

test("need state machine rejects illegal transitions and allows partial closure", () => {
  const need = { status: "open" };
  transitionNeed(need, "partially_satisfied");
  assert.equal(need.status, "partially_satisfied");
  transitionNeed(need, "satisfied");
  assert.throws(() => transitionNeed(need, "open"), /illegal/);
  assert.throws(() => transitionNeed({ status: "open" }, "bogus"), /invalid/);
});

test("task state machine models scheduled->ready->consumed", () => {
  const task = { status: "scheduled" };
  transitionTask(task, "running");
  transitionTask(task, "ready");
  transitionTask(task, "consumed");
  assert.throws(() => transitionTask(task, "ready"), /illegal/);
});

test("compaction marks injection records and removes seqs", () => {
  const state = new AgentState("s", makeConfig());
  state.injections.set("i1", { id: "i1", messageId: "m1", facts: [] });
  state.injectedSeqs.set("m1", 5);
  state.injectedSeqs.set("m2", 20);
  assert.equal(markCompacted(state, 1, 10), 1);
  assert.equal(state.injections.get("i1").compacted, true);
  assert.equal(state.injectedSeqs.has("m1"), false);
  assert.equal(state.injectedSeqs.has("m2"), true);
});

test("fact trim evicts oldest unused but keeps injected facts", () => {
  const config = makeConfig({ limits: { maxFactsTracked: 2, maxNeeds: 16, maxCandidates: 64, maxInjectionRecords: 256 } });
  const state = new AgentState("s", config);
  const f1 = makeFact({ id: "f1" }); f1.lastUsedStep = 1;
  const f2 = makeFact({ id: "f2" }); f2.lastUsedStep = 2;
  const f3 = makeFact({ id: "f3" }); f3.lastUsedStep = 3;
  state.facts.set("f1", f1); state.facts.set("f2", f2); state.facts.set("f3", f3);
  state.injections.set("i", { facts: [{ id: "f1" }] });
  trimWorkingMemory(state, config);
  assert.equal(state.facts.has("f1"), true, "injected fact must not be evicted");
  assert.equal(state.facts.size <= 2, true);
});
