import test from "node:test";
import assert from "node:assert/strict";
import { assessDecisionSufficiency, observeGates } from "../../core/select/decision-sufficiency.mjs";

const need = {
  id: "n1", question: "Ollama 的 timeout 是多少？", entities: ["Ollama"],
  gap: { type: "parameter" }, structure: { focus: "Ollama", requiredAttribute: "timeout" },
  source: { type: "user-message" }, blocking: false
};
const fact = {
  id: "f1", statement: "Ollama timeout=300 毫秒。", conditions: [], exceptions: [],
  identityAlias: null, evidenceLevel: "verified", evidenceStatus: "verified"
};
const base = {
  judgement: { need: "yes", covered: "no", applicability: "applicable", action: "supplement", selectedFactIds: ["f1"], risk: "medium" },
  need, candidates: [fact], context: { visibleText: "Ollama timeout 是 300 秒吗？" },
  gates: {
    need: { decisionBound: false, explicitGap: true, failure: false },
    coverage: { statementVisible: false, conditionsVisible: true, exceptionsVisible: true },
    applicability: { conditionsUnverified: 0, objectMatch: true, unitMismatch: false, hasConditions: false, revoked: false },
    epistemic: { statusConflict: false }
  }
};

test("a complete basis is sufficient and does not trigger Tier-2", () => {
  const r = assessDecisionSufficiency(base);
  assert.equal(r.status, "sufficient");
  assert.equal(r.trigger, false);
});

test("a hard eligibility rejection is never sent to Tier-2", () => {
  const r = assessDecisionSufficiency({ ...base, gates: { ...base.gates, hard: { rejected: true, reason: "authority_ineligible" } } });
  assert.equal(r.status, "hard_rejection");
  assert.equal(r.trigger, false);
  assert.equal(r.l2Eligible, false);
});

test("unit mismatch is semantic uncertainty, not supplementation", () => {
  const r = assessDecisionSufficiency({ ...base, gates: { ...base.gates, applicability: { ...base.gates.applicability, unitMismatch: true } } });
  assert.equal(r.status, "semantic_uncertainty");
  assert.ok(r.reasons.includes("unit_mismatch"));
});

test("covered=yes without the qualifier is unsubstantiated", () => {
  const r = assessDecisionSufficiency({
    ...base,
    judgement: { ...base.judgement, covered: "yes", action: "abstain", selectedFactIds: [] },
    gates: { ...base.gates, coverage: { statementVisible: true, conditionsVisible: false, exceptionsVisible: true } }
  });
  assert.equal(r.status, "semantic_uncertainty");
  assert.ok(r.reasons.includes("coverage_without_qualifiers"));
});

test("observeGates does not confirm a condition merely posed in a question", () => {
  const g = observeGates({
    need: { ...need, structure: { focus: "Ollama", requiredAttribute: "timeout" } },
    candidates: [{ ...fact, conditions: ["仅当 VLM 启用时"] }],
    context: { visibleText: "启用 VLM 时 Ollama 服务端 timeout 是多少？" }
  });
  assert.equal(g.applicability.conditionsUnverified, 1);
});

test("observeGates binds a filename focus to its basename", () => {
  const g = observeGates({
    need: { ...need, structure: { focus: "device-cli.cmd", requiredAttribute: "device-cli.cmd" } },
    candidates: [{ ...fact, statement: "device-cli diag --deep 会写入校准数据。" }],
    context: { visibleText: "先运行 device-cli.cmd info。" }
  });
  assert.equal(g.applicability.objectMatch, true);
});

test("a different technical object is an object mismatch", () => {
  const g = observeGates({
    need: { ...need, structure: { focus: "Ollama", requiredAttribute: "timeout" } },
    candidates: [{ ...fact, statement: "embedding 服务的 timeout=300 秒。" }],
    context: { visibleText: "Ollama 的 timeout 是多少？" }
  });
  assert.equal(g.applicability.objectMatch, false);
});

test("high-risk positive action is deferred rather than injected", () => {
  const r = assessDecisionSufficiency({ ...base, judgement: { ...base.judgement, risk: "high" } });
  assert.equal(r.status, "risk_deferred");
  assert.equal(r.trigger, true);
});
