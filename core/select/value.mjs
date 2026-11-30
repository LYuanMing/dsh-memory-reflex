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
export function scoreGroup({ need, facts, gapCoverage, risk = 0, uniqueness = 1, config, extraTokens = 0, decisionUtility = null, knowledgeGain = 1, binding = 0 }) {
  const tokens = groupTokens(facts, config) + extraTokens;
  const evidence = facts.reduce((n, f) => n + evidenceScore(f.evidenceLevel), 0) / Math.max(1, facts.length);
  const base =
    config.select.blockingWeight * (need.blocking ? 1 : 0) +
    config.select.evidenceWeight * evidence +
    config.select.uniquenessWeight * uniqueness +
    config.select.gapWeight * gapCoverage;
  // Decision utility is a bounded tie-breaker, not a replacement for K=0.
  // No frame -> no factor, preserving legacy arithmetic.
  const decisionFactor = Number.isFinite(decisionUtility) ? 0.85 + 0.15 * Math.max(0, Math.min(1, decisionUtility)) : 1;
  const b = (base + (config.select.bindingWeight ?? 0) * binding) * decisionFactor;
  const rent = tokens * config.select.remainingRequests * 0.25 * config.select.lambdaToken;
  const v = b - rent - risk;
  return { v, b, rent, risk, tokens, knowledgeGain, components: { evidence, gapCoverage, uniqueness, blocking: need.blocking ? 1 : 0, decisionUtility, decisionFactor, knowledgeGain, binding } };
}
