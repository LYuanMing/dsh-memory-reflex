import { randomUUID } from "node:crypto";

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
