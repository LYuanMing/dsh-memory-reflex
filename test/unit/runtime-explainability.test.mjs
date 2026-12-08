import test from "node:test";
import assert from "node:assert/strict";
import { RuntimeExplainability } from "../../core/runtime/explainability.mjs";

const need = (id = "n1") => ({
  id, kind: "knowledge", layer: "task", persistent: false, blocking: true,
  gap: { type: "failure_cause", description: "why" }, question: "为什么失败？",
  entities: ["COM15"], status: "open", ruleId: "R15", confidence: 0.8,
  createdAtStep: 1, structure: { focus: "COM15", requiredAttribute: "failure_cause" }
});
const fact = (id, statement, extra = {}) => ({
  id, statement, sourceUri: "viking://user/admin/memories/topics/device/com15.md",
  evidenceLevel: "verified", lifecycleStatus: "current", conditions: [], exceptions: [],
  revision: "r1", ...extra
});

test("explainability records the real Need -> request chain and the selector reason", () => {
  const e = new RuntimeExplainability();
  e.beginAttempt({ sessionId: "s", attemptId: "a1", turn: 1, step: 1, mode: "active", enabled: true });
  e.recordNeed("s", need(), { type: "tool-result", tool: "pwsh", text: "COM15 access denied", isError: true }, { step: 1, turn: 1, taskFrame: { question: "烧录失败原因" } });
  e.recordRecall("s", { needId: "n1", need: need(), reason: "tool_result", sync: true, route: "find", durationMs: 12 });
  e.recordCandidates("s", { needId: "n1", facts: [fact("F1", "COM15 被 BurnTool 占用"), fact("F2", "COM6 可用")] });
  e.recordSelection("s", {
    needs: [need()],
    selection: {
      decision: "inject",
      groups: [{ need: need(), facts: [fact("F1", "COM15 被 BurnTool 占用")] }],
      rejected: [{ seedIds: ["F2"], reason: "entity_mismatch", relevance: 0.2 }],
      abstained: []
    }
  });
  e.recordSerialized("s", { needIds: ["n1"], factIds: ["F1"], messageId: "msg-1" });
  e.recordRequest("s", { seq: 7, at: Date.now() });
  const latest = e.snapshot("s").latest;
  assert.equal(latest.step, 1);
  assert.equal(latest.needs.length, 1);
  const row = latest.needs[0];
  assert.equal(row.chain.needGenerated, true);
  assert.equal(row.chain.recallTriggered, true);
  assert.equal(row.chain.candidatesFound, true);
  assert.equal(row.chain.passedFilter, true);
  assert.equal(row.chain.selected, true);
  assert.equal(row.chain.serialized, true);
  assert.equal(row.chain.inRequest, true);
  assert.equal(row.selectedFactIds[0], "F1");
  assert.equal(row.candidates.find((c) => c.id === "F1").passed, true);
  assert.equal(row.candidates.find((c) => c.id === "F2").filterReason, "entity_mismatch");
  assert.equal(row.candidates.find((c) => c.id === "F2").relevance, 0.2);
  assert.equal(row.candidates.find((c) => c.id === "F1").topic, "device/com15.md");
  assert.equal(row.basis.tool, "pwsh");
  assert.equal(row.basis.excerpt.includes("COM15"), true);
  assert.equal(row.requestSeq, 7);
});

test("shadow selection is recorded as simulated and never as a serialized request", () => {
  const e = new RuntimeExplainability();
  e.beginAttempt({ sessionId: "s", attemptId: "a1", turn: 1, step: 1, mode: "shadow", enabled: true });
  e.recordNeed("s", need(), null, { step: 1, turn: 1 });
  e.recordCandidates("s", { needId: "n1", facts: [fact("F1", "COM15 被占用")] });
  e.recordSelection("s", {
    needs: [need()],
    selection: { decision: "inject", groups: [{ need: need(), facts: [fact("F1", "COM15 被占用")] }], rejected: [], abstained: [] }
  });
  e.recordShadow("s", { needIds: ["n1"], factIds: ["F1"] });
  e.recordAbstain("s", "shadow_only");
  const row = e.snapshot("s").latest.needs[0];
  assert.equal(row.shadow, true);
  assert.equal(row.outcome, "shadow_simulated");
  assert.equal(row.chain.serialized, false);
  assert.equal(row.chain.inRequest, false);
});

test("missing runtime fields stay null instead of being inferred", () => {
  const e = new RuntimeExplainability();
  e.beginAttempt({ sessionId: "s", attemptId: "a1", step: 2, turn: 1, mode: "active", enabled: true });
  const row = e.recordNeed("s", { ...need(), entities: [] }, null, { step: 2, turn: 1 });
  assert.equal(row.basis, null);
  assert.equal(row.candidates.length, 0);
  assert.equal(row.chain.recallTriggered, false);
  assert.equal(row.relevance, undefined);
  assert.equal(row.filterReason, null);
});
