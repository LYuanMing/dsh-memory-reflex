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

const BINDING = /([A-Za-z_][\w.-]{1,})\s*(?:的)?\s*(?:当前|旧|实际)?\s*(?:值)?\s*(?:为|是|=|:|：|设为|改为|调整为|调整到|设置为)\s*(-?\d+(?:\.\d+)?)/g;

function numericBindings(statement) {
  const out = [];
  const text = String(statement ?? "");
  for (const m of text.matchAll(BINDING)) {
    const attr = m[1].toLowerCase();
    const tail = text.slice((m.index ?? 0) + m[0].length);
    const unit = tail.match(/^\s*(毫秒|ms|秒|s|分钟|min|字符|字节|bytes?|chars?|token|tokens|MB|GB|%)/i)?.[1]?.toLowerCase() ?? null;
    out.push([attr, m[2], unit]);
  }
  return out;
}

/**
 * Same-attribute numeric conflicts across the candidate pool. The chosen group
 * may legitimately contain one value, but the model must know that another
 * grounded candidate states a different value for the same attribute, otherwise
 * a tie-break looks authoritative. Annotations are not vetoes: the group stays,
 * the conflict is surfaced.
 */
export function crossCandidateConflicts({ chosen, covered, attributeHints = [], isKnown = () => false, limit = 6 }) {
  const hints = attributeHints.map((h) => String(h).toLowerCase()).filter(Boolean);
  if (!hints.length) return [];
  const inGroup = new Set(chosen.flatMap((f) => [f.id, f.nativeId].filter(Boolean)));
  const out = [];
  const seen = new Set();
  for (const fact of chosen) {
    for (const [attribute, value, unit] of numericBindings(fact.statement)) {
      if (!hints.some((h) => h === attribute || h.includes(attribute) || attribute.includes(h))) continue;
      for (const other of covered) {
        if (inGroup.has(other.id) || (other.nativeId && inGroup.has(other.nativeId))) continue;
        if (isKnown(other)) continue;
        for (const [oa, ov, ou] of numericBindings(other.statement)) {
          if (oa !== attribute) continue;
          if (Number(ov) === Number(value) && (!unit || !ou || unit === ou)) continue;
          const key = [attribute, fact.id, other.id, value, ov].join("|");
          if (seen.has(key) || out.length >= limit) continue;
          seen.add(key);
          out.push({
            attribute,
            chosenId: fact.nativeId ?? fact.id,
            chosenValue: value,
            otherId: other.nativeId ?? other.id,
            otherValue: ov
          });
        }
      }
    }
  }
  return out;
}
