/**
 * Runtime explainability ledger.
 *
 * This records only data the runtime actually observed while a turn was
 * executing: the admitted Need, the recall trigger, the candidate rows that
 * reached selection, the selector's own rejection reasons, the selected group,
 * and whether an injection message was serialized into a provider request.
 *
 * It never reconstructs a missing value. A field the runtime did not record is
 * left null and the UI must render it as unavailable.
 */

const MAX_ATTEMPTS = 12;
const MAX_NEEDS = 12;
const MAX_CANDIDATES = 8;
const MAX_STATEMENT = 4000;
const MAX_EXCERPT = 500;

function timestamp() {
  return Date.now();
}

function cut(value, max = MAX_STATEMENT) {
  const text = String(value ?? "");
  if (!text) return "";
  return text.length > max ? text.slice(0, max) + "\n…[truncated]" : text;
}

function list(value, max = 40) {
  return [...new Set((Array.isArray(value) ? value : []).filter(Boolean).map(String))].slice(0, max);
}

function topicOf(fact) {
  const uri = String(fact?.sourceUri ?? fact?.uri ?? "");
  const part = uri.split("/topics/").pop() ?? "";
  return part || null;
}

function basisOf(stimulus, state, at) {
  if (!stimulus) return null;
  return {
    type: stimulus.type ?? null,
    tool: stimulus.tool ?? null,
    isError: stimulus.isError === true,
    failureClass: stimulus.failureClass ?? null,
    step: state?.step ?? null,
    turn: state?.turn ?? null,
    at,
    excerpt: cut(stimulus.text ?? stimulus.question ?? "", MAX_EXCERPT)
  };
}

function factSnapshot(fact, source = null) {
  if (!fact) return null;
  return {
    id: String(fact.id ?? fact.factId ?? ""),
    nativeId: fact.nativeId ?? null,
    statement: cut(fact.statement ?? fact.text ?? ""),
    topic: topicOf(fact),
    sourceUri: fact.sourceUri ?? fact.uri ?? null,
    evidenceLevel: fact.evidenceLevel ?? fact.evidenceStatus ?? null,
    evidenceStatus: fact.evidenceStatus ?? fact.evidenceLevel ?? null,
    lifecycleStatus: fact.lifecycleStatus ?? fact.ksc?.lifecycleStatus ?? null,
    assertionType: fact.assertionType ?? null,
    conditions: list(fact.conditions, 8),
    exceptions: list(fact.exceptions, 8),
    revision: fact.revision ?? null,
    relevance: Number.isFinite(fact.relevance) ? fact.relevance
      : Number.isFinite(fact.rel) ? fact.rel
        : Number.isFinite(fact._relevance) ? fact._relevance : null,
    origin: fact.origin ?? source ?? null,
    raw: {
      id: fact.id ?? null,
      nativeId: fact.nativeId ?? null,
      statement: cut(fact.statement ?? "", 1200),
      sourceUri: fact.sourceUri ?? null,
      evidenceLevel: fact.evidenceLevel ?? null,
      lifecycleStatus: fact.lifecycleStatus ?? null,
      conditions: list(fact.conditions, 8),
      exceptions: list(fact.exceptions, 8),
      revision: fact.revision ?? null,
      assertionType: fact.assertionType ?? null
    }
  };
}

function needSnapshot(need, stimulus, state, at) {
  return {
    id: String(need.id),
    kind: need.kind ?? null,
    layer: need.layer ?? null,
    persistent: need.persistent === true,
    blocking: need.blocking === true,
    gapType: need.gap?.type ?? null,
    gapDescription: need.gap?.description || null,
    question: cut(need.question ?? ""),
    entities: list(need.entities, 20),
    status: need.status ?? null,
    ruleId: need.ruleId ?? null,
    confidence: Number.isFinite(need.confidence) ? need.confidence : null,
    decisionId: need.decision?.id ?? need.structure?.decisionId ?? null,
    focus: need.structure?.focus ?? null,
    requiredAttribute: need.structure?.requiredAttribute ?? null,
    task: cut(state?.taskFrame?.question ?? state?.taskSummary ?? "", 1000) || null,
    createdAtStep: Number.isFinite(need.createdAtStep) ? need.createdAtStep : null,
    admittedAt: at,
    basis: basisOf(stimulus, state, at),
    chain: {
      needGenerated: true,
      recallTriggered: false,
      candidatesFound: false,
      passedFilter: false,
      selected: false,
      serialized: false,
      inRequest: false
    },
    candidateCount: 0,
    candidates: [],
    selectionRecorded: false,
    serializationRecorded: false,
    requestRecorded: false,
    shadowSimulated: false,
    selectedFactIds: [],
    filterReason: null,
    outcome: "pending",
    shadow: false,
    messageId: null,
    requestSeq: null,
    updatedAt: at,
    rawNeed: {
      id: need.id ?? null,
      kind: need.kind ?? null,
      layer: need.layer ?? null,
      question: cut(need.question ?? "", 1000),
      entities: list(need.entities, 20),
      gap: need.gap ?? null,
      blocking: need.blocking === true,
      persistent: need.persistent === true,
      ruleId: need.ruleId ?? null,
      status: need.status ?? null,
      createdAtStep: need.createdAtStep ?? null,
      structure: need.structure ?? null
    }
  };
}

function rejectionMap(selection) {
  const map = new Map();
  const consume = (entry) => {
    if (!entry || typeof entry !== "object") return;
    const ids = [];
    if (typeof entry.fact === "string") ids.push(entry.fact);
    if (entry.fact && typeof entry.fact === "object" && entry.fact.id) ids.push(entry.fact.id);
    if (Array.isArray(entry.facts)) {
      for (const f of entry.facts) {
        if (typeof f === "string") ids.push(f);
        else if (f && f.id) ids.push(f.id);
      }
    }
    for (const key of ["seedIds", "factIds"]) {
      if (Array.isArray(entry[key])) for (const id of entry[key]) ids.push(id);
    }
    if (!ids.length) return;
    const detail = {
      reason: entry.reason ?? null,
      missing: entry.missing ?? null,
      relevance: Number.isFinite(entry.relevance) ? entry.relevance : null,
      details: entry.details ?? null,
      method: entry.method ?? null
    };
    for (const id of ids) if (!map.has(String(id))) map.set(String(id), detail);
  };
  for (const entry of selection?.rejected ?? []) consume(entry);
  for (const entry of selection?.abstained ?? []) for (const row of entry.rejected ?? []) consume(row);
  for (const entry of selection?.validityRejected ?? []) consume(entry);
  return map;
}

export class RuntimeExplainability {
  constructor({ maxAttempts = MAX_ATTEMPTS, maxNeeds = MAX_NEEDS, maxCandidates = MAX_CANDIDATES } = {}) {
    this.maxAttempts = Math.max(1, maxAttempts);
    this.maxNeeds = Math.max(1, maxNeeds);
    this.maxCandidates = Math.max(1, maxCandidates);
    this.sessions = new Map();
    this.seq = 0;
  }

  ensure(sessionId = "unknown") {
    const id = String(sessionId || "unknown");
    let entry = this.sessions.get(id);
    if (!entry) {
      entry = { sessionId: id, updatedAt: timestamp(), latest: null, attempts: [], basisByNeed: new Map() };
      this.sessions.set(id, entry);
    }
    return entry;
  }

  beginAttempt({ sessionId, attemptId = null, turn = null, step = null, mode = null, enabled = null, requestSeq = null } = {}) {
    const entry = this.ensure(sessionId);
    const at = timestamp();
    const attempt = {
      id: attemptId ?? "explain-" + (++this.seq),
      sessionId: entry.sessionId,
      turn, step, mode,
      enabled: enabled === true,
      startedAt: at,
      updatedAt: at,
      requestSeq,
      needs: [],
      outcome: enabled === true ? "running" : "runtime_off"
    };
    entry.latest = attempt;
    entry.attempts.unshift(attempt);
    if (entry.attempts.length > this.maxAttempts) entry.attempts.length = this.maxAttempts;
    entry.updatedAt = at;
    return attempt;
  }

  current(sessionId) {
    return this.ensure(sessionId).latest;
  }

  _attempt(sessionId) {
    return this.current(sessionId) ?? this.beginAttempt({ sessionId });
  }

  _need(attempt, needId) {
    const id = String(needId ?? "");
    if (!id) return null;
    return attempt.needs.find((n) => n.id === id) ?? null;
  }

  recordNeed(sessionId, need, stimulus = null, state = null) {
    if (!need?.id) return null;
    const attempt = this._attempt(sessionId);
    let row = this._need(attempt, need.id);
    if (!row) {
      row = needSnapshot(need, stimulus ?? null, state, timestamp());
      // A Need can live across several steps. Carry its retrieval evidence into
      // the new attempt, but reset per-step selection/serialization state.
      const prior = this.ensure(sessionId).attempts
        .filter((candidate) => candidate !== attempt)
        .map((candidate) => this._need(candidate, need.id))
        .find(Boolean);
      if (prior) {
        row.basis = row.basis ?? prior.basis;
        row.recall = prior.recall ?? null;
        row.chain.recallTriggered = prior.chain.recallTriggered === true;
        row.chain.candidatesFound = prior.chain.candidatesFound === true;
        row.candidates = (prior.candidates ?? []).map((candidate) => ({
          ...candidate,
          passed: null,
          selected: false,
          filterReason: null,
          rejection: null
        }));
        row.candidateCount = row.candidates.length;
      }
      attempt.needs.push(row);
      if (attempt.needs.length > this.maxNeeds) attempt.needs.shift();
    } else if (stimulus) {
      row.basis = row.basis ?? basisOf(stimulus, state, timestamp());
      row.updatedAt = timestamp();
    }
    return row;
  }

  recordRecall(sessionId, { needId = null, need = null, reason = null, source = null, sync = null, route = null, durationMs = null, error = null } = {}) {
    if (!needId) return null;
    const attempt = this._attempt(sessionId);
    let row = this._need(attempt, needId);
    if (!row && need) row = this.recordNeed(sessionId, need, null, null);
    if (!row) return null;
    row.chain.recallTriggered = true;
    row.recall = { reason, source, sync: sync === true, route, durationMs, error, at: timestamp() };
    if (error) row.outcome = "recall_error";
    row.updatedAt = timestamp();
    return row;
  }

  recordCandidates(sessionId, { needId = null, facts = [], source = null } = {}) {
    if (!needId) return null;
    const attempt = this._attempt(sessionId);
    const row = this._need(attempt, needId);
    if (!row) return null;
    const byId = new Map(row.candidates.map((c) => [c.id, c]));
    for (const fact of facts ?? []) {
      const snap = factSnapshot(fact, source);
      if (!snap?.id) continue;
      const previous = byId.get(snap.id);
      byId.set(snap.id, previous ? { ...snap, ...previous, statement: previous.statement || snap.statement, relevance: previous.relevance ?? snap.relevance } : { ...snap, passed: null, selected: false, filterReason: null });
    }
    row.candidates = [...byId.values()].slice(0, this.maxCandidates);
    row.candidateCount = row.candidates.length;
    row.chain.candidatesFound = true;
    row.updatedAt = timestamp();
    return row;
  }

  recordSelection(sessionId, { selection = null, needs = [] } = {}) {
    const attempt = this._attempt(sessionId);
    const reasons = rejectionMap(selection);
    const selectedByNeed = new Map();
    for (const group of selection?.groups ?? []) {
      const needId = group?.need?.id;
      if (!needId) continue;
      const ids = (group.facts ?? []).map((f) => String(f.id)).filter(Boolean);
      selectedByNeed.set(String(needId), ids);
    }
    const abstainedByNeed = new Map((selection?.abstained ?? []).map((a) => [String(a.need), a.reason ?? null]));
    for (const need of needs ?? []) {
      const row = this._need(attempt, need.id);
      if (!row) continue;
      const selectedIds = selectedByNeed.get(String(need.id)) ?? [];
      const selectedSet = new Set(selectedIds);
      for (const candidate of row.candidates) {
        const selected = selectedSet.has(candidate.id);
        const rejection = reasons.get(candidate.id) ?? null;
        candidate.selected = selected;
        candidate.passed = selected;
        candidate.filterReason = selected ? null : (rejection?.reason ?? abstainedByNeed.get(String(need.id)) ?? "not_selected");
        candidate.rejection = rejection;
        if (!selected && rejection?.relevance != null) candidate.relevance = rejection.relevance;
      }
      row.selectedFactIds = selectedIds;
      row.selectionRecorded = true;
      row.chain.passedFilter = selectedIds.length > 0;
      row.chain.selected = selectedIds.length > 0;
      row.filterReason = selectedIds.length ? null : (abstainedByNeed.get(String(need.id)) ?? selection?.decision ?? "not_selected");
      row.outcome = selectedIds.length ? "selected" : (row.filterReason || "abstained");
      row.updatedAt = timestamp();
    }
    attempt.outcome = (selection?.groups?.length ?? 0) > 0 ? "selected" : (selection?.decision ?? "abstained");
    entryTouch(this, attempt, sessionId);
    return attempt;
  }

  recordSerialized(sessionId, { needIds = [], messageId = null, factIds = [] } = {}) {
    const attempt = this._attempt(sessionId);
    const ids = new Set((needIds ?? []).map(String));
    const facts = new Set((factIds ?? []).map(String));
    for (const row of attempt.needs) {
      if (!ids.has(row.id)) continue;
      row.chain.serialized = true;
      row.serializationRecorded = true;
      row.messageId = messageId ?? null;
      row.outcome = "serialized";
      for (const candidate of row.candidates) {
        if (facts.has(candidate.id)) candidate.selected = true;
      }
      row.updatedAt = timestamp();
    }
    attempt.outcome = "serialized";
    entryTouch(this, attempt, sessionId);
    return attempt;
  }

  recordRequest(sessionId, { seq = null, at = null } = {}) {
    const attempt = this._attempt(sessionId);
    attempt.requestSeq = seq ?? attempt.requestSeq ?? null;
    for (const row of attempt.needs) {
      if (!row.chain.serialized) continue;
      row.chain.inRequest = true;
      row.requestRecorded = true;
      row.requestSeq = attempt.requestSeq;
      row.outcome = "in_request";
      row.updatedAt = at ?? timestamp();
    }
    if (attempt.needs.some((n) => n.chain.inRequest)) attempt.outcome = "in_request";
    entryTouch(this, attempt, sessionId);
    return attempt;
  }

  recordShadow(sessionId, { needIds = [], factIds = [] } = {}) {
    const attempt = this._attempt(sessionId);
    const ids = new Set((needIds ?? []).map(String));
    for (const row of attempt.needs) {
      if (!ids.has(row.id)) continue;
      row.shadow = true;
      row.shadowSimulated = true;
      row.outcome = "shadow_simulated";
      row.chain.serialized = false;
      row.chain.inRequest = false;
    }
    attempt.outcome = "shadow_simulated";
    entryTouch(this, attempt, sessionId);
    return attempt;
  }

  recordAbstain(sessionId, reason, { needIds = null } = {}) {
    const attempt = this._attempt(sessionId);
    const ids = needIds ? new Set(needIds.map(String)) : null;
    for (const row of attempt.needs) {
      if (ids && !ids.has(row.id)) continue;
      if (row.chain.inRequest || row.shadow) continue;
      row.outcome = reason || "abstained";
      row.filterReason = row.filterReason ?? reason ?? null;
      row.updatedAt = timestamp();
    }
    if (!ids) attempt.outcome = reason || "abstained";
    entryTouch(this, attempt, sessionId);
    return attempt;
  }

  snapshot(sessionId) {
    const entry = this.ensure(sessionId);
    const copyAttempt = (attempt) => attempt ? {
      id: attempt.id, sessionId: attempt.sessionId, turn: attempt.turn, step: attempt.step,
      mode: attempt.mode, enabled: attempt.enabled, startedAt: attempt.startedAt,
      updatedAt: attempt.updatedAt, requestSeq: attempt.requestSeq, outcome: attempt.outcome,
      needs: attempt.needs.map((row) => ({
        ...row,
        entities: [...row.entities],
        selectedFactIds: [...row.selectedFactIds],
        chain: { ...row.chain },
        candidates: row.candidates.map((candidate) => ({ ...candidate, conditions: [...candidate.conditions], exceptions: [...candidate.exceptions], raw: { ...candidate.raw } })),
        rawNeed: { ...row.rawNeed }
      }))
    } : null;
    return {
      sessionId: entry.sessionId,
      updatedAt: entry.updatedAt,
      latest: copyAttempt(entry.latest),
      attempts: entry.attempts.slice(0, 6).map(copyAttempt)
    };
  }
}

function entryTouch(self, attempt, sessionId) {
  const entry = self.ensure(sessionId);
  entry.updatedAt = timestamp();
  attempt.updatedAt = timestamp();
}
