import { necessityGate } from "./necessity.mjs";
import { closeDependencies } from "./dependency.mjs";
import { checkApplicability } from "./applicability.mjs";
import { resolveConflict } from "./conflict.mjs";
import { scoreGroup } from "./value.mjs";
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
    // Covered facts are ranked before closure: a need asks for the few facts
    // that answer it, not for every semantically related statement in a topic.
    const seedCap = config.select.seedCap ?? 1;
    const seeds = [...unclaimed]
      .sort((a, b) => (b.confidence - a.confidence) || (a.fact.statement.length - b.fact.statement.length))
      .slice(0, seedCap)
      .map((c) => c.fact);
    const closure = closeDependencies({ seeds, graph, maxFacts: config.injection.maxFactsPerBlock });
    if (!closure.ok) { abstained.push({ need: need.id, reason: closure.reason, missing: closure.missingRequired }); continue; }
    const unclaimedFacts = closure.facts.filter((f) => !claimed.has(factKey(f)));
    if (!unclaimedFacts.length) { abstained.push({ need: need.id, reason: "already_selected" }); continue; }
    const app = checkApplicability({ facts: unclaimedFacts, runtimeFacts, config });
    if (!app.ok) { abstained.push({ need: need.id, reason: "not_applicable" }); continue; }
    const merged = resolveConflict({ facts: app.facts, config });
    // §10.4 rule 2: missing supporting/optional evidence does not reject the
    // group, but it raises C_risk by one grade and is marked in the block.
    const incomplete = closure.complete === false;
    const risk = app.risk.reduce((n, r) => n + (r.penalty ?? 0.05), 0) + (incomplete ? 0.1 : 0);
    const unique = merged.facts.some((f) => !isKnown(runtimeFacts, f)) ? 1 : 0;
    const frame = runtimeFacts.decisionFrame ?? null;
    let decisionUtility = null;
    if (frame) {
      const sameDecision = need.decision?.id && need.decision.id === frame.decisionKey;
      const slot = (frame.missingKnowledge ?? []).find((m) => m.needId === need.id || (m.entity && m.entity === need.structure?.focus));
      decisionUtility = sameDecision ? 1 : slot ? 0.8 : 0.4;
      if (frame.status === "blocked" && need.source?.type === "tool-result") decisionUtility = 1;
    }
    const score = scoreGroup({
      need,
      facts: merged.facts,
      gapCoverage: gate.maxConfidence,
      risk,
      uniqueness: unique,
      config,
      extraTokens: merged.contradictions.length * 16,
      decisionUtility
    });
    for (const f of merged.facts) claimed.add(factKey(f));
    groups.push({
      need, facts: merged.facts, score, contradictions: merged.contradictions, dropped: merged.dropped,
      recovery: Boolean(need.recoveryOf), incomplete, missingOptional: closure.missingOptional
    });
  }
  const packed = packGroups({ groups, config });
  return {
    decision: packed.chosen.length ? "inject" : "abstain",
    groups: packed.chosen,
    rejected: packed.rejected,
    abstained,
    used: packed.used,
    considerAll: groups
  };
}
