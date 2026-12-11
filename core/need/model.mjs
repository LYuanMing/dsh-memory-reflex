import { normalizeSpace } from "../util/text.mjs";
import { normalizeStatement } from "../util/hash.mjs";

export const NEED_KINDS = Object.freeze(["constraint", "knowledge", "counterevidence", "procedure", "recovery"]);
export const GAP_TYPES = Object.freeze(["parameter", "condition", "version", "step", "counterexample", "failure_cause", "definition"]);

export const NEED_LAYERS = Object.freeze(["task", "local"]);

// Why a Need exists. Observation is deliberately not a Need (it is recorded in
// the session observation ledger); an execution problem is a current failure
// the agent must solve; a knowledge gap is explicit missing knowledge; a memory
// opportunity is only a possibility that history could help. Only the first
// three may block, and only with positive evidence.
export const NEED_ORIGINS = Object.freeze(["execution_problem", "knowledge_gap", "memory_opportunity"]);

export function createNeed({ id, kind, question, entities = [], gap, blocking = false, confidence = 0.7, ruleId = "manual", epoch = 0, step = 0, scopeUri = "", source = null, decision = null, structure = null, layer = "local", persistent = false, origin = null, memoryBasis = null, taskGeneration = 0 }) {
  if (!NEED_KINDS.includes(kind)) throw new Error(`invalid need kind: ${kind}`);
  if (!gap || !GAP_TYPES.includes(gap.type)) throw new Error(`invalid gap type: ${gap?.type}`);
  if (!NEED_LAYERS.includes(layer)) throw new Error(`invalid need layer: ${layer}`);
  if (origin !== null && !NEED_ORIGINS.includes(origin)) throw new Error(`invalid need origin: ${origin}`);
  return {
    id,
    kind,
    question: normalizeSpace(question),
    entities: [...new Set(entities)].slice(0, 20),
    gap: { type: gap.type, description: gap.description ?? "", resolved: false },
    blocking: Boolean(blocking),
    // Distinguishes "the agent is stuck now" from "history might help later".
    // Execution problems may block; memory opportunities never do.
    origin: origin ?? (kind === "recovery" ? "execution_problem" : "knowledge_gap"),
    memoryBasis: memoryBasis ? { ...memoryBasis } : null,
    taskGeneration: Number.isInteger(taskGeneration) ? taskGeneration : 0,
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
      decisionId: structure.decisionId ?? decision?.decisionKey ?? null,
      // P2: a task question is not always a definition. askKind records what the
      // user is actually deciding (capability/mechanism/...), decisionObject is
      // the concise object being judged, and uncertain marks a task whose gap
      // could not be honestly reduced to a concrete answer shape.
      askKind: structure.askKind ?? null,
      decisionObject: structure.decisionObject ?? null,
      uncertain: structure.uncertain === true,
      // P2.1: compound task decomposition. The parent is bookkeeping; the
      // sub-propositions carry compoundOf/subRole and are the selectable Needs.
      compound: structure.compound === true,
      compoundOf: structure.compoundOf ?? null,
      subRole: structure.subRole ?? null,
      subNeedIds: Array.isArray(structure.subNeedIds) ? [...structure.subNeedIds] : [],
      // P2.3: candidate opportunities are evaluated by selection but cannot be
      // delivered without the isolated delivery flag.
      proposalOnly: structure.proposalOnly === true,
      opportunityKey: structure.opportunityKey ?? null
    } : null,
    answerCount: 0,
    updatedAtStep: step,
    closedAtStep: null,
    closedBy: null,
    resolvedBy: null,
    // One bounded lifecycle record shared by the audit, the runtime status and
    // the panel. Admission is the first event; closure appends the reason.
    events: [{ step, status: "open", reason: "admitted", ruleId, at: new Date().toISOString() }].slice(-32),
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