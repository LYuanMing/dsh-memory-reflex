import { normalizeStatement } from "../util/hash.mjs";
import { canonicalSourceUri } from "../facts/identity.mjs";

/**
 * P3/P4 reliability is a coarse, traceable judgement about whether the record
 * supports its own proposition. It is deliberately not a calibrated
 * probability and it does not rank sources by type.
 *
 * Separations that matter:
 *   source authenticity  -> canonicalSourceUri is present?
 *   evidence visibility  -> explicit evidence ids exist?
 *   semantic support     -> only true when a caller declares it; lexical
 *                           labels and source binding cannot establish it.
 *   reliability          -> this heuristic, tagged heuristic=true.
 *   applicability        -> assessApplicability (current task/conditions).
 *   authority            -> ksc eligibility/lifecycle, enforced elsewhere.
 */
export const RELIABILITY_LEVELS = Object.freeze(["high", "medium", "low", "unknown"]);

const EVIDENCE_BASE = {
  verified: 0.92,
  static: 0.88,
  config: 0.82,
  decision: 0.88,
  observation: 0.72,
  conclusion: 0.66,
  reported: 0.52,
  user_reported: 0.58,
  user_decided: 0.86,
  unverified: 0.34,
  assumption: 0.26,
  inference: 0.32,
  unknown: 0
};

const WEAK_STATUS = new Set(["unverified", "assumption", "inference", "unknown"]);
const REPORTED_TAGS = /(用户报告|未独立核验|待核验|转述)/;
const TECHNICAL_CLAIM = /(必须|应当|需要|不能|不得|报错|错误|失败|返回|版本|参数|配置|阈值|端口|超时|协议|状态机|根因)/;
const PREFERENCE_CLAIM = /(用户|我希望|我要求|偏好|决定|选择)/;
const COUNTEREXAMPLE_TYPES = new Set(["counterexample", "failure", "exception"]);
const AUTHORITATIVE_PREFERENCE = new Set(["decision", "user_decided"]);

function clamp(value) { return Math.max(0, Math.min(1, value)); }

function levelFor(score) {
  if (score >= 0.8) return "high";
  if (score >= 0.55) return "medium";
  if (score > 0) return "low";
  return "unknown";
}

function evidenceIdsOf(fact, lineage = []) {
  const ids = [
    ...(Array.isArray(fact?.evidenceIds) ? fact.evidenceIds : []),
    ...(Array.isArray(fact?.provenance?.evidenceIds) ? fact.provenance.evidenceIds : [])
  ].filter(Boolean).map(String);
  const lineageSet = new Set((lineage ?? []).map(String));
  return [...new Set(ids.filter((id) => !id.startsWith("reflex:") && !lineageSet.has(id)))];
}

function authorityOf(fact) {
  const value = fact?.eligibilityStatus ?? fact?.ksc?.eligibilityStatus ?? fact?.ksc?.eligibility?.status ?? "unknown";
  const text = String(value).toLowerCase();
  if (["ineligible", "forbidden", "denied", "blocked"].includes(text)) return "ineligible";
  if (["eligible", "current", "allowed"].includes(text)) return "eligible";
  if (["conditional", "unknown", ""].includes(text)) return text || "unknown";
  return text;
}

function semanticSupportOf(fact) {
  if (fact?.verification?.semanticSupport === true || fact?.provenance?.semanticSupport === true) return "declared";
  return "not_assessed";
}

export function reliabilityLine(assessment) {
  if (!assessment) return null;
  return { level: assessment.level, basis: assessment.basis.slice(0, 3) };
}

/**
 * @param {object} fact
 * @param {object} [options]
 * @param {object} [options.config]
 * @param {string} [options.currentObservation] a fresh, independent observation
 * @param {Array<string>} [options.lineage] fact ids already visible in this context
 */
export function assessReliability(fact, { config = null, currentObservation = "", lineage = [] } = {}) {
  const basis = [];
  const limitations = [];
  const caps = [];
  const cap = (value, reason) => { caps.push({ value, reason }); };
  if (!fact || typeof fact.statement !== "string" || !fact.statement.trim()) {
    return {
      level: "unknown", score: 0, basis: ["缺少可核对的命题"], limitations: ["no_statement"],
      lineageKey: null, independent: false, heuristic: true,
      dimensions: { sourceBound: false, evidenceVisible: false, semanticSupport: "not_assessed", authority: "unknown" }
    };
  }
  const source = canonicalSourceUri(fact);
  const evidence = String(fact.evidenceLevel ?? fact.ksc?.evidenceLevel ?? "unknown").toLowerCase();
  const status = String(fact.evidenceStatus ?? evidence).toLowerCase();
  const tags = (fact.tags ?? []).join(" ");
  const assertionType = String(fact.assertionType ?? "assertion").toLowerCase();
  const authority = authorityOf(fact);
  const evidenceIds = evidenceIdsOf(fact, lineage);
  const semanticSupport = semanticSupportOf(fact);
  let score = EVIDENCE_BASE[evidence] ?? 0;
  if (!score) limitations.push("evidence_level_unknown");
  if (!source) { cap(0.25, "source_unbound"); limitations.push("source_unbound"); }
  else basis.push("来源可绑定");

  if (WEAK_STATUS.has(status) && !["verified", "static", "decision"].includes(evidence)) {
    cap(0.38, "evidence_status_weak");
    limitations.push("evidence_status_weak");
  }
  if (REPORTED_TAGS.test(tags)) {
    // A user's report is strong evidence about what the user said, not about a
    // technical mechanism. Keep it usable but never automatically high.
    const preference = PREFERENCE_CLAIM.test(fact.statement) && !TECHNICAL_CLAIM.test(fact.statement);
    cap(preference ? 0.82 : 0.55, preference ? "reported_preference" : "reported_not_independently_verified");
    limitations.push(preference ? "reported_preference" : "reported_not_independently_verified");
  }
  if (assertionType !== "assertion" && !COUNTEREXAMPLE_TYPES.has(assertionType)) {
    cap(0.45, "non_assertion_record");
    limitations.push("non_assertion_record");
  }
  const semanticLoss = fact.semanticLoss === true || fact.truncated === true || fact.extractionQuality === "lossy";
  if (semanticLoss) { cap(0.45, "extraction_may_have_lost_meaning"); limitations.push("extraction_may_have_lost_meaning"); }
  // A counterexample is a first-class observation: its being a counterexample
  // must not lower reliability. A record that has been contradicted, or whose
  // lifecycle is invalid, is different from a valid historical counterexample.
  if (fact.contradicted === true || fact.knowledgeValidity?.status === "invalid") {
    cap(0.42, "record_contradicted_or_invalid");
    limitations.push("record_contradicted_or_invalid");
  }
  if ((fact.conflicts ?? []).length) {
    // A recorded inter-source conflict is an applicability/authority question,
    // not proof that this historical observation is false.
    limitations.push("recorded_conflict_requires_applicability_check");
  }
  if (authority === "ineligible") {
    cap(0, "authority_ineligible");
    limitations.push("authority_ineligible");
  }
  if (fact.sourceClass === "reflex-injection" || fact.provenance?.injectedBy === "memory-reflex") {
    cap(0.3, "memory_echo_not_independent_evidence");
    limitations.push("memory_echo_not_independent_evidence");
  }
  const independent = evidenceIds.length >= 2 || fact.independentEvidence === true;
  if (independent) {
    basis.push("存在独立证据链");
  } else if (evidence === "verified" || evidence === "static") {
    basis.push("来源标注为" + (evidence === "verified" ? "已验证" : "静态核对"));
  }
  const labelOnly = !independent && semanticSupport !== "declared" && !AUTHORITATIVE_PREFERENCE.has(evidence);
  if (labelOnly) {
    // A label plus a URI is not semantic support for the proposition. It can
    // order candidates, but it cannot by itself produce "high" reliability.
    cap(0.79, "label_only_no_semantic_support");
    limitations.push("label_only_no_semantic_support");
  }
  if (lineage.length && lineage.some((id) => String(id) === String(fact.id))) {
    // Re-injection is not a new observation, but repeated valid use is also
    // not evidence against the proposition. Record the lineage and withhold
    // independent-evidence credit; do not lower the proposition's reliability.
    limitations.push("same_lineage_already_visible");
  }
  if (currentObservation && normalizeStatement(currentObservation) === normalizeStatement(fact.statement)) {
    basis.push("与当前观察文本一致");
  }
  if (COUNTEREXAMPLE_TYPES.has(assertionType) || fact.counterexample === true) {
    basis.push("历史反例/失败记录，按来源独立评估");
  }
  const capCeiling = caps.length ? Math.min(...caps.map((c) => c.value)) : 1;
  score = score + (independent ? 0.08 : 0);
  score = Math.min(score, capCeiling);
  if (!basis.length) basis.push("仅记录证据等级与来源");
  const finalScore = Number(clamp(score).toFixed(3));
  return {
    level: levelFor(finalScore),
    score: finalScore,
    basis: basis.slice(0, 4),
    limitations: [...new Set(limitations)].slice(0, 5),
    lineageKey: [source, fact.factUid ?? fact.assertionId ?? fact.nativeId ?? fact.id, normalizeStatement(fact.statement)].join("|"),
    independent,
    heuristic: true,
    dimensions: {
      sourceBound: Boolean(source),
      evidenceLevel: evidence,
      evidenceVisible: evidenceIds.length > 0,
      semanticSupport,
      authority
    }
  };
}

export function reliabilityMeets(assessment, minimum = "medium") {
  const rank = { unknown: 0, low: 1, medium: 2, high: 3 };
  return rank[assessment?.level ?? "unknown"] >= rank[minimum] ? true : false;
}
