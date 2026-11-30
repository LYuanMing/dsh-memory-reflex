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
export const KSC_RESOLUTIONS = Object.freeze(["current", "resolved", "unresolved", "ambiguous", "retracted", "invalid", "unknown"]);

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
    ? { status: String(lifecycleRaw.status ?? lifecycleRaw.state ?? "unknown").toLowerCase(), validFrom: lifecycleRaw.validFrom ?? lifecycleRaw.valid_from ?? null, validUntil: lifecycleRaw.validUntil ?? lifecycleRaw.valid_until ?? null }
    : { status: String(lifecycleRaw ?? "unknown").toLowerCase(), validFrom: mapped.validFrom ?? null, validUntil: mapped.validUntil ?? null };
  const supersession = normalizeSupersession(mapped.supersession ?? { supersededBy: mapped.supersededBy, supersedes: mapped.supersedes });
  const risk = mapped.riskOverlay;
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
    eligibility: mapped.eligibility === undefined || mapped.eligibility === null ? null : Boolean(mapped.eligibility),
    riskOverlay: risk == null ? null : (typeof risk === "string" ? { level: risk } : { level: String(risk.level ?? risk.severity ?? "unknown"), reasons: risk.reasons ?? [] }),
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
    riskOverlay: fact.riskOverlay ?? null,
    supersession: { supersededBy: fact.supersededBy ?? [], supersedes: fact.supersedes ?? [] },
    registryGeneration: fact.registryGeneration ?? fact.apiGeneration ?? null,
    relationRevision: fact.relationRevision ?? null,
    indexCheckpoint: fact.indexCheckpoint ?? null,
    corpusCompleteness: fact.corpusCompleteness ?? null
  });
}
