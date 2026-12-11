import { candidateFactKey } from "../facts/identity.mjs";
import { normalizeSpace, bigramContainment } from "../util/text.mjs";
import { shortHash } from "../util/hash.mjs";

const STATUS_RANK = {
  retrieved: 1,
  qualified: 2,
  selected: 3,
  rejected: 4,
  expired: 5,
  superseded: 6
};

const REOPENABLE_REJECTIONS = new Set([
  "not_relevant", "context_already_covered", "condition_not_met",
  "temporarily_inapplicable", "relevance_below_floor", "need_not_open"
]);

function unique(list, value, max = 24) {
  const item = normalizeSpace(String(value ?? ""));
  if (!item) return list;
  const next = [...list];
  if (!next.some((entry) => normalizeSpace(entry).toLowerCase() === item.toLowerCase())) next.push(item);
  while (next.length > max) next.shift();
  return next;
}

function asList(value) {
  if (value == null) return [];
  if (Array.isArray(value)) return value.filter(Boolean).map((item) => normalizeSpace(item));
  if (typeof value === "object") return Object.values(value).flatMap((item) => asList(item));
  return [normalizeSpace(value)].filter(Boolean);
}

function bytesOf(value) {
  try { return Buffer.byteLength(JSON.stringify(value), "utf8"); } catch { return 0; }
}

function normalizedSources(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    if (!item) continue;
    const source = {
      sessionId: item.sessionId ?? null,
      archiveUri: item.archiveUri ?? null,
      topicUri: item.topicUri ?? null,
      score: Number.isFinite(item.score) ? item.score : null,
      anchor: item.anchor ?? null,
      at: item.at ?? null
    };
    if (!source.sessionId && !source.archiveUri && !source.topicUri) continue;
    if (!out.some((existing) => JSON.stringify(existing) === JSON.stringify(source))) out.push(source);
  }
  return out.slice(-8);
}

/**
 * Session-scoped RollingCandidatePool.
 *
 * It stores candidates, not injection permissions. Selection, lifecycle and
 * evidence gates remain in the existing select pipeline. This pool adds the
 * task provenance and lifecycle that ActivationPool intentionally lacks.
 *
 * Identity and status are owned here. ActivationPool remains a separate
 * bounded activation/ranking cache; its entries are never treated as an
 * injection permission. A fact can exist in both pools, with this pool carrying
 * the task origin, historical-session sources, rejection reason and re-evaluation
 * state. Duplicate entry is merged by canonical fact identity.
 */
export class RollingCandidatePool {
  constructor({ sessionId, softLimit = 32, hardLimit = 64, maxBytes = 131072, ttlSteps = 24, taskGeneration = 0 } = {}) {
    if (!sessionId) throw new Error("RollingCandidatePool requires sessionId");
    this.sessionId = sessionId;
    this.softLimit = softLimit;
    this.hardLimit = hardLimit;
    this.maxBytes = maxBytes;
    this.ttlSteps = ttlSteps;
    this.taskGeneration = Number.isInteger(taskGeneration) ? taskGeneration : 0;
    this.entries = new Map();
    this.createdAt = new Date().toISOString();
    this.generation = 0;
    this.changes = { added: 0, merged: 0, reopened: 0, rejected: 0, expired: 0, evicted: 0 };
    // P5: one bounded per-candidate trail. Counters say *how much* churn a step
    // produced; these events say *why* for each candidate.
    this.events = [];
  }

  _event(entry, action, { step = 0, reason = null, needId = null } = {}) {
    if (!entry) return null;
    const event = {
      at: new Date().toISOString(), step: Number(step) || 0, action,
      candidateId: entry.candidateId, factUid: entry.factUid ?? null,
      localFactId: entry.localFactId ?? null,
      reason: reason ?? null, needId: needId ?? entry.relatedNeedIds?.[0] ?? null,
      status: entry.status, relevance: entry.relevance ?? null
    };
    this.events.push(event);
    while (this.events.length > 512) this.events.shift();
    return event;
  }

  snapshotEvents(limit = 128) {
    return this.events.slice(-Math.max(0, limit)).map((event) => ({ ...event }));
  }

  /** One batch enforcement instead of one pass per candidate. */
  enforce(step = 0) {
    this._enforce(step);
    return this.stats();
  }

  _key(fact) {
    return candidateFactKey(fact);
  }

  add(fact, {
    origin = "active", needId = null, subGoalId = null, relevance = 0,
    status = "retrieved", contextEpoch = 0, why = null, step = 0,
    at = new Date().toISOString(), protected: protectedFlag = false,
    historicalSources = [], factEvidence = null, associationIsOriginalEvidence = null,
    taskGeneration = this.taskGeneration, enforce = true
  } = {}) {
    if (!fact) return null;
    const key = this._key(fact);
    if (!key) return null;
    const existing = this.entries.get(key);
    if (existing) {
      existing.origins = unique(existing.origins, origin);
      if (needId) existing.relatedNeedIds = unique(existing.relatedNeedIds, needId);
      if (subGoalId) existing.relatedSubGoalIds = unique(existing.relatedSubGoalIds, subGoalId);
      existing.historicalSources = normalizedSources([...(existing.historicalSources ?? []), ...historicalSources]);
      if (factEvidence && !existing.factEvidence) existing.factEvidence = factEvidence;
      if (associationIsOriginalEvidence != null) existing.associationIsOriginalEvidence = associationIsOriginalEvidence === true;
      existing.peakRelevance = Math.max(existing.peakRelevance ?? existing.relevance ?? 0, Number(relevance) || 0);
      if (Number(relevance) > 0) existing.relevance = Math.max(0, Math.min(1, Number(relevance)));
      existing.whyEntered = unique(existing.whyEntered, why ?? origin);
      existing.lastEvaluatedAt = at;
      existing.contextEpoch = Math.max(existing.contextEpoch ?? 0, contextEpoch ?? 0);
      existing.taskGeneration = Math.max(existing.taskGeneration ?? 0, taskGeneration ?? 0);
      existing.explicitProtected = Boolean(existing.explicitProtected || protectedFlag);
      existing.protected = Boolean(existing.explicitProtected || existing.taskProtected);
      // A soft rejection is a current verdict, not a permanent tombstone. A
      // new observation or re-evaluation may reopen it; a hard rejection
      // (lifecycle, scope, authority) cannot be reopened by relevance alone.
      const reopen = existing.status === "rejected" && existing.hardRejected !== true
        && (status === "retrieved" || status === "qualified");
      if (reopen || STATUS_RANK[status] < STATUS_RANK[existing.status] || existing.status === "expired") {
        existing.status = status;
        if (reopen) existing.rejectReason = null;
      }
      if (status === "rejected") {
        existing.rejectReason = why ?? existing.rejectReason ?? "rejected";
        existing.hardRejected = Boolean(existing.hardRejected || protectedFlag === "hard");
      }
      const newOrigin = !existing.origins.includes(origin);
      const newNeed = Boolean(needId) && !existing.relatedNeedIds.includes(needId);
      const relevanceChanged = Number(relevance) > 0 && Math.abs(Number(existing.relevance ?? 0) - Number(relevance)) >= 0.03;
      const statusChanged = reopen || STATUS_RANK[status] < STATUS_RANK[existing.status] || existing.status === "expired";
      const evidenceChanged = existing.revision !== (fact.revision ?? existing.revision);
      existing.fact = fact;
      existing.lifecycle = fact.lifecycleStatus ?? fact.status ?? existing.lifecycle;
      existing.conditions = fact.conditions ?? existing.conditions;
      existing.evidence = fact.evidence ?? fact.evidenceLevel ?? existing.evidence;
      existing.revision = fact.revision ?? existing.revision;
      const changed = newOrigin || newNeed || relevanceChanged || statusChanged || evidenceChanged;
      if (!changed) {
        // Re-observing the same candidate is not churn: no merge counter, no
        // enforcement pass, no event. Only the touch time moves.
        existing.lastTouchedStep = Math.max(existing.lastTouchedStep ?? 0, step);
        return existing;
      }
      this.changes.merged++;
      if (reopen) this.changes.reopened++;
      this._event(existing, reopen ? "reopened" : "updated", {
        step, reason: reopen ? "soft_rejection_reopened" : (why ?? "merged"), needId
      });
      if (enforce) this._enforce(step);
      return existing;
    }
    const entry = {
      candidateId: "cand-" + shortHash([this.sessionId, key, origin, needId ?? "", step].join("|"), 12),
      sessionId: this.sessionId,
      taskGeneration: taskGeneration ?? 0,
      factUid: fact.factUid ?? fact.fact_uid ?? null,
      localFactId: fact.nativeId ?? fact.localFactId ?? fact.id ?? null,
      topicUri: fact.topicUri ?? fact.sourceUri ?? null,
      statement: fact.statement ?? "",
      evidence: fact.evidence ?? fact.evidenceLevel ?? null,
      conditions: fact.conditions ?? null,
      lifecycle: fact.lifecycleStatus ?? fact.status ?? "unknown",
      origin,
      origins: [origin],
      historicalSources: normalizedSources(historicalSources),
      factEvidence: factEvidence ?? null,
      associationIsOriginalEvidence: associationIsOriginalEvidence === true ? true : false,
      relatedNeedIds: needId ? [needId] : [],
      relatedSubGoalIds: subGoalId ? [subGoalId] : [],
      relevance: Math.max(0, Math.min(1, Number(relevance) || 0)),
      peakRelevance: Math.max(0, Math.min(1, Number(relevance) || 0)),
      scope: fact.scope ?? fact.scopeUri ?? null,
      status,
      explicitProtected: Boolean(protectedFlag),
      taskProtected: false,
      protected: Boolean(protectedFlag),
      hardRejected: false,
      rejectReason: null,
      retrievedAt: at,
      lastEvaluatedAt: at,
      lastTouchedStep: step,
      contextEpoch: contextEpoch ?? 0,
      whyEntered: [why ?? origin],
      revision: fact.revision ?? null,
      fact
    };
    this.entries.set(key, entry);
    this.changes.added++;
    this._event(entry, "entered", { step, reason: why ?? origin, needId });
    if (enforce) this._enforce(step);
    return entry;
  }

  get(factOrKey) {
    const key = typeof factOrKey === "string" ? factOrKey : this._key(factOrKey);
    return key ? this.entries.get(key) ?? null : null;
  }

  mark(factOrKey, status, reason = null, at = new Date().toISOString()) {
    const entry = this.get(factOrKey);
    if (!entry) return null;
    if (!STATUS_RANK[status]) throw new Error("invalid candidate status: " + status);
    entry.status = status;
    entry.lastEvaluatedAt = at;
    this._event(entry, status === "rejected" ? "rejected" : "status", { step: entry.lastTouchedStep ?? 0, reason });
    if (status === "rejected") {
      entry.rejectReason = reason ?? "rejected";
      entry.hardRejected = false;
    } else if (status !== "expired" && status !== "superseded") {
      entry.rejectReason = null;
    }
    if (reason) entry.whyEntered = unique(entry.whyEntered, reason);
    return entry;
  }

  /**
   * Soft rejections are re-evaluated on later task/Need changes. Hard
   * rejections encode authority/lifecycle/scope loss and are never reopened by
   * a higher relevance score.
   */
  reject(factOrKey, reason, { hard = false, at = new Date().toISOString() } = {}) {
    const entry = this.get(factOrKey);
    if (!entry) return null;
    entry.status = "rejected";
    entry.rejectReason = reason;
    entry.hardRejected = Boolean(hard || !REOPENABLE_REJECTIONS.has(reason));
    entry.rejectedAt = at;
    entry.lastEvaluatedAt = at;
    entry.whyEntered = unique(entry.whyEntered, reason);
    this.changes.rejected++;
    this._event(entry, "rejected", { step: entry.lastTouchedStep ?? 0, reason });
    return entry;
  }

  /** Mark a current-context coverage verdict so it can be reconsidered later. */
  markContextCovered(factOrKey, reason = "context_already_covered", at = new Date().toISOString()) {
    return this.reject(factOrKey, reason, { hard: false, at });
  }

  /** Task-level candidates are protected from TTL/soft-capacity eviction. */
  protect(factOrKey, value = true) {
    const entry = this.get(factOrKey);
    if (entry) {
      entry.explicitProtected = Boolean(value);
      entry.protected = Boolean(entry.explicitProtected || entry.taskProtected);
    }
    return entry;
  }

  evaluate({ taskModel = null, needs = [], contextEpoch = 0, step = 0, at = new Date().toISOString() } = {}) {
    const taskText = normalizeSpace([
      taskModel?.primaryGoal ?? "",
      ...(taskModel?.subGoals ?? []).map((item) => item.text),
      taskModel?.currentStep ?? "",
      ...(taskModel?.openQuestions ?? [])
    ].filter(Boolean).join(" "));
    const openNeeds = (needs ?? []).filter((need) => need.status === "open");
    const updated = [];
    for (const entry of this.entries.values()) {
      if (entry.status === "superseded") continue;
      if (entry.taskGeneration < (taskModel?.taskGeneration ?? entry.taskGeneration ?? 0)) {
        entry.status = "expired";
        entry.whyEntered = unique(entry.whyEntered, "stale_task_generation");
        continue;
      }
      let score = taskText ? bigramContainment(taskText, entry.statement) : 0;
      const linked = openNeeds.filter((need) => entry.relatedNeedIds.includes(need.id));
      if (linked.length) score = Math.max(score, 0.45);
      const entities = new Set([...(taskModel?.entities ?? []), ...linked.flatMap((need) => need.entities ?? [])]
        .map((item) => normalizeSpace(item).toLowerCase()).filter(Boolean));
      if (entities.size) {
        const statement = normalizeSpace(entry.statement).toLowerCase();
        let hits = 0;
        for (const entity of entities) if (entity && statement.includes(entity)) hits++;
        if (hits) score = Math.min(1, score + Math.min(0.35, hits * 0.12));
      }
      entry.relevance = Number(Math.max(0, Math.min(1, score)).toFixed(4));
      entry.peakRelevance = Math.max(entry.peakRelevance ?? 0, entry.relevance);
      entry.lastEvaluatedAt = at;
      entry.contextEpoch = Math.max(entry.contextEpoch ?? 0, contextEpoch ?? 0);
      const currentGeneration = taskModel?.taskGeneration ?? entry.taskGeneration;
      entry.taskProtected = false;
      if (entry.taskGeneration === currentGeneration) {
        const linkedSubGoal = entry.relatedSubGoalIds.some((id) => (taskModel?.subGoals ?? []).some((goal) => goal.id === id && goal.status === "open"));
        if (linked.length || linkedSubGoal) {
          entry.taskProtected = true;
          entry.lastTouchedStep = Math.max(entry.lastTouchedStep ?? 0, step);
        }
        entry.protected = Boolean(entry.explicitProtected || entry.taskProtected);
        if (entry.status === "rejected" && !entry.hardRejected) {
          if (linked.length || entry.relevance >= 0.25) {
            entry.status = "retrieved";
            entry.rejectReason = null;
            entry.reopenedAt = at;
            this.changes.reopened++;
          }
        }
        if (entry.status === "expired" && entry.relevance >= 0.35) entry.status = "retrieved";
        if (entry.status === "retrieved" && entry.relevance >= 0.25) entry.status = "qualified";
      }
      updated.push(entry);
    }
    this._enforce(step);
    return updated.map((entry) => this._public(entry));
  }

  candidatesForNeed(need, { limit = 8 } = {}) {
    if (!need) return [];
    const needEntities = new Set((need.entities ?? []).map((item) => normalizeSpace(item).toLowerCase()).filter(Boolean));
    const scored = [];
    for (const entry of this.entries.values()) {
      if (!["retrieved", "qualified", "selected"].includes(entry.status)) continue;
      if (entry.hardRejected) continue;
      let score = entry.relatedNeedIds.includes(need.id) ? 0.6 : 0;
      score = Math.max(score, bigramContainment(need.question ?? "", entry.statement));
      if (needEntities.size) {
        const statement = normalizeSpace(entry.statement).toLowerCase();
        for (const entity of needEntities) if (statement.includes(entity)) score += 0.1;
      }
      if (score < 0.12 && !entry.relatedNeedIds.includes(need.id)) continue;
      scored.push({ ...this._public(entry), score: Math.min(1, score), fact: entry.fact });
    }
    scored.sort((a, b) => b.score - a.score || b.relevance - a.relevance || String(a.candidateId).localeCompare(String(b.candidateId)));
    return scored.slice(0, limit).filter((item) => item.fact);
  }

  prune({ step = 0, ttlSteps = this.ttlSteps, softLimit = this.softLimit, hardLimit = this.hardLimit, maxBytes = this.maxBytes } = {}) {
    let expired = 0;
    for (const entry of this.entries.values()) {
      if (["expired", "superseded"].includes(entry.status)) continue;
      if (entry.protected) continue;
      if (ttlSteps > 0 && step - (entry.lastTouchedStep ?? 0) > ttlSteps) {
        entry.status = "expired";
        entry.whyEntered = unique(entry.whyEntered, "ttl_expired");
        entry.expiredAt = new Date().toISOString();
        expired++;
      }
    }
    this._enforce(step, softLimit, hardLimit, maxBytes);
    return { expired, size: this.entries.size, bytes: bytesOf(this.snapshot()) };
  }

  _enforce(step = 0, softLimit = this.softLimit, hardLimit = this.hardLimit, maxBytes = this.maxBytes) {
    const active = [...this.entries.values()].filter((entry) => !["expired", "superseded"].includes(entry.status));
    if (active.length > softLimit) {
      const victims = active
        .filter((entry) => !entry.protected)
        .sort((a, b) => a.relevance - b.relevance || (a.lastTouchedStep ?? 0) - (b.lastTouchedStep ?? 0))
        .slice(0, active.length - softLimit);
      for (const entry of victims) {
        entry.status = "expired";
        entry.whyEntered = unique(entry.whyEntered, "soft_limit_eviction");
        entry.expiredAt = new Date().toISOString();
        this.changes.expired++;
        this._event(entry, "expired", { step, reason: "soft_limit_eviction" });
      }
    }
    while (this.entries.size > hardLimit) {
      const victim = this._victim();
      if (!victim) break;
      this._event(victim, "evicted", { step, reason: "hard_limit" });
      this.entries.delete(this._key(victim.fact));
      this.changes.evicted++;
    }
    let bytes = bytesOf(this.snapshot());
    while (bytes > maxBytes) {
      const victim = this._victim();
      if (!victim) break;
      this._event(victim, "evicted", { step, reason: "max_bytes" });
      this.entries.delete(this._key(victim.fact));
      this.changes.evicted++;
      bytes = bytesOf(this.snapshot());
    }
  }

  /**
   * Task boundary: do not clear the pool. Keep every candidate, drop old-task
   * protections, recompute relevance against the new task, and expire only the
   * candidates that are no longer relevant. History stays auditable.
   */
  rebaseTask({ taskGeneration, taskText = "", minRelevance = 0.12, at = new Date().toISOString() } = {}) {
    const nextGeneration = Number.isInteger(taskGeneration) ? taskGeneration : this.taskGeneration + 1;
    const text = normalizeSpace(taskText);
    let kept = 0;
    let expired = 0;
    for (const entry of this.entries.values()) {
      if (entry.status === "expired" || entry.status === "superseded") continue;
      if ((entry.taskGeneration ?? 0) >= nextGeneration) continue;
      entry.taskGeneration = nextGeneration;
      entry.explicitProtected = false;
      entry.taskProtected = false;
      entry.protected = false;
      if (entry.status === "selected" || entry.status === "qualified") entry.status = "retrieved";
      if (text) entry.relevance = Math.max(0, Math.min(1, bigramContainment(text, entry.statement ?? entry.fact?.statement ?? "")));
      if ((entry.relevance ?? 0) < minRelevance) {
        entry.status = "expired";
        entry.whyEntered = unique(entry.whyEntered, "task_rebase");
        entry.expiredAt = at;
        this.changes.expired++;
        this._event(entry, "expired", { step: 0, reason: "task_rebase" });
        expired++;
      } else {
        this._event(entry, "updated", { step: 0, reason: "task_rebase" });
        kept++;
      }
    }
    this.taskGeneration = nextGeneration;
    this.generation++;
    return { kept, expired, taskGeneration: nextGeneration };
  }

  _victim() {
    return [...this.entries.values()].sort((a, b) => {
      if (Boolean(a.protected) !== Boolean(b.protected)) return a.protected ? 1 : -1;
      const aHard = a.hardRejected ? 1 : 0;
      const bHard = b.hardRejected ? 1 : 0;
      if (aHard !== bHard) return bHard - aHard;
      return a.relevance - b.relevance || (a.lastTouchedStep ?? 0) - (b.lastTouchedStep ?? 0);
    })[0] ?? null;
  }

  _public(entry) {
    return {
      candidateId: entry.candidateId,
      sessionId: entry.sessionId,
      taskGeneration: entry.taskGeneration,
      factUid: entry.factUid,
      localFactId: entry.localFactId,
      topicUri: entry.topicUri,
      statement: entry.statement,
      evidence: entry.evidence,
      conditions: entry.conditions,
      lifecycle: entry.lifecycle,
      origin: entry.origin,
      origins: [...entry.origins],
      historicalSources: (entry.historicalSources ?? []).map((item) => ({ ...item })),
      factEvidence: entry.factEvidence ? { ...entry.factEvidence } : null,
      associationIsOriginalEvidence: entry.associationIsOriginalEvidence === true,
      relatedNeedIds: [...entry.relatedNeedIds],
      relatedSubGoalIds: [...entry.relatedSubGoalIds],
      relevance: entry.relevance,
      peakRelevance: entry.peakRelevance,
      scope: entry.scope,
      status: entry.status,
      explicitProtected: Boolean(entry.explicitProtected),
      taskProtected: Boolean(entry.taskProtected),
      protected: Boolean(entry.protected),
      hardRejected: Boolean(entry.hardRejected),
      rejectReason: entry.rejectReason ?? null,
      retrievedAt: entry.retrievedAt,
      lastEvaluatedAt: entry.lastEvaluatedAt,
      lastTouchedStep: entry.lastTouchedStep,
      contextEpoch: entry.contextEpoch,
      whyEntered: [...entry.whyEntered],
      revision: entry.revision
    };
  }

  snapshot({ includeFacts = false } = {}) {
    return [...this.entries.values()].map((entry) => includeFacts ? { ...this._public(entry), fact: entry.fact } : this._public(entry));
  }

  /** Restore a bounded persisted snapshot without inventing candidate status. */
  restore(entries = [], { taskGeneration = this.taskGeneration } = {}) {
    this.entries.clear();
    this.taskGeneration = Number.isInteger(taskGeneration) ? taskGeneration : this.taskGeneration;
    let restored = 0;
    for (const row of Array.isArray(entries) ? entries.slice(-this.hardLimit) : []) {
      const fact = row?.fact;
      if (!fact?.statement) continue;
      const entry = this.add(fact, {
        origin: row.origin ?? "restored",
        needId: null,
        relevance: row.relevance ?? 0,
        status: row.status === "expired" || row.status === "superseded" ? "retrieved" : "retrieved",
        contextEpoch: row.contextEpoch ?? 0,
        why: "restored_snapshot",
        step: row.lastTouchedStep ?? 0,
        protected: row.explicitProtected === true,
        historicalSources: row.historicalSources ?? [],
        factEvidence: row.factEvidence ?? null,
        associationIsOriginalEvidence: row.associationIsOriginalEvidence ?? null,
        taskGeneration: row.taskGeneration ?? this.taskGeneration
      });
      if (!entry) continue;
      entry.relatedNeedIds = Array.isArray(row.relatedNeedIds) ? [...row.relatedNeedIds] : [];
      entry.relatedSubGoalIds = Array.isArray(row.relatedSubGoalIds) ? [...row.relatedSubGoalIds] : [];
      entry.whyEntered = Array.isArray(row.whyEntered) ? [...row.whyEntered] : entry.whyEntered;
      entry.peakRelevance = Number.isFinite(row.peakRelevance) ? row.peakRelevance : entry.peakRelevance;
      entry.hardRejected = row.hardRejected === true;
      entry.rejectReason = row.rejectReason ?? null;
      if (row.status === "rejected") { entry.status = "rejected"; entry.rejectReason = row.rejectReason ?? "restored_rejection"; }
      else if (row.status === "selected" || row.status === "qualified") entry.status = row.status;
      else entry.status = "retrieved";
      restored++;
    }
    this.generation++;
    return restored;
  }

  stats() {
    const counts = {};
    for (const entry of this.entries.values()) counts[entry.status] = (counts[entry.status] ?? 0) + 1;
    return {
      size: this.entries.size,
      counts,
      bytes: bytesOf(this.snapshot()),
      softLimit: this.softLimit,
      hardLimit: this.hardLimit,
      maxBytes: this.maxBytes,
      generation: this.generation,
      taskGeneration: this.taskGeneration,
      changes: { ...this.changes },
      eventCount: this.events.length,
      protected: [...this.entries.values()].filter((entry) => entry.protected).length,
      reopenable: [...this.entries.values()].filter((entry) => entry.status === "rejected" && !entry.hardRejected).length
    };
  }

  reset(reason = "session_reset", { taskGeneration = this.taskGeneration + 1 } = {}) {
    for (const entry of this.entries.values()) {
      entry.status = "expired";
      entry.whyEntered = unique(entry.whyEntered, reason);
    }
    this.entries.clear();
    this.taskGeneration = taskGeneration;
    this.generation++;
    this.changes = { added: 0, merged: 0, reopened: 0, rejected: 0, expired: 0, evicted: 0 };
    this.events = [];
    return { reason, taskGeneration: this.taskGeneration, generation: this.generation };
  }
}
