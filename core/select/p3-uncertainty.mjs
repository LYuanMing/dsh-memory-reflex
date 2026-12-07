/**
 * P3 uncertainty entry (P4, shadow experiment).
 *
 * The deterministic selector can end in two states that still need one bounded
 * semantic adjudication:
 *  - it injected a fact whose lifecycle/validity is only conditional, or
 *  - it abstained on a gap while a candidate passed the hard grounding gate and
 *    was rejected only by the lexical/attribute soft floor.
 *
 * Hard rejections (entity, scope, assertion, owner, condition negation) never
 * trigger. This module only names the uncertainty; it does not call a model and
 * it does not change the selector.
 */
import { validityGate } from "./validity.mjs";
import { necessityGate } from "./necessity.mjs";
import { assessGrounding } from "./grounding.mjs";

const UNCERTAIN_VALIDITY_REASONS = new Set([
  "unknown_validity",
  "pending_evolution",
  "unresolved_conflict",
  "evidence_not_current"
]);

const SOFT_GROUNDING_REASONS = new Set([
  "attribute_gap_mismatch"
]);

const SOFT_NECESSITY_REASONS = new Set([
  "low_relevance",
  "below_threshold"
]);

function unique(values) {
  return [...new Set(values)];
}

/**
 * @param {object} input
 * @param {object} input.decision result of select()
 * @param {Array<object>} input.needs admitted open needs
 * @param {(needId: string) => Array<object>} input.candidatesFor
 * @param {object} input.config normalized config
 * @param {object} [input.runtimeFacts]
 * @returns {{trigger: boolean, cases: Array<object>}}
 */
export function assessP3Uncertainty({ decision, needs = [], candidatesFor, config, runtimeFacts = null } = {}) {
  const out = { trigger: false, cases: [] };
  if (!decision || !Array.isArray(needs) || typeof candidatesFor !== "function") return out;
  for (const need of needs) {
    if (!need || need.status !== "open") continue;
    const group = (decision.groups ?? []).find((g) => g.need?.id === need.id);
    if (group) {
      const uncertain = (group.facts ?? []).filter((fact) => {
        const validity = fact?.knowledgeValidity;
        return validity?.status === "conditional" && UNCERTAIN_VALIDITY_REASONS.has(validity.reason);
      });
      if (uncertain.length) {
        out.cases.push({
          needId: need.id,
          kind: "post_selection",
          reasons: unique(uncertain.map((fact) => fact.knowledgeValidity.reason)),
          facts: uncertain.map((fact) => ({
            id: fact.id,
            validity: fact.knowledgeValidity?.status ?? null,
            reason: fact.knowledgeValidity?.reason ?? null
          }))
        });
      }
      continue;
    }
    const abstained = (decision.abstained ?? []).find((entry) => entry.need === need.id);
    if (abstained?.reason !== "gap_not_covered") continue;
    const raw = candidatesFor(need.id) ?? [];
    if (!raw.length) continue;
    const validity = validityGate({
      facts: raw, need, config, now: runtimeFacts?.now ?? Date.now(), runtimeFacts
    });
    if (!validity.ok) continue;
    const necessity = necessityGate({ need, facts: validity.usable, config });
    const rejectedById = new Map((necessity.rejected ?? []).map((entry) => [entry.fact.id, entry]));
    const triggers = [];
    for (const fact of validity.usable) {
      const rejection = rejectedById.get(fact.id);
      if (!rejection) continue;
      const grounding = assessGrounding({ need, fact });
      if (grounding.ok && SOFT_NECESSITY_REASONS.has(rejection.reason)) {
        triggers.push({
          id: fact.id,
          reason: "lexical_floor_with_hard_grounding",
          necessityReason: rejection.reason,
          grounding: { ok: true, method: grounding.method ?? null }
        });
        continue;
      }
      if (!grounding.ok && SOFT_GROUNDING_REASONS.has(grounding.reason)) {
        triggers.push({
          id: fact.id,
          reason: "soft_attribute_gap_mismatch",
          necessityReason: rejection.reason,
          grounding: { ok: false, reason: grounding.reason }
        });
      }
    }
    if (triggers.length) {
      out.cases.push({
        needId: need.id,
        kind: "abstention",
        reasons: unique(triggers.map((entry) => entry.reason)),
        facts: triggers
      });
    }
  }
  out.trigger = out.cases.length > 0;
  return out;
}
