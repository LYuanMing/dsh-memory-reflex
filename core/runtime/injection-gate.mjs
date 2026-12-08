/**
 * Per-session runtime injection gate.
 *
 * The plugin's configured mode (off/shadow/active) decides what Reflex is
 * *allowed* to do. This gate is the user's live switch inside an active Agent
 * run. It is intentionally separate from AgentState so a toggle can be read
 * on every pre-step/tool hook without recreating the Agent or restarting DSH.
 *
 * Observability follows the same four stages the UI must distinguish:
 *   1 retrieval_triggered  -> a real recall was scheduled or executed
 *   2 candidates_found     -> the recall returned candidate facts
 *   3 passed_filter        -> selection/validity/grounding kept facts
 *   4 injected_into_request-> an injection message was added to the next request
 * Only stage 4 counts as an actual injection.
 */

export const RUNTIME_STAGES = Object.freeze({
  0: "idle",
  1: "retrieval_triggered",
  2: "candidates_found",
  3: "passed_filter",
  4: "injected_into_request"
});

const DEFAULT_HISTORY = 20;

export class RuntimeInjectionGate {
  constructor({ enabled = true, historyLimit = DEFAULT_HISTORY } = {}) {
    this.enabled = enabled !== false;
    this.historyLimit = Math.max(1, Number(historyLimit) || DEFAULT_HISTORY);
    this.sessions = new Map();
    this.seq = 0;
    this.toggleSeq = 0;
  }

  ensure(sessionId = "unknown") {
    const id = String(sessionId || "unknown");
    let entry = this.sessions.get(id);
    if (!entry) {
      entry = {
        sessionId: id,
        enabled: this.enabled,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        toggleCount: 0,
        lastToggleAt: null,
        lastToggleSource: null,
        attempts: [],
        latest: null,
        requestHeaderSeq: null,
        requestHeaderAt: null
      };
      this.sessions.set(id, entry);
    }
    return entry;
  }

  isEnabled(sessionId) {
    return this.ensure(sessionId).enabled === true;
  }

  setEnabled(sessionId, enabled, { source = "api", reason = null } = {}) {
    const entry = this.ensure(sessionId);
    const next = enabled === true;
    if (entry.enabled !== next) {
      entry.enabled = next;
      entry.updatedAt = Date.now();
      entry.toggleCount += 1;
      entry.lastToggleAt = entry.updatedAt;
      entry.lastToggleSource = source;
      this.toggleSeq += 1;
    }
    return {
      ...this.snapshot(sessionId),
      change: {
        id: "toggle-" + this.toggleSeq,
        enabled: next,
        source,
        reason,
        at: entry.updatedAt
      }
    };
  }

  beginAttempt(sessionId, { turn = null, step = null, mode = null, enabled = null } = {}) {
    const entry = this.ensure(sessionId);
    const now = Date.now();
    const attempt = {
      id: "runtime-" + (++this.seq),
      sessionId: entry.sessionId,
      turn,
      step,
      mode,
      enabled: enabled === null ? entry.enabled : enabled === true,
      startedAt: now,
      updatedAt: now,
      stage: 0,
      stageName: RUNTIME_STAGES[0],
      needIds: [],
      retrievedFactIds: [],
      passedFactIds: [],
      injectedFactIds: [],
      abstainReason: null,
      requestSeq: entry.requestHeaderSeq,
      requestHeaderAt: entry.requestHeaderAt,
      messageId: null,
      tokens: null,
      error: null
    };
    entry.latest = attempt;
    entry.attempts.unshift(attempt);
    if (entry.attempts.length > this.historyLimit) entry.attempts.length = this.historyLimit;
    return attempt;
  }

  _current(sessionId) {
    return this.ensure(sessionId).latest;
  }

  _advance(attempt, stage) {
    if (!attempt) return null;
    if (stage > attempt.stage) {
      attempt.stage = stage;
      attempt.stageName = RUNTIME_STAGES[stage];
    }
    attempt.updatedAt = Date.now();
    return attempt;
  }

  markRetrieval(sessionId, { needId = null, reason = null, source = null, sync = null } = {}) {
    const attempt = this._current(sessionId);
    if (!attempt || attempt.enabled !== true) return null;
    this._advance(attempt, 1);
    if (needId && !attempt.needIds.includes(needId)) attempt.needIds.push(needId);
    attempt.retrieval = { reason, source, sync, at: Date.now() };
    attempt.lastTriggerAt = attempt.retrieval.at;
    return attempt;
  }

  markCandidates(sessionId, { needId = null, factIds = [], source = null } = {}) {
    const attempt = this._current(sessionId);
    if (!attempt || attempt.enabled !== true) return null;
    const ids = (factIds || []).filter(Boolean);
    if (!ids.length) return attempt;
    this._advance(attempt, Math.max(2, attempt.stage));
    if (needId && !attempt.needIds.includes(needId)) attempt.needIds.push(needId);
    for (const id of ids) if (!attempt.retrievedFactIds.includes(id)) attempt.retrievedFactIds.push(id);
    attempt.candidateSource = source;
    return attempt;
  }

  markPassed(sessionId, { needId = null, factIds = [], rejected = [], abstained = [] } = {}) {
    const attempt = this._current(sessionId);
    if (!attempt || attempt.enabled !== true) return null;
    const ids = (factIds || []).filter(Boolean);
    if (needId && !attempt.needIds.includes(needId)) attempt.needIds.push(needId);
    if (ids.length) {
      this._advance(attempt, 3);
      for (const id of ids) if (!attempt.passedFactIds.includes(id)) attempt.passedFactIds.push(id);
    }
    attempt.rejectedCount = Array.isArray(rejected) ? rejected.length : 0;
    attempt.abstained = Array.isArray(abstained) ? abstained.map((a) => ({ need: a.need ?? null, reason: a.reason ?? null })) : [];
    return attempt;
  }

  markAbstained(sessionId, reason, { detail = null } = {}) {
    const attempt = this._current(sessionId);
    if (!attempt) return null;
    attempt.abstainReason = reason ?? "unknown";
    if (detail !== null) attempt.abstainDetail = detail;
    attempt.updatedAt = Date.now();
    return attempt;
  }

  markInjected(sessionId, { messageId = null, needId = null, factIds = [], tokens = null } = {}) {
    const attempt = this._current(sessionId);
    if (!attempt || attempt.enabled !== true) return null;
    this._advance(attempt, 4);
    if (needId && !attempt.needIds.includes(needId)) attempt.needIds.push(needId);
    for (const id of factIds || []) if (!attempt.injectedFactIds.includes(id)) attempt.injectedFactIds.push(id);
    attempt.messageId = messageId;
    attempt.tokens = tokens;
    attempt.injectedAt = Date.now();
    return attempt;
  }

  markRequestHeader(sessionId, { seq = null, at = null } = {}) {
    const entry = this.ensure(sessionId);
    entry.requestHeaderSeq = seq;
    entry.requestHeaderAt = at ?? Date.now();
    return entry;
  }

  markError(sessionId, error) {
    const attempt = this._current(sessionId);
    if (!attempt) return null;
    attempt.error = String(error?.message ?? error);
    attempt.updatedAt = Date.now();
    return attempt;
  }

  snapshot(sessionId) {
    const entry = this.ensure(sessionId);
    const latest = entry.latest ? { ...entry.latest, needIds: [...entry.latest.needIds], retrievedFactIds: [...entry.latest.retrievedFactIds], passedFactIds: [...entry.latest.passedFactIds], injectedFactIds: [...entry.latest.injectedFactIds] } : null;
    return {
      sessionId: entry.sessionId,
      enabled: entry.enabled,
      updatedAt: entry.updatedAt,
      toggleCount: entry.toggleCount,
      lastToggleAt: entry.lastToggleAt,
      lastToggleSource: entry.lastToggleSource,
      requestSeq: entry.requestHeaderSeq,
      requestHeaderAt: entry.requestHeaderAt,
      stage: latest?.stage ?? 0,
      stageName: latest?.stageName ?? RUNTIME_STAGES[0],
      latest,
      history: entry.attempts.slice(0, 10).map((attempt) => ({
        id: attempt.id, turn: attempt.turn, step: attempt.step, enabled: attempt.enabled,
        stage: attempt.stage, stageName: attempt.stageName, at: attempt.startedAt,
        injectedFactIds: [...attempt.injectedFactIds], abstainReason: attempt.abstainReason
      }))
    };
  }

  sessionsSnapshot() {
    return [...this.sessions.keys()].map((id) => this.snapshot(id));
  }
}
