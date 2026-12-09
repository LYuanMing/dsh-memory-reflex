import { extractTaskFrame } from "../need/task-frame.mjs";
import { extractEntities } from "../facts/parser.mjs";
import { normalizeSpace } from "../util/text.mjs";

const CORRECTION = /(不对|不是|错了|我指的是|纠正|实际上|改为|目标是|重新定义|not what I meant|correction)/i;
const PLAN_LINE = /^\s*(?:\d+[.)]|[-*])\s+(.{3,240})$/;
const PLAN_HEADER = /(计划|步骤|执行方案|plan|steps?|roadmap)/i;

function textOfMessage(message) {
  if (!message) return "";
  if (Array.isArray(message.content)) return message.content.map((part) => part?.text ?? "").join("\n");
  return String(message.content ?? message.text ?? "");
}

function uniquePush(list, value, max = 32) {
  const normalized = normalizeSpace(value);
  if (!normalized) return false;
  if (list.some((item) => normalizeSpace(item) === normalized)) return false;
  list.push(normalized);
  while (list.length > max) list.shift();
  return true;
}

function parsePlan(text) {
  const lines = String(text ?? "").split(/\r?\n/);
  const steps = [];
  for (const line of lines) {
    const match = line.match(PLAN_LINE);
    if (match) steps.push(normalizeSpace(match[1]));
  }
  return steps.slice(0, 24);
}

/**
 * SessionTaskModel is a deterministic, versioned understanding of what the
 * session is trying to do. It is intentionally not a second LLM: every field
 * is derived from an observed user/assistant/tool/compaction event.
 */
export class SessionTaskModel {
  constructor({ sessionId, taskId = null, scopeUri = "", maxSubGoals = 12, maxPlanSteps = 24, maxEntities = 32, maxOpenQuestions = 16, maxHistory = 50 } = {}) {
    if (!sessionId) throw new Error("SessionTaskModel requires sessionId");
    this.sessionId = sessionId;
    this.taskId = taskId || sessionId + "-task";
    this.scopeUri = scopeUri || "";
    this.primaryGoal = "";
    this.entities = [];
    this.projects = [];
    this.constraints = [];
    this.subGoals = [];
    this.currentStep = "";
    this.executionPlan = [];
    this.openQuestions = [];
    this.knownRequirements = [];
    this.compactionSummaries = [];
    this.previousGoals = [];
    this.sourceEvents = [];
    this.version = 0;
    this.updatedAt = new Date().toISOString();
    this.maxSubGoals = maxSubGoals;
    this.maxPlanSteps = maxPlanSteps;
    this.maxEntities = maxEntities;
    this.maxOpenQuestions = maxOpenQuestions;
    this.maxHistory = maxHistory;
    this._seenMessages = new Set();
  }

  _seen(key) {
    if (!key) return false;
    if (this._seenMessages.has(key)) return true;
    this._seenMessages.add(key);
    while (this._seenMessages.size > 512) this._seenMessages.delete(this._seenMessages.values().next().value);
    return false;
  }

  _touch(type, summary, at = new Date().toISOString()) {
    this.version++;
    this.updatedAt = at;
    this.sourceEvents.push({ type, summary: normalizeSpace(summary).slice(0, 240), at });
    while (this.sourceEvents.length > this.maxHistory) this.sourceEvents.shift();
  }

  applyUserMessage(text, { messageId = null, at = new Date().toISOString() } = {}) {
    if (messageId && this._seen("user:" + messageId)) return this.snapshot();
    const body = normalizeSpace(text);
    if (!body) return this.snapshot();
    const frame = extractTaskFrame(body);
    const goal = frame.goal || frame.question || body.slice(0, 400);
    if (!this.primaryGoal) {
      this.primaryGoal = goal.slice(0, 400);
    } else if (CORRECTION.test(body)) {
      this.previousGoals.push({ goal: this.primaryGoal, at: this.updatedAt });
      while (this.previousGoals.length > 12) this.previousGoals.shift();
      this.primaryGoal = goal.slice(0, 400);
    } else if (frame.goal && !this.openQuestions.includes(frame.question)) {
      // A later task sentence can add a requirement, but it must not silently
      // replace the original goal. Keep it as a known requirement/sub-goal.
      const subGoal = { id: "sg-" + (this.subGoals.length + 1), text: frame.goal.slice(0, 300), status: "open", createdAt: at };
      if (!this.subGoals.some((item) => item.text === subGoal.text)) {
        this.subGoals.push(subGoal);
        while (this.subGoals.length > this.maxSubGoals) this.subGoals.shift();
      }
    }
    for (const constraint of frame.constraints ?? []) uniquePush(this.constraints, constraint, 16);
    for (const gap of frame.knowledgeGaps ?? []) {
      if (gap?.focus) uniquePush(this.openQuestions, gap.focus, this.maxOpenQuestions);
    }
    for (const entity of extractEntities(body)) uniquePush(this.entities, entity, this.maxEntities);
    if (frame.question && /[?？]$/.test(frame.question)) uniquePush(this.openQuestions, frame.question, this.maxOpenQuestions);
    this._touch("user/message", messageId ? messageId + ": " + body : body, at);
    return this.snapshot();
  }

  applyAssistantMessage(message, { messageId = null, plan = null, at = new Date().toISOString() } = {}) {
    if (messageId && this._seen("assistant:" + messageId)) return this.snapshot();
    const body = textOfMessage(message);
    const steps = Array.isArray(plan) ? plan.map((item) => normalizeSpace(typeof item === "string" ? item : item?.text ?? item?.step ?? "")).filter(Boolean) : parsePlan(body);
    if (steps.length && (PLAN_HEADER.test(body) || Array.isArray(plan))) {
      this.executionPlan = steps.slice(0, this.maxPlanSteps).map((text, index) => ({ step: index + 1, text, status: "pending" }));
      this.currentStep = this.currentStep || steps[0];
    }
    for (const entity of extractEntities(body)) uniquePush(this.entities, entity, this.maxEntities);
    this._touch("assistant/message", messageId ? messageId + ": " + body.slice(0, 200) : body.slice(0, 200), at);
    return this.snapshot();
  }

  applyToolResult({ tool = "", args = "", outcome = "success", text = "", failureClass = null, at = new Date().toISOString() } = {}) {
    const detail = normalizeSpace(text).slice(0, 300);
    this.currentStep = normalizeSpace("tool " + tool + (args ? " " + args : "") + " -> " + outcome).slice(0, 400);
    if (outcome === "error" && failureClass !== "routine") {
      const question = normalizeSpace("为什么 " + tool + " 失败：" + detail).slice(0, 400);
      uniquePush(this.openQuestions, question, this.maxOpenQuestions);
    }
    for (const entity of extractEntities(detail)) uniquePush(this.entities, entity, this.maxEntities);
    this._touch("tool/result", tool + " " + outcome + " " + detail, at);
    return this.snapshot();
  }

  applyCompactionSummary(text, { compactionId = null, at = new Date().toISOString() } = {}) {
    const summary = normalizeSpace(text);
    if (!summary) return this.snapshot();
    this.compactionSummaries.push({ compactionId, text: summary.slice(0, 2000), at });
    while (this.compactionSummaries.length > 12) this.compactionSummaries.shift();
    this._touch("compaction/summary", compactionId ? compactionId + ": " + summary.slice(0, 160) : summary.slice(0, 160), at);
    return this.snapshot();
  }

  setCurrentStep(step, at = new Date().toISOString()) {
    const next = normalizeSpace(step);
    if (!next) return this.snapshot();
    this.currentStep = next.slice(0, 400);
    this._touch("task/current-step", this.currentStep, at);
    return this.snapshot();
  }

  addSubGoal(text, { id = null, at = new Date().toISOString() } = {}) {
    const value = normalizeSpace(text);
    if (!value) return this.snapshot();
    if (this.subGoals.some((item) => item.text === value)) return this.snapshot();
    this.subGoals.push({ id: id || "sg-" + (this.subGoals.length + 1), text: value.slice(0, 300), status: "open", createdAt: at });
    while (this.subGoals.length > this.maxSubGoals) this.subGoals.shift();
    this._touch("task/subgoal", value, at);
    return this.snapshot();
  }

  completeSubGoal(id, at = new Date().toISOString()) {
    const goal = this.subGoals.find((item) => item.id === id);
    if (!goal) return this.snapshot();
    goal.status = "completed";
    goal.completedAt = at;
    this._touch("task/subgoal-complete", goal.text, at);
    return this.snapshot();
  }

  addRequirement(text, at = new Date().toISOString()) {
    const value = normalizeSpace(text);
    if (!value) return this.snapshot();
    uniquePush(this.knownRequirements, value, 24);
    this._touch("task/requirement", value, at);
    return this.snapshot();
  }

  taskText() {
    return normalizeSpace([
      this.primaryGoal,
      ...this.subGoals.map((item) => item.text),
      this.currentStep,
      ...this.openQuestions
    ].filter(Boolean).join(" "));
  }

  snapshot() {
    return {
      sessionId: this.sessionId,
      taskId: this.taskId,
      scopeUri: this.scopeUri,
      primaryGoal: this.primaryGoal,
      entities: [...this.entities],
      projects: [...this.projects],
      constraints: [...this.constraints],
      subGoals: this.subGoals.map((item) => ({ ...item })),
      currentStep: this.currentStep,
      executionPlan: this.executionPlan.map((item) => ({ ...item })),
      openQuestions: [...this.openQuestions],
      knownRequirements: [...this.knownRequirements],
      compactionSummaries: this.compactionSummaries.map((item) => ({ ...item })),
      previousGoals: this.previousGoals.map((item) => ({ ...item })),
      sourceEvents: this.sourceEvents.map((item) => ({ ...item })),
      version: this.version,
      updatedAt: this.updatedAt
    };
  }
}
