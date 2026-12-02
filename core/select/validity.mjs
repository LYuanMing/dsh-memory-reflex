import { kscFromFact } from "../ksc/contract.mjs";
import { checkApplicability } from "./applicability.mjs";
import { classifyEvolution, evolutionMarker } from "./evolution.mjs";

const HISTORICAL_QUERY = /历史|以前|曾经|过去|旧版本|当时的|最初|原来|旧值|沿革|演变|曾经是|以前是/;
const CURRENT_LIFECYCLES = new Set(["current", "active", "validated"]);
const HARD_INVALID_LIFECYCLES = new Set(["invalid", "revoked"]);
const HARD_INVALID_RESOLUTIONS = new Set(["retracted", "invalid"]);
const WEAK_EVIDENCE = new Set(["unverified", "assumption", "inference"]);
// A "current" row can still be only derived from a source record. For questions
// that ask about the live configuration, that is not enough to inject a
// definite value: the source may be an old observation that no one has
// superseded yet. This list is deliberately about the question's semantics, not
// about a keyword match on a particular fixture.
const CURRENT_STATE_QUERY = /(?:当前|现在|目前|实际|运行时|生效|最新)[^。！？；，,\n]{0,24}(?:多少|什么|值|状态|配置|设置|默认|取值|等于|为|是)/;
const EXPLICIT_BASIS = new Set(["explicit_authoritative"]);
const STRONG_CURRENT_EVIDENCE = new Set(["verified", "static", "decision"]);

export function isHistoricalQuery(question) {
  return HISTORICAL_QUERY.test(String(question ?? ""));
}

function policyOf(config) {
  const p = config?.select?.knowledgeValidity ?? {};
  return {
    enabled: p.enabled !== false,
    historicalQueryAllowance: p.historicalQueryAllowance !== false,
    unknownPolicy: p.unknownPolicy === "abstain" ? "abstain" : "conditional",
    allowConditional: p.allowConditional !== false,
    maxRiskLevel: p.maxRiskLevel ?? "high"
  };
}

export function isCurrentStateQuery(question) {
  return CURRENT_STATE_QUERY.test(String(question ?? ""));
}

function isSourceBackedCurrent(ksc) {
  const basis = String(ksc?.lifecycle?.basis ?? "").toLowerCase();
  if (EXPLICIT_BASIS.has(basis)) return false;
  const evidence = String(ksc?.evidenceLevel ?? "").toLowerCase();
  return !STRONG_CURRENT_EVIDENCE.has(evidence);
}

function marker(status, reason) {
  if (status === "historical") return "历史记录：不是当前有效知识，仅用于历史查询";
  if (status === "conditional") {
    if (reason === "unknown_validity") return "当前有效性未记录：条件化参考";
    if (reason === "evidence_not_current") return "证据等级不足：作为条件化参考，使用前需核验";
    if (reason === "high_risk") return "风险标记较高：作为条件化参考，使用前需核验";
    if (reason === "ksc_conditional") return "KSC 资格为条件化：使用前需核验适用条件";
    if (reason === "source_backed_current_only") return "当前值仅有来源支持（无显式权威/强证据）：作为条件化参考，使用前需核验实际状态";
    if (reason === "relation_revision_unverified") return "后端未提供关系版本：取代/依赖关系未核验，作为条件化参考";
    if (reason === "risk_revision_unverified") return "后端未提供风险版本：风险状态未核验，作为条件化参考";
    if (reason === "pending_evolution") return evolutionMarker("pending_evolution");
    if (reason === "unresolved_conflict") return evolutionMarker("unresolved_conflict");
    return "条件化参考：使用前需核验";
  }
  return null;
}

function parseTime(value) {
  if (value === null || value === undefined || value === "") return null;
  const t = Date.parse(String(value));
  return Number.isFinite(t) ? t : null;
}

export function assessKnowledgeValidity({ fact, need, config, now = Date.now(), runtimeFacts = null } = {}) {
  const policy = policyOf(config);
  if (!policy.enabled) return { status: "valid", reason: "gate_disabled", marker: null };
  if (!fact) return { status: "invalid", reason: "missing_fact", marker: null };
  const ksc = kscFromFact(fact);
  const historical = policy.historicalQueryAllowance && isHistoricalQuery(need?.question ?? "");
  const lifecycle = String(ksc.lifecycle?.status ?? "unknown").toLowerCase();
  // A replacement proposal is not an invalidation. Resolve the successor when the
  // caller already fetched it, then let classifyEvolution decide between a real
  // correction, an equivalent restatement, an evidence upgrade and a proposal
  // that Memory Ops has not committed.
  const successor = ksc.knowledgeKey && runtimeFacts?.successorsByKey?.get
    ? runtimeFacts.successorsByKey.get(ksc.knowledgeKey) ?? null
    : null;
  const evolution = classifyEvolution({ fact, successor, historical });

  if (ksc.eligibility === false || ksc.eligibilityStatus === "ineligible") return { status: "invalid", reason: "ineligible", marker: null };
  if (HARD_INVALID_LIFECYCLES.has(lifecycle)) return { status: "invalid", reason: "lifecycle_invalid", marker: null };
  if (HARD_INVALID_RESOLUTIONS.has(ksc.resolutionStatus)) return { status: "invalid", reason: "resolution_invalid", marker: null };
  if (ksc.riskOverlay?.level === "block") return { status: "invalid", reason: "risk_blocked", marker: null };

  const expectedGeneration = runtimeFacts?.knowledgeGeneration ?? null;
  if (expectedGeneration && ksc.registryGeneration && String(expectedGeneration) !== String(ksc.registryGeneration)) {
    return { status: "invalid", reason: "generation_mismatch", marker: null, expectedGeneration, factGeneration: ksc.registryGeneration };
  }
  const expectedRevision = runtimeFacts?.assertionRevisions?.get?.(fact.id) ?? null;
  if (expectedRevision && ksc.assertionRevision && String(expectedRevision) !== String(ksc.assertionRevision)) {
    return { status: "invalid", reason: "assertion_revision_mismatch", marker: null };
  }
  const sourceUri = fact.sourceUri ?? fact.source_uri ?? null;
  const sourceKey = sourceUri ? `${fact.origin === "fact-api" ? "fact-api" : "topic"}|${sourceUri}` : null;
  const expectedSource = sourceKey ? runtimeFacts?.sourceRevisions?.get?.(sourceKey) ?? null : null;
  if (expectedSource && ksc.sourceRevision && String(expectedSource) !== String(ksc.sourceRevision)) {
    return { status: "invalid", reason: "source_revision_mismatch", marker: null };
  }
  // A failed or skipped backend revision refresh must not be treated as a
  // guarantee. Facts carrying KSC relation/risk revisions are then kept out of
  // the definite injection path; Topic facts without KSC metadata still pass.
  if (runtimeFacts?.backendRevisionUnverified
      && (ksc.relationRevision !== null || ksc.riskRevision !== null)) {
    return { status: "invalid", reason: "revision_unverified", marker: null };
  }
  // m31928: a backend that omits the counter cannot confirm the relation/risk
  // dimension. Keep the fact usable but as an explicitly marked conditional,
  // instead of skipping the check and calling it current.
  if (!historical && runtimeFacts?.relationRevisionUnverified && ksc.relationRevision !== null) {
    return policy.allowConditional
      ? { status: "conditional", reason: "relation_revision_unverified", marker: marker("conditional", "relation_revision_unverified") }
      : { status: "invalid", reason: "relation_revision_unverified", marker: null };
  }
  if (!historical && runtimeFacts?.riskRevisionUnverified && ksc.riskRevision !== null) {
    return policy.allowConditional
      ? { status: "conditional", reason: "risk_revision_unverified", marker: marker("conditional", "risk_revision_unverified") }
      : { status: "invalid", reason: "risk_revision_unverified", marker: null };
  }
  const expectedRelation = runtimeFacts?.relationRevision ?? null;
  // 0 is a valid revision. Truthiness checks silently skipped risk revision 0.
  if (expectedRelation !== null && ksc.relationRevision !== null
      && String(expectedRelation) !== String(ksc.relationRevision)) {
    return { status: "invalid", reason: "relation_revision_mismatch", marker: null };
  }
  const expectedRiskRevision = runtimeFacts?.riskRevision ?? null;
  if (expectedRiskRevision !== null && ksc.riskRevision !== null
      && String(expectedRiskRevision) !== String(ksc.riskRevision)) {
    return { status: "invalid", reason: "risk_revision_mismatch", marker: null, expectedRiskRevision, factRiskRevision: ksc.riskRevision };
  }

  const validUntil = parseTime(ksc.lifecycle?.validUntil);
  if (validUntil !== null && validUntil < now) {
    return historical
      ? { status: "historical", reason: "expired_historical", marker: marker("historical", "expired_historical") }
      : { status: "invalid", reason: "expired", marker: null };
  }

  if (lifecycle === "historical") {
    return historical
      ? { status: "historical", reason: "historical_query", marker: marker("historical", "historical_query"), evolution }
      : { status: "invalid", reason: "stale_lifecycle", marker: null, evolution };
  }
  if (evolution.kind === "knowledge_invalidation") {
    if (!historical) return { status: "invalid", reason: "superseded", marker: null, supersededBy: evolution.supersededBy, evolution };
    return { status: "historical", reason: "superseded_historical", marker: marker("historical", "superseded_historical"), evolution };
  }
  // Uncommitted proposals, unavailable successors and unconfirmed conflicts keep
  // the fact visible, but never as a definite current value. They are not
  // grounds to drop knowledge that is still true.
  // A committed replacement whose new assertion cannot be read is still a
  // known-replaced value: it must not be presented as current, and it must not
  // masquerade as "unverified current" either.
  if (evolution.kind === "successor_unresolved") {
    return historical
      ? { status: "historical", reason: "superseded_historical", marker: marker("historical", "superseded_historical"), evolution }
      : { status: "invalid", reason: "successor_unresolved", marker: null, evolution };
  }
  // Uncommitted proposals and unconfirmed conflicts keep the fact visible, but
  // never as a definite current value. They are not grounds to drop knowledge
  // that Memory Ops has not actually replaced.
  if (evolution.kind === "pending_evolution" || evolution.kind === "unresolved_conflict") {
    if (historical && ["superseded", "retired", "outdated"].includes(String(evolution.lifecycleStatus ?? ""))) {
      return { status: "historical", reason: "historical_query", marker: marker("historical", "historical_query"), evolution };
    }
    return policy.allowConditional
      ? { status: "conditional", reason: evolution.kind, marker: marker("conditional", evolution.kind), evolution }
      : { status: "invalid", reason: evolution.kind, marker: null, evolution };
  }

  if (ksc.riskOverlay?.level && ["high", "critical"].includes(ksc.riskOverlay.level)) {
    return policy.allowConditional
      ? { status: "conditional", reason: "high_risk", marker: marker("conditional", "high_risk") }
      : { status: "invalid", reason: "high_risk", marker: null };
  }

  if (ksc.eligibilityStatus === "conditional") {
    return policy.allowConditional
      ? { status: "conditional", reason: "ksc_conditional", marker: marker("conditional", "ksc_conditional") }
      : { status: "invalid", reason: "ksc_conditional", marker: null };
  }

  // The value did not change: the record was restated or its evidence was
  // upgraded. The knowledge is still true, so it is usable, with a note.
  if (evolution.kind === "expression_consolidation" || evolution.kind === "evidence_upgrade") {
    return { status: "valid", reason: evolution.kind, marker: null, evolution, annotation: evolutionMarker(evolution.kind) };
  }
  if (CURRENT_LIFECYCLES.has(lifecycle)) {
    const currentStateQuestion = !historical && isCurrentStateQuery(need?.question ?? "");
    if (currentStateQuestion && isSourceBackedCurrent(ksc)) {
      return policy.allowConditional
        ? { status: "conditional", reason: "source_backed_current_only", marker: marker("conditional", "source_backed_current_only") }
        : { status: "invalid", reason: "source_backed_current_only", marker: null };
    }
    if (WEAK_EVIDENCE.has(String(ksc.evidenceLevel ?? ""))) {
      return policy.allowConditional
        ? { status: "conditional", reason: "evidence_not_current", marker: marker("conditional", "evidence_not_current") }
        : { status: "invalid", reason: "evidence_not_current", marker: null };
    }
    return {
      status: "valid", reason: "current", marker: null, evolution,
      annotation: evolution.kind === "expression_consolidation" || evolution.kind === "evidence_upgrade"
        ? evolutionMarker(evolution.kind) : null
    };
  }

  // Unknown lifecycles are not silently promoted to current. The default
  // policy keeps them as an explicitly marked conditional reference; a strict
  // profile can abstain. Both outcomes are deliberate, never "current".
  if (policy.unknownPolicy === "abstain") return { status: "invalid", reason: "unknown_validity", marker: null };
  return policy.allowConditional
    ? { status: "conditional", reason: "unknown_validity", marker: marker("conditional", "unknown_validity"), evolution }
    : { status: "invalid", reason: "unknown_validity", marker: null, evolution };
}

export function attachValidity(fact, assessment) {
  // Hidden metadata: the fact object is shared with evaluation/replay code
  // that compares JSON before and after select. Validity must be readable by
  // the formatter without turning the fact into a different serialized value.
  Object.defineProperty(fact, "knowledgeValidity", {
    value: assessment, enumerable: false, configurable: true, writable: true
  });
  return fact;
}

export function validityGate({ facts = [], need, config, now = Date.now(), runtimeFacts = null } = {}) {
  const usable = [];
  const rejected = [];
  for (const fact of facts) {
    const assessment = assessKnowledgeValidity({ fact, need, config, now, runtimeFacts });
    if (assessment.status === "invalid") rejected.push({ fact: fact.id, nativeId: fact.nativeId ?? null, ...assessment });
    else usable.push({ fact, validity: assessment });
  }
  return {
    ok: usable.length > 0,
    usable: usable.map((u) => u.fact),
    assessments: new Map(usable.map((u) => [u.fact.id, u.validity])),
    rejected
  };
}

/**
 * Second check immediately before the injection transaction. It must not
 * resurrect a fact rejected earlier, and it must not turn a conditional fact
 * into current merely because no time passed.
 */
export function revalidateGroups({ groups = [], needsById = new Map(), config, now = Date.now(), runtimeFacts = null } = {}) {
  const kept = [];
  const dropped = [];
  let annotated = 0;
  for (const group of groups) {
    const need = needsById.get(group.need?.id) ?? group.need;
    const facts = [];
    const validity = [];
    const conflicts = [];
    const outdated = [];
    for (const fact of group.facts ?? []) {
      // The need's own effective scopes win over the session-wide allowlist.
      // A cross-project scope can be revoked when the task basis disappears
      // between recall and injection; the global list would still admit it.
      const needScopes = Array.isArray(need?.effectiveScopeUris) && need.effectiveScopeUris.length
        ? need.effectiveScopeUris : null;
      const allowedScopes = needScopes ?? (Array.isArray(runtimeFacts?.allowedScopes) ? runtimeFacts.allowedScopes : null);
      if (allowedScopes && fact.scopeUri && !allowedScopes.includes(fact.scopeUri)) {
        dropped.push({ group: group.need?.id ?? null, fact: fact.id, reason: "scope_revoked" });
        continue;
      }
      const applicability = checkApplicability({ facts: [fact], runtimeFacts: runtimeFacts ?? {}, config });
      if (!applicability.ok) {
        dropped.push({ group: group.need?.id ?? null, fact: fact.id, reason: applicability.risk?.[0]?.reason ?? "condition_not_applicable" });
        continue;
      }
      const context = runtimeFacts?.contextKnowledge?.classify?.(fact, { need }) ?? null;
      const conflictPolicy = config?.context?.awareness?.conflictPolicy ?? "annotate";
      let contextConflict = null;
      if (context && context.state === "conflicted") {
        if (conflictPolicy === "drop") {
          dropped.push({ group: group.need?.id ?? null, fact: fact.id, reason: "context_conflicted", contextReason: context.reason ?? null });
          continue;
        }
        // v3.1 §10.6: a conflict is not an automatic veto. Keep the fact, mark
        // the conflict and let the injection block tell the agent to verify.
        contextConflict = {
          factId: fact.id, state: context.state, reason: context.reason ?? null,
          unitSeq: context.unitSeq ?? null, knownNumbers: context.knownNumbers ?? [], knownKeys: context.knownKeys ?? []
        };
      }
      if (context && context.state === "fully_known") {
        dropped.push({ group: group.need?.id ?? null, fact: fact.id, reason: "context_fully_known", contextReason: context.reason ?? null });
        continue;
      }
      let contextOutdated = null;
      if (context && context.state === "outdated") {
        // Only a fact that is itself older than visible context is stale. When the
        // context holds the older value, the newer fact is the correction and must
        // not be dropped as if it were stale.
        if (context.factOlder === true || context.reason === "fact_is_older_than_context") {
          dropped.push({ group: group.need?.id ?? null, fact: fact.id, reason: "context_outdated", contextReason: context.reason ?? null });
          continue;
        }
        contextOutdated = {
          factId: fact.id, state: context.state, reason: context.reason ?? null,
          unitSeq: context.unitSeq ?? null, unitVersion: context.unitVersion ?? null,
          factVersion: context.factVersion ?? null
        };
      }
      const assessment = assessKnowledgeValidity({ fact, need, config, now, runtimeFacts });
      if (assessment.status === "invalid") {
        dropped.push({ group: group.need?.id ?? null, fact: fact.id, reason: assessment.reason });
        continue;
      }
      facts.push(fact);
      validity.push({ id: fact.id, ...assessment });
      if (contextConflict) {
        conflicts.push(contextConflict);
        annotated += 1;
        validity[validity.length - 1].marker = "上下文存在同一属性的不同取值，需核对后再采用";
      }
      if (contextOutdated) {
        outdated.push(contextOutdated);
        annotated += 1;
        validity[validity.length - 1].marker = "上下文为较旧版本，当前事实为较新版本，需核对后再采用";
      }
    }
    if (!facts.length) continue;
    kept.push({ ...group, facts, factsValidity: validity, contextConflicts: conflicts, contextOutdated: outdated });
  }
  return { groups: kept, dropped, annotated, changed: dropped.length > 0 || annotated > 0 };
}
