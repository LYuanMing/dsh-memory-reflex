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

/**
 * Session-scoped RollingCandidatePool.
 *
 * It stores candidates, not injection permissions. Selection, lifecycle and
 * evidence gates remain in the existing select pipeline. This pool adds the
 * task provenance and lifecycle that ActivationPool intentionally lacks.
 */
export class RollingCandidatePool {
  constructor({ sessionId, softLimit = 32, hardLimit = 64, maxBytes = 131072, ttlSteps = 24 } = {}) {
    if (!sessionId) throw new Error("RollingCandidatePool requires sessionId");
    this.sessionId = sessionId;
    this.softLimit = softLimit;
    this.hardLimit = hardLimit;
    this.maxBytes = maxBytes;
    this.ttlSteps = ttlSteps;
    this.entries = new Map();
    this.createdAt = new Date().toISOString();
  }

  _key(fact) {
    return candidateFactKey(fact);
  }

  add(fact, { origin = "active", needId = null, subGoalId = null, relevance = 0, status = "retrieved", contextEpoch = 0, why = null, step = 0, at = new Date().toISOString() } = {}) {
    if (!fact) return null;
    const key = this._key(fact);
    if (!key) return null;
    const existing = this.entries.get(key);
    if (existing) {
      existing.origins = unique(existing.origins, origin);
      if (needId) existing.relatedNeedIds = unique(existing.relatedNeedIds, needId);
      if (subGoalId) existing.relatedSubGoalIds = unique(existing.relatedSubGoalIds, subGoalId);
      existing.relevance = Math.max(existing.relevance ?? 0, Number(relevance) || 0);
      existing.whyEntered = unique(existing.whyEntered, why ?? origin);
      existing.lastEvaluatedAt = at;
      existing.contextEpoch = Math.max(existing.contextEpoch ?? 0, contextEpoch ?? 0);
      if (STATUS_RANK[status] < STATUS_RANK[existing.status] || existing.status === "expired" || existing.status === "rejected") existing.status = status;
      existing.fact = fact;
      existing.lifecycle = fact.lifecycleStatus ?? fact.status ?? existing.lifecycle;
      existing.conditions = fact.conditions ?? existing.conditions;
      existing.evidence = fact.evidence ?? fact.evidenceLevel ?? existing.evidence;
      existing.revision = fact.revision ?? existing.revision;
      return existing;
    }
    const entry = {
      candidateId: "cand-" + shortHash([this.sessionId, key, origin, needId ?? "", step].join("|"), 12),
      sessionId: this.sessionId,
      factUid: fact.factUid ?? fact.fact_uid ?? null,
      localFactId: fact.nativeId ?? fact.localFactId ?? fact.id ?? null,
      topicUri: fact.topicUri ?? fact.sourceUri ?? null,
      statement: fact.statement ?? "",
      evidence: fact.evidence ?? fact.evidenceLevel ?? null,
      conditions: fact.conditions ?? null,
      lifecycle: fact.lifecycleStatus ?? fact.status ?? "unknown",
      origin,
      origins: [origin],
      relatedNeedIds: needId ? [needId] : [],
      relatedSubGoalIds: subGoalId ? [subGoalId] : [],
      relevance: Number(relevance) || 0,
      scope: fact.scope ?? fact.scopeUri ?? null,
      status,
      retrievedAt: at,
      lastEvaluatedAt: at,
      lastTouchedStep: step,
      contextEpoch: contextEpoch ?? 0,
      whyEntered: [why ?? origin],
      revision: fact.revision ?? null,
      fact
    };
    this.entries.set(key, entry);
    this._enforce();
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
    if (reason) entry.whyEntered = unique(entry.whyEntered, reason);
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
      if (entry.status === "expired" || entry.status === "superseded") continue;
      let score = taskText ? bigramContainment(taskText, entry.statement) : 0;
      const linked = openNeeds.filter((need) => entry.relatedNeedIds.includes(need.id));
      if (linked.length) score = Math.max(score, 0.45);
      const entities = new Set([...(taskModel?.entities ?? []), ...linked.flatMap((need) => need.entities ?? [])].map((item) => normalizeSpace(item).toLowerCase()).filter(Boolean));
      if (entities.size) {
        const statement = normalizeSpace(entry.statement).toLowerCase();
        let hits = 0;
        for (const entity of entities) if (entity && statement.includes(entity)) hits++;
        if (hits) score = Math.min(1, score + Math.min(0.35, hits * 0.12));
      }
      entry.relevance = Number(Math.max(0, Math.min(1, score)).toFixed(4));
      entry.lastEvaluatedAt = at;
      entry.contextEpoch = Math.max(entry.contextEpoch ?? 0, contextEpoch ?? 0);
      if (entry.status === "retrieved" && entry.relevance >= 0.25) entry.status = "qualified";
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
      if (ttlSteps > 0 && step - (entry.lastTouchedStep ?? 0) > ttlSteps) {
        entry.status = "expired";
        entry.whyEntered = unique(entry.whyEntered, "ttl_expired");
        expired++;
      }
    }
    this._enforce(step, softLimit, hardLimit, maxBytes);
    return { expired, size: this.entries.size, bytes: bytesOf(this.snapshot()) };
  }

  _enforce(step = 0, softLimit = this.softLimit, hardLimit = this.hardLimit, maxBytes = this.maxBytes) {
    const active = [...this.entries.values()].filter((entry) => !["expired", "superseded"].includes(entry.status));
    if (active.length > softLimit) {
      const drop = active.sort((a, b) => a.relevance - b.relevance || (a.lastTouchedStep ?? 0) - (b.lastTouchedStep ?? 0)).slice(0, active.length - softLimit);
      for (const entry of drop) {
        entry.status = "expired";
        entry.whyEntered = unique(entry.whyEntered, "soft_limit_eviction");
      }
    }
    while (this.entries.size > hardLimit) {
      const victim = [...this.entries.values()].sort((a, b) => a.relevance - b.relevance || (a.lastTouchedStep ?? 0) - (b.lastTouchedStep ?? 0))[0];
      if (!victim) break;
      this.entries.delete(this._key(victim.fact));
    }
    let bytes = bytesOf(this.snapshot());
    while (bytes > maxBytes) {
      const victim = [...this.entries.values()].sort((a, b) => a.relevance - b.relevance || (a.lastTouchedStep ?? 0) - (b.lastTouchedStep ?? 0))[0];
      if (!victim) break;
      this.entries.delete(this._key(victim.fact));
      bytes = bytesOf(this.snapshot());
    }
  }

  _public(entry) {
    return {
      candidateId: entry.candidateId,
      sessionId: entry.sessionId,
      factUid: entry.factUid,
      localFactId: entry.localFactId,
      topicUri: entry.topicUri,
      statement: entry.statement,
      evidence: entry.evidence,
      conditions: entry.conditions,
      lifecycle: entry.lifecycle,
      origin: entry.origin,
      origins: [...entry.origins],
      relatedNeedIds: [...entry.relatedNeedIds],
      relatedSubGoalIds: [...entry.relatedSubGoalIds],
      relevance: entry.relevance,
      scope: entry.scope,
      status: entry.status,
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

  stats() {
    const counts = {};
    for (const entry of this.entries.values()) counts[entry.status] = (counts[entry.status] ?? 0) + 1;
    return { size: this.entries.size, counts, bytes: bytesOf(this.snapshot()), softLimit: this.softLimit, hardLimit: this.hardLimit };
  }

  reset(reason = "session_reset") {
    for (const entry of this.entries.values()) {
      entry.status = "expired";
      entry.whyEntered = unique(entry.whyEntered, reason);
    }
  }
}