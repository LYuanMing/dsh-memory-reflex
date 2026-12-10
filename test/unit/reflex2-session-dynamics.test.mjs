import test from "node:test";
import assert from "node:assert/strict";
import { SessionTaskModel } from "../../core/session/task-model.mjs";
import { RollingCandidatePool } from "../../core/session/candidate-pool.mjs";

function fact(id, statement, extra = {}) {
  return { id, nativeId: id, factUid: "uid-" + id, statement, evidenceLevel: "observed", lifecycleStatus: "current", conditions: {}, revision: "r1", ...extra };
}

test("SessionTaskModel distinguishes continue, subtask, correction and uncertain", () => {
  const model = new SessionTaskModel({ sessionId: "s1" });
  model.applyUserMessage("调查 HI2821 的射频驱动和定时器能力，判断 TSCH 精准定时是否可行。");
  const initial = model.snapshot();
  model.applyUserMessage("继续读取定时器相关代码。");
  const continued = model.snapshot();
  assert.equal(continued.taskGeneration, initial.taskGeneration);
  assert.equal(continued.semanticVersion, initial.semanticVersion);
  model.applyUserMessage("另外分析 R4359A 实验记录中的时隙边界。");
  const subtask = model.snapshot();
  assert.equal(subtask.taskGeneration, initial.taskGeneration);
  assert.equal(subtask.subGoals.length, 1);
  assert.ok(subtask.semanticVersion > continued.semanticVersion);
  model.applyUserMessage("不对，我指的是分析 R4404A 的接收窗口。");
  const corrected = model.snapshot();
  assert.match(corrected.primaryGoal, /R4404A/);
  assert.equal(corrected.subGoals.length, 0);
  model.applyUserMessage("整理下周上海会议的参会材料与行程安排。");
  const uncertain = model.snapshot();
  assert.equal(uncertain.primaryGoal, corrected.primaryGoal);
  assert.ok(uncertain.uncertainTransition || uncertain.lastTransition?.type === "uncertain");
  model.applyUserMessage("另外还有一个完全无关的税务申报问题，稍后处理。");
  const switched = model.snapshot();
  assert.notEqual(switched.primaryGoal, corrected.primaryGoal);
  assert.ok(switched.taskGeneration > corrected.taskGeneration);
});

test("soft rejections reopen on a renewed task signal while hard rejections do not", () => {
  const pool = new RollingCandidatePool({ sessionId: "s1", ttlSteps: 3 });
  const soft = fact("F001", "TSCH requires a 125 us slot boundary");
  const hard = fact("F002", "scope was revoked and must not be used");
  pool.add(soft, { origin: "active", step: 1, relevance: 0.8 });
  pool.add(hard, { origin: "active", step: 1, relevance: 0.8 });
  pool.reject(soft, "temporarily_inapplicable");
  pool.reject(hard, "scope_revoked", { hard: true });
  const evaluated = pool.evaluate({
    taskModel: { primaryGoal: "analyze TSCH slot timing", entities: ["TSCH"], subGoals: [], openQuestions: [], currentStep: "" },
    needs: [{ id: "n1", status: "open", question: "TSCH slot boundary", entities: ["TSCH"] }],
    step: 2
  });
  assert.equal(evaluated.find((row) => row.factUid === "uid-F001").status, "qualified");
  assert.equal(evaluated.find((row) => row.factUid === "uid-F002").status, "rejected");
  assert.equal(evaluated.find((row) => row.factUid === "uid-F002").hardRejected, true);
});

test("task generation reset clears candidates and a candidate can serve multiple Needs", () => {
  const pool = new RollingCandidatePool({ sessionId: "s1", taskGeneration: 1 });
  const shared = fact("F001", "the ES scheduler owns the transmit slot");
  pool.add(shared, { origin: "predictive", needId: "n1", step: 1, relevance: 0.7, taskGeneration: 1 });
  pool.add(shared, { origin: "predictive", needId: "n2", step: 1, relevance: 0.7, taskGeneration: 1 });
  assert.equal(pool.stats().size, 1);
  assert.deepEqual(pool.snapshot()[0].relatedNeedIds.sort(), ["n1", "n2"]);
  const reset = pool.reset("task_changed", { taskGeneration: 2 });
  assert.equal(reset.taskGeneration, 2);
  assert.equal(pool.stats().size, 0);
  const late = pool.add(fact("F099", "late async result from old task", { revision: "r2" }), { origin: "active", step: 3, taskGeneration: 1 });
  assert.equal(late.taskGeneration, 1);
  pool.evaluate({ taskModel: { primaryGoal: "new task", entities: [], subGoals: [], openQuestions: [], currentStep: "", taskGeneration: 2 }, needs: [], step: 4 });
  assert.equal(pool.snapshot().find((row) => row.factUid === "uid-F099")?.status, "expired");
});
