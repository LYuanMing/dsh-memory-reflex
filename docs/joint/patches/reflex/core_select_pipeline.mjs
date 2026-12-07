import { candidateFactKey } from "../facts/identity.mjs";
import { necessityGate } from "./necessity.mjs";
import { validityGate, assessKnowledgeValidity, attachValidity } from "./validity.mjs";
import { generateGroupCandidates } from "./groups.mjs";
import { packGroups } from "./pack.mjs";
import { normalizeStatement } from "../util/hash.mjs";
import { attributeTokens } from "./grounding.mjs";

/**
 * Eight-step selection (doc §10). Returns a decision object; never throws for
 * ordinary low-value cases, and never injects when K=0.
 */
function factKey(fact) {
  return candidateFactKey(fact);
}

function isKnown(runtimeFacts, fact) {
  if (!fact) return false;
  // P0: the Session Knowledge index is authoritative when enabled. It includes
  // the canonical source URI, so F001 from two topics cannot collide. Returning
  // false is meaningful here: the legacy nativeId fallback must not re-suppress
  // a different assertion with a reused local id.
  if (typeof runtimeFacts.isKnownFact === "function") {
    if (runtimeFacts.isKnownFact(fact) === true) return true;
    if (runtimeFacts.sessionDedupAuthoritative === true) return false;
  }
  if (runtimeFacts.knownFactIds?.has?.(fact.id)) {
    const knownRevision = runtimeFacts.knownFactRevisions?.get?.(fact.id);
    // A recovered block only exposes the F-number, so its revision is unknown;
    // an explicit revision mismatch means the visible statement is stale.
    if (!knownRevision || !fact.revision || knownRevision === fact.revision) return true;
  }
  // Native F-numbers are local to a topic and are reused by successive
  // assertions of the same fact. A KSC fact carries fact_uid, so identity must
  // be checked at that level first: otherwise a corrected 300 -> 500 successor
  // would be treated as the already-injected 300 and the correction lost.
  if (fact.factUid && runtimeFacts.knownFactUids?.has?.(fact.factUid)) return true;
  // A block recovered from the session surface only exposes its F-number. Match
  // it against the recovered statement, not just the reused F-number, so a
  // later corrected value is still injected while the same value is suppressed.
  if (fact.nativeId && runtimeFacts.knownNativeIds?.has?.(fact.nativeId)) {
    const knownStatement = runtimeFacts.knownNativeStatements?.get?.(fact.nativeId);
    if (fact.factUid) {
      // Without a recovered statement a KSC fact cannot be proven identical;
      // inject rather than lose a correction.
      if (!knownStatement || !fact.statement) return false;
      return normalizeStatement(knownStatement) === normalizeStatement(fact.statement);
    }
    if (!knownStatement || !fact.statement) return true;
    if (normalizeStatement(knownStatement) === normalizeStatement(fact.statement)) return true;
  }
  return false;
}

export function select({ needs, candidatesFor, graph, runtimeFacts, config, logger = null }) {
  const groups = [];
  const abstained = [];
  const claimed = new Set();
  for (const need of needs) {
    if (need.status !== "open") continue;
    const raw = candidatesFor(need.id);
    if (!raw.length) { abstained.push({ need: need.id, reason: "no_candidates" }); continue; }
    // KSC validity runs before necessity/context/gain. A superseded or
    // ineligible fact cannot win on relevance or token price; an unknown
    // lifecycle remains conditional rather than silently current.
    const validity = validityGate({
      facts: raw, need, config, now: runtimeFacts?.now ?? Date.now(), runtimeFacts
    });
    if (!validity.ok) {
      abstained.push({
        need: need.id, reason: "knowledge_invalid",
        rejected: validity.rejected.slice(0, 8)
      });
      continue;
    }
    for (const fact of validity.usable) attachValidity(fact, validity.assessments.get(fact.id) ?? null);
    const gate = necessityGate({ need, facts: validity.usable, config, logger });
    if (!gate.ok) {
      // Keep the per-candidate reason so an abstention can be attributed without
      // re-running the gate; this is diagnostic, never an injection bypass.
      abstained.push({ need: need.id, reason: "gap_not_covered", rejected: (gate.rejected ?? []).slice(0, 12) });
      continue;
    }
    const freshCovered = gate.covered.filter((c) => !isKnown(runtimeFacts, c.fact));
    if (!freshCovered.length) { abstained.push({ need: need.id, reason: "already_injected" }); continue; }
    const unclaimed = freshCovered.filter((c) => !claimed.has(factKey(c.fact)));
    if (!unclaimed.length) { abstained.push({ need: need.id, reason: "already_selected" }); continue; }
    const generated = generateGroupCandidates({
      need, covered: unclaimed, graph, runtimeFacts, config, claimed,
      gapCoverage: gate.maxConfidence, isKnown,
      attributeHints: attributeTokens(need)
    });
    // Dependency closure may pull in graph nodes that were not in the initial
    // candidate list; they must pass the same gate before the group can be used.
    const validGroups = [];
    for (const group of generated.groups) {
      const bad = [];
      for (const fact of group.facts) {
        if (!fact.knowledgeValidity) {
          attachValidity(fact, assessKnowledgeValidity({
            fact, need, config, now: runtimeFacts?.now ?? Date.now(), runtimeFacts
          }));
        }
        if (fact.knowledgeValidity.status === "invalid") bad.push({ fact: fact.id, reason: fact.knowledgeValidity.reason });
      }
      if (bad.length) generated.rejected.unshift({ reason: "knowledge_invalid_dependency", facts: bad });
      else validGroups.push(group);
    }
    if (!validGroups.length) {
      const first = generated.rejected[0] ?? { reason: "no_feasible_group" };
      const reason = first.reason === "already_selected" ? "already_selected"
        : first.reason === "fully_known_context" ? "fully_known_context"
        : first.reason;
      abstained.push({ need: need.id, reason, missing: first.missing, rejected: generated.rejected.slice(0, 8) });
      continue;
    }
    const best = validGroups[0];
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
    validityRejected: abstained.filter((a) => a.reason === "knowledge_invalid").flatMap((a) => a.rejected ?? []),
    considerAll: groups.flatMap((g) => g.closureFacts ?? g.facts).filter((f, i, a) => a.findIndex((x) => x.id === f.id && x.revision === f.revision) === i)
  };
}
