import { createNeed, needKey } from "../need/model.mjs";
import { normalizeSpace } from "../util/text.mjs";
import { feasibilityQuestion, extractDecisionObject, explicitFocus } from "../need/task-intent.mjs";
import { isIdentifierLike } from "../need/signals.mjs";
import { isErrorMarkerEntity, isGenericSubject } from "../need/subject.mjs";
import { shortHash } from "../util/hash.mjs";

const FEASIBILITY = /(是否|能否|适合|支持|可行|可行性|能不能|whether|can\s|feasib)/i;
const TIMING = /(时序|时隙|时钟|同步|延迟|抖动|切换|slot|timing|clock|sync|latency|jitter)/i;
const PROTOCOL = /(协议|TSCH|6TiSCH|MAC|PHY|调度|protocol|scheduler)/i;
const INTERFACE = /(接口|总线|SPI|I2C|UART|中断|GPIO|interface|bus|interrupt)/i;
const ARCHITECTURE = /(架构|机制|原理|工作方式|射频|RF|基带|architecture|mechanism|radio|baseband)/i;
const POWER = /(功耗|电流|电压|电源|power|current|voltage)/i;

function clean(value) {
  return normalizeSpace(String(value ?? "")).replace(/[；;]+$/g, "");
}

function shortGoal(goal) {
  return clean(goal).replace(/^[，,。；;\s]+/, "").slice(0, 90);
}

/**
 * Deterministic Predictive Need generation from the SessionTaskModel.
 * It never calls a model and never injects; it only proposes bounded Needs
 * that a later recall/selection pass may use.
 */
export function generatePredictiveNeeds({ taskModel, step = 0, epoch = 0, maxNeeds = 6 } = {}) {
  if (!taskModel) return [];
  const goal = clean(taskModel.primaryGoal);
  if (!goal) return [];
  // An error marker ("TypeError") or a generic word ("properties") is not a
  // knowledge subject. Generative templates about them are noise, not Needs.
  const entities = [...new Set((taskModel.entities ?? []).map(clean)
    .filter((item) => item.length >= 2)
    .filter((item) => isIdentifierLike(item))
    .filter((item) => !isErrorMarkerEntity(item) && !isGenericSubject(item)))].slice(0, 3);
  const focusEntity = explicitFocus(entities, shortGoal(goal).slice(0, 40)) || "";
  const goalShort = shortGoal(goal);
  // Never paste the whole prompt into a fixed template. Use the concise
  // decision object when one can be extracted; otherwise fall back to the
  // focus entity alone ("the conditions under which X can meet the task goal").
  let decisionObject = extractDecisionObject(goal) ?? "";
  // A predictive question must not refer to "它" without a bound entity.
  if (decisionObject && focusEntity && /^它/.test(decisionObject)) {
    decisionObject = focusEntity + decisionObject.slice(1);
  }
  const needs = [];
  const seen = new Set();

  const add = ({ gap, question, entity = focusEntity, reason, confidence = 0.55, kind = "knowledge" }) => {
    const q = clean(question);
    if (!q) return;
    const key = q.toLowerCase() + "|" + entity.toLowerCase() + "|" + gap;
    if (seen.has(key)) return;
    const entitiesForNeed = entity && entity !== goalShort ? [entity] : [];
    const need = createNeed({
      id: "pneed-" + shortHash([taskModel.taskId, taskModel.version, q, entity, gap].join("|"), 12),
      kind,
      question: q,
      entities: entitiesForNeed,
      gap: { type: gap, description: reason },
      blocking: false,
      confidence,
      ruleId: "P1-predictive",
      epoch,
      step,
      scopeUri: taskModel.scopeUri ?? "",
      layer: "task",
      persistent: true,
      source: {
        kind: "predictive",
        origin: "session-task-model",
        reason,
        taskId: taskModel.taskId ?? null,
        taskVersion: taskModel.version ?? 0,
        generatedAt: new Date().toISOString()
      },
      structure: { focus: entity, requiredAttribute: gap, conditions: [], goal: goalShort }
    });
    if (needs.some((existing) => needKey(existing) === needKey(need))) return;
    seen.add(key);
    needs.push(need);
  };

  if (FEASIBILITY.test(goal)) {
    const question = feasibilityQuestion(focusEntity, decisionObject)
      ?? (focusEntity + " 在什么条件下可以满足任务目标？");
    add({ gap: "condition", question, reason: "task asks feasibility; conditions and limits are likely needed before a conclusion", confidence: 0.7 });
  }
  if (TIMING.test(goal) || (taskModel.constraints ?? []).some((item) => TIMING.test(item))) {
    add({ gap: "parameter", question: focusEntity + " 的时序、时钟、同步和切换参数是什么？", reason: "task mentions timing/synchronization constraints", confidence: 0.65 });
  }
  if (PROTOCOL.test(goal)) {
    add({ gap: "definition", question: focusEntity + " 的协议栈、调度机制和时隙结构是什么？", reason: "task mentions a protocol or scheduler", confidence: 0.6 });
  }
  if (INTERFACE.test(goal)) {
    add({ gap: "definition", question: focusEntity + " 的接口、寄存器和中断机制是什么？", reason: "task mentions an interface or bus", confidence: 0.6 });
  }
  if (ARCHITECTURE.test(goal)) {
    add({ gap: "definition", question: focusEntity + " 的架构、射频/基带分工和工作机制是什么？", reason: "task asks for architecture or mechanism", confidence: 0.6 });
  }
  if (POWER.test(goal)) {
    add({ gap: "parameter", question: focusEntity + " 的功耗、电源和电流约束是什么？", reason: "task mentions power constraints", confidence: 0.55 });
  }
  for (const entity of entities.slice(0, 2)) {
    add({ gap: "definition", question: entity + " 的关键能力、限制和适用条件是什么？", entity, reason: "entity discovered in the session task model", confidence: 0.5 });
  }
  for (const question of (taskModel.openQuestions ?? []).slice(0, 2)) {
    add({ gap: "definition", question, reason: "open question already present in the task model", confidence: 0.45 });
  }
  if (!needs.length) {
    add({ gap: "definition", question: focusEntity + " 的关键事实、限制和适用条件是什么？", reason: "fallback predictive gap for a task with no matched pattern", confidence: 0.35 });
  }
  // Drop templates whose question still embeds more than a short noun phrase of
  // the user's prose: a glued prompt reads badly and pollutes grounding.
  for (let i = needs.length - 1; i >= 0; i--) {
    if (needs[i].question.length > 140) needs.splice(i, 1);
  }
  return needs.slice(0, Math.max(0, maxNeeds));
}
