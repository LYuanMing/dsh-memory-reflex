import { createNeed } from "../need/model.mjs";
import { normalizeSpace } from "../util/text.mjs";
import { sha1 } from "../util/hash.mjs";

/**
 * P1 Candidate Discovery trigger.
 *
 * This is deliberately a scheduler decision, not a second Need detector. A
 * discovery prefetch does not admit a Need, does not write SessionKnown and
 * does not authorize injection. It only asks the retrieval backend for a
 * bounded set of candidates that may become useful before an explicit gap.
 */
export function activationSourceClass(source) {
  const s = String(source ?? "").toLowerCase();
  if (!s || s === "unknown") return "unknown";
  if (/(?:initial-recall|sync|async-recall|pre-step-selection|pool-warm|activation-discovery|recall)/.test(s)) return "agent-derived";
  if (/(?:tool-observation|tool-result|success-observation)/.test(s)) return "tool-observation";
  if (/(?:user-message|user-input|user-turn)/.test(s)) return "user-input";
  if (/(?:reflex|injection|replay|history)/.test(s)) return "reflex-injection";
  if (/(?:external|independent|evidence)/.test(s)) return "external-evidence";
  return "unknown";
}

export function isTaskLikeFrame(frame = {}) {
  const question = normalizeSpace(frame.question ?? "");
  if (question.length < 4) return false;
  if (frame.checkpoint || frame.delegated) return false;
  if (frame.goal || frame.ask) return true;
  if (Array.isArray(frame.constraints) && frame.constraints.length > 0) return true;
  return /[?？]/.test(question);
}

function queryFor({ taskText, objectText, trigger }) {
  const task = normalizeSpace(taskText ?? "").slice(0, 360);
  const object = normalizeSpace(objectText ?? "").slice(0, 240);
  const focus = object || task;
  const lead = trigger === "tool-observation"
    ? "当前工具观察引入了新的操作对象"
    : trigger === "context-reorientation"
      ? "上下文压缩后任务重新定位"
      : "当前任务语义发生变化";
  return `${lead}。任务：${task || "未知"}；当前对象：${focus || "未知"}。请检索与该对象相关的历史条件、限制、失败方案、例外、反例和状态机决策。`;
}

function firstFocus(frame = {}) {
  const focus = String(frame.structure?.focus ?? "").trim();
  if (focus) return focus;
  return (frame.entities ?? [])[0] ?? "";
}

/**
 * Decide whether a prefetch is warranted. The caller owns the pool and the
 * async scheduler; this function only records the minimum scheduling state.
 */
export function planDiscovery({
  state, config, trigger = "task", text = "", entities = [], objectText = "",
  mode = "active", newUserTurn = false
} = {}) {
  if (mode === "off") return { fire: false, reason: "mode_off" };
  if (!config?.activationPool?.enabled || !state?.activationPool) return { fire: false, reason: "pool_disabled" };
  const cfg = config.activationPool.discovery ?? {};
  if (cfg.enabled !== true) return { fire: false, reason: "discovery_disabled" };
  if (!state.discovery) state.discovery = {};
  const d = state.discovery;
  if (d.turn !== state.turn) {
    d.turn = state.turn;
    d.turnCount = 0;
  }
  if ((d.turnCount ?? 0) >= (cfg.maxPerTurn ?? 2)) return { fire: false, reason: "turn_cap" };
  if ((d.inflight ?? 0) >= 1) return { fire: false, reason: "inflight" };
  const step = Number.isFinite(state.step) ? state.step : 0;
  const every = Math.max(1, Number(config.activationPool.refresh?.everySteps ?? 2));
  // A tool result is a distinct evidence event even though it shares the
  // pre-step number; it may reveal an object the task prefetch could not know.
  if (d.lastStep === step && trigger !== "tool-observation") {
    return { fire: false, reason: "same_step" };
  }
  if (trigger !== "tool-observation" && d.lastStep != null && step - d.lastStep < every) {
    return { fire: false, reason: "min_interval" };
  }

  const frame = state.taskFrame ?? {};
  const taskText = normalizeSpace(text || frame.question || state.taskSummary || "").slice(0, 500);
  if (taskText.length < (cfg.minTaskChars ?? 8)) return { fire: false, reason: "task_too_short" };
  if (!isTaskLikeFrame(frame) && trigger === "task") return { fire: false, reason: "not_task_like" };
  if (trigger === "tool-observation" && !normalizeSpace(objectText).length && !(entities ?? []).length) {
    return { fire: false, reason: "no_new_object" };
  }
  const taskKey = sha1(normalizeSpace(frame.question || taskText)).slice(0, 20);
  const objectKey = sha1(normalizeSpace(objectText || (entities ?? []).join("|"))).slice(0, 20);
  const fingerprint = trigger + "|" + taskKey + "|" + objectKey;
  if (!d.seen) d.seen = new Map();
  if (d.seen.has(fingerprint)) return { fire: false, reason: "duplicate" };
  if (d.lastFingerprint === fingerprint) return { fire: false, reason: "duplicate" };

  const query = queryFor({ taskText, objectText: objectText || (entities ?? []).join(" "), trigger });
  const allEntities = [...new Set([...(entities ?? []), ...(frame.entities ?? [])])].slice(0, 12);
  const need = createNeed({
    id: state.nextId("discover"),
    kind: "knowledge",
    question: query.slice(0, 500),
    entities: allEntities,
    structure: { focus: firstFocus(frame) || allEntities[0] || null, requiredAttribute: null },
    gap: { type: "condition" },
    blocking: false,
    ruleId: "R-DISCOVER",
    epoch: state.epoch,
    step,
    source: { type: "activation-discovery", trigger, taskKey, objectKey }
  });
  return {
    fire: true,
    reason: trigger,
    need,
    fingerprint,
    taskText,
    taskKey,
    objectKey,
    sourceClass: trigger === "tool-observation" ? "tool-observation" : "agent-derived"
  };
}

export function recordDiscoveryPlan(state, plan, step) {
  const d = state.discovery;
  d.lastStep = step;
  d.lastTaskKey = plan.taskKey;
  d.lastObjectKey = plan.objectKey;
  d.lastFingerprint = plan.fingerprint;
  d.turnCount = (d.turnCount ?? 0) + 1;
  d.inflight = (d.inflight ?? 0) + 1;
  d.backendCalls = (d.backendCalls ?? 0) + 1;
  if (!d.seen) d.seen = new Map();
  d.seen.set(plan.fingerprint, step);
  while (d.seen.size > 32) d.seen.delete(d.seen.keys().next().value);
}

export function finishDiscovery(state, { prepared = 0, stale = false } = {}) {
  const d = state.discovery;
  d.inflight = Math.max(0, (d.inflight ?? 0) - 1);
  if (stale) d.stale = (d.stale ?? 0) + 1;
  else d.prepared = (d.prepared ?? 0) + prepared;
}
