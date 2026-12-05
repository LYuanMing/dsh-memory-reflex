import { candidateFactKey } from "../facts/identity.mjs";
import { closeDependencies } from "./dependency.mjs";
import { checkApplicability } from "./applicability.mjs";
import { resolveConflict, crossCandidateConflicts } from "./conflict.mjs";
import { scoreGroup } from "./value.mjs";
import { assessBinding } from "./binding.mjs";

function combinations(items, k) {
  const out = [];
  const walk = (start, pick) => {
    if (pick.length === k) { out.push(pick.slice()); return; }
    for (let i = start; i < items.length; i++) { pick.push(items[i]); walk(i + 1, pick); pick.pop(); }
  };
  walk(0, []);
  return out;
}

function verdictFor(runtimeFacts, fact, need) {
  const known = fact.contextStateByNeed?.[need.id];
  if (known) return known;
  const ctx = runtimeFacts.contextKnowledge;
  if (!ctx) return { state: "unknown", increment: 1, reason: "no_context_awareness" };
  return ctx.classify(fact, { need });
}

/**
 * Build a bounded feasible set of fact groups after the hard gates. The old
 * selector chose one seed and then scored it; that made V mostly a post-hoc
 * number. This module enumerates a small number of seed groups, closes each
 * group's dependencies, and lets the caller compare V and marginal knowledge.
 */
export function generateGroupCandidates({ need, covered, graph, runtimeFacts, config, claimed, gapCoverage = 1, isKnown = () => false, attributeHints = [] }) {
  const gen = config.select.groupGeneration ?? {};
  const enabled = gen.enabled !== false;
  const maxSeeds = enabled ? (gen.maxSeeds ?? 4) : (config.select.seedCap ?? 1);
  const maxSeedFacts = enabled ? (gen.maxSeedFacts ?? 2) : 1;
  const maxGroups = enabled ? (gen.maxGroups ?? 8) : 1;
  const ranked = covered.map((c) => ({ c, b: assessBinding({ need, fact: c.fact }) })).sort((a, b) => {
    const ba = a.b, bb = b.b;
    // Prefer an explicit update to the requested attribute, then a fact whose
    // explicit owner matches the question. This keeps "900 -> 300" ahead of an
    // old readback while still preferring the Ollama-owned fact over a generic
    // max_concurrent value.
    return (bb.modalityMatch - ba.modalityMatch) || (bb.lifecycleMatch - ba.lifecycleMatch) || (bb.update - ba.update) || (bb.ownerMatch - ba.ownerMatch) || (bb.score - ba.score)
      || (b.c.confidence - a.c.confidence) || (a.c.fact.statement.length - b.c.fact.statement.length);
  });
  const pool = ranked.slice(0, maxSeeds).map(({ c }) => c);
  const seedSets = [];
  for (const c of pool) seedSets.push([c.fact]);
  for (let k = 2; k <= maxSeedFacts; k++) for (const combo of combinations(pool.map((c) => c.fact), k)) seedSets.push(combo);
  const seen = new Set();
  const groups = [];
  const rejected = [];
  for (const seedSet of seedSets) {
    if (groups.length >= maxGroups) break;
    const key = seedSet.map((f) => candidateFactKey(f)).sort().join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    const unclaimed = seedSet.filter((f) => !claimed.has(candidateFactKey(f)) && !isKnown(runtimeFacts, f));
    if (!unclaimed.length) { rejected.push({ seedIds: seedSet.map((f) => f.id), reason: "already_selected" }); continue; }
    const closure = closeDependencies({ seeds: unclaimed, graph, maxFacts: config.injection.maxFactsPerBlock });
    if (!closure.ok) {
      rejected.push({ seedIds: seedSet.map((f) => f.id), reason: closure.reason, missing: closure.missingRequired ?? [] });
      continue;
    }
    // Known facts may appear in the dependency closure. They are already in
    // the target model's visible context, so injecting them again would charge
    // permanent rent for no new knowledge. Keep them out of the group while
    // preserving the closure record for audit.
    const knownDependencies = closure.facts.filter((f) => isKnown(runtimeFacts, f) && !unclaimed.includes(f));
    const unclaimedFacts = closure.facts.filter((f) => !claimed.has(candidateFactKey(f)) && !isKnown(runtimeFacts, f));
    if (!unclaimedFacts.length) { rejected.push({ seedIds: seedSet.map((f) => f.id), reason: "already_selected" }); continue; }
    const app = checkApplicability({ facts: unclaimedFacts, runtimeFacts, config });
    if (!app.ok) { rejected.push({ seedIds: seedSet.map((f) => f.id), reason: "not_applicable", details: app.risk ?? [] }); continue; }
    const merged = resolveConflict({ facts: app.facts, config });
    const verdicts = new Map();
    for (const fact of merged.facts) verdicts.set(candidateFactKey(fact), verdictFor(runtimeFacts, fact, need));
    const freshFacts = merged.facts.filter((f) => {
      if (isKnown(runtimeFacts, f)) return false;
      const v = verdicts.get(candidateFactKey(f));
      return v.state !== "fully_known" && Number(v.increment ?? 1) > 0.05;
    });
    const knownFacts = merged.facts.filter((f) => !freshFacts.includes(f));
    for (const f of knownDependencies) if (!knownFacts.includes(f)) knownFacts.push(f);
    if (!freshFacts.length) {
      const states = [...verdicts.values()].map((v) => v.state);
      const reason = states.length && states.every((s) => s === "outdated") ? "outdated_context" : "fully_known_context";
      rejected.push({ seedIds: seedSet.map((f) => f.id), reason, contextStates: states });
      continue;
    }
    const knowledgeGain = 1 - freshFacts.reduce((p, f) => p * (1 - Math.max(0, Math.min(1, Number(verdicts.get(candidateFactKey(f)).increment ?? 1)))), 1);
    const incomplete = closure.complete === false;
    const risk = app.risk.reduce((n, r) => n + (r.penalty ?? 0.05), 0) + (incomplete ? 0.1 : 0);
    const frame = runtimeFacts.decisionFrame ?? null;
    let decisionUtility = null;
    if (frame) {
      const sameDecision = need.decision?.id && need.decision.id === frame.decisionKey;
      const slot = (frame.missingKnowledge ?? []).find((m) => m.needId === need.id || (m.entity && m.entity === need.structure?.focus));
      decisionUtility = sameDecision ? 1 : slot ? 0.8 : 0.4;
      if (frame.status === "blocked" && need.source?.type === "tool-result") decisionUtility = 1;
    }
    const bindingStats = freshFacts.map((f) => assessBinding({ need, fact: f }));
    const binding = freshFacts.length
      ? bindingStats.reduce((n, b) => n + b.score, 0) / freshFacts.length
      : 0;
    const ownerMatch = freshFacts.length
      ? bindingStats.reduce((n, b) => n + b.ownerMatch, 0) / freshFacts.length
      : 0;
    const update = freshFacts.length
      ? bindingStats.reduce((n, b) => n + b.update, 0) / freshFacts.length
      : 0;
    const modalityMatch = freshFacts.length
      ? bindingStats.reduce((n, b) => n + b.modalityMatch, 0) / freshFacts.length
      : 0;
    const lifecycleMatch = freshFacts.length
      ? bindingStats.reduce((n, b) => n + b.lifecycleMatch, 0) / freshFacts.length
      : 0;
    const score = scoreGroup({
      need, facts: freshFacts, gapCoverage, risk, binding,
      uniqueness: 1, config, extraTokens: merged.contradictions.length * 16,
      decisionUtility, knowledgeGain
    });
    const rank = score.v + (config.select.knowledgeWeight ?? 0) * knowledgeGain;
    const valueConflicts = crossCandidateConflicts({
      chosen: freshFacts,
      covered: (covered ?? []).map((c) => c.fact ?? c),
      attributeHints,
      isKnown: (f) => isKnown(runtimeFacts, f)
    });
    groups.push({
      need, facts: freshFacts, closureFacts: merged.facts, knownFacts, knownDependencies, valueConflicts,
      score: { ...score, rank }, contradictions: merged.contradictions, dropped: merged.dropped,
      recovery: Boolean(need.recoveryOf), incomplete, missingOptional: closure.missingOptional,
      contextStates: freshFacts.map((f) => ({ id: f.id, ...verdicts.get(candidateFactKey(f)) })),
      seedIds: unclaimed.map((f) => f.id),
      semantics: { ownerMatch, update, modalityMatch, lifecycleMatch }
    });
  }
  groups.sort((a, b) =>
    (b.semantics.modalityMatch - a.semantics.modalityMatch)
    || (b.semantics.lifecycleMatch - a.semantics.lifecycleMatch)
    || (b.semantics.update - a.semantics.update)
    || (b.semantics.ownerMatch - a.semantics.ownerMatch)
    || (b.score.rank - a.score.rank)
    || (a.score.tokens - b.score.tokens));
  return { groups, rejected, seedCount: seedSets.length };
}
