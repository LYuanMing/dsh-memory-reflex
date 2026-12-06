import { bigramContainment } from "../util/text.mjs";
import { reliabilityMeets } from "./reliability.mjs";

/**
 * P3 Need adjudication: a P2 proposal is a hypothesis about a missing piece of
 * knowledge, not an admitted Need. This function keeps the hypothesis separate
 * from the decision to spend recall/injection authority.
 */
export const ADJUDICATION_STATUSES = Object.freeze([
  "accepted", "uncertain", "observe", "no_need", "covered", "not_applicable", "insufficient_gain"
]);

function cueUsage(proposal, applicability) {
  // A condition/exception/failure/conflict gap is a caution even when the fact
  // itself is applicable: the model still has to decide whether the current
  // plan hits it. Only a plain applicable supplement is framed as knowledge.
  if (applicability?.status === "conditional") return "cueing";
  if (/exception|failure|counterexample|conflict/.test(String(proposal?.reason ?? ""))) return "cueing";
  return "supplementation";
}

function coveredByOpenNeed(proposal, openNeeds = []) {
  const text = proposal.question ?? proposal.factStatement ?? "";
  for (const need of openNeeds) {
    if (need.status !== "open") continue;
    if (bigramContainment(need.question, text) >= 0.7) return need;
    if (need.structure?.focus && proposal.provenance?.factId && String(need.structure.focus).includes(String(proposal.provenance.factId))) return need;
  }
  return null;
}

export function adjudicatePotentialNeed({ proposal, fact, reliability, applicability, delta, openNeeds = [], config = null, decisionFrame = null, mode = "active" } = {}) {
  const base = {
    proposalId: proposal?.id ?? null,
    status: "uncertain",
    reason: null,
    usage: null,
    reliability: reliability?.level ?? "unknown",
    applicability: applicability?.status ?? "unknown",
    delta: delta?.increment ?? 0,
    basis: [...(reliability?.basis ?? []), ...(applicability?.reasons ?? [])].slice(0, 5),
    limitations: [...(reliability?.limitations ?? [])].slice(0, 4)
  };
  if (!proposal || !fact) return { ...base, status: "uncertain", reason: "missing_proposal_or_fact" };
  const existing = coveredByOpenNeed(proposal, openNeeds);
  if (existing) return { ...base, status: "covered", reason: "open_need_already_covers", coveredBy: existing.id };
  if (delta && delta.fullyKnown) return { ...base, status: "covered", reason: "already_visible" };
  if (!delta?.needed) return { ...base, status: "no_need", reason: "no_visible_delta" };
  if (applicability?.status === "not_applicable") {
    if (applicability.cueEligible && reliabilityMeets(reliability, "medium") && config?.allowCueing !== false) {
      return { ...base, status: "accepted", usage: "cueing", reason: "inapplicable_but_cue_eligible" };
    }
    return { ...base, status: "not_applicable", reason: "not_applicable", limitations: [...base.limitations, "not_applicable_for_supplementation"] };
  }
  if (applicability?.status === "conflicted") {
    if (reliabilityMeets(reliability, "medium")) return { ...base, status: "accepted", usage: "cueing", reason: "conflict_cue" };
    return { ...base, status: "observe", reason: "conflict_with_weak_evidence" };
  }
  if (applicability?.status === "unknown") {
    return { ...base, status: "observe", reason: "applicability_unknown" };
  }
  if (!reliabilityMeets(reliability, config?.minReliability ?? "medium")) {
    return { ...base, status: "uncertain", reason: "reliability_below_threshold" };
  }
  if (config?.requireDecisionBinding !== false && !proposal.binding?.decisionKey && !decisionFrame?.decisionKey) {
    return { ...base, status: "observe", reason: "no_decision_binding" };
  }
  if (proposal.uncertainty === "high" && config?.allowHighUncertainty !== true) {
    return { ...base, status: "observe", reason: "high_need_uncertainty" };
  }
  if (delta.increment < (config?.minDelta ?? 0.05)) {
    return { ...base, status: "insufficient_gain", reason: "delta_below_threshold" };
  }
  return {
    ...base,
    status: "accepted",
    usage: cueUsage(proposal, applicability),
    reason: applicability?.status === "conditional" ? "conditional_knowledge_as_cue" : "decision_relevant_reliable_applicable"
  };
}

export function summarizeAdjudication(items = []) {
  const counts = {};
  for (const item of items) counts[item.status] = (counts[item.status] ?? 0) + 1;
  return { total: items.length, counts };
}
