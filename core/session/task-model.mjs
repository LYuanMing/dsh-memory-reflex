import { extractTaskFrame } from "../need/task-frame.mjs";
import { extractEntities } from "../facts/parser.mjs";
import { normalizeSpace, bigramContainment } from "../util/text.mjs";

const CORRECTION = /(不对|不是|错了|我指的是|纠正|实际上|改为|目标是|重新定义|not what I meant|correction)/i;
const NEW_TASK = /(新任务|另一个任务|换个任务|换一个任务|独立任务|另一个项目|新项目|重新开始一个任务|接下来做另一个|switch to (?:a )?(?:new|another)|new task|different task|separate task|unrelated task)/i;
const TASK_ADD = /(另外|同时|顺便|接着|下一步|补充|还要|再帮我|also|additionally|next step|as well)/i;
const UNRELATED = /(完全无关|无关的|unrelated|另一个项目|新项目)/i;
const PLAN_LINE = /^\s*(?:\d+[.)]|[-*])\s+(.{3,240})$/;
const PLAN_HEADER = /(计划|步骤|执行方案|plan|steps?|roadmap)/i;
const ACCEPTANCE = /(接受|通过|验收|同意|批准|认可)/;
const COMPLETION = /(已完成|完成并|已提交|已推送|已通过|测试通过|全部完成|收口|验收通过|\bdone\b|\bcompleted\b)/i;
const EVIDENCE = /(commit|提交|测试|tests?|通过|push|sha|文件|报告|evidence|passed)/i;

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

function sameList(a, b) {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

/**
 * SessionTaskModel is a deterministic, versioned understanding of what the
 * session is trying to do. It is intentionally not a second LLM: every field
 * is derived from an observed user/assistant/tool/compaction event.
 *
 * Task boundary classification is deliberately conservative. A new independent
 * task is never inferred from a low lexical overlap alone; the result is
 * "uncertain" and the previous goal remains authoritative. semanticVersion only
 * advances on a material goal/constraint/sub-goal/entity change, so ordinary
 * messages and tool events cannot trigger repeated predictive recall.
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
    this.semanticVersion = 0;
    this.taskGeneration = 0;
    this.taskStatus = "idle";
    this.taskStartedAt = null;
    this.taskEndedAt = null;
    this.taskHistory = [];
    this.pendingTasks = [];
    this.completionClaim = null;
    this.lastTransition = null;
    this.boundaryHistory = [];
    this.uncertainTransition = null;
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

  _touch(type, summary, at = new Date().toISOString(), material = false) {
    this.version++;
    if (material) this.semanticVersion++;
    this.updatedAt = at;
    this.sourceEvents.push({ type, summary: normalizeSpace(summary).slice(0, 240), at, material: Boolean(material) });
    while (this.sourceEvents.length > this.maxHistory) this.sourceEvents.shift();
  }

  _finishTask(status, reason, at = new Date().toISOString()) {
    if (!this.primaryGoal) return null;
    const row = {
      goal: this.primaryGoal, status, taskGeneration: this.taskGeneration,
      startedAt: this.taskStartedAt, endedAt: at, reason,
      completionClaim: this.completionClaim ? { ...this.completionClaim } : null
    };
    this.taskHistory.push(row);
    while (this.taskHistory.length > 24) this.taskHistory.shift();
    this.taskStatus = status;
    this.taskEndedAt = at;
    return row;
  }

  _transition(type, detail = {}, at = new Date().toISOString()) {
    const row = { type, at, taskGeneration: this.taskGeneration, ...detail };
    this.lastTransition = row;
    this.boundaryHistory.push(row);
    while (this.boundaryHistory.length > 12) this.boundaryHistory.shift();
    return row;
  }

  classifyUserMessage(text, frame = null) {
    const body = normalizeSpace(text);
    if (!this.primaryGoal) return "initial";
    if (!body) return "continue";
    // A correction cue late in a long task book is usually background prose
    // ("这不是知识缺口"), not a user correction of the current task.
    if (!frame?.taskBook && CORRECTION.test(body.slice(0, 200))) return "correction";
    const accepted = frame?.taskBook?.accepted === true || ACCEPTANCE.test(body);
    const bookGoal = frame?.taskBook?.goal || frame?.goal || "";
    if (accepted && this.primaryGoal && bookGoal && bigramContainment(this.primaryGoal, bookGoal) < 0.85) return "new_task";
    if (accepted && this.primaryGoal && this.taskStatus === "completed") return "complete";
    const parsedFrame = frame ?? extractTaskFrame(body);
    const goal = parsedFrame.goal || parsedFrame.question || "";
    const bodyEntities = extractEntities(body);
    const knownEntities = new Set([...this.entities, ...bodyEntities].map((item) => normalizeSpace(item).toLowerCase()).filter(Boolean));
    const entityHits = bodyEntities.filter((entity) => this.entities.some((known) => normalizeSpace(known).toLowerCase() === normalizeSpace(entity).toLowerCase())).length;
    const overlap = Math.max(
      bigramContainment(this.primaryGoal, body),
      ...(this.subGoals ?? []).map((item) => bigramContainment(item.text, body)),
      knownEntities.size ? Math.min(1, entityHits / Math.max(1, knownEntities.size)) : 0
    );
    if ((NEW_TASK.test(body) || UNRELATED.test(body)) && overlap < 0.35) return "new_task";
    // A long task book with a materially different current task is a boundary
    // even when it shares project vocabulary with the old goal.
    if (frame?.taskBook && this.primaryGoal && bookGoal && body.length > 400
      && bigramContainment(this.primaryGoal, bookGoal) < 0.22) return "new_task";
    if (TASK_ADD.test(body) && goal) return "subtask";
    if (overlap >= 0.28) return goal && /(?:完成|实现|分析|调查|编写|修复|构建|判断|验证|build|implement|investigate|analyze|design|fix)/i.test(body) && !/^(继续|再|还|另外)/.test(body) ? "continue" : "continue";
    // A low-overlap message with a concrete action may be a new independent
    // task, but the deterministic model cannot prove it. Keep the old goal and
    // expose the uncertainty instead of merging two projects.
    if (goal && body.length >= 16) return "uncertain";
    return "continue";
  }

  applyUserMessage(text, { messageId = null, at = new Date().toISOString() } = {}) {
    if (messageId && this._seen("user:" + messageId)) return this.snapshot();
    const raw = String(text ?? "");
    const body = normalizeSpace(raw);
    if (!body) return this.snapshot();
    const frame = extractTaskFrame(raw);
    const goal = frame.goal || frame.question || body.slice(0, 400);
    const transition = this.classifyUserMessage(body, frame);
    const beforeGoal = this.primaryGoal;
    const beforeGeneration = this.taskGeneration;
    const materialBefore = this.semanticVersion;

    if (transition === "initial") {
      this.primaryGoal = goal.slice(0, 400);
      this.taskGeneration = 0;
      this.taskStatus = "active";
      this.taskStartedAt = at;
      this.pendingTasks = Array.isArray(frame.taskBook?.future) ? frame.taskBook.future.slice(0, 8) : [];
    } else if (transition === "complete") {
      this._finishTask("completed", "user_accepted", at);
    } else if (transition === "correction") {
      const goalChanged = Boolean(this.primaryGoal) && bigramContainment(this.primaryGoal, goal) < 0.5;
      if (goalChanged) this._finishTask("superseded", "correction", at);
      this.previousGoals.push({ goal: this.primaryGoal, at: this.updatedAt, transition });
      while (this.previousGoals.length > 12) this.previousGoals.shift();
      this.primaryGoal = goal.slice(0, 400);
      this.taskStatus = "active";
      this.taskStartedAt = at;
      this.subGoals = [];
      this.executionPlan = [];
      this.currentStep = "";
      this.openQuestions = [];
      if (goalChanged) this.taskGeneration = beforeGeneration + 1;
    } else if (transition === "new_task") {
      this._finishTask(this.completionClaim ? "completed" : "superseded", this.completionClaim ? "new_task_after_completion" : "new_task", at);
      this.previousGoals.push({ goal: this.primaryGoal, at: this.updatedAt, transition });
      while (this.previousGoals.length > 12) this.previousGoals.shift();
      this.primaryGoal = goal.slice(0, 400);
      this.taskStatus = "active";
      this.taskStartedAt = at;
      this.completionClaim = null;
      this.entities = extractEntities(body).slice(0, this.maxEntities);
      this.constraints = [...(frame.constraints ?? [])].map((item) => normalizeSpace(item)).filter(Boolean).slice(0, 16);
      this.subGoals = [];
      this.executionPlan = [];
      this.currentStep = "";
      this.openQuestions = [];
      this.knownRequirements = [];
      this.uncertainTransition = null;
      this.taskGeneration = beforeGeneration + 1;
      this.pendingTasks = Array.isArray(frame.taskBook?.future) ? frame.taskBook.future.slice(0, 8) : [];
    } else if (transition === "subtask") {
      const subGoal = { id: "sg-" + (this.subGoals.length + 1), text: (goal || body).slice(0, 300), status: "open", createdAt: at };
      if (!this.subGoals.some((item) => item.text === subGoal.text)) {
        this.subGoals.push(subGoal);
        while (this.subGoals.length > this.maxSubGoals) this.subGoals.shift();
      }
    } else if (transition === "uncertain") {
      this.uncertainTransition = {
        candidateGoal: goal.slice(0, 300), at, body: body.slice(0, 300),
        reason: "low_overlap_without_explicit_switch"
      };
      // Keep the current goal authoritative. Do not merge two projects.
    }

    for (const constraint of frame.constraints ?? []) uniquePush(this.constraints, constraint, 16);
    for (const gap of frame.knowledgeGaps ?? []) {
      if (gap?.focus) uniquePush(this.openQuestions, gap.focus, this.maxOpenQuestions);
    }
    for (const entity of extractEntities(body)) uniquePush(this.entities, entity, this.maxEntities);
    if (frame.question && /[?？]$/.test(frame.question)) uniquePush(this.openQuestions, frame.question, this.maxOpenQuestions);
    const material = transition === "initial" || transition === "correction" || transition === "new_task"
      || transition === "subtask" || this.version === 0
      || this.primaryGoal !== beforeGoal
      || this.semanticVersion !== materialBefore && this.primaryGoal !== beforeGoal;
    this._touch("user/message", messageId ? messageId + ": " + body : body, at, material || this.taskGeneration !== beforeGeneration);
    this._transition(transition, {
      previousGoal: beforeGoal || null,
      goal: this.primaryGoal,
      taskGeneration: this.taskGeneration,
      reason: transition === "uncertain" ? this.uncertainTransition?.reason : null
    }, at);
    return this.snapshot();
  }

  applyAssistantMessage(message, { messageId = null, plan = null, at = new Date().toISOString() } = {}) {
    if (messageId && this._seen("assistant:" + messageId)) return this.snapshot();
    const body = textOfMessage(message);
    const steps = Array.isArray(plan) ? plan.map((item) => normalizeSpace(typeof item === "string" ? item : item?.text ?? item?.step ?? "")).filter(Boolean) : parsePlan(body);
    let material = false;
    if (steps.length && (PLAN_HEADER.test(body) || Array.isArray(plan))) {
      const next = steps.slice(0, this.maxPlanSteps).map((text, index) => ({ step: index + 1, text, status: "pending" }));
      if (!sameList(next.map((item) => item.text), this.executionPlan.map((item) => item.text))) {
        this.executionPlan = next;
        this.currentStep = this.currentStep || steps[0];
        material = true;
      }
    }
    const beforeEntities = this.entities.length;
    for (const entity of extractEntities(body)) uniquePush(this.entities, entity, this.maxEntities);
    if (this.entities.length !== beforeEntities) material = true;
    if (COMPLETION.test(body) && EVIDENCE.test(body)) {
      this.completionClaim = { at, summary: body.slice(0, 300) };
      material = true;
    }
    this._touch("assistant/message", messageId ? messageId + ": " + body.slice(0, 200) : body.slice(0, 200), at, material);
    return this.snapshot();
  }

  applyToolResult({ tool = "", args = "", outcome = "success", text = "", failureClass = null, at = new Date().toISOString() } = {}) {
    const detail = normalizeSpace(text).slice(0, 300);
    this.currentStep = normalizeSpace("tool " + tool + (args ? " " + args : "") + " -> " + outcome).slice(0, 400);
    let material = false;
    if (outcome === "error" && failureClass !== "routine") {
      const question = normalizeSpace("为什么 " + tool + " 失败：" + detail).slice(0, 400);
      if (uniquePush(this.openQuestions, question, this.maxOpenQuestions)) material = true;
    }
    const beforeEntities = this.entities.length;
    for (const entity of extractEntities(detail)) uniquePush(this.entities, entity, this.maxEntities);
    if (this.entities.length !== beforeEntities) material = true;
    this._touch("tool/result", tool + " " + outcome + " " + detail, at, material);
    return this.snapshot();
  }

  applyCompactionSummary(text, { compactionId = null, at = new Date().toISOString() } = {}) {
    const summary = normalizeSpace(text);
    if (!summary) return this.snapshot();
    this.compactionSummaries.push({ compactionId, text: summary.slice(0, 2000), at });
    while (this.compactionSummaries.length > 12) this.compactionSummaries.shift();
    this._touch("compaction/summary", compactionId ? compactionId + ": " + summary.slice(0, 160) : summary.slice(0, 160), at, true);
    return this.snapshot();
  }

  setCurrentStep(step, at = new Date().toISOString()) {
    const next = normalizeSpace(step);
    if (!next) return this.snapshot();
    this.currentStep = next.slice(0, 400);
    this._touch("task/current-step", this.currentStep, at, false);
    return this.snapshot();
  }

  addSubGoal(text, { id = null, at = new Date().toISOString() } = {}) {
    const value = normalizeSpace(text);
    if (!value) return this.snapshot();
    if (this.subGoals.some((item) => item.text === value)) return this.snapshot();
    this.subGoals.push({ id: id || "sg-" + (this.subGoals.length + 1), text: value.slice(0, 300), status: "open", createdAt: at });
    while (this.subGoals.length > this.maxSubGoals) this.subGoals.shift();
    this._touch("task/subgoal", value, at, true);
    return this.snapshot();
  }

  completeSubGoal(id, at = new Date().toISOString()) {
    const goal = this.subGoals.find((item) => item.id === id);
    if (!goal) return this.snapshot();
    goal.status = "completed";
    goal.completedAt = at;
    this._touch("task/subgoal-complete", goal.text, at, true);
    return this.snapshot();
  }

  addRequirement(text, at = new Date().toISOString()) {
    const value = normalizeSpace(text);
    if (!value) return this.snapshot();
    const added = uniquePush(this.knownRequirements, value, 24);
    this._touch("task/requirement", value, at, added);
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
      semanticVersion: this.semanticVersion,
      taskGeneration: this.taskGeneration,
      taskStatus: this.taskStatus,
      taskStartedAt: this.taskStartedAt,
      taskEndedAt: this.taskEndedAt,
      taskHistory: this.taskHistory.map((item) => ({ ...item })),
      pendingTasks: [...this.pendingTasks],
      completionClaim: this.completionClaim ? { ...this.completionClaim } : null,
      lastTransition: this.lastTransition ? { ...this.lastTransition } : null,
      boundaryHistory: this.boundaryHistory.map((item) => ({ ...item })),
      uncertainTransition: this.uncertainTransition ? { ...this.uncertainTransition } : null,
      seenMessages: [...this._seenMessages].slice(-256),
      updatedAt: this.updatedAt
    };
  }

  restore(snapshot) {
    if (!snapshot || snapshot.sessionId !== this.sessionId) return false;
    this.taskId = snapshot.taskId ?? this.taskId;
    this.scopeUri = snapshot.scopeUri ?? this.scopeUri;
    this.primaryGoal = snapshot.primaryGoal ?? "";
    this.entities = Array.isArray(snapshot.entities) ? snapshot.entities.slice(-this.maxEntities) : [];
    this.projects = Array.isArray(snapshot.projects) ? [...snapshot.projects] : [];
    this.constraints = Array.isArray(snapshot.constraints) ? snapshot.constraints.slice(-16) : [];
    this.subGoals = Array.isArray(snapshot.subGoals) ? snapshot.subGoals.slice(-this.maxSubGoals) : [];
    this.currentStep = snapshot.currentStep ?? "";
    this.executionPlan = Array.isArray(snapshot.executionPlan) ? snapshot.executionPlan.slice(-this.maxPlanSteps) : [];
    this.openQuestions = Array.isArray(snapshot.openQuestions) ? snapshot.openQuestions.slice(-this.maxOpenQuestions) : [];
    this.knownRequirements = Array.isArray(snapshot.knownRequirements) ? snapshot.knownRequirements.slice(-24) : [];
    this.compactionSummaries = Array.isArray(snapshot.compactionSummaries) ? snapshot.compactionSummaries.slice(-12) : [];
    this.previousGoals = Array.isArray(snapshot.previousGoals) ? snapshot.previousGoals.slice(-12) : [];
    this.sourceEvents = Array.isArray(snapshot.sourceEvents) ? snapshot.sourceEvents.slice(-this.maxHistory) : [];
    this.version = Number.isInteger(snapshot.version) ? snapshot.version : 0;
    this.semanticVersion = Number.isInteger(snapshot.semanticVersion) ? snapshot.semanticVersion : this.version;
    this.taskGeneration = Number.isInteger(snapshot.taskGeneration) ? snapshot.taskGeneration : 0;
    this.lastTransition = snapshot.lastTransition ?? null;
    this.boundaryHistory = Array.isArray(snapshot.boundaryHistory) ? snapshot.boundaryHistory.slice(-12) : [];
    this.uncertainTransition = snapshot.uncertainTransition ?? null;
    this.updatedAt = snapshot.updatedAt ?? new Date().toISOString();
    this._seenMessages = new Set(Array.isArray(snapshot.seenMessages) ? snapshot.seenMessages.slice(-512) : []);
    return true;
  }
}
