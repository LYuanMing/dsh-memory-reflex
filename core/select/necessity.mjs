import { bigramContainment } from "../util/text.mjs";

const RELATED = {
  condition: { types: ["parameter", "condition", "version"], confidence: 0.65 },
  version: { types: ["version", "parameter", "condition"], confidence: 0.7 },
  parameter: { types: ["parameter", "version", "condition"], confidence: 0.7 },
  step: { types: ["procedure", "step"], confidence: 0.7 },
  failure_cause: { types: ["counterexample", "failure_cause", "step"], confidence: 0.65 },
  counterexample: { types: ["counterexample", "failure_cause"], confidence: 0.65 },
  definition: { types: ["definition", "parameter"], confidence: 0.55 }
};

function lexicalRelevance(need, fact) {
  // Only the need's own question counts. Gap descriptions are often terse
  // labels (or English) and would dilute containment without adding meaning.
  return bigramContainment(need.question ?? "", fact.statement ?? "");
}

function entityMatch(need, fact) {
  if (!need.entities.length) return true;
  const text = (fact.statement + " " + (fact.entities ?? []).join(" ")).toLowerCase();
  return need.entities.some((e) => e && text.includes(String(e).toLowerCase()));
}

/**
 * D-001 hard gate. A fact must cover the need's explicit gap; evidence quality,
 * novelty and blocking never substitute for coverage.
 */
export function assessGapCoverage({ need, facts, config }) {
  const min = config.select.minGapConfidence;
  const covered = [];
  const rejected = [];
  for (const fact of facts) {
    let confidence = 0;
    let method = "none";
    const relevance = lexicalRelevance(need, fact);
    if (relevance < config.select.minRelevance) {
      rejected.push({ fact, confidence: 0, method: "low_relevance", reason: "low_relevance", relevance });
      continue;
    }
    if (entityMatch(need, fact)) {
      if ((fact.answersGap ?? []).includes(need.gap.type)) {
        confidence = 0.9;
        method = "declared";
      } else {
        const rel = RELATED[need.gap.type];
        if (rel) {
          for (const t of rel.types) {
            if ((fact.answersGap ?? []).includes(t)) { confidence = rel.confidence * (0.6 + 0.4 * Math.min(1, relevance * 3)); method = "related:" + t; break; }
          }
        }
      }
    }
    if (confidence >= min) covered.push({ fact, confidence, method });
    else rejected.push({ fact, confidence, method, reason: confidence === 0 ? "no_gap_coverage" : "below_threshold" });
  }
  return {
    ok: covered.length > 0,
    covered,
    rejected,
    maxConfidence: covered.reduce((m, c) => Math.max(m, c.confidence), 0)
  };
}

export function necessityGate({ need, facts, config, logger = null }) {
  const coverage = assessGapCoverage({ need, facts, config });
  if (!coverage.ok) {
    logger?.("abstain_no_gap_coverage", { need: need.id, gap: need.gap.type, candidates: facts.length });
    return { ok: false, reason: "gap_not_covered", ...coverage };
  }
  return { ok: true, reason: null, ...coverage };
}
