import { normalizeSpace } from "../util/text.mjs";
import { normalizeStatement } from "../util/hash.mjs";

export const NEED_KINDS = Object.freeze(["constraint", "knowledge", "counterevidence", "procedure", "recovery"]);
export const GAP_TYPES = Object.freeze(["parameter", "condition", "version", "step", "counterexample", "failure_cause", "definition"]);

export function createNeed({ id, kind, question, entities = [], gap, blocking = false, confidence = 0.7, ruleId = "manual", epoch = 0, step = 0, scopeUri = "", source = null }) {
  if (!NEED_KINDS.includes(kind)) throw new Error(`invalid need kind: ${kind}`);
  if (!gap || !GAP_TYPES.includes(gap.type)) throw new Error(`invalid gap type: ${gap?.type}`);
  return {
    id,
    kind,
    question: normalizeSpace(question),
    entities: [...new Set(entities)].slice(0, 20),
    gap: { type: gap.type, description: gap.description ?? "", resolved: false },
    blocking: Boolean(blocking),
    confidence,
    ruleId,
    status: "open",
    epoch,
    createdAtStep: step,
    scopeUri,
    source,
    answerCount: 0
  };
}

export function needKey(need) {
  return [need.kind, need.gap.type, normalizeStatement(need.question), [...need.entities].sort().join(",")].join("|");
}

export function closeNeed(need, status = "satisfied") {
  if (!["satisfied", "expired", "cancelled"].includes(status)) throw new Error(`invalid need close status: ${status}`);
  need.status = status;
  return need;
}
