import { bigramContainment } from "../util/text.mjs";
import { reliabilityMeets } from "./reliability.mjs";

/**
 * P4 Need adjudication: a P2 proposal is a hypothesis about a missing piece of
 * knowledge, not an admitted Need. Every route — including a historical cue —
 * passes the same final gate: authority, decision binding, reliability,
 * uncertainty, visible Delta and cue policy. Cueing is never an early exit.
 */
export const ADJUDICATION_STATUSES = Object.freeze([
  "accepted", "uncertain", "observe", "no_need", "covered", "not_applicable", "insufficient_gain"
]);

function cueReason(proposal, applicability) {
  if (applicability?.status === "not_applicable") return "inapplicable_historical_cue";
  if (applicability?.status === "conflicted") return "conflict_cue";
  if (applicability?.status === "conditional") return "conditional_knowledge_as_cue";
  if (/exception|failure|counterexample|conflict/.test(String(proposal?.reason ?? ""))) return "historical_exception_cue";
  return "decision_relevant_cue";
}

function coveredByOpenNeed(proposal, openNeeds = []) {
  const text = proposal?.question ?? proposal?.factStatement ?? "";
  for (const need of openNeeds) {
    if (need.status !== "open") continue;
    if (bigramContainment(need.question, text) >= 0.7) return need;
    if (need.structure?.focus && proposal?.provenance?.factId && String(need.structure.focus).includes(String(proposal.provenance.factId))) return need;
  }
  return null;
}

function ineligible(fact) {
  const value = String(fact?.eligibilityStatus ?? fact?.ksc?.eligibilityStatus ?? fact?.ksc?.eligibility?.status ?? "").toLowerCase();
  return ["ineligible", "forbidden", "denied", "blocked", "revoked"].includes(value);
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
    limitations: [...(reliability?.limitations ?? [])].slice(0, 4),
    hardBlocked: false
  };
  if (!proposal || !fact) return { ...base, status: "uncertain", reason: "missing_proposal_or_fact" };
  const existing = coveredByOpenNeed(proposal, openNeeds);
  if (existing) return { ...base, status: "covered", reason: "open_need_already_covers", coveredBy: existing.id };
  if (delta && delta.fullyKnown) return { ...base, status: "covered", reason: "already_visible" };
  if (!delta?.needed) return { ...base, status: "no_need", reason: "no_visible_delta" };

  // Hard authority/lifecycle gates cannot be bypassed by a cue. A conditional
  // or currently false condition is not in this category; it may still cue.
  if (applicability?.hardBlocked === true || ineligible(fact) || fact?.knowledgeValidity?.status === "invalid") {
    return { ...base, status: "not_applicable", reason: "hard_gate", hardBlocked: true, usage: null, limitations: [...base.limitations, "hard_gate"] };
  }

  const decisionBound = Boolean(proposal.binding?.decisionKey || decisionFrame?.decisionKey || proposal.binding?.objective);
  if (config?.requireDecisionBinding !== false && !decisionBound) {
    return { ...base, status: "observe", reason: "no_decision_binding" };
  }
  if (!reliabilityMeets(reliability, config?.minReliability ?? "medium")) {
    return { ...base, status: "uncertain", reason: "reliability_below_threshold" };
  }
  if (proposal.uncertainty === "high" && config?.allowHighUncertainty !== true) {
    return { ...base, status: "observe", reason: "high_need_uncertainty" };
  }
  if (delta.increment < (config?.minDelta ?? 0.05)) {
    return { ...base, status: "insufficient_gain", reason: "delta_below_threshold" };
  }
  if (applicability?.status === "unknown") {
    return { ...base, status: "observe", reason: "applicability_unknown" };
  }

  const semanticCue = (delta.exceptions?.length ?? 0) > 0
    || /exception|failure|counterexample|conflict/.test(String(proposal?.reason ?? ""));
  const cueCandidate = applicability?.status === "conditional"
    || applicability?.status === "not_applicable"
    || applicability?.status === "conflicted"
    || applicability?.cueEligible === true
    || semanticCue;
  if (cueCandidate) {
    if (config?.allowCueing === false) return { ...base, status: "observe", reason: "cueing_disabled" };
    if (applicability?.status === "not_applicable" && applicability?.cueEligible !== true) {
      return { ...base, status: "not_applicable", reason: "not_applicable", limitations: [...base.limitations, "not_applicable_for_supplementation"] };
    }
    if (applicability?.status === "conflicted" && applicability?.cueEligible !== true) {
      return { ...base, status: "observe", reason: "conflict_without_cue_eligibility" };
    }
    return {
      ...base,
      status: "accepted",
      usage: "cueing",
      reason: cueReason(proposal, applicability),
      basis: [...base.basis, "历史/条件提示经过统一最终门"].slice(0, 5)
    };
  }

  if (applicability?.status === "not_applicable") {
    return { ...base, status: "not_applicable", reason: "not_applicable", limitations: [...base.limitations, "not_applicable_for_supplementation"] };
  }
  return {
    ...base,
    status: "accepted",
    usage: "supplementation",
    reason: "decision_relevant_reliable_applicable"
  };
}

export function summarizeAdjudication(items = []) {
  const counts = {};
  for (const item of items) counts[item.status] = (counts[item.status] ?? 0) + 1;
  return { total: items.length, counts };
}
