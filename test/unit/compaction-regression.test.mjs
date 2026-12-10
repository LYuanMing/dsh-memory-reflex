import test from "node:test";
import assert from "node:assert/strict";
import { CompactionTracker, evaluateRetention } from "../../core/session/context-epoch.mjs";

function fact(id, statement, extra = {}) {
  return {
    id,
    nativeId: id,
    factUid: "uid-" + id,
    statement,
    topicUri: "topic://" + id,
    sourceUri: "topic://" + id,
    evidenceLevel: "observed",
    evidenceStatus: "verified",
    lifecycleStatus: "current",
    conditions: {},
    exceptions: [],
    revision: "r1",
    ...extra
  };
}

function retention({ summary, facts, task = "检查 timeout 和 mode 配置", entities = [], seq = 10 }) {
  return evaluateRetention({
    records: [{ seq, facts, needIds: ["n-" + seq] }],
    summaryText: summary,
    shadowedSeqs: [seq],
    taskModel: { primaryGoal: task, entities, subGoals: [], openQuestions: [], currentStep: "" }
  });
}

test("A summary keeps the body but loses a condition", () => {
  const [row] = retention({
    summary: "timeout is 300 ms; verified at topic://F-A",
    facts: [fact("F-A", "timeout is 300 ms", { conditions: { mode: "cold" } })]
  });
  assert.equal(row.retention, "condition_lost");
  assert.equal(row.retentionBasis, "exact_claim_condition_missing");
  assert.equal(row.conditionsRetained, false);
  assert.equal(row.needsReinjection, true);
});

test("B summary keeps the body but loses source and evidence markers", () => {
  const [row] = retention({
    summary: "timeout is 300 ms",
    facts: [fact("F-B", "timeout is 300 ms")]
  });
  assert.equal(row.retention, "evidence_lost");
  assert.equal(row.retentionBasis, "exact_claim_evidence_marker_missing");
  assert.equal(row.evidenceRetained, false);
  assert.equal(row.needsReinjection, true);
});

test("C a complete paraphrase is retained without exact string containment", () => {
  const [row] = retention({
    summary: "For TSCH, the 125 us slot boundary plus guard interval is required; verified at topic://F-C.",
    facts: [fact("F-C", "TSCH requires a 125 us slot boundary and guard interval")]
  });
  assert.equal(row.visibility, "mentioned");
  assert.ok(row.similarity < 1);
  assert.equal(row.retention, "retained_full");
  assert.equal(row.retentionBasis, "paraphrase_coverage_deterministic_not_semantic_proof");
  assert.equal(row.needsReinjection, false);
});

test("D two compactions retain separate epoch decisions", () => {
  const tracker = new CompactionTracker({ sessionId: "s-two" });
  const f = fact("F-D", "timeout is 300 ms", { conditions: { mode: "cold" } });
  const run = (compactionId, summary) => {
    tracker.observe({ type: "compaction/start", seq: 20, data: { compactionId } });
    tracker.observe({ type: "compaction/summary", seq: 21, data: { compactionId, summary, shadowedSeqs: [10] } });
    tracker.observe({ type: "user/message", seq: 22, data: { sourceEventSeqs: [20, 21, 10] } });
    tracker.observe({ type: "compaction/end", seq: 23, data: { compactionId } });
    return tracker.finalize({
      records: [{ seq: 10, facts: [f], needIds: ["n-two"] }],
      taskModel: { primaryGoal: "timeout cold mode", entities: [], subGoals: [], openQuestions: [], currentStep: "" }
    });
  };
  const first = run("c-one", "timeout is 300 ms; mode=cold; verified at topic://F-D");
  const second = run("c-two", "timeout is 300 ms; verified at topic://F-D");
  assert.equal(first.epoch, 1);
  assert.equal(first.retention[0].retention, "retained_full");
  assert.equal(second.epoch, 2);
  assert.equal(second.retention[0].retention, "condition_lost");
  assert.equal(tracker.latest().epoch, 2);
});

test("E knowledge retained for one task is not reinjected after the task changes", () => {
  const [row] = retention({
    task: "整理税务申报材料",
    summary: "TSCH timing uses 125 us slots",
    facts: [fact("F-E", "TSCH requires a 125 us slot boundary and guard interval")]
  });
  assert.equal(row.retention, "retained_partial");
  assert.equal(row.taskRelevant, false);
  assert.equal(row.needsReinjection, false);
});

test("G an unusable summary stays unknown and does not claim retention", () => {
  const [row] = retention({
    summary: "hmm",
    facts: [fact("F-G", "timeout is 300 ms")]
  });
  assert.equal(row.retention, "unknown");
  assert.equal(row.retentionBasis, "summary_unavailable_or_too_short");
  assert.equal(row.needsReinjection, true);
});
