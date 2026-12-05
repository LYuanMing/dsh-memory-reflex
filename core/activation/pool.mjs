import { candidateFactKey } from "../facts/identity.mjs";
import { bigramContainment, normalizeSpace } from "../util/text.mjs";

const clamp01 = (v) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
const clamp = (v) => Math.max(-1, Math.min(1, v));

function textBytes(value) {
  try { return Buffer.byteLength(JSON.stringify(value), "utf8"); } catch { return 1024; }
}

function factEntities(fact) {
  return (fact?.entities ?? []).map((e) => String(e).toLowerCase()).filter(Boolean);
}

/**
 * P1 bounded activation pool.
 *
 * The pool is a session-level candidate cache, not knowledge, not a Need and
 * not an injection queue. Entering the pool never writes SessionKnown. Every
 * consumer must re-run validity, scope, freshness and context coverage before
 * use; a cache hit cannot bypass a qualification gate.
 *
 * Capacity is enforced over active entries and their byte estimate. The pool
 * also bounds tombstones and records the configured per-need/in-flight limits
 * for the runtime scheduler; it does not own those scheduler queues.
 */
export class ActivationPool {
  constructor({ sessionId = null, config = {}, logger = null } = {}) {
    const cfg = config ?? {};
    this.sessionId = sessionId;
    this.logger = logger;
    this.capacity = {
      soft: Math.max(1, Number(cfg.capacity?.soft ?? 24)),
      hard: Math.max(1, Number(cfg.capacity?.hard ?? 48)),
      maxBytes: Math.max(1024, Number(cfg.capacity?.maxBytes ?? 65536)),
      maxBytesHard: Math.max(1024, Number(cfg.capacity?.maxBytesHard ?? 131072))
    };
    if (this.capacity.hard < this.capacity.soft) this.capacity.hard = this.capacity.soft;
    this.lanes = {
      taskReserve: clamp01(cfg.lanes?.taskReserve ?? 0.25),
      localTtlSteps: Math.max(1, Number(cfg.lanes?.localTtlSteps ?? 6)),
      taskTtlSteps: Math.max(1, Number(cfg.lanes?.taskTtlSteps ?? 24))
    };
    this.activationCfg = {
      lambda: clamp01(cfg.activation?.lambda ?? 0.8),
      weights: {
        task: Number(cfg.activation?.weights?.task ?? 0.30),
        local: Number(cfg.activation?.weights?.local ?? 0.25),
        entity: Number(cfg.activation?.weights?.entity ?? 0.20),
        decision: Number(cfg.activation?.weights?.decision ?? 0.15),
        dependency: Number(cfg.activation?.weights?.dependency ?? 0.10)
      },
      knownPenalty: Number(cfg.activation?.knownPenalty ?? 0.40),
      redundancyPenalty: Number(cfg.activation?.redundancyPenalty ?? 0.25)
    };
    this.evictionCfg = {
      minKeep: Number(cfg.eviction?.minKeep ?? 0.15),
      counterexampleReserve: Math.max(0, Number(cfg.eviction?.counterexampleReserve ?? 2))
    };
    this.limits = {
      perNeed: Math.max(1, Number(cfg.limits?.perNeed ?? 64)),
      inFlight: Math.max(1, Number(cfg.limits?.inFlight ?? 4)),
      unmerged: Math.max(1, Number(cfg.limits?.unmerged ?? 128)),
      tombstones: Math.max(1, Number(cfg.limits?.tombstones ?? 64)),
      sessionIndex: Math.max(1, Number(cfg.limits?.sessionIndex ?? 512))
    };
    this.entries = new Map();
    this.tombstones = new Map();
    this.byNeed = new Map();
    this.bytes = 0;
    this.updates = 0;
    this.evictions = 0;
    this.matchHits = 0;
    this.generation = 0;
  }

  _nowStep(step) {
    const n = Number(step);
    return Number.isFinite(n) ? n : 0;
  }

  _ttl(lane) {
    return lane === "task" ? this.lanes.taskTtlSteps : this.lanes.localTtlSteps;
  }

  _existing(key) {
    return this.entries.get(key) ?? null;
  }

  _computeSignal(entry, signals = {}) {
    const w = this.activationCfg.weights;
    const positive = w.task * clamp01(signals.task)
      + w.local * clamp01(signals.local)
      + w.entity * clamp01(signals.entity)
      + w.decision * clamp01(signals.decision)
      + w.dependency * clamp01(signals.dependency);
    const penalty = this.activationCfg.knownPenalty * clamp01(signals.known)
      + this.activationCfg.redundancyPenalty * clamp01(signals.redundancy)
      + 0.15 * clamp01(signals.stale);
    return clamp((positive - penalty) / Math.max(0.0001, Object.values(w).reduce((a, b) => a + b, 0)));
  }

  _keep(entry, step) {
    const age = Math.max(0, step - entry.lastTouchedStep);
    const staleness = Math.min(1, age / Math.max(1, this._ttl(entry.lane)));
    const complement = entry.complement ? 1 : 0;
    const dependency = entry.dependency ? 1 : 0;
    return entry.activation * 0.55 + entry.decisionValue * 0.20 + complement * 0.10
      + dependency * 0.10 - staleness * 0.20 - entry.cost * 0.05
      + (entry.pinned ? 0.35 : 0);
  }

  upsert(fact, signals = {}, { step = 0, lane = "local", source = null, needId = null, decisionValue = 0, complement = false, dependency = false, cost = 0, evidenceId = null, counterexample = false } = {}) {
    const key = candidateFactKey(fact);
    if (!key || key.startsWith("unbound:")) return null;
    const now = this._nowStep(step);
    // Expire before overwriting so an entry that already fell out of its TTL is
    // recorded as a tombstone instead of being silently refreshed back to life.
    this._enforce(now);
    const existing = this._existing(key);
    const previous = existing?.activation ?? 0;
    const nextSignal = this._computeSignal(existing, signals);
    const activation = clamp(this.activationCfg.lambda * previous + (1 - this.activationCfg.lambda) * nextSignal);
    const chosenLane = lane === "task" ? "task" : (existing?.lane ?? "local");
    const ttl = this._ttl(chosenLane);
    const expiresAtStep = now + ttl;
    const entitySet = new Set([...(existing?.entities ?? []), ...factEntities(fact)]);
    const sources = new Set([...(existing?.sources ?? []), ...(source ? [String(source)] : [])]);
    const sourceClass = String(signals.sourceClass ?? "unknown");
    const sourceClasses = new Set([...(existing?.sourceClasses ?? []), ...(sourceClass ? [sourceClass] : [])]);
    const evidenceIds = new Set([...(existing?.evidenceIds ?? [])]);
    if (evidenceId) {
      evidenceIds.add(String(evidenceId));
      while (evidenceIds.size > 8) evidenceIds.delete(evidenceIds.values().next().value);
    }
    const needIds = new Set([...(existing?.needIds ?? []), ...(needId ? [String(needId)] : [])]);
    const entry = {
      key, fact, lane: chosenLane, activation,
      signal: nextSignal,
      decisionValue: Math.max(existing?.decisionValue ?? 0, clamp01(decisionValue)),
      complement: Boolean(existing?.complement || complement),
      dependency: Boolean(existing?.dependency || dependency),
      cost: Math.max(0, Math.min(1, Number(cost) || 0)),
      pinned: Boolean(existing?.pinned || (fact?.pinned === true)),
      createdAtStep: existing?.createdAtStep ?? now,
      lastTouchedStep: now,
      expiresAtStep,
      entities: [...entitySet],
      sources: [...sources],
      sourceClasses: [...sourceClasses],
      evidenceIds: [...evidenceIds],
      independentEvidence: [...sourceClasses].filter((c) => c === "user-input" || c === "tool-observation" || c === "external-evidence").length,
      counterexample: Boolean(existing?.counterexample || counterexample || fact?.counterexample === true),
      needIds: [...needIds],
      publishedAt: new Date().toISOString()
    };
    this.entries.set(key, entry);
    this._recount();
    this.updates++;
    if (needId) this._indexNeed(String(needId), key);
    this._enforce(now);
    return { key, activation, lane: entry.lane, expiresAtStep, updated: Boolean(existing) };
  }

  _indexNeed(needId, key) {
    let set = this.byNeed.get(needId);
    if (!set) { set = new Set(); this.byNeed.set(needId, set); }
    set.add(key);
    while (this.byNeed.size > this.limits.sessionIndex) {
      const first = this.byNeed.keys().next().value;
      this.byNeed.delete(first);
    }
  }

  _recount() {
    let bytes = 0;
    for (const entry of this.entries.values()) bytes += textBytes({ fact: entry.fact, meta: { activation: entry.activation, lane: entry.lane } });
    this.bytes = bytes;
  }

  _remove(key, reason, step) {
    const entry = this.entries.get(key);
    if (!entry) return false;
    this.entries.delete(key);
    this._recount();
    this.tombstones.set(key, { key, reason, step, factsKey: key });
    while (this.tombstones.size > this.limits.tombstones) {
      const first = this.tombstones.keys().next().value;
      this.tombstones.delete(first);
    }
    for (const [needId, set] of this.byNeed) {
      set.delete(key);
      if (!set.size) this.byNeed.delete(needId);
    }
    this.evictions++;
    this.logger?.("activation_evicted", { sessionId: this.sessionId, key, reason, step });
    return true;
  }

  _enforce(step) {
    // Expire first: an expired entry is not a candidate, even when capacity is free.
    for (const [key, entry] of this.entries) {
      if (entry.expiresAtStep <= step) this._remove(key, "expired", step);
    }
    const limit = this.entries.size > this.capacity.soft ? this.capacity.soft : this.capacity.hard;
    while (this.entries.size > limit || this.bytes > this.capacity.maxBytes) {
      const overHard = this.entries.size > this.capacity.hard || this.bytes > this.capacity.maxBytesHard;
      const lanes = { task: 0, local: 0 };
      let counterexamples = 0;
      for (const entry of this.entries.values()) {
        lanes[entry.lane]++;
        if (entry.counterexample) counterexamples++;
      }
      // A local tool observation must not continuously evict the task's durable
      // constraints. Reserve a lane floor while still under the hard cap; the
      // hard cap always wins over a reservation.
      const taskFloor = Math.ceil(this.capacity.soft * this.lanes.taskReserve);
      let victim = null;
      let victimKeep = Infinity;
      for (const entry of this.entries.values()) {
        if (entry.pinned) continue;
        if (!overHard && entry.lane === "task" && lanes.local > 0 && lanes.task <= taskFloor) continue;
        if (!overHard && entry.counterexample && counterexamples <= this.evictionCfg.counterexampleReserve
          && this.entries.size > counterexamples) continue;
        const keep = this._keep(entry, step);
        if (keep < victimKeep) { victimKeep = keep; victim = entry; }
      }
      if (!victim) {
        // Pinned entries and reservations may exceed the soft target but not
        // the hard cap; if every entry is protected, drop the oldest one.
        if (this.entries.size <= this.capacity.hard && this.bytes <= this.capacity.maxBytesHard) break;
        victim = [...this.entries.values()].sort((a, b) => a.lastTouchedStep - b.lastTouchedStep)[0];
      }
      if (!victim) break;
      const belowMin = victimKeep < this.evictionCfg.minKeep;
      this._remove(victim.key, belowMin ? "below_min_keep" : "capacity", step);
    }
  }

  /** Return candidate facts relevant to a Need without creating a Need or a Known fact. */
  match(need, { step = 0, limit = 8 } = {}) {
    const question = normalizeSpace(need?.question ?? "");
    if (!question) return [];
    const now = this._nowStep(step);
    const entities = new Set((need?.entities ?? []).map((e) => String(e).toLowerCase()));
    const scored = [];
    for (const entry of this.entries.values()) {
      if (entry.expiresAtStep <= now) continue;
      const lexical = bigramContainment(question, entry.fact?.statement ?? "");
      const entityHit = entry.entities.some((e) => entities.has(e)) || (need?.entities ?? []).some((e) => String(entry.fact?.statement ?? "").toLowerCase().includes(String(e).toLowerCase()));
      const relevance = clamp01(Math.max(lexical, entityHit ? 0.55 : 0, entry.decisionValue * 0.5));
      if (relevance < 0.25) continue;
      const activationNorm = (entry.activation + 1) / 2;
      const score = 0.55 * activationNorm + 0.35 * relevance + (entry.complement ? 0.10 : 0);
      scored.push({ fact: entry.fact, entry, relevance, score });
    }
    scored.sort((a, b) => b.score - a.score);
    const out = scored.slice(0, Math.max(1, limit));
    if (out.length) this.matchHits++;
    return out;
  }

  /** Remove entries that refer to a fact now known to be stale/invalid. */
  invalidate(facts = [], { step = 0, reason = "invalidated" } = {}) {
    let removed = 0;
    for (const fact of facts ?? []) {
      const key = candidateFactKey(fact);
      if (key && this.entries.has(key)) { this._remove(key, reason, step); removed++; }
    }
    return removed;
  }

  /** A new task boundary invalidates every candidate, including local ones. */
  resetTask(step = 0, reason = "task_changed") {
    const removed = this.entries.size;
    this.entries.clear();
    this.byNeed.clear();
    this.bytes = 0;
    this.generation++;
    this.logger?.("activation_pool_reset", { sessionId: this.sessionId, reason, step, removed });
    return removed;
  }

  clear() {
    this.entries.clear();
    this.tombstones.clear();
    this.byNeed.clear();
    this.bytes = 0;
    this.updates = 0;
    this.evictions = 0;
    this.matchHits = 0;
    this.generation = 0;
  }

  stats() {
    const lanes = { task: 0, local: 0 };
    const sourceClasses = {};
    let counterexamples = 0;
    for (const entry of this.entries.values()) {
      lanes[entry.lane]++;
      if (entry.counterexample) counterexamples++;
      for (const c of entry.sourceClasses ?? ["unknown"]) sourceClasses[c] = (sourceClasses[c] ?? 0) + 1;
    }
    return {
      sessionId: this.sessionId, generation: this.generation, size: this.entries.size, bytes: this.bytes,
      soft: this.capacity.soft, hard: this.capacity.hard,
      maxBytes: this.capacity.maxBytes, lanes,
      counterexamples, sourceClasses,
      tombstones: this.tombstones.size, updates: this.updates,
      evictions: this.evictions, matchHits: this.matchHits,
      limits: { ...this.limits }
    };
  }
}
