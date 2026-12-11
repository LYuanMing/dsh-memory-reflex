import test from "node:test";
import assert from "node:assert/strict";
import { MemoryReflexApp } from "../../core/runtime/app.mjs";
import { makeConfig, makeFact } from "../helpers.mjs";
import { createNeed } from "../../core/need/model.mjs";

const agent = { id: "session-l2" };
const msg = (id, text) => ({ id, role: "user", source: { kind: "user" }, content: [{ type: "text", text }] });

function makeApp(assessor) {
  const logs = [];
  const app = new MemoryReflexApp({ get: () => null }, makeConfig({
    mode: "active",
    select: { grounding: true, minRelevance: 0.05 },
    tier2: { enabled: true, joint: true, endpoint: "http://127.0.0.1:9/v1/chat/completions", model: "mock" }
  }), {
    assessor,
    decisionLogger: { write: (kind, fields) => logs.push({ kind, fields }) },
    router: { recall: async () => ({ route: "B", items: [], documents: [], errors: [], degraded: false }) }
  });
  return { app, logs };
}

function need() {
  return createNeed({
    id: "need-l2", kind: "knowledge", question: "HI2821 射频引擎能否在应用指定 ES 时刻发射？",
    entities: ["HI2821"], gap: { type: "condition" }, blocking: true, epoch: 0, step: 1,
    scopeUri: "viking://user/admin/memories/topics/test-project/",
    structure: { focus: "HI2821", requiredAttribute: "condition" }, ruleId: "R1"
  });
}

test("joint L2 can re-judge a soft entity mismatch and pass the hard gate", async () => {
  const fact = makeFact({ id: "F124", statement: "E2 唯一拦路石：控制器能否在应用指定的 ES 时刻发射，还是每次发射都被吸附到实测 326 计数 ≈ 40.8 ms 的固定准入栅格。", answersGap: [] });
  const { app, logs } = makeApp({
    enabled: true,
    assessJoint: async () => ({ ok: true, need: "yes", covered: "no", applicability: "applicable", action: "supplement", selectedFactIds: ["F124"], targetNeedId: "need-l2", necessaryDelta: null, risk: "medium", confidence: 0.91, evidence: [{ fact_id: "F124", quote: "控制器能否在应用指定的 ES 时刻发射" }], abstainReason: null, method: "tier2", usage: { total_tokens: 12 } })
  });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  state.needs.set("need-l2", need());
  state.candidates.set("need-l2", { facts: [fact] });
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [msg("m1", "继续调查。")] }, { kind: "enter", messages: [msg("m1", "继续调查。")] });
  assert.ok(fact.semanticCoverageByNeed?.["need-l2"]?.allowEntityOverride, "L2 wrote a soft override");
  assert.ok(logs.some((row) => row.kind === "tier2_joint_assessed"), "L2 verdict is audited");
  assert.ok(logs.some((row) => row.kind === "tier2_joint_hard_gate_passed"), "hard gate accepted the L2 selection");
  assert.ok(logs.some((row) => row.kind === "tier2_joint_selection" && row.fields.afterGroups >= 1), "selection was rerun with L2 overlay");
});

test("joint L2 cannot bypass scope or lifecycle hard gates", async () => {
  const fact = makeFact({ id: "F-out", scopeUri: "viking://user/admin/memories/topics/other-project/", statement: "其他项目的历史知识。" });
  const { app, logs } = makeApp({
    enabled: true,
    assessJoint: async () => ({ ok: true, need: "yes", covered: "no", applicability: "applicable", action: "supplement", selectedFactIds: ["F-out"], targetNeedId: "need-l2", necessaryDelta: null, risk: "low", confidence: 0.99, evidence: [], abstainReason: null, method: "tier2" })
  });
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  state.needs.set("need-l2", need());
  state.candidates.set("need-l2", { facts: [fact] });
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [msg("m1", "继续调查。")] }, { kind: "enter", messages: [msg("m1", "继续调查。")] });
  assert.ok(logs.some((row) => row.kind === "tier2_joint_hard_gate_rejected"), "hard gate records the rejection");
  assert.equal(state.injections.size, 0);
});
