import test from "node:test";
import assert from "node:assert/strict";
import { MemoryReflexApp } from "../../core/runtime/app.mjs";
import { makeConfig, makeFact } from "../helpers.mjs";
import { createNeed } from "../../core/need/model.mjs";

const agent = { id: "session-product-lifecycle" };
const msg = (id, text) => ({ id, role: "user", source: { kind: "user" }, content: [{ type: "text", text }] });
const assistant = (id, text) => ({ id, role: "assistant", content: [{ type: "text", text }] });
const filler = "\n（本段是已知背景，不是知识缺口。" + "补充说明。".repeat(70) + "）\n";
const bookA = [
  "# 阶段 A 交付",
  "## 1. 已作出的裁决",
  "接受上一阶段交付。",
  "## 2. 当前任务",
  "先修复任务生命周期缺陷，关闭旧任务 Need。",
  "## 3. 已知约束",
  "预算 60000；不得重启用户桌面 DSH。",
  "## 4. 后续任务",
  "任务 A：真实长 Session。任务 B：历史知识纠错。",
  "## 5. 验收",
  "旧 Need 关闭并释放活动槽位。"
].join("\n") + filler;
const bookB = [
  "# 阶段 B 交付",
  "## 1. 已作出的裁决",
  "接受阶段 A 的修复结果。",
  "## 2. 当前任务",
  "实现语义判断与真实任务验证。",
  "## 3. 已知约束",
  "不得重启用户桌面 DSH。",
  "## 4. 后续任务",
  "任务 C：Hi2821 完整回答。"
].join("\n") + filler;

function makeApp(overrides = {}) {
  const logs = [];
  const app = new MemoryReflexApp({ get: () => null }, makeConfig({ mode: "shadow", ...overrides }), {
    decisionLogger: { write: (kind, fields) => logs.push({ kind, fields }) },
    router: { recall: async () => ({ route: "B", items: [], documents: [], errors: [], degraded: false }) }
  });
  return { app, logs };
}

function oldNeed(gen = 0, id = "old-1") {
  return createNeed({
    id, kind: "knowledge", question: "旧任务的知识缺口？", entities: ["旧任务"],
    gap: { type: "condition" }, blocking: true, epoch: 0, step: 1,
    scopeUri: "viking://user/admin/memories/topics/test-project/",
    structure: { focus: "旧任务" }, ruleId: "R1", taskGeneration: gen
  });
}

test("A. a long task book produces no duplicate Needs and no task-book question", async () => {
  const { app } = makeApp();
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [msg("m1", bookA)] }, { kind: "enter", messages: [msg("m1", bookA)] });
  const questions = [...state.needs.values()].map((need) => need.question);
  assert.equal(new Set(questions).size, questions.length, "no duplicate Need questions");
  assert.ok(!questions.some((q) => /接受上一阶段交付/.test(q)), "acceptance is not a Need question");
  assert.ok(!questions.some((q) => /任务 A：真实长 Session/.test(q)), "future task is not a Need question");
  assert.match(state.taskModel.primaryGoal, /修复任务生命周期/);
});

test("B. known budgets and constraints are not knowledge Needs", async () => {
  const { app } = makeApp();
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [msg("m1", bookA)] }, { kind: "enter", messages: [msg("m1", bookA)] });
  const needs = [...state.needs.values()];
  assert.ok(!needs.some((need) => /60000|预算/.test(need.question)), "budget is a constraint, not a gap");
  assert.ok(!needs.some((need) => need.kind === "constraint"), "no constraint Need for a task book");
  assert.ok(state.taskModel.constraints.some((item) => /60000/.test(item)), "constraint is retained for execution");
});

test("C. a future experiment question does not preempt the current blocking Need", async () => {
  const { app } = makeApp();
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [msg("m1", bookA)] }, { kind: "enter", messages: [msg("m1", bookA)] });
  const needs = [...state.needs.values()];
  assert.ok(!needs.some((need) => /任务 A|真实长 Session/.test(need.question)), "future task not admitted now");
  assert.ok(!needs.some((need) => need.blocking && /Hi2821/.test(need.question)), "no future blocking experiment Need");
});

test("D. appending a subgoal keeps the same task generation", async () => {
  const { app } = makeApp();
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [msg("m1", bookA)] }, { kind: "enter", messages: [msg("m1", bookA)] });
  const generation = state.taskModel.taskGeneration;
  const follow = "另外补充一个子目标：同时检查面板展示。";
  await app.onPreStep({ agent, turn: 1, step: 2, messages: [msg("m1", bookA), msg("m2", follow)] }, { kind: "enter", messages: [msg("m1", bookA), msg("m2", follow)] });
  assert.equal(state.taskModel.taskGeneration, generation, "subgoal does not switch the task");
  assert.ok(state.taskModel.subGoals.some((goal) => /面板展示/.test(goal.text)));
});

test("E/F. completion plus a new phase closes old Needs and frees the slot", async () => {
  const { app } = makeApp({ reflex2: { enabled: true, predictiveNeeds: false, candidatePool: true } });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [msg("m1", bookA)] }, { kind: "enter", messages: [msg("m1", bookA)] });
  const need = oldNeed(0);
  state.needs.set(need.id, need);
  state.candidates.set(need.id, { facts: [] });
  const done = assistant("a1", "已完成并提交 commit abc123，npm test 841 通过，已推送。");
  await app.onPreStep({ agent, turn: 1, step: 2, messages: [msg("m1", bookA), done] }, { kind: "enter", messages: [msg("m1", bookA), done] });
  assert.ok(state.taskModel.completionClaim, "completion report is recorded");
  await app.onPreStep({ agent, turn: 1, step: 3, messages: [msg("m1", bookA), done, msg("m2", bookB)] }, { kind: "enter", messages: [msg("m1", bookA), done, msg("m2", bookB)] });
  assert.equal(state.taskModel.taskGeneration, 1);
  assert.match(state.taskModel.primaryGoal, /实现语义判断/);
  assert.equal(state.needs.get(need.id).status, "expired");
  assert.equal(state.needs.get(need.id).closedBy, "task_closed");
  assert.equal(state.candidates.has(need.id), false, "Need candidate slot released");
  assert.ok(state.taskModel.taskHistory.some((row) => row.status === "completed" && /修复任务生命周期/.test(row.goal)));
});

test("G. a relevant old candidate survives the task rebase and is re-evaluated", async () => {
  const { app } = makeApp({ reflex2: { enabled: true, predictiveNeeds: false, candidatePool: true } });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [msg("m1", bookA)] }, { kind: "enter", messages: [msg("m1", bookA)] });
  const relevant = makeFact({ id: "F-relevant", statement: "语义判断需要真实任务验证和审计依据。" });
  const irrelevant = makeFact({ id: "F-irrelevant", statement: "射频时序边界与 ES 时刻发射。" });
  state.rollingPool.add(relevant, { origin: "recall", needId: null, relevance: 0.9, step: 1, protected: true, enforce: false });
  state.rollingPool.add(irrelevant, { origin: "recall", needId: null, relevance: 0.9, step: 2, protected: true, enforce: false });
  await app.onPreStep({ agent, turn: 1, step: 3, messages: [msg("m1", bookA), msg("m2", bookB)] }, { kind: "enter", messages: [msg("m1", bookA), msg("m2", bookB)] });
  const entries = [...state.rollingPool.entries.values()];
  const kept = entries.find((entry) => entry.factId === relevant.id || entry.fact?.id === relevant.id);
  const gone = entries.find((entry) => entry.factId === irrelevant.id || entry.fact?.id === irrelevant.id);
  assert.equal(state.rollingPool.taskGeneration, 1);
  assert.equal(kept?.protected, false, "old protection is removed");
  assert.notEqual(kept?.status, "expired", "relevant candidate is kept");
  assert.equal(gone?.status, "expired", "irrelevant candidate is evicted");
});

test("H. a late async recall from the old task cannot pollute the new one", async () => {
  const { app, logs } = makeApp({ reflex2: { enabled: true, predictiveNeeds: false, candidatePool: true } });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [msg("m1", bookA)] }, { kind: "enter", messages: [msg("m1", bookA)] });
  const need = oldNeed(0, "old-stale");
  state.needs.set(need.id, need);
  await app.onPreStep({ agent, turn: 1, step: 2, messages: [msg("m1", bookA), msg("m2", bookB)] }, { kind: "enter", messages: [msg("m1", bookA), msg("m2", bookB)] });
  const added = app.ingestRollingCandidates(state, [makeFact({ id: "F-stale", statement: "旧任务的异步召回结果。" })], { origin: "recall", needId: need.id, step: 2 });
  assert.equal(added, 0);
  assert.ok(logs.some((row) => row.kind === "recall_stale_dropped"));
});

test("I. a task switch without compaction does not re-inject visible knowledge", async () => {
  const { app } = makeApp({ reflex2: { enabled: true } });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [msg("m1", bookA)] }, { kind: "enter", messages: [msg("m1", bookA)] });
  const epoch = state.epoch;
  state.injections.set("mem-visible", { messageId: "mem-visible", facts: [{ id: "F-visible" }], contextEpoch: epoch });
  await app.onPreStep({ agent, turn: 1, step: 2, messages: [msg("m1", bookA), msg("m2", bookB)] }, { kind: "enter", messages: [msg("m1", bookA), msg("m2", bookB)] });
  assert.equal(state.epoch, epoch, "task switch does not compress context");
  assert.ok(state.injections.has("mem-visible"), "visible knowledge is retained");
});

test("J. OFF mode still maintains task and Need lifecycle", async () => {
  const { app } = makeApp({ mode: "off", reflex2: { enabled: false } });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [msg("m1", bookA)] }, { kind: "enter", messages: [msg("m1", bookA)] });
  const need = oldNeed(0, "off-old");
  state.needs.set(need.id, need);
  await app.onPreStep({ agent, turn: 1, step: 2, messages: [msg("m1", bookA), msg("m2", bookB)] }, { kind: "enter", messages: [msg("m1", bookA), msg("m2", bookB)] });
  assert.equal(state.taskModel.taskGeneration, 1);
  assert.equal(state.needs.get(need.id).status, "expired");
  assert.equal(state.needs.get(need.id).closedBy, "task_closed");
});

test("K. restoring a stale snapshot does not reactivate its Needs", async () => {
  const { app } = makeApp();
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  state.needs.set("n1", oldNeed(0, "n1"));
  state.needs.set("n2", oldNeed(0, "n2"));
  const expired = app.reconcileRestoredNeeds(state);
  assert.equal(expired, 2);
  assert.ok([...state.needs.values()].every((need) => need.status === "expired" && need.closedBy === "restored_stale"));
});

test("L. the real four-Need pattern becomes at most one non-acceptance Need", async () => {
  const book = [
    "# 最终裁决",
    "## 1. 启动批准",
    "接受本轮有限工程修复。正式授权两次真实任务运行。",
    "## 2. 任务与资料",
    "使用真实 DSH headless + Mock Provider + 可查询的隔离冻结知识库。",
    "在不读取整份文档的前提下，回答：Hi2821 的射频引擎在应用指定 ES 时刻发射的可行边界是什么？",
    "## 3. 后续任务",
    "任务 A：真实长 Session。任务 B：历史知识纠错。"
  ].join("\n") + filler;
  const { app } = makeApp();
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [msg("m1", book)] }, { kind: "enter", messages: [msg("m1", book)] });
  const needs = [...state.needs.values()];
  assert.ok(needs.length <= 1, "acceptance + experiment question produce at most one current Need");
  assert.ok(!needs.some((need) => /接受本轮/.test(need.question)), "the acceptance decision is not a Need question");
  assert.ok(!needs.some((need) => /任务 A：真实长 Session/.test(need.question)), "future task is excluded");
  assert.ok(needs.every((need) => /Hi2821/.test(need.question)), "the only possible Need is about the technical question");
});

test("M. ten consecutive tasks never keep the first task's Need", async () => {
  const { app } = makeApp();
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  const topic = ["生命周期", "面板", "候选池", "召回", "语义判断", "权限", "持久化", "审计", "并发", "收口"];
  let previous = null;
  for (let i = 0; i < 10; i++) {
    const book = [
      "# 阶段 " + i,
      "## 1. 已作出的裁决",
      i === 0 ? "接受上一阶段交付。" : "接受阶段 " + (i - 1) + " 的交付。",
      "## 2. 当前任务",
      "完成第 " + (i + 1) + " 个独立任务：" + topic[i] + "。",
      "## 3. 已知约束",
      "不得重启用户桌面 DSH。",
      "## 4. 后续任务",
      "任务 " + String.fromCharCode(65 + i) + "：后续独立任务。"
    ].join("\n") + filler;
    const user = msg("m" + i, book);
    if (previous) {
      state.needs.set(previous, oldNeed(state.taskModel.taskGeneration, previous));
    }
    await app.onPreStep({ agent, turn: 1, step: i + 1, messages: [user] }, { kind: "enter", messages: [user] });
    assert.equal(state.taskModel.taskGeneration, i, "task generation advances once per task");
    if (previous) {
      assert.equal(state.needs.get(previous).status, "expired", "previous task Need is closed");
      assert.equal(state.needs.get(previous).closedBy, "task_closed");
    }
    previous = "task-" + i + "-need";
  }
  assert.equal(state.taskModel.taskGeneration, 9);
  assert.equal(state.taskModel.taskHistory.length, 9);
  assert.ok([...state.needs.values()].every((need) => need.taskGeneration === 9 || need.status === "expired"), "no old Need remains active");
});
