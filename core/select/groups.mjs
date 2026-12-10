import { candidateFactKey } from "../facts/identity.mjs";
import { closeDependencies } from "./dependency.mjs";
import { checkApplicability } from "./applicability.mjs";
import { resolveConflict, crossCandidateConflicts } from "./conflict.mjs";
import { scoreGroup } from "./value.mjs";
import { assessBinding } from "./binding.mjs";
import { assessReliability, reliabilityMeets } from "../knowledge/reliability.mjs";
import { assessApplicability } from "../knowledge/applicability.mjs";
import { computeKnowledgeDelta } from "../knowledge/delta.mjs";
import { claimVisibility } from "../knowledge/semantics.mjs";

function attachP3(fact, value) {
  Object.defineProperty(fact, "p3", { value, enumerable: false, configurable: true, writable: true });
  return value;
}

function conditionText(value) {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "object") return Object.values(value).map(conditionText).filter(Boolean).join(" ");
  return String(value);
}

// A fact already stated in the visible request is not new knowledge. This is a
// deterministic claim-visibility check, not semantic coverage: the statement
// and every stated condition/exception must actually appear without negation.
// It runs even when optional context awareness / P3 Delta are disabled, because
// otherwise a complete task specification still receives a duplicate block.
export function isStatementVisibleInRequest(fact, runtimeFacts) {
  const text = String(runtimeFacts?.visibleText ?? runtimeFacts?.p3Trust?.visibleText ?? "");
  const statement = String(fact?.statement ?? "");
  if (text.length < 12 || statement.length < 12) return false;
  const check = claimVisibility({ visibleText: text, claim: statement, similarityThreshold: 0.8 });
  if (!check.visible || check.negated || check.correction) return false;
  for (const value of [...(fact?.conditions ?? []), ...(fact?.exceptions ?? [])]) {
    const claim = conditionText(value);
    if (claim.length < 3) continue;
    const c = claimVisibility({ visibleText: text, claim, similarityThreshold: 0.7 });
    if (!c.visible || c.negated || c.correction) return false;
  }
  return true;
}

function cueLike(fact) {
  return fact.assertionType === "counterexample" || fact.counterexample === true
    || /(失败|反例|不行|报错|错误|NO_ROUTE|未验证|推翻|否证)/.test(String(fact.statement ?? ""));
}

function assessP3({ fact, need, verdict, runtimeFacts, config, isKnown }) {
  const trust = runtimeFacts.p3Trust;
  if (!trust?.enabled) return null;
  const reliability = assessReliability(fact, {
    config,
    currentObservation: trust.currentObservation ?? "",
    lineage: trust.lineage ?? []
  });
  const applicability = assessApplicability({
    fact, taskText: trust.taskText ?? "", decisionFrame: runtimeFacts.decisionFrame,
    runtimeFacts, config, currentObservation: trust.currentObservation ?? ""
  });
  const deltaEnabled = config.select?.knowledgeDelta?.enabled === true;
  const contextKnown = verdict?.state === "fully_known" || isKnown(runtimeFacts, fact);
  const delta = deltaEnabled
    ? computeKnowledgeDelta({
      fact, visibleText: trust.visibleText ?? "", known: isKnown(runtimeFacts, fact),
      contextState: verdict?.state ?? null, coverage: verdict ?? null
    })
    // Trust without Delta keeps the pre-P3 context increment. It may still
    // accept/reject on reliability and applicability, but it does not claim a
    // fact-level Delta it did not compute.
    : {
      needed: !contextKnown, fullyKnown: contextKnown, increment: contextKnown ? 0 : 1,
      reason: "delta_disabled", includeStatement: true, conditions: [...(fact.conditions ?? [])],
      exceptions: [...(fact.exceptions ?? [])], includeEvidence: true, includeLifecycle: true,
      background: false
    };
  let usage = null;
  if (reliabilityMeets(reliability, trust.minReliability ?? "medium")) {
    if (applicability.status === "applicable" && delta.needed) usage = "supplementation";
    else if (delta.needed && trust.allowCueing !== false && !applicability.hardBlocked
      && (applicability.status === "conditional" || applicability.status === "conflicted"
        || (applicability.status === "not_applicable" && applicability.cueEligible)
        || (applicability.cueEligible && applicability.status !== "applicable"))) usage = "cueing";
  }
  return { reliability, applicability, delta, usage };
}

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
    return (bb.modalityMatch - ba.modalityMatch) || (bb.lifecycleMatch - ba.lifecycleMatch) || (bb.currentUse - ba.currentUse) || (bb.update - ba.update) || (bb.ownerMatch - ba.ownerMatch) || (bb.score - ba.score)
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
    const unclaimed = seedSet.filter((f) => !claimed.has(candidateFactKey(f)) && !isKnown(runtimeFacts, f) && !isStatementVisibleInRequest(f, runtimeFacts));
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
    const knownDependencies = closure.facts.filter((f) => (isKnown(runtimeFacts, f) || isStatementVisibleInRequest(f, runtimeFacts)) && !unclaimed.includes(f));
    const unclaimedFacts = closure.facts.filter((f) => !claimed.has(candidateFactKey(f)) && !isKnown(runtimeFacts, f) && !isStatementVisibleInRequest(f, runtimeFacts));
    if (!unclaimedFacts.length) { rejected.push({ seedIds: seedSet.map((f) => f.id), reason: "already_selected" }); continue; }
    const app = checkApplicability({ facts: unclaimedFacts, runtimeFacts, config });
    if (!app.ok) { rejected.push({ seedIds: seedSet.map((f) => f.id), reason: "not_applicable", details: app.risk ?? [] }); continue; }
    const merged = resolveConflict({ facts: app.facts, config });
    const verdicts = new Map();
    for (const fact of merged.facts) verdicts.set(candidateFactKey(fact), verdictFor(runtimeFacts, fact, need));
    const p3 = new Map();
    if (runtimeFacts.p3Trust?.enabled) {
      for (const fact of merged.facts) {
        p3.set(candidateFactKey(fact), assessP3({ fact, need, verdict: verdicts.get(candidateFactKey(fact)), runtimeFacts, config, isKnown }));
      }
    }
    let freshFacts = merged.facts.filter((f) => {
      if (isKnown(runtimeFacts, f) || isStatementVisibleInRequest(f, runtimeFacts)) return false;
      const v = verdicts.get(candidateFactKey(f));
      if (v.state === "fully_known" || Number(v.increment ?? 1) <= 0.05) return false;
      if (runtimeFacts.p3Trust?.enabled && !p3.get(candidateFactKey(f))?.usage) return false;
      return true;
    });
    const knownFacts = merged.facts.filter((f) => !freshFacts.includes(f));
    for (const f of knownDependencies) if (!knownFacts.includes(f)) knownFacts.push(f);
    if (!freshFacts.length) {
      const states = [...verdicts.values()].map((v) => v.state);
      const reason = states.length && states.every((s) => s === "outdated") ? "outdated_context"
        : merged.facts.every((f) => isStatementVisibleInRequest(f, runtimeFacts)) ? "statement_visible_in_request"
        : "fully_known_context";
      rejected.push({ seedIds: seedSet.map((f) => f.id), reason, contextStates: states, trust: runtimeFacts.p3Trust?.enabled ? "no_reliable_applicable_delta" : null });
      continue;
    }
    let usage = runtimeFacts.p3Trust?.enabled ? "supplementation" : null;
    if (runtimeFacts.p3Trust?.enabled) {
      const usages = freshFacts.map((f) => p3.get(candidateFactKey(f))?.usage ?? "supplementation");
      if (usages.every((u) => u === "cueing")) usage = "cueing";
      else if (usages.every((u) => u === "supplementation")) usage = "supplementation";
      else usage = "mixed";
      // Keep both supplementation and cueing facts. Dropping cues from a mixed
      // group would lose necessary exceptions, limits and counterexamples.
    }
    if (!freshFacts.length) {
      rejected.push({ seedIds: seedSet.map((f) => f.id), reason: "trust_filtered", contextStates: [...verdicts.values()].map((v) => v.state) });
      continue;
    }
    const knowledgeGain = runtimeFacts.p3Trust?.enabled
      ? 1 - freshFacts.reduce((p, f) => p * (1 - Math.max(0, Math.min(1, Number(p3.get(candidateFactKey(f))?.delta?.increment ?? 1)))), 1)
      : 1 - freshFacts.reduce((p, f) => p * (1 - Math.max(0, Math.min(1, Number(verdicts.get(candidateFactKey(f)).increment ?? 1)))), 1);
    const incomplete = closure.complete === false;
    let risk = app.risk.reduce((n, r) => n + (r.penalty ?? 0.05), 0) + (incomplete ? 0.1 : 0);
    let reliabilityAvg = null;
    let applicabilityWorst = null;
    let deltaAvg = null;
    if (runtimeFacts.p3Trust?.enabled) {
      const trustItems = freshFacts.map((f) => p3.get(candidateFactKey(f)));
      reliabilityAvg = {
        level: trustItems.some((t) => t.reliability.level === "low") ? "low" : trustItems.every((t) => t.reliability.level === "high") ? "high" : "medium",
        score: trustItems.reduce((n, t) => n + t.reliability.score, 0) / trustItems.length,
        basis: trustItems.flatMap((t) => t.reliability.basis).slice(0, 3)
      };
      const rank = { unknown: 0, not_applicable: 1, conflicted: 2, conditional: 3, applicable: 4 };
      applicabilityWorst = trustItems.map((t) => t.applicability.status).sort((a, b) => rank[a] - rank[b])[0] ?? "unknown";
      deltaAvg = trustItems.reduce((n, t) => n + t.delta.increment, 0) / trustItems.length;
      // Cueing already carries an explicit anchoringRisk below. Do not charge
      // the same anchoring hazard twice just because the group is a cue.
      const riskTerms = trustItems.reduce((n, t) => n + (1 - t.reliability.score) * 0.12 + (t.applicability.status === "conditional" ? 0.04 : 0), 0);
      risk += riskTerms;
    }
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
    const currentUse = freshFacts.length
      ? bindingStats.reduce((n, b) => n + b.currentUse, 0) / freshFacts.length
      : 0;
    const score = scoreGroup({
      need, facts: freshFacts, gapCoverage, risk, binding,
      uniqueness: 1, config, extraTokens: merged.contradictions.length * 16,
      decisionUtility, knowledgeGain,
      reliability: reliabilityAvg,
      applicability: runtimeFacts.p3Trust?.enabled ? { status: applicabilityWorst, cueing: usage === "cueing" || usage === "mixed" } : null,
      delta: deltaAvg == null ? null : { increment: deltaAvg },
      retrievalCost: runtimeFacts.p3Trust?.enabled ? 0.02 : 0,
      verificationCost: runtimeFacts.p3Trust?.enabled ? (usage === "cueing" ? 0.06 : 0.02) : 0,
      errorRisk: runtimeFacts.p3Trust?.enabled ? (1 - (reliabilityAvg?.score ?? 0.5)) * 0.15 : 0,
      misapplicationRisk: runtimeFacts.p3Trust?.enabled && applicabilityWorst !== "applicable" ? 0.05 : 0,
      anchoringRisk: usage === "cueing" ? 0.05 : 0,
      needUncertainty: need.source?.potential === true ? 0.05 : 0
    });
    const rank = score.v + (config.select.knowledgeWeight ?? 0) * knowledgeGain;
    const valueConflicts = crossCandidateConflicts({
      chosen: freshFacts,
      covered: (covered ?? []).map((c) => c.fact ?? c),
      attributeHints,
      isKnown: (f) => isKnown(runtimeFacts, f)
    });
    for (const fact of freshFacts) attachP3(fact, p3.get(candidateFactKey(fact)));
    groups.push({
      need, facts: freshFacts, closureFacts: merged.facts, knownFacts, knownDependencies, valueConflicts,
      score: { ...score, rank }, contradictions: merged.contradictions, dropped: merged.dropped,
      recovery: Boolean(need.recoveryOf), incomplete, missingOptional: closure.missingOptional,
      contextStates: freshFacts.map((f) => ({ id: f.id, ...verdicts.get(candidateFactKey(f)) })),
      seedIds: unclaimed.map((f) => f.id),
      usage,
      trust: reliabilityAvg ? {
        reliability: reliabilityAvg,
        applicability: applicabilityWorst,
        delta: deltaAvg
      } : null,
      semantics: { ownerMatch, update, modalityMatch, lifecycleMatch, currentUse }
    });
  }
  groups.sort((a, b) =>
    (b.semantics.modalityMatch - a.semantics.modalityMatch)
    || (b.semantics.lifecycleMatch - a.semantics.lifecycleMatch)
    || (b.semantics.currentUse - a.semantics.currentUse)
    || (b.semantics.update - a.semantics.update)
    || (b.semantics.ownerMatch - a.semantics.ownerMatch)
    || (b.score.rank - a.score.rank)
    || (a.score.tokens - b.score.tokens));
  return { groups, rejected, seedCount: seedSets.length };
}
