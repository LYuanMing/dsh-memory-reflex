/**
 * KSC 1.0 client-side contract.
 *
 * Memory Ops owns the authoritative Semantic Fact Registry. This module only
 * normalizes the subset Reflex consumes; it does not mint identities or write
 * knowledge. Records without KSC fields are projected from the existing fact
 * shape and marked as a local projection, never as official KSC.
 */
export const KSC_CONTRACT_VERSION = "ksc-1.0";

export const KSC_REQUIRED_FIELDS = Object.freeze([
  "sourceFactUid", "knowledgeKey", "assertionId", "assertionRevision", "text", "lifecycle"
]);

export const KSC_LIFECYCLES = Object.freeze(["current", "active", "validated", "historical", "outdated", "superseded", "retired", "expired", "invalid", "revoked", "unknown"]);
export const KSC_RESOLUTIONS = Object.freeze([
  "current", "resolved", "unresolved", "ambiguous", "retracted", "invalid", "unknown",
  "not_found", "registry_incomplete", "relation_incomplete", "pending_evolution",
  "identity_ambiguous", "conditions_unknown", "conditions_unmatched",
  "unresolved_conflict", "stale_snapshot", "successor_unavailable_in_scope", "unavailable"
]);

export const KSC_ELIGIBILITY = Object.freeze(["eligible", "conditional", "ineligible"]);

const FIELD_ALIASES = Object.freeze({
  source_fact_uid: "sourceFactUid", sourceFactUID: "sourceFactUid", fact_uid: "sourceFactUid", factUid: "sourceFactUid",
  knowledge_key: "knowledgeKey", knowledgeKeyId: "knowledgeKey",
  assertion_id: "assertionId",
  assertion_revision: "assertionRevision",
  source_revision: "sourceRevision",
  resolution_status: "resolutionStatus",
  risk_overlay: "riskOverlay",
  supersession: "supersession", supersession_relations: "supersession",
  registry_generation: "registryGeneration", generated_at: "registryGeneration",
  relation_revision: "relationRevision",
  index_checkpoint: "indexCheckpoint", semantic_checkpoint: "indexCheckpoint",
  corpus_completeness: "corpusCompleteness",
  assertion_type: "assertionType",
  valid_until: "validUntil", valid_from: "validFrom"
});

function pick(input, ...names) {
  for (const name of names) {
    if (input?.[name] !== undefined && input?.[name] !== null && input[name] !== "") return input[name];
  }
  return null;
}

function normalizeSupersession(value) {
  if (!value) return { supersededBy: [], supersedes: [] };
  if (Array.isArray(value)) return { supersededBy: value.filter(Boolean).map(String), supersedes: [] };
  return {
    supersededBy: [value.supersededBy ?? value.superseded_by].flat().filter(Boolean).map(String),
    supersedes: [value.supersedes ?? value.superseded].flat().filter(Boolean).map(String)
  };
}

function normalizeEligibility(value) {
  if (value === true) return { status: "eligible", boolean: true };
  if (value === false) return { status: "ineligible", boolean: false };
  const raw = value && typeof value === "object" ? (value.status ?? value.eligibility) : value;
  const status = String(raw ?? "").toLowerCase();
  if (status === "eligible") return { status, boolean: true };
  if (status === "ineligible") return { status, boolean: false };
  if (status === "conditional") return { status, boolean: null };
  return { status: null, boolean: null };
}

function normalizeRiskOverlay(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return { level: value, reasons: [] };
  if (value.blocked_for_current === true || value.blockedForCurrent === true) {
    return { level: "block", reasons: value.reasons ?? [], items: value.items ?? [] };
  }
  const summary = value.summary ?? null;
  const confirmed = Number(summary?.confirmed ?? 0) + Number(summary?.committed ?? 0);
  const suspected = Number(summary?.suspected ?? 0);
  if (confirmed > 0) return { level: "high", reasons: value.reasons ?? [], items: value.items ?? [] };
  if (suspected > 0) return { level: "medium", reasons: value.reasons ?? [], items: value.items ?? [] };
  return { level: String(value.level ?? value.severity ?? "none"), reasons: value.reasons ?? [], items: value.items ?? [] };
}

function normalizeCorpusCompleteness(value) {
  if (!value) return null;
  if (typeof value === "boolean") return { complete: value, status: value ? "complete" : "partial" };
  return {
    complete: value.complete ?? value.isComplete ?? null,
    status: value.status ?? null,
    checkedAt: value.checkedAt ?? value.checked_at ?? null,
    missingSources: Number(value.missingSources ?? value.missing_sources ?? 0) || 0
  };
}

export function normalizeKscRecord(input = {}) {
  const mapped = {};
  for (const [key, value] of Object.entries(input ?? {})) mapped[FIELD_ALIASES[key] ?? key] = value;
  const lifecycleRaw = mapped.lifecycle;
  const lifecycle = typeof lifecycleRaw === "object" && lifecycleRaw !== null
    ? { status: String(lifecycleRaw.status ?? lifecycleRaw.state ?? "unknown").toLowerCase(), basis: lifecycleRaw.basis ?? null, validFrom: lifecycleRaw.validFrom ?? lifecycleRaw.valid_from ?? null, validUntil: lifecycleRaw.validUntil ?? lifecycleRaw.valid_until ?? null }
    : { status: String(lifecycleRaw ?? "unknown").toLowerCase(), basis: mapped.lifecycleBasis ?? null, validFrom: mapped.validFrom ?? null, validUntil: mapped.validUntil ?? null };
  const supersession = normalizeSupersession(mapped.supersession ?? { supersededBy: mapped.supersededBy ?? mapped.superseded_by ?? mapped.successor, supersedes: mapped.supersedes });
  const eligibility = normalizeEligibility(mapped.eligibility ?? mapped.eligibilityStatus ?? mapped.eligibility_status);
  const risk = normalizeRiskOverlay(mapped.riskOverlay ?? mapped.risk_overlay ?? mapped.risk);
  return {
    contractVersion: KSC_CONTRACT_VERSION,
    source: mapped.source ?? "local-fact",
    sourceFactUid: pick(mapped, "sourceFactUid") == null ? null : String(mapped.sourceFactUid),
    knowledgeKey: pick(mapped, "knowledgeKey") == null ? null : String(mapped.knowledgeKey),
    assertionId: pick(mapped, "assertionId") == null ? null : String(mapped.assertionId),
    assertionRevision: pick(mapped, "assertionRevision") == null ? null : String(mapped.assertionRevision),
    sourceRevision: mapped.sourceRevision ?? null,
    text: pick(mapped, "text", "statement") == null ? null : String(mapped.text ?? mapped.statement),
    assertionType: mapped.assertionType ?? null,
    conditions: Array.isArray(mapped.conditions) ? mapped.conditions.map(String) : [],
    evidence: Array.isArray(mapped.evidence) ? mapped.evidence : (mapped.evidence ? [mapped.evidence] : []),
    evidenceLevel: mapped.evidenceLevel ?? mapped.evidence_level ?? null,
    lifecycle,
    resolutionStatus: String(mapped.resolutionStatus ?? "unknown").toLowerCase(),
    eligibility: eligibility.boolean,
    eligibilityStatus: eligibility.status,
    riskOverlay: risk,
    riskRevision: mapped.riskRevision == null ? null : String(mapped.riskRevision),
    supersession,
    registryGeneration: mapped.registryGeneration == null ? null : String(mapped.registryGeneration),
    relationRevision: mapped.relationRevision == null ? null : String(mapped.relationRevision),
    indexCheckpoint: mapped.indexCheckpoint == null ? null : String(mapped.indexCheckpoint),
    corpusCompleteness: normalizeCorpusCompleteness(mapped.corpusCompleteness)
  };
}

export function validateKscRecord(record) {
  const missing = KSC_REQUIRED_FIELDS.filter((field) => {
    if (field === "text") return !record?.text;
    if (field === "lifecycle") return !record?.lifecycle?.status;
    return !record?.[field];
  });
  const errors = [];
  if (missing.length) errors.push("missing_required_fields");
  if (record?.lifecycle && !KSC_LIFECYCLES.includes(record.lifecycle.status)) errors.push("unknown_lifecycle");
  if (record?.resolutionStatus && !KSC_RESOLUTIONS.includes(record.resolutionStatus)) errors.push("unknown_resolution_status");
  if (record?.eligibility !== null && record?.eligibility !== undefined && typeof record.eligibility !== "boolean") errors.push("eligibility_not_boolean");
  if (record?.eligibilityStatus && !KSC_ELIGIBILITY.includes(record.eligibilityStatus)) errors.push("unknown_eligibility_status");
  return { ok: errors.length === 0, missing, errors };
}

/**
 * Project the existing fact shape into KSC fields. The `source` stays
 * "local-fact"/"fact-api-projection" so downstream code does not mistake this
 * projection for an official Memory Ops record.
 */
export function kscFromFact(fact) {
  if (!fact) return null;
  if (fact.ksc) return normalizeKscRecord(fact.ksc);
  const evidence = [fact.evidenceLevel, fact.evidenceStatus].filter(Boolean).map(String);
  return normalizeKscRecord({
    source: fact.origin === "fact-api" ? "fact-api-projection" : "local-fact",
    sourceFactUid: fact.factUid ?? fact.id,
    knowledgeKey: fact.nativeId ?? fact.id,
    assertionId: fact.id,
    assertionRevision: fact.revision,
    sourceRevision: fact.docRevision ?? null,
    text: fact.statement,
    assertionType: fact.assertionType,
    conditions: fact.conditions ?? [],
    evidence,
    evidenceLevel: fact.evidenceLevel,
    lifecycle: {
      status: fact.lifecycleStatus ?? "unknown",
      validFrom: fact.validFrom ?? null,
      validUntil: fact.validUntil ?? null
    },
    resolutionStatus: fact.resolutionStatus ?? "unknown",
    eligibility: fact.eligibility ?? null,
    eligibilityStatus: fact.eligibilityStatus ?? null,
    riskOverlay: fact.riskOverlay ?? null,
    supersession: { supersededBy: fact.supersededBy ?? [], supersedes: fact.supersedes ?? [] },
    registryGeneration: fact.registryGeneration ?? fact.apiGeneration ?? null,
    relationRevision: fact.relationRevision ?? null,
    indexCheckpoint: fact.indexCheckpoint ?? null,
    corpusCompleteness: fact.corpusCompleteness ?? null
  });
}
