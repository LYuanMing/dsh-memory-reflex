import test from "node:test";
import assert from "node:assert/strict";
import { MemoryReflexApp } from "../../core/runtime/app.mjs";
import { makeConfig, makeFact, makeNeed } from "../helpers.mjs";

test("F an async recall completing after compaction cannot merge into the new epoch", async () => {
  let scheduled = null;
  const recall = {
    schedule(args) {
      scheduled = args;
      return { taskId: "recall-f", promise: Promise.resolve({ ok: true }) };
    }
  };
  const decisionLogger = { records: [], write(kind, fields = {}) { this.records.push({ kind, ...fields }); } };
  const app = new MemoryReflexApp({ get: () => null }, makeConfig(), { recall, decisionLogger });
  const agent = { id: "session-f" };
  await app.onAgentCreated(agent, "startup");
  app.setRuntimeInjection("session-f", true, "test");
  const state = app.store.get("session-f");
  const need = makeNeed({ id: "need-f", question: "TSCH 精确定时的时隙边界是多少？", entities: ["TSCH"] });
  state.needs.set(need.id, need);

  const handle = app.scheduleRecall({ state, need, mode: "active", reason: "test_inflight" });
  assert.ok(handle);
  assert.ok(scheduled?.onReady, "the scheduler must expose a ready callback");
  const epochAtSchedule = state.epoch;

  app.onSessionEvent({ id: agent.id }, { type: "compaction/start", seq: 30, data: { compactionId: "c-f", turn: 1 } });
  app.onSessionEvent({ id: agent.id }, {
    type: "compaction/summary", seq: 31,
    data: { compactionId: "c-f", summary: "The task continues; no fact body is retained here.", shadowedSeqs: [] }
  });
  app.onSessionEvent({ id: agent.id }, {
    type: "user/message", seq: 32,
    data: { surfaceOp: { op: "replace", startSeq: 1, endSeq: 2 }, sourceEventSeqs: [30, 31] }
  });
  app.onSessionEvent({ id: agent.id }, { type: "compaction/end", seq: 33, data: { compactionId: "c-f" } });
  assert.ok(state.epoch > epochAtSchedule, "compaction must advance the ContextEpoch");

  const late = makeFact({ id: "F-late", statement: "TSCH uses a 125 us slot boundary.", origin: "fact-api" });
  await scheduled.onReady({ facts: [], extraFacts: [late], result: { documents: [], items: [], errors: [] }, durationMs: 4, partial: false });
  assert.equal(state.candidates.has(need.id), false, "a stale async result must not create a candidate bucket");
  assert.equal(state.facts.has(late.id), false, "a stale async result must not be indexed");
  const stale = decisionLogger.records.find((row) => row.kind === "async_recall_stale");
  assert.ok(stale, "the stale result must be recorded, not silently discarded");
  assert.match(JSON.stringify(stale), /task_boundary_changed/);
});
