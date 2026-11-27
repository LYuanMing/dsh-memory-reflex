import { jaccardBigrams } from "../util/text.mjs";

/**
 * Redundancy removal and contradiction pairing. Contradictions are never
 * silently dropped: both sides stay with an annotation so the model can compare.
 */
export function resolveConflict({ facts, config }) {
  const kept = [];
  const dropped = [];
  const contradictions = [];
  for (const fact of facts) {
    let duplicate = null;
    for (const k of kept) {
      const sim = jaccardBigrams(fact.statement, k.statement);
      if (sim >= config.select.redundancyThreshold) { duplicate = { fact, against: k.id, sim }; break; }
      const sameEntity = (fact.entities ?? []).some((e) => (k.entities ?? []).includes(e));
      if (sameEntity && fact.negation !== k.negation && sim >= 0.2) {
        contradictions.push({ a: k.id, b: fact.id, similarity: Number(sim.toFixed(2)) });
      }
    }
    if (duplicate) {
      const idx = kept.findIndex((k) => k.id === duplicate.against);
      const existing = kept[idx];
      if (existing && evidenceScore(fact.evidenceLevel) > evidenceScore(existing.evidenceLevel)) {
        kept[idx] = fact;
        dropped.push({ id: existing.id, reason: "redundant_lower_evidence" });
      } else {
        dropped.push({ id: fact.id, reason: "redundant" });
      }
      continue;
    }
    kept.push(fact);
  }
  return { facts: kept, dropped, contradictions };
}

export function evidenceScore(level) {
  return ({ verified: 1, static: 0.85, config: 0.8, decision: 0.75, observation: 0.7, conclusion: 0.7, assumption: 0.5, reported: 0.45, unverified: 0.4, inference: 0.4 })[level] ?? 0.5;
}
