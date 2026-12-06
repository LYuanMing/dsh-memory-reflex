import { estimateText } from "../tokens/estimate.mjs";
import { evidenceScore } from "./conflict.mjs";

export function groupTokens(facts, config) {
  const header = estimateText("[memory-reflex]");
  return header + facts.reduce((n, f) => n + estimateText(f.statement) + 12 + (f.conditions?.length ?? 0) * 8, 0);
}

/**
 * V_inject = B - rent - risk. Rent is charged once per group, never inside the
 * per-fact relevance score. V(empty)=0 is the baseline.
 */
function clamp01(value) { return Math.max(0, Math.min(1, Number(value))); }

function applicabilityFactor(status, cueing = false) {
  if (status === "applicable") return 1;
  if (status === "conditional") return 0.72;
  if (status === "unknown") return 0.4;
  if (status === "conflicted") return 0.55;
  if (status === "not_applicable") {
    // A currently inapplicable historical failure can still carry analogy
    // value as a cue. This is not a licence to bypass a hard authority gate;
    // the gate runs before scoring. As supplementation it remains worthless.
    return cueing ? 0.35 : 0;
  }
  return 1;
}

/**
 * V_inject = B - rent - risk. Rent is charged once per group, never inside the
 * per-fact relevance score. V(empty)=0 is the baseline.
 *
 * P3 extends the same Memory Gain with reliability, applicability, delta and
 * explicit cost/risk terms. These are heuristic penalties, not calibrated
 * probabilities; a hard eligibility gate still runs before this function.
 */
export function scoreGroup({
  need, facts, gapCoverage, risk = 0, uniqueness = 1, config, extraTokens = 0,
  decisionUtility = null, knowledgeGain = 1, binding = 0,
  reliability = null, applicability = null, delta = null, cueing = false, retrievalCost = 0,
  verificationCost = 0, latencyCost = 0, errorRisk = 0, misapplicationRisk = 0,
  anchoringRisk = 0, needUncertainty = 0
}) {
  const tokens = groupTokens(facts, config) + extraTokens;
  const evidence = facts.reduce((n, f) => n + evidenceScore(f.evidenceLevel), 0) / Math.max(1, facts.length);
  const base =
    config.select.blockingWeight * (need.blocking ? 1 : 0) +
    config.select.evidenceWeight * evidence +
    config.select.uniquenessWeight * uniqueness +
    config.select.gapWeight * gapCoverage;
  // Decision utility is a bounded tie-breaker, not a replacement for K=0.
  // No frame -> no factor, preserving legacy arithmetic.
  const decisionFactor = Number.isFinite(decisionUtility) ? 0.85 + 0.15 * clamp01(decisionUtility) : 1;
  const b = (base + (config.select.bindingWeight ?? 0) * binding) * decisionFactor;
  const rent = tokens * config.select.remainingRequests * 0.25 * config.select.lambdaToken;
  const hasP3 = reliability !== null || applicability !== null || delta !== null;
  let v = b - rent - risk;
  let marginalGain = b - rent - risk;
  let factors = null;
  if (hasP3) {
    const reliabilityScore = reliability && Number.isFinite(reliability.score) ? clamp01(reliability.score) : 0.5;
    const reliabilityFactor = 0.5 + 0.5 * reliabilityScore;
    const appFactor = applicability?.status ? applicabilityFactor(applicability.status, cueing || applicability.cueing === true) : 1;
    const deltaIncrement = delta && Number.isFinite(delta.increment) ? clamp01(delta.increment) : 1;
    const deltaFactor = 0.6 + 0.4 * deltaIncrement;
    const noveltyFactor = 0.6 + 0.4 * clamp01(knowledgeGain);
    const benefit = b * reliabilityFactor * appFactor * deltaFactor * noveltyFactor;
    const costs = retrievalCost + verificationCost + latencyCost;
    const risks = risk + errorRisk + misapplicationRisk + anchoringRisk + needUncertainty;
    marginalGain = benefit - rent - costs - risks;
    v = marginalGain;
    factors = { reliabilityFactor, applicabilityFactor: appFactor, deltaFactor, noveltyFactor, reliabilityScore, deltaIncrement };
  }
  return {
    v, b, rent, risk, tokens, knowledgeGain, marginalGain,
    costs: { retrievalCost, verificationCost, latencyCost },
    risks: { errorRisk, misapplicationRisk, anchoringRisk, needUncertainty },
    components: {
      evidence, gapCoverage, uniqueness, blocking: need.blocking ? 1 : 0,
      decisionUtility, decisionFactor, knowledgeGain, binding,
      reliability: reliability ? { level: reliability.level, score: reliability.score } : null,
      applicability: applicability ? { status: applicability.status, reasons: applicability.reasons } : null,
      delta: delta ? { increment: delta.increment, reason: delta.reason } : null,
      p3: factors, heuristic: hasP3
    }
  };
}
