import test from "node:test";
import assert from "node:assert/strict";
import { assessKnowledgeValidity, validityGate, revalidateGroups, isHistoricalQuery } from "../../core/select/validity.mjs";
import { formatInjection } from "../../core/inject/format.mjs";
import { makeConfig, makeFact, makeNeed } from "../helpers.mjs";

function kscFact(overrides = {}) {
  return makeFact({
    statement: "Ollama 服务端 parallel_slots=2",
    lifecycleStatus: "current",
    resolutionStatus: "current",
    evidenceLevel: "observation",
    ...overrides
  });
}

function ksc(overrides = {}) {
  return {
    sourceFactUid: "uid-1", knowledgeKey: "ollama.parallel_slots",
    assertionId: "ast-1", assertionRevision: "rev-1",
    text: "Ollama 服务端 parallel_slots=2",
    lifecycle: { status: "current" }, resolutionStatus: "current",
    eligibility: true, registryGeneration: "gen-1", ...overrides
  };
}

test("a committed replacement invalidates, an uncommitted proposal only marks", () => {
  const config = makeConfig();
  const need = makeNeed({ question: "Ollama 的 parallel_slots 是多少？" });
  const current = kscFact({ ksc: ksc() });
  assert.equal(assessKnowledgeValidity({ fact: current, need, config }).status, "valid");

  const successor = makeFact({ id: "ast-2", statement: "Ollama 服务端 parallel_slots=4" });
  const committed = kscFact({
    ksc: ksc({ lifecycle: { status: "superseded", basis: "explicit_authoritative" }, supersession: { supersededBy: ["ast-2"] } })
  });
  const runtimeFacts = { successorsByKey: new Map([["ollama.parallel_slots", successor]]) };
  const replaced = assessKnowledgeValidity({ fact: committed, need, config, runtimeFacts });
  assert.equal(replaced.status, "invalid");
  assert.equal(replaced.reason, "superseded");
  assert.equal(replaced.evolution.kind, "knowledge_invalidation");

  // Same lifecycle status without a recorded basis: the backend has not shown a
  // committed relation, so the fact stays usable as a marked reference.
  const proposed = kscFact({ ksc: ksc({ lifecycle: { status: "superseded" }, supersession: { supersededBy: ["ast-2"] } }) });
  const pending = assessKnowledgeValidity({ fact: proposed, need, config });
  assert.equal(pending.status, "conditional");
  assert.equal(pending.reason, "pending_evolution");
  assert.match(pending.marker, /演进提案/);
});

test("a historical question may use old knowledge, a current question may not", () => {
  const config = makeConfig();
  const fact = kscFact({ lifecycleStatus: "superseded", ksc: ksc({ lifecycle: { status: "superseded", basis: "explicit_authoritative" }, supersession: { supersededBy: ["uid-2"] } }) });
  const successor = makeFact({ id: "uid-2", statement: "Ollama 服务端 parallel_slots=4" });
  const runtimeFacts = { successorsByKey: new Map([["ollama.parallel_slots", successor]]) };
  const currentNeed = makeNeed({ question: "现在 Ollama 的 parallel_slots 是多少？" });
  const historicalNeed = makeNeed({ question: "历史上 Ollama 的 parallel_slots 曾经是多少？" });
  assert.equal(assessKnowledgeValidity({ fact, need: currentNeed, config, runtimeFacts }).status, "invalid");
  const historical = assessKnowledgeValidity({ fact, need: historicalNeed, config, runtimeFacts });
  assert.equal(historical.status, "historical");
  assert.match(historical.marker, /历史记录/);
  assert.equal(isHistoricalQuery("旧版本配置是什么"), true);
});

test("expired, ineligible and risk-blocked facts are invalid", () => {
  const config = makeConfig();
  const need = makeNeed({ question: "当前配置是什么？" });
  assert.equal(assessKnowledgeValidity({ fact: kscFact({ ksc: ksc({ lifecycle: { status: "current", validUntil: "2020-01-01T00:00:00Z" } }) }), need, config }).reason, "expired");
  assert.equal(assessKnowledgeValidity({ fact: kscFact({ ksc: ksc({ eligibility: false }) }), need, config }).reason, "ineligible");
  assert.equal(assessKnowledgeValidity({ fact: kscFact({ ksc: ksc({ riskOverlay: { level: "block" } }) }), need, config }).reason, "risk_blocked");
});

test("unknown lifecycle is conditional, never silently current", () => {
  const need = makeNeed({ question: "captureMaxLength 是多少？" });
  const fact = kscFact({ lifecycleStatus: "unknown", ksc: ksc({ lifecycle: { status: "unknown" }, resolutionStatus: "unresolved" }) });
  const lenient = makeConfig();
  const assessment = assessKnowledgeValidity({ fact, need, config: lenient });
  assert.equal(assessment.status, "conditional");
  assert.match(assessment.marker, /条件化参考/);
  const strict = makeConfig({ select: { grounding: false, knowledgeValidity: { unknownPolicy: "abstain" } } });
  assert.equal(assessKnowledgeValidity({ fact, need, config: strict }).reason, "unknown_validity");
  const noConditional = makeConfig({ select: { grounding: false, knowledgeValidity: { allowConditional: false } } });
  assert.equal(assessKnowledgeValidity({ fact, need, config: noConditional }).status, "invalid");
});

test("registry generation and assertion revision mismatch invalidation", () => {
  const config = makeConfig();
  const need = makeNeed({ question: "captureMaxLength 是多少？" });
  const fact = kscFact({ ksc: ksc({ lifecycle: { status: "current" } }) });
  assert.equal(assessKnowledgeValidity({ fact, need, config, runtimeFacts: { knowledgeGeneration: "gen-2" } }).reason, "generation_mismatch");
  const revisions = new Map([[fact.id, "rev-old"]]);
  assert.equal(assessKnowledgeValidity({ fact, need, config, runtimeFacts: { assertionRevisions: revisions } }).reason, "assertion_revision_mismatch");
});

test("weak evidence is a conditional reference, not current", () => {
  const fact = kscFact({ ksc: ksc({ evidenceLevel: "unverified" }) });
  const assessment = assessKnowledgeValidity({ fact, need: makeNeed(), config: makeConfig() });
  assert.equal(assessment.status, "conditional");
  assert.equal(assessment.reason, "evidence_not_current");
});

test("validityGate keeps valid/conditional facts and reports rejected ones", () => {
  const config = makeConfig();
  const need = makeNeed({ question: "当前配置是什么？" });
  const valid = kscFact({ id: "F-valid", ksc: ksc() });
  const invalid = kscFact({
    id: "F-invalid",
    ksc: ksc({ lifecycle: { status: "retired", basis: "explicit_authoritative" }, supersession: { supersededBy: ["ast-9"] } })
  });
  const successor = makeFact({ id: "ast-9", statement: "Ollama 服务端 parallel_slots=8" });
  const runtimeFacts = { successorsByKey: new Map([["ollama.parallel_slots", successor]]) };
  const gate = validityGate({ facts: [valid, invalid], need, config, runtimeFacts });
  assert.equal(gate.ok, true);
  assert.deepEqual(gate.usable.map((f) => f.id), ["F-valid"]);
  assert.equal(gate.rejected.length, 1);
  assert.equal(gate.rejected[0].reason, "superseded");
});

test("the final revalidation drops a group whose fact became invalid", () => {
  const config = makeConfig({ select: { grounding: false, knowledgeValidity: { unknownPolicy: "abstain" } } });
  const need = makeNeed({ question: "当前配置是什么？" });
  const valid = kscFact({ ksc: ksc() });
  const unknown = kscFact({ id: "F-unknown", ksc: ksc({ lifecycle: { status: "unknown" } }) });
  const groups = [{ need, facts: [valid, unknown], score: { v: 1 } }];
  const result = revalidateGroups({ groups, needsById: new Map([[need.id, need]]), config });
  assert.equal(result.changed, true);
  assert.equal(result.groups.length, 1);
  assert.deepEqual(result.groups[0].facts.map((f) => f.id), [valid.id]);
  assert.equal(result.dropped[0].reason, "unknown_validity");
});

test("the injection block carries the validity marker", () => {
  const config = makeConfig();
  const need = makeNeed({ id: "n1", kind: "knowledge", gap: { type: "parameter" } });
  need.epoch = 0;
  const fact = kscFact({ id: "F-mark", ksc: ksc({ lifecycle: { status: "unknown" } }), knowledgeValidity: { status: "conditional", reason: "unknown_validity", marker: "当前有效性未记录：条件化参考" } });
  const formatted = formatInjection({ groups: [{ need, facts: [fact] }], config, messageId: "m1" });
  assert.equal(formatted.ok, true);
  assert.match(formatted.text, /知识有效性：当前有效性未记录/);
});

test("source and relation revision mismatches invalidate a cached candidate", () => {
  const config = makeConfig();
  const need = makeNeed({ question: "max_concurrent 的取值是多少？" });
  const fact = kscFact({ ksc: ksc({ sourceRevision: "doc-r1", relationRevision: "rel-r1" }) });
  const sourceMismatch = assessKnowledgeValidity({
    fact, need, config,
    runtimeFacts: { sourceRevisions: new Map([["topic|" + fact.sourceUri, "doc-r2"]]) }
  });
  assert.equal(sourceMismatch.reason, "source_revision_mismatch");
  const relationMismatch = assessKnowledgeValidity({
    fact, need, config,
    runtimeFacts: { relationRevision: "rel-r2" }
  });
  assert.equal(relationMismatch.reason, "relation_revision_mismatch");
  const matching = assessKnowledgeValidity({
    fact, need, config,
    runtimeFacts: { sourceRevisions: new Map([["topic|" + fact.sourceUri, "doc-r1"]]), relationRevision: "rel-r1" }
  });
  assert.equal(matching.status, "valid");
});

test("source revisions are compared only within the same retrieval origin", () => {
  const config = makeConfig();
  const need = makeNeed({ question: "max_concurrent 的取值是多少？" });
  const topic = kscFact({ origin: undefined, ksc: ksc({ sourceRevision: "live-r1" }) });
  const factApi = kscFact({ id: "asrt-1", origin: "fact-api", ksc: ksc({ sourceRevision: "registry-r1" }) });
  const uri = topic.sourceUri;
  // A stale registry snapshot must not invalidate the newer live topic.
  assert.equal(assessKnowledgeValidity({
    fact: topic, need, config, runtimeFacts: { sourceRevisions: new Map([["fact-api|" + uri, "registry-r1"]]) }
  }).status, "valid");
  // Fact API revisions are also tracked under their own origin key.
  assert.equal(assessKnowledgeValidity({
    fact: factApi, need, config, runtimeFacts: { sourceRevisions: new Map([["fact-api|" + uri, "registry-r0"]]) }
  }).reason, "source_revision_mismatch");
});

test("risk revision mismatch invalidates a cached candidate", () => {
  const config = makeConfig();
  const need = makeNeed({ question: "风险状态是什么？" });
  const fact = kscFact({ ksc: ksc({ riskRevision: "risk-r1" }) });
  assert.equal(assessKnowledgeValidity({
    fact, need, config, runtimeFacts: { riskRevision: "risk-r2" }
  }).reason, "risk_revision_mismatch");
  assert.equal(assessKnowledgeValidity({
    fact, need, config, runtimeFacts: { riskRevision: "risk-r1" }
  }).status, "valid");
});

test("pre-step revalidation drops context-known, revoked-scope and inapplicable facts", () => {
  const config = makeConfig();
  const need = makeNeed({ id: "n-ctx", question: "当前配置是什么？" });
  const known = kscFact({ id: "F-known", ksc: ksc({}) });
  const revoked = kscFact({ id: "F-revoked", ksc: ksc({}) });
  const wrongPlatform = kscFact({ id: "F-platform", conditions: ["Windows 专用"], ksc: ksc({}) });
  revoked.scopeUri = "viking://user/admin/memories/topics/other-project/";
  const groups = [{ need, facts: [known, revoked, wrongPlatform] }];
  const result = revalidateGroups({
    groups, needsById: new Map([[need.id, need]]), config,
    runtimeFacts: {
      platform: "linux",
      allowedScopes: [known.scopeUri],
      contextKnowledge: { classify: (fact) => fact.id === "F-known" ? { state: "fully_known", reason: "same_assertion_visible" } : { state: "unknown" } }
    }
  });
  assert.equal(result.groups.length, 0);
  const reasons = result.dropped.map((d) => d.reason).sort();
  assert.deepEqual(reasons, ["context_fully_known", "platform_mismatch:win32", "scope_revoked"]);
});

test("a need's narrowed effective scopes revoke a cross-project fact at pre-step", () => {
  const config = makeConfig();
  const need = makeNeed({ id: "n-scope", question: "另一个项目的最新配置是什么？" });
  const fact = kscFact({ id: "F-cross", ksc: ksc({}) });
  fact.scopeUri = "viking://user/admin/memories/topics/other-project/";
  need.effectiveScopeUris = ["viking://user/admin/memories/topics/main-project/"];
  const result = revalidateGroups({
    groups: [{ need, facts: [fact] }],
    needsById: new Map([[need.id, need]]), config,
    // The session-wide allowlist still includes other-project; only the need's
    // own effective scope was narrowed.
    runtimeFacts: { allowedScopes: ["viking://user/admin/memories/topics/main-project/", fact.scopeUri] }
  });
  assert.equal(result.groups.length, 0);
  assert.deepEqual(result.dropped.map((d) => d.reason), ["scope_revoked"]);
});

test("a conflicted context fact is kept and annotated by default", () => {
  const config = makeConfig();
  const need = makeNeed({ question: "max_concurrent 默认值是多少？" });
  const fact = kscFact({ id: "F-conflict", statement: "max_concurrent：2" });
  const runtimeFacts = {
    contextKnowledge: {
      classify: () => ({ state: "conflicted", reason: "value_conflict", unitSeq: 13, knownNumbers: ["4"], knownKeys: ["max_concurrent"] })
    }
  };
  const result = revalidateGroups({ groups: [{ need, facts: [fact] }], needsById: new Map([[need.id, need]]), config, runtimeFacts });
  assert.equal(result.groups.length, 1);
  assert.deepEqual(result.groups[0].facts.map((f) => f.id), ["F-conflict"]);
  assert.equal(result.groups[0].contextConflicts[0].reason, "value_conflict");
  assert.match(result.groups[0].factsValidity[0].marker, /不同取值/);
  const dropConfig = makeConfig({ context: { awareness: { conflictPolicy: "drop" } } });
  const dropped = revalidateGroups({ groups: [{ need, facts: [fact] }], needsById: new Map([[need.id, need]]), config: dropConfig, runtimeFacts });
  assert.equal(dropped.groups.length, 0);
  assert.equal(dropped.dropped[0].reason, "context_conflicted");
});

test("a newer fact corrects older visible context instead of being dropped", () => {
  const config = makeConfig();
  const need = makeNeed({ question: "max_concurrent 默认值是多少？" });
  const newer = kscFact({ id: "F-newer", statement: "max_concurrent：4（v2.0）" });
  const older = kscFact({ id: "F-older", statement: "max_concurrent：2（v1.0）" });
  const contextNewer = {
    contextKnowledge: {
      classify: (fact) => fact.id === "F-older"
        ? { state: "outdated", reason: "fact_is_older_than_context", factOlder: true, unitSeq: 13 }
        : { state: "outdated", reason: "context_has_older_value", unitSeq: 13, unitVersion: "1.0", factVersion: "2.0" }
    }
  };
  const kept = revalidateGroups({ groups: [{ need, facts: [newer] }], needsById: new Map([[need.id, need]]), config, runtimeFacts: contextNewer });
  assert.equal(kept.groups.length, 1);
  assert.equal(kept.groups[0].contextOutdated[0].reason, "context_has_older_value");
  assert.match(kept.groups[0].factsValidity[0].marker, /较旧版本/);
  const dropped = revalidateGroups({ groups: [{ need, facts: [older] }], needsById: new Map([[need.id, need]]), config, runtimeFacts: contextNewer });
  assert.equal(dropped.groups.length, 0);
  assert.equal(dropped.dropped[0].reason, "context_outdated");
});

test("a source-backed current is conditional for a current-state question", () => {
  const config = makeConfig();
  const need = makeNeed({ question: "当前实际生效的 timeout 是多少？" });
  const derived = kscFact({
    statement: "timeout：300",
    ksc: ksc({ lifecycle: { status: "current", basis: "derived_supported" }, evidenceLevel: "reported" })
  });
  const current = assessKnowledgeValidity({ fact: derived, need, config });
  assert.equal(current.status, "conditional");
  assert.equal(current.reason, "source_backed_current_only");
  assert.match(current.marker, /仅有来源支持/);
});

test("an explicit authoritative current stays valid for a current-state question", () => {
  const config = makeConfig();
  const need = makeNeed({ question: "当前实际生效的 timeout 是多少？" });
  const explicit = kscFact({
    statement: "timeout：300",
    ksc: ksc({ lifecycle: { status: "current", basis: "explicit_authoritative" } })
  });
  assert.equal(assessKnowledgeValidity({ fact: explicit, need, config }).status, "valid");
});

test("a historical question is not downgraded by the source-backed current rule", () => {
  const config = makeConfig();
  const need = makeNeed({ question: "历史上生效的 timeout 曾经是多少？" });
  const fixed = kscFact({
    statement: "timeout：300",
    ksc: ksc({ lifecycle: { status: "current", basis: "derived_supported" }, evidenceLevel: "reported" })
  });
  assert.equal(assessKnowledgeValidity({ fact: fixed, need, config }).status, "valid");
});


test("risk revision zero is compared, not skipped as falsy", () => {
  const config = makeConfig();
  const need = makeNeed({ question: "风险状态是什么？" });
  const fact = kscFact({ ksc: ksc({ riskRevision: 0 }) });
  assert.equal(assessKnowledgeValidity({
    fact, need, config, runtimeFacts: { riskRevision: 1 }
  }).reason, "risk_revision_mismatch");
  assert.equal(assessKnowledgeValidity({
    fact, need, config, runtimeFacts: { riskRevision: 0 }
  }).status, "valid");
});

test("a failed backend revision refresh rejects revision-bearing KSC facts", () => {
  const config = makeConfig();
  const need = makeNeed({ question: "max_concurrent 的取值是多少？" });
  const revisioned = kscFact({ ksc: ksc({ relationRevision: "rel-r1", riskRevision: 0 }) });
  const plain = kscFact({ id: "F-plain", ksc: ksc({}) });
  assert.equal(assessKnowledgeValidity({
    fact: revisioned, need, config, runtimeFacts: { backendRevisionUnverified: true }
  }).reason, "revision_unverified");
  assert.notEqual(assessKnowledgeValidity({
    fact: plain, need, config, runtimeFacts: { backendRevisionUnverified: true }
  }).status, "invalid");
});


test("a missing backend counter degrades revision-bearing facts to conditional", () => {
  const config = makeConfig();
  const need = makeNeed({ question: "当前 max_concurrent 是多少？" });
  const relationed = kscFact({ ksc: ksc({ relationRevision: "rel-r1" }) });
  const risked = kscFact({ id: "F-risk", ksc: ksc({ riskRevision: 0 }) });
  const relationAssessment = assessKnowledgeValidity({
    fact: relationed, need, config, runtimeFacts: { relationRevisionUnverified: true }
  });
  assert.equal(relationAssessment.status, "conditional");
  assert.equal(relationAssessment.reason, "relation_revision_unverified");
  assert.match(relationAssessment.marker, /关系版本/);
  const riskAssessment = assessKnowledgeValidity({
    fact: risked, need, config, runtimeFacts: { riskRevisionUnverified: true }
  });
  assert.equal(riskAssessment.status, "conditional");
  assert.equal(riskAssessment.reason, "risk_revision_unverified");
  // The historical-query path still relies on lifecycle, not the live counter.
  const historical = assessKnowledgeValidity({
    fact: relationed,
    need: makeNeed({ question: "历史上 max_concurrent 曾经是多少？" }),
    config,
    runtimeFacts: { relationRevisionUnverified: true }
  });
  assert.notEqual(historical.reason, "relation_revision_unverified");
});


test("a local fact with eligibilityStatus ineligible is rejected without a ksc object", () => {
  const config = makeConfig();
  const need = makeNeed({ question: "当前 max_concurrent 是多少？" });
  const fact = {
    id: "F-ineligible", statement: "max_concurrent 为 2。",
    sourceUri: "viking://user/admin/memories/topics/openviking/local.md",
    scopeUri: "viking://user/admin/memories/topics/openviking/",
    lifecycleStatus: "current", eligibilityStatus: "ineligible", evidenceLevel: "verified"
  };
  const result = assessKnowledgeValidity({ fact, need, config });
  assert.equal(result.status, "invalid");
  assert.equal(result.reason, "ineligible");
});
