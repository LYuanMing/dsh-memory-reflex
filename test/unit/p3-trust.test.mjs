import test from "node:test";
import assert from "node:assert/strict";
import { assessReliability, reliabilityMeets } from "../../core/knowledge/reliability.mjs";
import { assessApplicability } from "../../core/knowledge/applicability.mjs";
import { computeKnowledgeDelta } from "../../core/knowledge/delta.mjs";
import { adjudicatePotentialNeed } from "../../core/knowledge/adjudicate.mjs";
import { derivePotentialNeeds } from "../../core/need/bidirectional.mjs";
import { makeFact } from "../helpers.mjs";

const scope = "viking://user/admin/memories/topics/test-project/";
const fact = (overrides = {}) => makeFact({ scopeUri: scope, ...overrides });
const runtime = { platform: "win32", allowedScopes: [scope] };

test("verified, source-bound knowledge is high reliability; a reported technical claim is medium", () => {
  const high = assessReliability(fact());
  assert.equal(high.level, "high");
  assert.ok(high.basis.some((b) => b.includes("来源")));
  const reported = assessReliability(fact({
    evidenceLevel: "observation", evidenceStatus: "reported", tags: ["用户报告", "未独立核验"]
  }));
  assert.equal(reported.level, "medium");
  assert.ok(reported.limitations.some((l) => l.includes("reported")));
});

test("a user preference is not demoted like an unverified technical conclusion", () => {
  const pref = assessReliability(fact({
    statement: "用户要求保留现有 topics 路径，不新建提取 agent。",
    evidenceLevel: "decision", evidenceStatus: "decision", tags: ["用户决定", "用户报告"]
  }));
  assert.equal(pref.level, "high");
});

test("unbound or echoed knowledge is not treated as independent evidence", () => {
  const unbound = assessReliability(fact({ sourceUri: "" }));
  assert.notEqual(unbound.level, "high");
  assert.ok(unbound.limitations.includes("source_unbound"));
  const echo = assessReliability(fact({ sourceClass: "reflex-injection" }));
  assert.equal(echo.level, "low");
  assert.ok(echo.limitations.includes("memory_echo_not_independent_evidence"));
  const repeated = assessReliability(fact(), { lineage: ["F001"] });
  assert.ok(repeated.score <= 0.5);
});

test("counterevidence lowers reliability without erasing the record", () => {
  const out = assessReliability(fact({ counterexample: true }));
  assert.equal(out.level, "low");
  assert.ok(out.limitations.includes("counterevidence_or_conflict_present"));
});

test("reliabilityMeets uses ordered levels, not truthiness", () => {
  assert.equal(reliabilityMeets({ level: "high" }, "medium"), true);
  assert.equal(reliabilityMeets({ level: "medium" }, "high"), false);
  assert.equal(reliabilityMeets({ level: "low" }, "medium"), false);
});

test("applicability is separate from reliability: a verified fact can be inapplicable", () => {
  const f = fact({ entities: ["Ollama", "timeout"], conditions: [] });
  const out = assessApplicability({
    fact: f, taskText: "整理网络拓扑图。", decisionFrame: { objective: "整理网络拓扑图", decisionKey: "d1" },
    runtimeFacts: runtime
  });
  assert.equal(out.status, "not_applicable");
  assert.equal(out.applicable, false);
});

test("missing condition is conditional, and a revoked condition is not applicable", () => {
  const f = fact({ entities: ["DAO", "ACK"], conditions: ["ACK 门控已确认"] });
  const conditional = assessApplicability({
    fact: f, taskText: "实现 DAO 路由注册。", decisionFrame: { objective: "实现 DAO 路由注册", decisionKey: "d1" },
    runtimeFacts: runtime
  });
  assert.equal(conditional.status, "conditional");
  assert.equal(conditional.cueEligible, true);
  const revoked = assessApplicability({
    fact: f, taskText: "不启用 ACK 门控，直接实现 DAO 路由注册。",
    decisionFrame: { objective: "实现 DAO 路由注册", decisionKey: "d1" }, runtimeFacts: runtime
  });
  assert.equal(revoked.status, "not_applicable");
  assert.ok(revoked.reasons.includes("condition_negated"));
});

test("an unrelated observation with other numbers is not a contradiction", () => {
  const f = fact({ statement: "Ollama timeout=300 秒。", entities: ["Ollama", "timeout"] });
  const out = assessApplicability({
    fact: f, taskText: "Ollama timeout 是多少？", decisionFrame: { objective: "确认 Ollama timeout", decisionKey: "d1" },
    runtimeFacts: runtime, currentObservation: "DAO 路由注册的 ACK 是 5000 毫秒。"
  });
  assert.notEqual(out.status, "conflicted");
});

test("a current observation with a different value is a conflict, not a silent correction", () => {
  const f = fact({ statement: "Ollama timeout=300 秒。", entities: ["Ollama", "timeout"] });
  const out = assessApplicability({
    fact: f, taskText: "Ollama timeout 是多少？", decisionFrame: { objective: "确认 Ollama timeout", decisionKey: "d1" },
    runtimeFacts: runtime, currentObservation: "Ollama timeout=900 秒。"
  });
  assert.equal(out.status, "conflicted");
  assert.equal(out.cueEligible, true);
});

test("a full visible proposition has zero delta; a missing condition retains only the condition", () => {
  const f = fact({ entities: ["DAO", "ACK"], conditions: ["ACK 门控已确认"] });
  const full = computeKnowledgeDelta({
    fact: f, visibleText: f.statement + "\n已验证\nACK 门控已确认", contextState: "partially_known"
  });
  assert.equal(full.needed, false);
  assert.equal(full.fullyKnown, true);
  const missing = computeKnowledgeDelta({ fact: f, visibleText: f.statement + "\n已验证", contextState: "condition_missing" });
  assert.equal(missing.needed, true);
  assert.equal(missing.includeStatement, false);
  assert.deepEqual(missing.conditions, ["ACK 门控已确认"]);
  assert.equal(missing.background, true);
});

test("a visible proposition without its evidence label still needs the qualifier", () => {
  const f = fact({ entities: ["DAO", "ACK"], conditions: [] });
  const out = computeKnowledgeDelta({ fact: f, visibleText: f.statement, contextState: "partially_known" });
  assert.equal(out.needed, true);
  assert.equal(out.includeStatement, true);
  assert.equal(out.includeEvidence, true);
  assert.equal(out.fullyKnown, false);
});

test("an exception gap is framed as a cue even when the fact is otherwise applicable", () => {
  const f = fact({ statement: "DAO 路由注册需要确认冷启动例外。", entities: ["DAO"], conditions: [], exceptions: ["除非设备处于冷启动"] });
  const proposal = { reason: "exception_gap", question: "是否需要考虑冷启动例外", binding: { decisionKey: "d1" }, uncertainty: "medium" };
  const reliability = assessReliability(f);
  const applicability = assessApplicability({
    fact: f, taskText: "实现 DAO 路由注册", decisionFrame: { objective: "实现 DAO 路由注册", decisionKey: "d1" }, runtimeFacts: runtime
  });
  const delta = computeKnowledgeDelta({ fact: f, visibleText: "", contextState: null });
  const out = adjudicatePotentialNeed({ proposal, fact: f, reliability, applicability, delta, config: { minReliability: "medium" }, decisionFrame: { decisionKey: "d1" } });
  assert.equal(out.status, "accepted");
  assert.equal(out.usage, "cueing");
});

test("an exception or dependency already visible in the context produces no proposal", () => {
  const base = { objective: "实现 DAO 路由注册", decisionKey: "df", entities: [{ value: "DAO" }] };
  const ctx = { units: [{ text: "除非设备处于冷启动；依赖 F000 已确认" }] };
  const exceptions = derivePotentialNeeds({
    facts: [{ fact: fact({ entities: ["DAO"], conditions: [], exceptions: ["除非设备处于冷启动"] }), activation: 0.5, key: "k" }],
    decisionFrame: base, contextKnowledge: { ...ctx, classify: () => ({ state: "unknown" }) },
    config: { enabled: true, minRelevance: 0, minActivation: 0, requireDecisionBinding: true }
  });
  assert.equal(exceptions.length, 0);
  const dependencies = derivePotentialNeeds({
    facts: [{ fact: fact({ entities: ["DAO"], conditions: [], exceptions: [], dependsOn: [{ id: "F000" }] }), activation: 0.5, key: "k" }],
    decisionFrame: base, contextKnowledge: { ...ctx, classify: () => ({ state: "unknown" }) },
    config: { enabled: true, minRelevance: 0, minActivation: 0, requireDecisionBinding: true }
  });
  assert.equal(dependencies.length, 0);
});

test("a revision-only or evidence-only change is not a reason to re-inject a visible proposition", () => {
  const f = fact({ revision: "r9", evidenceLevel: "verified", evidenceStatus: "verified" });
  const out = computeKnowledgeDelta({ fact: f, visibleText: f.statement + " ACK 门控已确认", contextState: "fully_known" });
  assert.equal(out.needed, false);
});
