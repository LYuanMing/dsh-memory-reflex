import { sha1 } from "../util/hash.mjs";
import { clip, normalizeSpace } from "../util/text.mjs";

const MAX_OBSERVATIONS = 3;
const MAX_KNOWN = 8;
const MAX_ENTITIES = 12;

function observationFromStimulus(stimulus) {
  if (!stimulus) return null;
  const type = stimulus.type;
  if (!["user-message", "tool-start", "tool-result", "compaction"].includes(type)) return null;
  const text = normalizeSpace(stimulus.text ?? "");
  return {
    kind: type,
    tool: stimulus.tool ?? null,
    isError: type === "tool-result" ? Boolean(stimulus.isError) : null,
    failureClass: type === "tool-result" ? stimulus.failureClass ?? null : null,
    atStep: stimulus.step ?? null,
    summary: clip(text, 160),
    question: clip(stimulus.question ?? "", 200)
  };
}

/** Append one observable event; bounded, no model internals. */
export function noteObservation(state, stimulus) {
  const obs = observationFromStimulus(stimulus);
  if (!obs) return null;
  obs.atStep = obs.atStep ?? state.step;
  if (!Array.isArray(state.observations)) state.observations = [];
  const previous = state.observations.at(-1);
  if (previous && previous.kind === obs.kind && previous.tool === obs.tool && previous.atStep === obs.atStep && previous.summary === obs.summary) {
    state.lastObservation = previous;
    return previous;
  }
  state.observations.push(obs);
  if (state.observations.length > MAX_OBSERVATIONS) state.observations.shift();
  state.lastObservation = obs;
  return obs;
}

function estimatePendingDecision(state, stimulus, openNeeds) {
  const task = state.taskFrame ?? {};
  const last = state.lastObservation ?? observationFromStimulus(stimulus) ?? null;
  // An unresolved task-level knowledge need is the overall decision. A local
  // tool failure is evidence for the current step, not a replacement task.
  const taskNeed = openNeeds.find((n) => (n.layer ?? "local") === "task" && n.status === "open");
  if (taskNeed) {
    return { pendingDecision: "解决任务知识需求：" + clip(taskNeed.question, 120), confidence: 0.8, status: "blocked" };
  }
  if (last?.kind === "tool-result" && last.isError && last.failureClass === "routine") {
    return { pendingDecision: "用工具解决 " + (last.tool || "工具") + " 的文件或路径问题", confidence: 0.5, status: "uncertain" };
  }
  if (last?.kind === "tool-result" && last.isError) {
    return { pendingDecision: "恢复 " + (last.tool || "工具") + " 的失败并决定下一步", confidence: 0.7, status: "blocked" };
  }
  if (last?.kind === "tool-start") {
    const intent = clip((stimulus?.question ?? last.question ?? "").replace(/^.*?即将执行工具[^：:]*[：:]/, ""), 100);
    return { pendingDecision: "决定是否执行 " + (last.tool || "工具") + (intent ? "：" + intent : ""), confidence: 0.55, status: "uncertain" };
  }
  if (last?.kind === "tool-result" && last.isError === false) {
    return { pendingDecision: "解释 " + (last.tool || "工具") + " 的新观察并选择下一步", confidence: 0.5, status: "uncertain" };
  }
  if (last?.kind === "user-message") {
    const ask = task.ask || task.question || last.question || last.summary;
    if (ask) return { pendingDecision: "回答或推进：" + clip(ask, 140), confidence: 0.65, status: "uncertain" };
  }
  if (openNeeds.some((n) => n.blocking)) {
    return { pendingDecision: "解决阻塞需求：" + clip(openNeeds.find((n) => n.blocking)?.question ?? "", 120), confidence: 0.6, status: "blocked" };
  }
  if (task.goal || task.ask || task.question) {
    return { pendingDecision: "推进任务：" + clip(task.goal || task.ask || task.question, 140), confidence: 0.35, status: "unknown" };
  }
  return { pendingDecision: null, confidence: 0.1, status: "unknown" };
}

function requiredKnowledgeFor(openNeeds) {
  const out = [];
  const ordered = [...openNeeds].sort((a, b) => Number((b.layer ?? "local") === "task") - Number((a.layer ?? "local") === "task"));
  for (const need of ordered) {
    if (need.status !== "open") continue;
    const structure = need.structure ?? {};
    out.push({
      needId: need.id,
      layer: need.layer ?? "local",
      persistent: Boolean(need.persistent),
      entity: structure.focus ?? need.entities?.[0] ?? null,
      attribute: structure.requiredAttribute ?? need.gap?.type ?? "definition",
      conditions: structure.conditions ?? [],
      evidenceRequired: structure.evidenceRequired ?? null
    });
    if (out.length >= 8) break;
  }
  return out;
}

function coveredByKnown(slot, known) {
  if (!slot.entity) return false;
  const entity = String(slot.entity).toLowerCase();
  const attribute = String(slot.attribute ?? "").toLowerCase();
  const terms = ({ condition: ["条件", "前提", "仅当", "限制"], definition: ["是指", "定义", "含义", "是什么"], parameter: ["上限", "下限", "默认", "阈值", "取值"], step: ["步骤", "流程", "操作"], counterexample: ["反例", "失败", "例外"], failure_cause: ["原因", "根因", "报错"], version: ["版本", "version"] })[attribute] ?? [attribute];
  return known.some((k) => {
    const s = String(k.statement ?? "").toLowerCase();
    if (!s.includes(entity)) return false;
    if ((k.answersGap ?? []).includes(attribute)) return true;
    return terms.some((term) => term && s.includes(String(term).toLowerCase()));
  });
}

/**
 * DecisionFrame is an estimate built only from observable events. It is not a
 * model thought trace; pendingDecision may be null when nothing supports one.
 * The frame is an input to need generation, query construction, fact ranking
 * and known-knowledge checks, not an audit-only record.
 */
export function updateDecisionFrame({ state, stimulus = null, openNeeds = [], knownFacts = [], epoch = null }) {
  noteObservation(state, stimulus);
  const task = state.taskFrame ?? {};
  const objective = clip(task.goal || task.ask || task.question || state.taskSummary || "", 240);
  const open = [...openNeeds].filter((n) => n.status === "open");
  const pending = estimatePendingDecision(state, stimulus, open);
  const required = requiredKnowledgeFor(open);
  const known = [];
  const seen = new Set();
  const visible = [...(state.injections?.values?.() ?? []), ...(state.shadowInjections?.values?.() ?? [])];
  for (const list of [knownFacts, visible.flatMap((r) => r.facts ?? [])]) {
    for (const f of list) {
      if (!f?.id || seen.has(f.id)) continue;
      seen.add(f.id);
      known.push({
        id: f.id, nativeId: f.nativeId ?? null, revision: f.revision ?? null,
        statement: clip(f.statement ?? "", 240), evidenceLevel: f.evidenceLevel ?? null,
        answersGap: Array.isArray(f.answersGap) ? f.answersGap : [],
        source: f.scopeUri ?? null
      });
      if (known.length >= MAX_KNOWN) break;
    }
    if (known.length >= MAX_KNOWN) break;
  }
  const missing = required.filter((slot) => !coveredByKnown(slot, known));
  const status = pending.status === "blocked" ? "blocked"
    : open.length ? "uncertain"
    : required.length && !missing.length ? "ready"
    : "unknown";
  const entityValues = [...(state.entities ?? [])].slice(0, MAX_ENTITIES);
  const frame = {
    taskId: state.sessionId ?? state.agentId ?? null,
    contextEpoch: Number.isInteger(epoch) ? epoch : state.epoch,
    objective,
    observation: (state.observations ?? []).map((o) => ({
      kind: o.kind, tool: o.tool, atStep: o.atStep, summary: o.summary
    })),
    pendingDecision: pending.pendingDecision,
    decisionConfidence: pending.confidence,
    knownKnowledge: known,
    requiredKnowledge: required,
    missingKnowledge: missing,
    entities: entityValues.map((value) => ({ value, known: Boolean(known.find((k) => k.statement.toLowerCase().includes(String(value).toLowerCase()))) })),
    constraints: (task.constraints ?? []).slice(0, 8),
    status,
    updatedAtStep: state.step,
    decisionKey: null
  };
  // The key identifies the decision, not its current knowledge slots. Required
  // and missing knowledge change as needs are admitted or satisfied; folding
  // them into the key made every need point at a stale decision id and broke
  // same-decision matching in the selector.
  frame.decisionKey = "df-" + sha1(JSON.stringify([frame.taskId, frame.contextEpoch, frame.objective, frame.pendingDecision])).slice(0, 12);
  state.decisionFrame = frame;
  return frame;
}

export function summarizeDecisionFrame(frame) {
  if (!frame) return null;
  return {
    decisionKey: frame.decisionKey,
    objective: frame.objective,
    pendingDecision: frame.pendingDecision,
    decisionConfidence: frame.decisionConfidence,
    status: frame.status,
    known: frame.knownKnowledge.length,
    required: frame.requiredKnowledge.length,
    missing: frame.missingKnowledge.length,
    entities: frame.entities.length,
    observations: frame.observation.length,
    updatedAtStep: frame.updatedAtStep
  };
}