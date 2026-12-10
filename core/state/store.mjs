import { randomUUID } from "node:crypto";
import { SessionKnowledge } from "./session-knowledge.mjs";
import { ActivationPool } from "../activation/pool.mjs";

export class AgentState {
  constructor(agentId, config) {
    this.agentId = agentId;
    this.sessionId = agentId;
    this.config = config;
    this.epoch = 0;
    this.turn = 0;
    this.step = 0;
    this.needs = new Map();
    this.tasks = new Map();
    this.candidates = new Map();
    this.injections = new Map();
    this.facts = new Map();
    this.seenMessages = new Set();
    this.injectedSeqs = new Map();
    this.shadowInjections = new Map();
    // Bounded compaction history so a restored SessionKnowledge can tombstone
    // records older than the 256-entry injection snapshot.
    this.compactedRanges = [];
    this.compactionEpochs = [];
    this.lastCompactionEpoch = null;
    this.compactionTracker = null;
    this.taskModel = null;
    this.snapshotRestored = false;
    this.snapshotRestoredAt = null;
    // P0: real and counterfactual knowledge are separate objects. A shadow
    // decision must never suppress a real need in active mode.
    this.sessionKnowledge = new SessionKnowledge({ sessionId: agentId, maxRecords: config?.sessionDedup?.ledgerWindow ?? 256, pressureUnknownRatio: config?.sessionDedup?.pressureUnknownRatio ?? 0.85 });
    this.shadowKnowledge = new SessionKnowledge({ sessionId: "shadow:" + agentId, maxRecords: config?.sessionDedup?.ledgerWindow ?? 256, pressureUnknownRatio: config?.sessionDedup?.pressureUnknownRatio ?? 0.85 });
    // P1: an independent bounded candidate cache. It is never a Known index;
    // shadow mode has its own shadowView candidates, and this pool is only
    // consulted where the feature switch is on.
    this.activationPool = config?.activationPool?.enabled
      ? new ActivationPool({ sessionId: agentId, config: config.activationPool, logger: null })
      : null;
    // A shadow decision must not mutate the pool an active decision can use.
    // Both are bounded independently; only poolFor(mode) is consulted.
    this.shadowActivationPool = config?.activationPool?.enabled
      ? new ActivationPool({ sessionId: "shadow:" + agentId, config: config.activationPool, logger: null })
      : null;
    this.activationSeen = new Map();
    this.discovery = {
      turn: -1, turnCount: 0, lastStep: null, lastTaskKey: null, lastObjectKey: null,
      lastFingerprint: null, inflight: 0, prepared: 0, stale: 0, skipped: 0, backendCalls: 0
    };
    this.poolMetrics = {
      candidateHits: 0, eligibleHits: 0, sufficientHits: 0,
      backfills: 0, backfillAsync: 0, backfillSuccess: 0, backfillSkipped: 0,
      postGateBackfills: 0, postGateBackfillSuccess: 0, postGateBackfillSkipped: 0
    };
    this.poolHitNeedIds = new Set();
    // A sufficient pool hit can still be dropped by a later qualification or
    // validity gate. Track it so one bounded post-gate supplement is possible.
    this.poolSufficientNeedIds = new Set();
    this.poolSupplementedNeedIds = new Set();
    this.postGateBackfillThisTurn = 0;
    this.poolTaskKey = null;
    this.potentialNeeds = new Map();
    this.potentialFacts = new Set();
    this.potentialThisTurn = 0;
    this.behaviorIntent = { action: "none", confidence: 0, basis: null, step: 0 };
    this.execHistory = [];
    this.recallMeta = new Map();
    this.evidenceVersion = 0;
    this.assertionRevisions = new Map();
    this.sourceRevisions = new Map();
    // knowledge key -> resolved replacement fact. Used by the validity gate to
    // compare an old assertion with its committed successor instead of treating
    // every evolution signal as an invalidation.
    this.successorsByKey = new Map();
    this.relationRevision = null;
    this.taskFrame = null;
    this.decisionFrame = null;
    this.observations = [];
    // P1/P3: execution observations and candidate opportunities are separate
    // from the generic tool-observation list above. None of them is a Need.
    this.executionObservations = [];
    this.opportunities = [];
    this.activeRecall = new Map();
    this.activeRecallCalls = new Map();
    this.lastObservation = null;
    this.provisionalMeta = new Map();
    this.provisionalThisTurn = 0;
    this.taskSummary = "";
    this.taskSummaryTurn = 0;
    this.recentTools = [];
    this.lastError = null;
    this.entities = new Set();
    this.knownTopicUris = new Set();
    this.pressureTokens = null;
    this.pressureRatio = null;
    this.usage = {
      inputTokens: 0, outputTokens: 0, totalTokens: 0,
      cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0,
      requests: 0, seen: new Set()
    };
    this.turnNewNeeds = 0;
    this.tier2CallsThisTurn = 0;
    this.tier2CallsThisSession = 0;
    this.extractionsThisTurn = 0;
    this.shadow = [];
    this.disabled = false;
    this.disabledReason = null;
    this.createdAt = Date.now();
  }
  nextId(prefix) {
    return prefix + "-" + randomUUID();
  }
  bumpEvidence() {
    this.evidenceVersion++;
    return this.evidenceVersion;
  }
  bumpEpoch() {
    this.epoch++;
    this.candidates.clear();
    return this.epoch;
  }
}

export class StateStore {
  constructor(config) {
    this.config = config;
    this.agents = new Map();
    this.disposed = [];
  }
  get(agentId) {
    return this.agents.get(agentId) ?? null;
  }
  ensure(agentId) {
    let st = this.agents.get(agentId);
    if (!st) {
      st = new AgentState(agentId, this.config);
      this.agents.set(agentId, st);
    }
    return st;
  }
  dispose(agentId) {
    const st = this.agents.get(agentId);
    if (!st) return null;
    this.agents.delete(agentId);
    this.disposed.push({ agentId, at: Date.now(), epoch: st.epoch });
    return st;
  }
  all() {
    return [...this.agents.values()];
  }
}