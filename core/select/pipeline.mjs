import { necessityGate } from "./necessity.mjs";
import { generateGroupCandidates } from "./groups.mjs";
import { packGroups } from "./pack.mjs";

/**
 * Eight-step selection (doc §10). Returns a decision object; never throws for
 * ordinary low-value cases, and never injects when K=0.
 */
function factKey(fact) {
  return fact.id + ":" + (fact.revision ?? "");
}

function isKnown(runtimeFacts, fact) {
  if (!fact) return false;
  if (runtimeFacts.knownFactIds?.has?.(fact.id)) {
    const knownRevision = runtimeFacts.knownFactRevisions?.get?.(fact.id);
    // A recovered block only exposes the F-number, so its revision is unknown;
    // an explicit revision mismatch means the visible statement is stale.
    if (!knownRevision || !fact.revision || knownRevision === fact.revision) return true;
  }
  return Boolean(fact.nativeId && runtimeFacts.knownNativeIds?.has?.(fact.nativeId));
}

export function select({ needs, candidatesFor, graph, runtimeFacts, config, logger = null }) {
  const groups = [];
  const abstained = [];
  const claimed = new Set();
  for (const need of needs) {
    if (need.status !== "open") continue;
    const raw = candidatesFor(need.id);
    if (!raw.length) { abstained.push({ need: need.id, reason: "no_candidates" }); continue; }
    const gate = necessityGate({ need, facts: raw, config, logger });
    if (!gate.ok) { abstained.push({ need: need.id, reason: "gap_not_covered" }); continue; }
    const freshCovered = gate.covered.filter((c) => !isKnown(runtimeFacts, c.fact));
    if (!freshCovered.length) { abstained.push({ need: need.id, reason: "already_injected" }); continue; }
    const unclaimed = freshCovered.filter((c) => !claimed.has(factKey(c.fact)));
    if (!unclaimed.length) { abstained.push({ need: need.id, reason: "already_selected" }); continue; }
    const generated = generateGroupCandidates({
      need, covered: unclaimed, graph, runtimeFacts, config, claimed,
      gapCoverage: gate.maxConfidence, isKnown
    });
    if (!generated.groups.length) {
      const first = generated.rejected[0] ?? { reason: "no_feasible_group" };
      const reason = first.reason === "already_selected" ? "already_selected"
        : first.reason === "fully_known_context" ? "fully_known_context"
        : first.reason;
      abstained.push({ need: need.id, reason, missing: first.missing, rejected: generated.rejected.slice(0, 8) });
      continue;
    }
    const best = generated.groups[0];
    for (const f of best.facts) claimed.add(factKey(f));
    groups.push(best);
  }
  const packed = packGroups({ groups, config });
  return {
    decision: packed.chosen.length ? "inject" : "abstain",
    groups: packed.chosen,
    rejected: packed.rejected,
    abstained,
    used: packed.used,
    considerAll: groups.flatMap((g) => g.closureFacts ?? g.facts).filter((f, i, a) => a.findIndex((x) => x.id === f.id && x.revision === f.revision) === i)
  };
}
