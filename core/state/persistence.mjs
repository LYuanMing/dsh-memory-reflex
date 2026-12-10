import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sha1 } from "../util/hash.mjs";
import { SessionTaskModel } from "../session/task-model.mjs";
import { RollingCandidatePool } from "../session/candidate-pool.mjs";

export const SNAPSHOT_SCHEMA = 2;
export const SUPPORTED_SNAPSHOT_SCHEMAS = new Set([1, 2]);

function fileFor(dir, sessionId) {
  return join(dir, sha1(String(sessionId)).slice(0, 24) + ".json");
}

function bounded(value, maxBytes) {
  try { return Buffer.byteLength(JSON.stringify(value), "utf8") <= maxBytes; }
  catch { return false; }
}

export class SessionPersistence {
  constructor({ dir, ttlSec = 7 * 24 * 3600, maxFacts = 200, maxCandidates = 64, maxReflex2Bytes = 262144 } = {}) {
    if (!dir) throw new Error("persistence.dir is required");
    this.dir = dir;
    this.ttlSec = ttlSec;
    this.maxFacts = maxFacts;
    this.maxCandidates = Math.max(1, Number(maxCandidates) || 64);
    this.maxReflex2Bytes = Math.max(4096, Number(maxReflex2Bytes) || 262144);
  }

  save(state, ledger = null) {
    mkdirSync(this.dir, { recursive: true });
    const now = Date.now();
    const facts = [...state.facts.values()].slice(-this.maxFacts);
    const injections = [...state.injections.values()].slice(-256).map((r) => ({
      id: r.id, needId: r.needId, needIds: r.needIds ?? (r.needId ? [r.needId] : []), messageId: r.messageId ?? null, seq: r.seq ?? null,
      tokens: r.tokens ?? 0, turn: r.turn ?? null, step: r.step ?? null,
      contextEpoch: r.contextEpoch ?? null, requestEvidence: r.requestEvidence ?? "surface_inferred",
      compacted: Boolean(r.compacted),
      facts: (r.facts ?? []).map((f) => ({
        id: f.id, canonicalKey: f.canonicalKey ?? null, statementHash: f.statementHash ?? null,
        nativeId: f.nativeId ?? null, factUid: f.factUid ?? null,
        assertionId: f.assertionId ?? null,
        revision: f.revision ?? null, sourceUri: f.sourceUri ?? null, scopeUri: f.scopeUri ?? null,
        statement: f.statement ?? ""
      })),
      feedback: r.feedback ?? null
    }));
    const taskModel = state.taskModel?.snapshot?.() ?? null;
    if (taskModel) taskModel.seenMessages = [...(state.taskModel?._seenMessages ?? [])].slice(-256);
    const rollingPool = (state.rollingPool?.snapshot?.({ includeFacts: true }) ?? []).slice(-this.maxCandidates);
    const reflex2 = state.config?.reflex2?.enabled ? {
      taskGeneration: state.taskModel?.taskGeneration ?? state.taskGeneration ?? 0,
      semanticVersion: state.taskModel?.semanticVersion ?? 0,
      predictiveSemanticVersion: state.predictiveSemanticVersion ?? null,
      taskModel,
      rollingPool,
      compactionEpochs: (state.compactionEpochs ?? []).slice(-8),
      lastCompactionEpoch: state.lastCompactionEpoch ?? null
    } : null;
    if (reflex2 && !bounded(reflex2, this.maxReflex2Bytes)) {
      // Derived state is bounded and disposable. Drop the oldest/lowest-value
      // pool rows before dropping the task model.
      reflex2.rollingPool = rollingPool
        .slice()
        .sort((a, b) => (b.relevance ?? 0) - (a.relevance ?? 0))
        .slice(0, Math.min(16, rollingPool.length));
      while (reflex2.rollingPool.length > 0 && !bounded(reflex2, this.maxReflex2Bytes)) reflex2.rollingPool.pop();
    }
    const snapshot = {
      schemaVersion: SNAPSHOT_SCHEMA,
      sessionId: state.sessionId,
      savedAt: new Date(now).toISOString(),
      scopeUri: state.config?.scope?.scopeUri ?? null,
      taskId: state.taskModel?.taskId ?? null,
      epoch: state.epoch,
      taskSummary: state.taskSummary ?? "",
      taskFrame: state.taskFrame ?? null,
      decisionFrame: state.decisionFrame ?? null,
      observations: (state.observations ?? []).slice(-3),
      recentTools: (state.recentTools ?? []).slice(-3),
      lastError: state.lastError ?? null,
      entities: [...(state.entities ?? [])],
      knownTopicUris: [...(state.knownTopicUris ?? [])],
      pressureTokens: state.pressureTokens ?? null,
      pressureRatio: state.pressureRatio ?? null,
      factApiGeneration: state.factApiGeneration ?? null,
      facts,
      injections,
      injectedSeqs: [...state.injectedSeqs.entries()],
      compactedRanges: (state.compactedRanges ?? []).slice(-64),
      ledger: (ledger?.bySession?.get(state.sessionId) ?? []).slice(-256),
      reflex2
    };
    const target = fileFor(this.dir, state.sessionId);
    const tmp = target + ".tmp-" + process.pid;
    writeFileSync(tmp, JSON.stringify(snapshot));
    renameSync(tmp, target);
    return target;
  }

  load(sessionId) {
    const target = fileFor(this.dir, sessionId);
    if (!existsSync(target)) return null;
    let snap;
    try { snap = JSON.parse(readFileSync(target, "utf8")); }
    catch { return null; }
    if (!SUPPORTED_SNAPSHOT_SCHEMAS.has(snap?.schemaVersion) || snap.sessionId !== sessionId) return null;
    const savedAt = Date.parse(snap.savedAt);
    if (Number.isFinite(savedAt) && this.ttlSec > 0 && Date.now() - savedAt > this.ttlSec * 1000) return null;
    return snap;
  }

  restore(state, snapshot, ledger = null) {
    if (!snapshot) return false;
    if (snapshot.schemaVersion === 1) {
      // Schema 1 carries no reflex2 state. Legacy restore remains valid for the
      // injection ledger; new task/pool state starts empty rather than guessed.
      state.epoch = Number(snapshot.epoch ?? 0);
      this._restoreLegacy(state, snapshot, ledger);
      return true;
    }
    const expectedScope = state.config?.scope?.scopeUri ?? null;
    if (expectedScope && snapshot.scopeUri && snapshot.scopeUri !== expectedScope) return false;
    state.epoch = Number(snapshot.epoch ?? 0);
    state.taskSummary = snapshot.taskSummary ?? "";
    state.taskFrame = snapshot.taskFrame ?? null;
    state.decisionFrame = snapshot.decisionFrame ?? null;
    state.observations = Array.isArray(snapshot.observations) ? snapshot.observations.slice(-3) : [];
    state.lastObservation = state.observations.at(-1) ?? null;
    state.recentTools = Array.isArray(snapshot.recentTools) ? snapshot.recentTools.slice(-3) : [];
    state.lastError = snapshot.lastError ?? null;
    state.entities = new Set(Array.isArray(snapshot.entities) ? snapshot.entities : []);
    state.knownTopicUris = new Set(Array.isArray(snapshot.knownTopicUris) ? snapshot.knownTopicUris : []);
    state.pressureTokens = snapshot.pressureTokens ?? null;
    state.pressureRatio = snapshot.pressureRatio ?? null;
    state.factApiGeneration = snapshot.factApiGeneration ?? null;
    for (const f of snapshot.facts ?? []) if (f?.id) state.facts.set(f.id, f);
    for (const r of snapshot.injections ?? []) if (r?.id) state.injections.set(r.id, r);
    for (const [id, seq] of snapshot.injectedSeqs ?? []) state.injectedSeqs.set(id, seq);
    state.compactedRanges = Array.isArray(snapshot.compactedRanges) ? snapshot.compactedRanges.slice(-64) : [];
    ledger?.hydrate?.(snapshot.ledger ?? []);
    const reflex2 = snapshot.reflex2;
    if (reflex2 && state.config?.reflex2?.enabled) {
      if (state.taskModel && reflex2.taskModel) state.taskModel.restore(reflex2.taskModel);
      if (state.rollingPool) {
        state.rollingPool.restore(reflex2.rollingPool ?? [], { taskGeneration: reflex2.taskGeneration ?? state.taskModel?.taskGeneration ?? 0 });
      }
      state.taskGeneration = reflex2.taskGeneration ?? state.taskModel?.taskGeneration ?? 0;
      state.predictiveSemanticVersion = reflex2.predictiveSemanticVersion ?? null;
      state.compactionEpochs = Array.isArray(reflex2.compactionEpochs) ? reflex2.compactionEpochs.slice(-8) : [];
      state.lastCompactionEpoch = reflex2.lastCompactionEpoch ?? null;
      state.reflex2Restored = {
        schemaVersion: snapshot.schemaVersion,
        savedAt: snapshot.savedAt,
        taskGeneration: state.taskGeneration,
        poolCandidates: state.rollingPool?.stats?.().size ?? 0,
        appendPendingRestored: false
      };
    }
    return true;
  }

  _restoreLegacy(state, snapshot, ledger) {
    state.taskSummary = snapshot.taskSummary ?? "";
    state.taskFrame = snapshot.taskFrame ?? null;
    state.decisionFrame = snapshot.decisionFrame ?? null;
    state.observations = Array.isArray(snapshot.observations) ? snapshot.observations.slice(-3) : [];
    state.lastObservation = state.observations.at(-1) ?? null;
    state.recentTools = Array.isArray(snapshot.recentTools) ? snapshot.recentTools.slice(-3) : [];
    state.lastError = snapshot.lastError ?? null;
    state.entities = new Set(Array.isArray(snapshot.entities) ? snapshot.entities : []);
    state.knownTopicUris = new Set(Array.isArray(snapshot.knownTopicUris) ? snapshot.knownTopicUris : []);
    state.pressureTokens = snapshot.pressureTokens ?? null;
    state.pressureRatio = snapshot.pressureRatio ?? null;
    state.factApiGeneration = snapshot.factApiGeneration ?? null;
    for (const f of snapshot.facts ?? []) if (f?.id) state.facts.set(f.id, f);
    for (const r of snapshot.injections ?? []) if (r?.id) state.injections.set(r.id, r);
    for (const [id, seq] of snapshot.injectedSeqs ?? []) state.injectedSeqs.set(id, seq);
    state.compactedRanges = Array.isArray(snapshot.compactedRanges) ? snapshot.compactedRanges.slice(-64) : [];
    ledger?.hydrate?.(snapshot.ledger ?? []);
  }
}
