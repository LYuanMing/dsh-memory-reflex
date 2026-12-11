import fs from "node:fs";
import { MemoryReflexApp } from "../core/runtime/app.mjs";
import { makeConfig, makeFact } from "../test/helpers.mjs";
import { createNeed } from "../core/need/model.mjs";

const filler = "\n（已知背景，不是知识缺口。" + "补充说明。".repeat(70) + "）\n";
const bookA = ["# 阶段 A 交付","## 1. 已作出的裁决","接受上一阶段交付。","## 2. 当前任务","先修复任务生命周期缺陷，关闭旧任务 Need。","## 3. 已知约束","预算 60000；不得重启用户桌面 DSH。","## 4. 后续任务","任务 A：真实长 Session。"].join("\n") + filler;
const bookB = ["# 阶段 B 交付","## 1. 已作出的裁决","接受阶段 A 的修复结果。","## 2. 当前任务","实现语义判断与真实任务验证。","## 3. 已知约束","不得重启用户桌面 DSH。","## 4. 后续任务","任务 C：Hi2821 完整回答。"].join("\n") + filler;
const bookReal = ["# 最终裁决","## 1. 启动批准","接受本轮有限工程修复。正式授权两次真实任务运行。","## 2. 任务与资料","使用真实 DSH headless + Mock Provider + 可查询的隔离冻结知识库。","在不读取整份文档的前提下，回答：Hi2821 的射频引擎在应用指定 ES 时刻发射的可行边界是什么？","## 3. 后续任务","任务 A：真实长 Session。"].join("\n") + filler;

function app() {
  return new MemoryReflexApp({ get: () => null }, makeConfig({ mode: "shadow", reflex2: { enabled: true, predictiveNeeds: false, candidatePool: true } }), {
    router: { recall: async () => ({ route: "B", items: [], documents: [], errors: [], degraded: false }) }
  });
}
const msg = (id, text) => ({ id, role: "user", source: { kind: "user" }, content: [{ type: "text", text }] });
const taskView = (state) => ({
  primaryGoal: state.taskModel?.primaryGoal ?? null,
  generation: state.taskModel?.taskGeneration ?? null,
  status: state.taskModel?.taskStatus ?? null,
  history: state.taskModel?.taskHistory ?? [],
  pending: state.taskModel?.pendingTasks ?? [],
  constraints: state.taskModel?.constraints ?? [],
  needs: [...(state.needs?.values?.() ?? [])].map((n) => ({ id: n.id, status: n.status, closedBy: n.closedBy ?? null, taskGeneration: n.taskGeneration, question: n.question, rule: n.ruleId }))
});

const real = app();
await real.onAgentCreated({ id: "real-pattern" }, "startup");
const realState = real.store.get("real-pattern");
const realUser = msg("r1", bookReal);
await real.onPreStep({ agent: { id: "real-pattern" }, turn: 1, step: 1, messages: [realUser] }, { kind: "enter", messages: [realUser] });

const a = app();
await a.onAgentCreated({ id: "switch" }, "startup");
const s = a.store.get("switch");
const ua = msg("a1", bookA);
await a.onPreStep({ agent: { id: "switch" }, turn: 1, step: 1, messages: [ua] }, { kind: "enter", messages: [ua] });
const old = createNeed({ id: "old-need", kind: "knowledge", question: "旧任务知识缺口？", entities: ["旧任务"], gap: { type: "condition" }, blocking: true, epoch: 0, step: 1, scopeUri: "viking://user/admin/memories/topics/test-project/", structure: { focus: "旧任务" }, ruleId: "R1", taskGeneration: 0 });
s.needs.set(old.id, old);
s.candidates.set(old.id, { facts: [] });
const relevant = makeFact({ id: "F-relevant", statement: "语义判断需要真实任务验证和审计依据。" });
const irrelevant = makeFact({ id: "F-irrelevant", statement: "射频时序边界与 ES 时刻发射。" });
s.rollingPool.add(relevant, { origin: "recall", needId: null, relevance: 0.9, step: 1, protected: true, enforce: false });
s.rollingPool.add(irrelevant, { origin: "recall", needId: null, relevance: 0.9, step: 2, protected: true, enforce: false });
const before = taskView(s);
const assistant = { id: "done", role: "assistant", content: [{ type: "text", text: "已完成并提交 commit abc123，tests passed，已推送。" }] };
await a.onPreStep({ agent: { id: "switch" }, turn: 1, step: 2, messages: [ua, assistant] }, { kind: "enter", messages: [ua, assistant] });
const ub = msg("b1", bookB);
await a.onPreStep({ agent: { id: "switch" }, turn: 1, step: 3, messages: [ua, assistant, ub] }, { kind: "enter", messages: [ua, assistant, ub] });
const after = taskView(s);
const pool = [...s.rollingPool.entries.values()].map((e) => ({ fact: e.fact?.statement, status: e.status, taskGeneration: e.taskGeneration, protected: e.protected, relevance: e.relevance }));

const ten = app();
await ten.onAgentCreated({ id: "ten" }, "startup");
const ts = ten.store.get("ten");
for (let i = 0; i < 10; i++) {
  const b = ["# 阶段 " + i,"## 1. 已作出的裁决", i ? "接受阶段 " + (i - 1) + " 的交付。" : "接受上一阶段交付。","## 2. 当前任务","完成第 " + (i + 1) + " 个独立任务：主题" + i + "。","## 3. 已知约束","不得重启用户桌面 DSH。","## 4. 后续任务","任务 X：后续。"].join("\n") + filler;
  const u = msg("t" + i, b);
  if (i > 0) ts.needs.set("ten-old-" + (i - 1), createNeed({ id: "ten-old-" + (i - 1), kind: "knowledge", question: "旧任务？", entities: ["旧"], gap: { type: "condition" }, blocking: true, epoch: 0, step: i, scopeUri: "viking://user/admin/memories/topics/test-project/", structure: { focus: "旧" }, ruleId: "R1", taskGeneration: ts.taskModel.taskGeneration }));
  await ten.onPreStep({ agent: { id: "ten" }, turn: 1, step: i + 1, messages: [u] }, { kind: "enter", messages: [u] });
}
const tenSummary = { generation: ts.taskModel.taskGeneration, history: ts.taskModel.taskHistory.length, openOld: [...ts.needs.values()].filter((n) => n.status === "open" && n.taskGeneration !== ts.taskModel.taskGeneration).length };

const out = {
  generatedAt: new Date().toISOString(),
  realPattern: { needs: realState.needs.size, questions: [...realState.needs.values()].map((n) => n.question), goal: realState.taskModel.primaryGoal },
  switch: { before, after, pool },
  tenTasks: tenSummary
};
fs.writeFileSync("docs/joint/j2/reflex2/LIFECYCLE_REPLAY.json", JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify({ realNeeds: out.realPattern.needs, beforeGen: before.generation, afterGen: after.generation, oldStatus: after.needs.find((n) => n.id === "old-need")?.status, pool, ten: tenSummary }, null, 1));
