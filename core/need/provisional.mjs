import { createNeed } from "./model.mjs";
import { rankFacts } from "../retrieval/rank.mjs";

const VALID_GAPS = new Set(["parameter", "condition", "version", "step", "counterexample", "failure_cause", "definition"]);

function gapFor(slot) {
  const a = String(slot?.attribute ?? "condition").toLowerCase();
  return VALID_GAPS.has(a) ? a : "definition";
}

/**
 * Provisional Recall: a cue from the current decision, checked only against
 * facts already in local cache. It never calls the backend and never injects
 * on its own; a hit creates a provisional need whose facts still pass the
 * ordinary necessity/grounding/dependency/budget gates. Default disabled.
 */
export function probeProvisional({ state, frame, view, config, detector }) {
  if (!config.provisional?.enabled) return null;
  if (!frame?.pendingDecision || !frame.missingKnowledge?.length) return null;
  if ((state.provisionalThisTurn ?? 0) >= (config.provisional.maxProbesPerTurn ?? 2)) {
    return { skipped: "turn_budget" };
  }
  const slot = frame.missingKnowledge[0];
  const key = [frame.decisionKey, slot.entity, slot.attribute].join("|");
  const meta = state.provisionalMeta.get(key);
  if (meta && meta.evidenceVersion === state.evidenceVersion && meta.epoch === state.epoch) {
    return { skipped: "same_evidence" };
  }
  const cached = [...(view.facts?.values?.() ?? [])].filter((f) => !f.compacted);
  if (!cached.length) return { skipped: "no_cached_facts", key };
  const gap = gapFor(slot);
  const need = createNeed({
    id: state.nextId("need"),
    kind: "knowledge",
    question: "暂定需求：" + frame.pendingDecision + "；缓存中是否有关于 " + (slot.entity || "当前实体") + " 的" + gap + "？",
    entities: slot.entity ? [slot.entity] : [],
    gap: { type: gap, description: "provisional" },
    blocking: false,
    confidence: 0.35,
    ruleId: "P1",
    epoch: state.epoch,
    step: state.step,
    scopeUri: config.scope.scopeUri,
    decision: frame,
    structure: {
      focus: slot.entity ?? null,
      requiredAttribute: gap,
      conditions: slot.conditions ?? [],
      evidenceRequired: slot.evidenceRequired ?? "answer",
      decisionId: frame.decisionKey
    },
    source: { type: "provisional", key, decisionKey: frame.decisionKey }
  });
  need.provisional = true;
  const ranked = rankFacts({ facts: cached, need, decisionFrame: frame, config })
    .filter((r) => r.score >= (config.provisional.minScore ?? 0.35))
    .slice(0, 3);
  if (!ranked.length) {
    state.provisionalMeta.set(key, { evidenceVersion: state.evidenceVersion, epoch: state.epoch, atStep: state.step, hits: 0 });
    state.provisionalThisTurn = (state.provisionalThisTurn ?? 0) + 1;
    return { skipped: "no_hit", key, scanned: cached.length };
  }
  const admitted = detector.admit(need, { ...state, needs: view.needs, step: state.step, epoch: state.epoch });
  state.provisionalThisTurn = (state.provisionalThisTurn ?? 0) + 1;
  state.provisionalMeta.set(key, { evidenceVersion: state.evidenceVersion, epoch: state.epoch, atStep: state.step, hits: ranked.length, needId: need.id });
  if (!admitted.admitted) return { skipped: admitted.reason, key };
  need.confirmation = { source: "cached_probe", hits: ranked.length, topScore: ranked[0].score };
  view.candidates.set(need.id, {
    needId: need.id, facts: ranked.map((r) => r.fact), readyAt: Date.now(),
    createdAtStep: state.step, expiresAtStep: state.step + config.injection.pendingTtlSteps + 2,
    route: "provisional_cache", provisional: true
  });
  return { need, facts: ranked.map((r) => r.fact), key, ranked };
}
