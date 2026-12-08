import { normalizeSpace } from "../util/text.mjs";
import { normalizeStatement } from "../util/hash.mjs";

export const NEED_KINDS = Object.freeze(["constraint", "knowledge", "counterevidence", "procedure", "recovery"]);
export const GAP_TYPES = Object.freeze(["parameter", "condition", "version", "step", "counterexample", "failure_cause", "definition"]);

export const NEED_LAYERS = Object.freeze(["task", "local"]);

export function createNeed({ id, kind, question, entities = [], gap, blocking = false, confidence = 0.7, ruleId = "manual", epoch = 0, step = 0, scopeUri = "", source = null, decision = null, structure = null, layer = "local", persistent = false }) {
  if (!NEED_KINDS.includes(kind)) throw new Error(`invalid need kind: ${kind}`);
  if (!gap || !GAP_TYPES.includes(gap.type)) throw new Error(`invalid gap type: ${gap?.type}`);
  if (!NEED_LAYERS.includes(layer)) throw new Error(`invalid need layer: ${layer}`);
  return {
    id,
    kind,
    question: normalizeSpace(question),
    entities: [...new Set(entities)].slice(0, 20),
    gap: { type: gap.type, description: gap.description ?? "", resolved: false },
    blocking: Boolean(blocking),
    // A task-level need is about the overall objective and survives ordinary
    // local tool failures; a local need is about the current observation.
    layer,
    persistent: Boolean(persistent),
    confidence,
    ruleId,
    status: "open",
    epoch,
    createdAtStep: step,
    scopeUri,
    source,
    decision: decision ? { id: decision.decisionKey ?? decision.id ?? null, pendingDecision: decision.pendingDecision ?? null, objective: decision.objective ?? null, status: decision.status ?? null } : null,
    structure: structure ? {
      focus: structure.focus ?? null,
      requiredAttribute: structure.requiredAttribute ?? gap.type,
      conditions: [...new Set(structure.conditions ?? [])].slice(0, 8),
      evidenceRequired: structure.evidenceRequired ?? null,
      defaultParameter: structure.defaultParameter === true,
      goal: structure.goal ?? null,
      decisionId: structure.decisionId ?? decision?.decisionKey ?? null
    } : null,
    answerCount: 0,
    updatedAtStep: step,
    mergedFrom: []
  };
}

export function needKey(need) {
  const s = need.structure ?? {};
  return [
    need.layer ?? "local", need.kind, need.gap.type, normalizeStatement(need.question), [...need.entities].sort().join(","),
    s.focus ? normalizeStatement(s.focus) : "", s.requiredAttribute ?? "", s.goal ? normalizeStatement(s.goal) : "", s.decisionId ?? ""
  ].join("|");
}

export function mergeNeed(target, incoming, step = 0) {
  target.entities = [...new Set([...(target.entities ?? []), ...(incoming.entities ?? [])])].slice(0, 20);
  target.confidence = Math.max(target.confidence ?? 0, incoming.confidence ?? 0);
  target.updatedAtStep = step;
  target.mergedFrom = [...new Set([...(target.mergedFrom ?? []), incoming.id])].slice(-8);
  target.answerCount = target.answerCount ?? 0;
  target.persistent = Boolean(target.persistent || incoming.persistent);
  if (!target.structure && incoming.structure) target.structure = { ...incoming.structure };
  else if (target.structure && incoming.structure) {
    target.structure.conditions = [...new Set([...(target.structure.conditions ?? []), ...(incoming.structure.conditions ?? [])])].slice(0, 8);
    target.structure.evidenceRequired = target.structure.evidenceRequired ?? incoming.structure.evidenceRequired;
    target.structure.defaultParameter = Boolean(target.structure.defaultParameter || incoming.structure.defaultParameter);
  }
  return target;
}

export function closeNeed(need, status = "satisfied") {
  if (!["satisfied", "expired", "cancelled"].includes(status)) throw new Error(`invalid need close status: ${status}`);
  need.status = status;
  return need;
}