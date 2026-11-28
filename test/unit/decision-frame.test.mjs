import test from "node:test";
import assert from "node:assert/strict";
import { updateDecisionFrame } from "../../core/need/decision-frame.mjs";
import { makeConfig, makeFact, makeNeed } from "../helpers.mjs";

function state(overrides = {}) {
  return {
    agentId: "agent-1", sessionId: "session-1", step: 1, epoch: 0,
    taskFrame: { goal: "为本机 Schema 层设计验证方案", ask: "返回源码入口和测试构造", question: "为本机 Schema 层设计验证方案；返回源码入口和测试构造", constraints: ["只读，不要修改生产"], delegated: false },
    taskSummary: "", entities: new Set(["OpenViking"]), observations: [], injections: new Map(),
    ...overrides
  };
}

test("decision frame derives a pending decision and missing slots from observable state", () => {
  const st = state();
  const need = makeNeed({ id: "need-1", kind: "knowledge", gap: { type: "parameter", description: "版本" }, question: "OpenViking 的 Schema 版本是多少？", entities: ["OpenViking"], blocking: false });
  const frame = updateDecisionFrame({ state: st, stimulus: { type: "user-message", text: "为本机 Schema 层设计验证方案", question: need.question, step: 1 }, openNeeds: [need], knownFacts: [], epoch: 0 });
  assert.match(frame.pendingDecision, /回答或推进/);
  assert.equal(frame.objective, "为本机 Schema 层设计验证方案");
  assert.equal(frame.requiredKnowledge.length, 1);
  assert.equal(frame.missingKnowledge.length, 1);
  assert.equal(frame.status, "uncertain");
  assert.ok(frame.decisionKey.startsWith("df-"));
  assert.deepEqual(frame.constraints, ["只读，不要修改生产"]);
});

test("known injected knowledge removes a missing slot; tool failure makes the frame blocked", () => {
  const st = state();
  const fact = makeFact({ id: "F001", statement: "OpenViking 的 Schema 版本是 0.5.3。", answersGap: ["parameter"] });
  st.injections.set("m1", { facts: [fact] });
  const need = makeNeed({ id: "need-1", kind: "knowledge", gap: { type: "parameter", description: "版本" }, question: "OpenViking 的 Schema 版本是多少？", entities: ["OpenViking"], blocking: false, structure: { focus: "OpenViking", requiredAttribute: "parameter" } });
  const frame = updateDecisionFrame({ state: st, stimulus: { type: "tool-result", text: "cannot open COM15", isError: true, tool: "pwsh", step: 2 }, openNeeds: [need], knownFacts: [], epoch: 0 });
  assert.equal(frame.missingKnowledge.length, 0);
  assert.equal(frame.knownKnowledge.length, 1);
  assert.equal(frame.status, "blocked");
  assert.match(frame.pendingDecision, /恢复 pwsh/);
  assert.equal(frame.decisionConfidence, 0.7);
});

test("decision key stays stable when needs change but the pending decision does not", () => {
  const st = state();
  const stim = { type: "user-message", text: "为本机 Schema 层设计验证方案", question: "OpenViking 的 Schema 版本是多少？", step: 1 };
  const without = updateDecisionFrame({ state: st, stimulus: stim, openNeeds: [], knownFacts: [], epoch: 0 });
  const need = makeNeed({ id: "need-1", kind: "knowledge", gap: { type: "parameter" }, question: "OpenViking 的 Schema 版本是多少？", entities: ["OpenViking"], structure: { focus: "OpenViking", requiredAttribute: "parameter" } });
  const withNeed = updateDecisionFrame({ state: st, stimulus: stim, openNeeds: [need], knownFacts: [], epoch: 0 });
  assert.equal(withNeed.requiredKnowledge.length, 1);
  assert.equal(without.decisionKey, withNeed.decisionKey);
});

test("a different entity does not count as known", () => {
  const st = state();
  st.injections.set("m1", { facts: [makeFact({ id: "F009", statement: "另一个项目的 Schema 版本是 1.0。", answersGap: ["parameter"] })] });
  const need = makeNeed({ id: "need-1", question: "OpenViking 的 Schema 版本是多少？", entities: ["OpenViking"], gap: { type: "parameter" }, kind: "knowledge", structure: { focus: "OpenViking", requiredAttribute: "parameter" } });
  const frame = updateDecisionFrame({ state: st, stimulus: { type: "user-message", text: "OpenViking 的 Schema 版本是多少？", step: 1 }, openNeeds: [need], knownFacts: [], epoch: 0 });
  assert.equal(frame.missingKnowledge.length, 1);
});
