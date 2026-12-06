import { normalizeStatement } from "../util/hash.mjs";
import { canonicalSourceUri } from "../facts/identity.mjs";

/**
 * P3 reliability is a coarse, traceable judgement about whether the record
 * supports its own proposition. It is deliberately not a calibrated
 * probability and it does not rank sources by type. Applicability is assessed
 * separately: a reliable record can be inapplicable to the current task.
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

function clamp(value) { return Math.max(0, Math.min(1, value)); }

function levelFor(score) {
  if (score >= 0.8) return "high";
  if (score >= 0.55) return "medium";
  if (score > 0) return "low";
  return "unknown";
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
 * @param {Array<string>} [options.lineage] provenance lineage ids already seen
 */
export function assessReliability(fact, { config = null, currentObservation = "", lineage = [] } = {}) {
  const basis = [];
  const limitations = [];
  if (!fact || typeof fact.statement !== "string" || !fact.statement.trim()) {
    return { level: "unknown", score: 0, basis: ["缺少可核对的命题"], limitations: ["no_statement"], lineageKey: null, independent: false };
  }
  const source = canonicalSourceUri(fact);
  const evidence = String(fact.evidenceLevel ?? fact.ksc?.evidenceLevel ?? "unknown").toLowerCase();
  const status = String(fact.evidenceStatus ?? evidence).toLowerCase();
  const tags = (fact.tags ?? []).join(" ");
  let score = EVIDENCE_BASE[evidence] ?? 0;
  if (!score) limitations.push("evidence_level_unknown");
  if (!source) { score = Math.min(score, 0.25); limitations.push("source_unbound"); }
  else basis.push("来源可绑定");

  if (WEAK_STATUS.has(status) && !["verified", "static", "decision"].includes(evidence)) {
    score = Math.min(score, 0.38);
    limitations.push("evidence_status_weak");
  }
  if (REPORTED_TAGS.test(tags)) {
    // A user's report is strong evidence about what the user said, not about a
    // technical mechanism. Keep it usable but never automatically high.
    const preference = PREFERENCE_CLAIM.test(fact.statement) && !TECHNICAL_CLAIM.test(fact.statement);
    score = Math.min(score, preference ? 0.82 : 0.55);
    limitations.push(preference ? "reported_preference" : "reported_not_independently_verified");
  }
  if (String(fact.assertionType ?? "assertion") !== "assertion") {
    score = Math.min(score, 0.45);
    limitations.push("non_assertion_record");
  }
  const semanticLoss = fact.semanticLoss === true || fact.truncated === true || fact.extractionQuality === "lossy";
  if (semanticLoss) { score = Math.min(score, 0.45); limitations.push("extraction_may_have_lost_meaning"); }
  if (fact.counterexample === true || fact.contradicted === true || (fact.conflicts ?? []).length) {
    score = Math.min(score, 0.42);
    limitations.push("counterevidence_or_conflict_present");
  }
  if (fact.sourceClass === "reflex-injection" || fact.provenance?.injectedBy === "memory-reflex") {
    score = Math.min(score, 0.3);
    limitations.push("memory_echo_not_independent_evidence");
  }
  const independentIds = [...new Set([
    ...(Array.isArray(fact.evidenceIds) ? fact.evidenceIds : []),
    ...(Array.isArray(fact.provenance?.evidenceIds) ? fact.provenance.evidenceIds : [])
  ].filter(Boolean))].filter((id) => !String(id).startsWith("reflex:"));
  const independent = independentIds.length >= 2 || fact.independentEvidence === true;
  if (independent) {
    score = clamp(score + 0.08);
    basis.push("存在独立证据链");
  } else if (evidence === "verified" || evidence === "static") {
    basis.push("来源标注为" + (evidence === "verified" ? "已验证" : "静态核对"));
  }
  if (lineage.length && lineage.some((id) => String(id) === String(fact.id))) {
    // Re-injection is not a new observation. Do not let provenance consolidation
    // raise confidence for the same lineage.
    score = Math.min(score, 0.5);
    limitations.push("same_lineage_repeated");
  }
  if (currentObservation && normalizeStatement(currentObservation) === normalizeStatement(fact.statement)) {
    basis.push("与当前观察一致");
  }
  if (!limitations.length) basis.push("未发现反证或语义损失");
  const finalScore = Number(clamp(score).toFixed(3));
  return {
    level: levelFor(finalScore),
    score: finalScore,
    basis: basis.slice(0, 4),
    limitations: [...new Set(limitations)].slice(0, 4),
    lineageKey: [source, fact.factUid ?? fact.assertionId ?? fact.nativeId ?? fact.id, normalizeStatement(fact.statement)].join("|"),
    independent,
    heuristic: true
  };
}

export function reliabilityMeets(assessment, minimum = "medium") {
  const rank = { unknown: 0, low: 1, medium: 2, high: 3 };
  return rank[assessment?.level ?? "unknown"] >= rank[minimum] ? true : false;
}
