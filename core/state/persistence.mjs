import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sha1 } from "../util/hash.mjs";

export const SNAPSHOT_SCHEMA = 1;

function fileFor(dir, sessionId) {
  return join(dir, sha1(String(sessionId)).slice(0, 24) + ".json");
}

export class SessionPersistence {
  constructor({ dir, ttlSec = 7 * 24 * 3600, maxFacts = 200 } = {}) {
    if (!dir) throw new Error("persistence.dir is required");
    this.dir = dir;
    this.ttlSec = ttlSec;
    this.maxFacts = maxFacts;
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
    const snapshot = {
      schemaVersion: SNAPSHOT_SCHEMA,
      sessionId: state.sessionId,
      savedAt: new Date(now).toISOString(),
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
      ledger: (ledger?.bySession?.get(state.sessionId) ?? []).slice(-256)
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
    if (snap?.schemaVersion !== SNAPSHOT_SCHEMA || snap.sessionId !== sessionId) return null;
    const savedAt = Date.parse(snap.savedAt);
    if (Number.isFinite(savedAt) && this.ttlSec > 0 && Date.now() - savedAt > this.ttlSec * 1000) return null;
    return snap;
  }

  restore(state, snapshot, ledger = null) {
    if (!snapshot) return false;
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
    return true;
  }
}
