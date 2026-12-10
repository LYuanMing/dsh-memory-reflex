import test from "node:test";
import assert from "node:assert/strict";
import { SessionTaskModel } from "../../core/session/task-model.mjs";
import { generatePredictiveNeeds } from "../../core/session/predictive-needs.mjs";
import { RollingCandidatePool } from "../../core/session/candidate-pool.mjs";
import { CompactionTracker, evaluateRetention } from "../../core/session/context-epoch.mjs";

function fact(id, statement, extra = {}) {
  return {
    id,
    nativeId: id,
    factUid: "uid-" + id,
    topicUri: "viking://user/test/memories/topics/reflex2/topic.md",
    sourceUri: "viking://user/test/memories/topics/reflex2/topic.md",
    statement,
    evidenceLevel: "observed",
    evidenceStatus: "verified",
    lifecycleStatus: "current",
    conditions: {},
    exceptions: [],
    revision: "r1",
    ...extra
  };
}

test("SessionTaskModel builds from one user message without inventing a goal", () => {
  const model = new SessionTaskModel({ sessionId: "s1" });
  model.applyUserMessage("调查 HI2821 的射频能力，判断能否支持 TSCH。必须保留证据。");
  const snap = model.snapshot();
  assert.match(snap.primaryGoal, /HI2821/);
  assert.ok(snap.entities.some((item) => /HI2821/i.test(item)));
  assert.ok(snap.constraints.some((item) => /必须保留证据/.test(item)));
  assert.equal(snap.version, 1);
  assert.equal(snap.sessionId, "s1");
});

test("SessionTaskModel applies a historical message id only once", () => {
  const model = new SessionTaskModel({ sessionId: "s1" });
  model.applyUserMessage("调查 HI2821 的射频能力。", { messageId: "u1" });
  const v1 = model.snapshot().version;
  model.applyUserMessage("调查 HI2821 的射频能力。", { messageId: "u1" });
  assert.equal(model.snapshot().version, v1);
  model.applyAssistantMessage({ role: "assistant", content: [{ type: "text", text: "计划\n1. 阅读手册\n2. 分析时序" }] }, { messageId: "a1" });
  const v2 = model.snapshot().version;
  model.applyAssistantMessage({ role: "assistant", content: [{ type: "text", text: "计划\n1. 阅读手册\n2. 分析时序" }] }, { messageId: "a1" });
  assert.equal(model.snapshot().version, v2);
});

test("SessionTaskModel preserves the previous goal on an explicit correction", () => {
  const model = new SessionTaskModel({ sessionId: "s1" });
  model.applyUserMessage("先分析 HI2821 的功耗。");
  const before = model.snapshot().primaryGoal;
  model.applyUserMessage("不对，目标改为分析 HI2821 的射频时序。");
  const after = model.snapshot();
  assert.notEqual(after.primaryGoal, before);
  assert.ok(after.previousGoals.some((item) => item.goal === before));
  assert.ok(after.version >= 2);
});

test("a routine tool failure updates the step but does not replace the primary goal", () => {
  const model = new SessionTaskModel({ sessionId: "s1" });
  model.applyUserMessage("调查 HI2821 是否支持 TSCH。");
  const goal = model.snapshot().primaryGoal;
  model.applyToolResult({ tool: "read_file", outcome: "error", text: "ENOENT: missing file", failureClass: "routine" });
  const snap = model.snapshot();
  assert.equal(snap.primaryGoal, goal);
  assert.match(snap.currentStep, /read_file/);
  assert.equal(snap.openQuestions.length, 0);
});

test("two SessionTaskModel instances stay isolated", () => {
  const a = new SessionTaskModel({ sessionId: "a" });
  const b = new SessionTaskModel({ sessionId: "b" });
  a.applyUserMessage("调查 HI2821 的射频能力。");
  b.applyUserMessage("修复 worker 的锁竞争。");
  assert.match(a.snapshot().primaryGoal, /HI2821/);
  assert.match(b.snapshot().primaryGoal, /worker/);
  assert.ok(!a.snapshot().primaryGoal.includes("worker"));
});

test("predictive Needs are bounded, sourced and cover feasibility/timing/protocol gaps", () => {
  const model = new SessionTaskModel({ sessionId: "s1" });
  model.applyUserMessage("调查 HI2821 的射频能力，分析它能否支持 TSCH，需要时序、时钟同步和协议调度知识。");
  const needs = generatePredictiveNeeds({ taskModel: model.snapshot(), step: 2, epoch: 0, maxNeeds: 6 });
  assert.ok(needs.length > 0 && needs.length <= 6);
  assert.ok(needs.every((need) => need.source?.kind === "predictive"));
  assert.ok(needs.every((need) => need.layer === "task" && need.status === "open"));
  assert.ok(needs.some((need) => need.gap.type === "condition"));
  assert.ok(needs.some((need) => need.gap.type === "parameter"));
  assert.ok(needs.some((need) => /TSCH|协议|时序|时钟/.test(need.question)));
  const ids = new Set(needs.map((need) => need.id));
  assert.equal(ids.size, needs.length);
});

test("RollingCandidatePool deduplicates by canonical fact and keeps origins", () => {
  const pool = new RollingCandidatePool({ sessionId: "s1" });
  const f = fact("F001", "timeout is 300 ms", { topicUri: "viking://user/test/memories/topics/a.md" });
  pool.add(f, { origin: "predictive", needId: "p1", relevance: 0.4 });
  pool.add(f, { origin: "recovery", needId: "r1", relevance: 0.8 });
  const snap = pool.snapshot();
  assert.equal(snap.length, 1);
  assert.deepEqual(snap[0].origins.sort(), ["predictive", "recovery"]);
  assert.equal(snap[0].relevance, 0.8);
  assert.deepEqual(snap[0].relatedNeedIds.sort(), ["p1", "r1"]);
});

test("RollingCandidatePool evaluates, serves, expires and separates sessions", () => {
  const pool = new RollingCandidatePool({ sessionId: "s1", ttlSteps: 5, softLimit: 4 });
  const f1 = fact("F001", "HI2821 rx window is 8.75 ms", { topicUri: "viking://user/test/memories/topics/a.md" });
  const f2 = fact("F002", "worker lock uses a pid file", { topicUri: "viking://user/test/memories/topics/b.md" });
  pool.add(f1, { origin: "active", needId: "n1", step: 1 });
  pool.add(f2, { origin: "active", needId: "n2", step: 1 });
  pool.evaluate({
    taskModel: { primaryGoal: "调查 HI2821 的射频窗口", entities: ["HI2821"], subGoals: [], openQuestions: [], currentStep: "" },
    needs: [{ id: "n1", status: "open", question: "HI2821 的 RX window 是多少？", entities: ["HI2821"] }],
    step: 2
  });
  const candidates = pool.candidatesForNeed({ id: "n1", question: "HI2821 的 RX window 是多少？", entities: ["HI2821"] });
  assert.ok(candidates.length >= 1);
  assert.equal(candidates[0].fact.id, "F001");
  const pruned = pool.prune({ step: 20, ttlSteps: 5 });
  assert.ok(pruned.expired >= 1);
  // A candidate linked to an open Need is task-protected; an unrelated one is
  // still expires. Clearing the need lets normal TTL apply to both.
  const afterPrune = pool.snapshot();
  assert.equal(afterPrune.find((entry) => entry.factUid === "uid-F001").status, "qualified");
  assert.equal(afterPrune.find((entry) => entry.factUid === "uid-F002").status, "expired");
  pool.evaluate({
    taskModel: { primaryGoal: "调查 HI2821 的射频窗口", entities: ["HI2821"], subGoals: [], openQuestions: [], currentStep: "" },
    needs: [], step: 21
  });
  pool.prune({ step: 22, ttlSteps: 5 });
  assert.ok(pool.snapshot().every((entry) => entry.status === "expired"));
  const other = new RollingCandidatePool({ sessionId: "s2" });
  assert.equal(other.stats().size, 0);
});

test("RollingCandidatePool marks superseded candidates and keeps why-entered history", () => {
  const pool = new RollingCandidatePool({ sessionId: "s1" });
  const f = fact("F001", "timeout is 300 ms");
  const entry = pool.add(f, { origin: "predictive", needId: "p1", why: "task feasibility", step: 1 });
  pool.mark(entry, "superseded", "newer assertion exists");
  const snap = pool.snapshot()[0];
  assert.equal(snap.status, "superseded");
  assert.ok(snap.whyEntered.includes("task feasibility"));
  assert.ok(snap.whyEntered.includes("newer assertion exists"));
});

test("CompactionTracker consumes real events and ignores a reversed shadowedRange", () => {
  const tracker = new CompactionTracker({ sessionId: "s1" });
  tracker.observe({ type: "compaction/start", seq: 30, data: { compactionId: "c1" } });
  tracker.observe({
    type: "compaction/summary",
    seq: 31,
    data: {
      compactionId: "c1",
      summary: [{ type: "text", text: "timeout is 300 ms; mode cold; verified. other work summarized." }],
      shadowedRange: { start: 20, end: 10 },
      shadowedSeqs: [6, 15],
      shadowedTokenCount: 1200,
      provider: "mock",
      model: "mock"
    }
  });
  tracker.observe({
    type: "user/message",
    seq: 32,
    data: { surfaceOp: { op: "replace", startSeq: 20, endSeq: 10 }, sourceEventSeqs: [30, 31, 6, 15] }
  });
  tracker.observe({ type: "compaction/end", seq: 33, data: { compactionId: "c1" } });
  const f6 = fact("F006", "timeout is 300 ms", { conditions: { mode: "cold" } });
  const f15 = fact("F015", "rx window is 8.75 ms");
  const record = tracker.finalize({
    records: [
      { seq: 6, facts: [f6], needIds: ["n1"] },
      { seq: 15, facts: [f15], needIds: ["n2"] }
    ],
    taskModel: { primaryGoal: "分析 HI2821 RX window 和 timeout", entities: ["HI2821"], subGoals: [], openQuestions: [], currentStep: "" }
  });
  assert.equal(record.shadowedSeqs.length, 2);
  assert.deepEqual(record.shadowedSeqs, [6, 15]);
  assert.equal(record.retention.length, 2);
  const r6 = record.retention.find((item) => item.factId === "F006");
  const r15 = record.retention.find((item) => item.factId === "F015");
  assert.equal(r6.retention, "retained_full");
  assert.equal(r6.needsReinjection, false);
  assert.equal(r15.retention, "lost");
  assert.equal(r15.needsReinjection, true);
  assert.ok(record.needsReinjection.includes("F015"));
  assert.equal(record.shadowedRange.start, 20);
  assert.equal(record.shadowedRange.end, 10);
  assert.equal(tracker.latest().epoch, 1);
});

test("retention distinguishes condition loss and evidence loss", () => {
  const conditions = evaluateRetention({
    records: [{ seq: 7, facts: [fact("F007", "timeout is 300 ms", { conditions: { mode: "cold" } })], needIds: ["n1"] }],
    summaryText: "timeout is 300 ms; verified",
    shadowedSeqs: [7],
    taskModel: { primaryGoal: "timeout", entities: [], subGoals: [], openQuestions: [], currentStep: "" }
  });
  assert.equal(conditions[0].retention, "condition_lost");
  assert.equal(conditions[0].needsReinjection, true);
  const evidence = evaluateRetention({
    records: [{ seq: 8, facts: [fact("F008", "timeout is 300 ms")], needIds: ["n1"] }],
    summaryText: "timeout is 300 ms",
    shadowedSeqs: [8],
    taskModel: { primaryGoal: "timeout", entities: [], subGoals: [], openQuestions: [], currentStep: "" }
  });
  assert.equal(evidence[0].retention, "evidence_lost");
});

test("retention returns unknown for an unavailable summary and does not guess", () => {
  const out = evaluateRetention({
    records: [{ seq: 9, facts: [fact("F009", "timeout is 300 ms")], needIds: ["n1"] }],
    summaryText: "",
    shadowedSeqs: [9]
  });
  assert.deepEqual(out, []);
});