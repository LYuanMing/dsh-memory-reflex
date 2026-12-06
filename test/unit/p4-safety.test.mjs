import test from "node:test";
import assert from "node:assert/strict";
import { assessReliability } from "../../core/knowledge/reliability.mjs";
import { assessApplicability } from "../../core/knowledge/applicability.mjs";
import { computeKnowledgeDelta } from "../../core/knowledge/delta.mjs";
import { adjudicatePotentialNeed } from "../../core/knowledge/adjudicate.mjs";
import { formatInjection } from "../../core/inject/format.mjs";
import { FactRegistry } from "../../core/facts/registry.mjs";
import { applyTopicMigrationAliases } from "../../core/facts/migration.mjs";
import { canonicalAssertionKey } from "../../core/facts/identity.mjs";
import { makeFact } from "../helpers.mjs";

const scope = "viking://user/admin/memories/topics/test-project/";
const oldTopic = "viking://user/admin/memories/topics/sparklink-eval/tx-window-enable-set.md";
const newTopic = "viking://user/admin/memories/topics/sparklink-eval/tx-window-header-field-semantics.md";
const fact = (overrides = {}) => makeFact({ scopeUri: scope, ...overrides });

test("independent evidence cannot pierce a semantic-loss cap", () => {
  const out = assessReliability(fact({
    verification: { semanticSupport: true }, semanticLoss: true,
    independentEvidence: true, evidenceIds: ["e1", "e2"]
  }));
  assert.ok(out.score <= 0.45);
  assert.ok(out.limitations.includes("extraction_may_have_lost_meaning"));
});

test("ineligible authority is a hard zero reliability, not a low score", () => {
  const out = assessReliability(fact({ eligibilityStatus: "ineligible" }));
  assert.equal(out.score, 0);
  assert.equal(out.level, "unknown");
  assert.ok(out.limitations.includes("authority_ineligible"));
});

test("a current observation conflict changes applicability, not the historical record's reliability", () => {
  const f = fact({ verification: { semanticSupport: true }, statement: "Ollama timeout=300 秒。" });
  const base = assessReliability(f);
  const withObservation = assessReliability(f, { currentObservation: "Ollama timeout=900 秒。" });
  assert.equal(withObservation.score, base.score);
  const app = assessApplicability({
    fact: f, taskText: "Ollama timeout 是多少？", decisionFrame: { objective: "确认 Ollama timeout", decisionKey: "d1" },
    runtimeFacts: { allowedScopes: [scope] }, currentObservation: "Ollama timeout=900 秒。"
  });
  assert.equal(app.status, "conflicted");
});

test("high text similarity with an external negation is not visible knowledge", () => {
  const f = fact({ statement: "ACK 门控已确认。", conditions: [] });
  const delta = computeKnowledgeDelta({ fact: f, visibleText: "ACK 门控尚未确认。\n已验证" });
  assert.equal(delta.statementVisible, false);
  assert.equal(delta.includeStatement, true);
  assert.equal(delta.needed, true);
});

test("a suggested value is not the actual loaded value", () => {
  const f = fact({ statement: "该配置当前已加载。", conditions: ["该配置建议设为300"] });
  const delta = computeKnowledgeDelta({
    fact: f, visibleText: "该配置当前已加载。该配置实际加载为300。\n已验证"
  });
  assert.deepEqual(delta.conditions, ["该配置建议设为300"]);
});

test("a hard-blocked record cannot be injected as a cue", () => {
  const f = fact({ eligibilityStatus: "ineligible" });
  const out = adjudicatePotentialNeed({
    proposal: { reason: "failure_gap", binding: { decisionKey: "d1" }, uncertainty: "medium" },
    fact: f,
    reliability: { level: "high", score: 0.9, basis: [], limitations: [] },
    applicability: { status: "not_applicable", cueEligible: true, hardBlocked: true },
    delta: { needed: true, increment: 1, exceptions: [] },
    config: { minReliability: "medium" }, decisionFrame: { decisionKey: "d1" }
  });
  assert.equal(out.status, "not_applicable");
  assert.equal(out.usage, null);
  assert.equal(out.hardBlocked, true);
});

test("a cue without an actual decision binding is observed, not accepted", () => {
  const f = fact({});
  const out = adjudicatePotentialNeed({
    proposal: { reason: "failure_gap", uncertainty: "medium" },
    fact: f,
    reliability: { level: "high", score: 0.9, basis: [], limitations: [] },
    applicability: { status: "not_applicable", cueEligible: true, hardBlocked: false },
    delta: { needed: true, increment: 0.8, exceptions: [] },
    config: { minReliability: "medium", requireDecisionBinding: true }, decisionFrame: null
  });
  assert.equal(out.status, "observe");
  assert.equal(out.reason, "no_decision_binding");
});

test("an inapplicable historical failure can cue after the full final gate", () => {
  const f = fact({ statement: "上一次 DAO 路由注册因 ACK 门控缺失而失败。", assertionType: "counterexample" });
  const out = adjudicatePotentialNeed({
    proposal: { reason: "failure_gap", binding: { decisionKey: "d1" }, uncertainty: "medium" },
    fact: f,
    reliability: { level: "medium", score: 0.7, basis: ["历史反例"], limitations: [] },
    applicability: { status: "not_applicable", cueEligible: true, hardBlocked: false },
    delta: { needed: true, increment: 0.8, exceptions: [] },
    config: { minReliability: "medium" }, decisionFrame: { decisionKey: "d1" }
  });
  assert.equal(out.status, "accepted");
  assert.equal(out.usage, "cueing");
  assert.equal(out.reason, "inapplicable_historical_cue");
});

test("a mixed group renders both supplementation and cueing without dropping the cue", () => {
  const supplement = fact({ id: "F001", nativeId: "F001", statement: "DAO 路由注册使用 5000 毫秒 ACK。" });
  const cue = fact({ id: "F002", nativeId: "F002", statement: "上一次未确认 ACK 门控导致失败。", assertionType: "counterexample" });
  supplement.p3 = { usage: "supplementation", delta: { includeStatement: true, conditions: [], exceptions: [] } };
  cue.p3 = { usage: "cueing", delta: { includeStatement: true, conditions: [], exceptions: [] } };
  const config = {
    budgets: { maxTokensPerInjection: 2000 },
    injection: { sourceKind: "memory", plugin: "memory-reflex", form: "notice" },
    select: { trust: { enabled: true } }
  };
  const out = formatInjection({
    groups: [{
      need: { id: "need-1", kind: "constraint", gap: { type: "condition" }, epoch: 0 },
      facts: [supplement, cue], usage: "mixed",
      trust: { reliability: { level: "medium", basis: ["来源可绑定"] }, applicability: "conditional" },
      contextStates: []
    }],
    config, messageId: "m1"
  });
  assert.equal(out.ok, true);
  assert.match(out.text, /DAO 路由注册使用 5000 毫秒 ACK/);
  assert.match(out.text, /上一次未确认 ACK 门控导致失败/);
  assert.match(out.text, /本条用法：知识补充/);
  assert.match(out.text, /本条用法：历史提示/);
});

test("a reviewed Topic migration alias preserves semantic identity across renumbering", () => {
  const projectScope = "viking://user/admin/memories/topics/sparklink-eval/";
  const oldFact = fact({ id: "Fold", nativeId: "F005", sourceUri: oldTopic, scopeUri: projectScope, statement: "同一结论。" });
  const newFact = fact({ id: "Fnew", nativeId: "F001", sourceUri: newTopic, scopeUri: projectScope, statement: "同一结论。" });
  const applied = applyTopicMigrationAliases({
    oldFacts: [oldFact], newFacts: [newFact], oldTopicUri: oldTopic, newTopicUri: newTopic, scopeUri: scope,
    mapping: [{ old_id: "F005", new_topic_id: "F001", match: "exact_statement" }]
  });
  assert.equal(applied.ok, true);
  assert.equal(canonicalAssertionKey(oldFact), canonicalAssertionKey(newFact));
  const registry = new FactRegistry({ scopeUri: "viking://user/admin/memories/topics/sparklink-eval/" });
  assert.equal(registry.upsert(oldFact).ok, true);
  assert.equal(registry.upsert(newFact).ok, true);
  assert.equal(registry.factsByAlias(oldFact.identityAlias).length, 2);
  assert.equal(new Set([canonicalAssertionKey(oldFact), canonicalAssertionKey(newFact)]).size, 1);
});
