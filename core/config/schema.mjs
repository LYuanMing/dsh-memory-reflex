import { ConfigError } from "../errors.mjs";
import { HARD_LIMITS, POLICY_RANGES, assertWithinPolicy } from "./limits.mjs";

export const DEFAULT_CONFIG = Object.freeze({
  mode: "shadow", // off | shadow | active
  // J2-KUV ablation switch. The production defaults preserve D1 behavior.
  // D0 keeps Need/recall/selection but suppresses the injection message;
  // D2 injects one supplied oracle fact before automatic retrieval; D3 is off.
  experiment: {
    arm: "D1",
    injectKnowledge: true,
    oracleFact: null
  },
  // Live, per-session switch for runtime (tool-result driven) Reflex injection.
  // "enabled" exposes the switch; "defaultEnabled" is the initial state of a
  // newly created Agent. It never overrides mode=off or makes shadow inject.
  runtimeInjection: {
    enabled: true,
    // Opt-in: the toggle defaults OFF. A user turns it on for the current run;
    // shadow mode still never injects and reports simulated selection only.
    defaultEnabled: false,
    statusPath: "/reflex/runtime/status",
    togglePath: "/reflex/runtime/toggle"
  },
  // Reflex 2.0 (Session-aware Continuous Memory) is opt-in and isolated.
  // The existing Need -> Recall -> Select -> Inject path remains the default.
  reflex2: {
    enabled: false,
    sessionTaskModel: true,
    predictiveNeeds: true,
    candidatePool: true,
    retentionRecovery: true,
    maxPredictiveNeeds: 6,
    // A recall batch enters the pool ranked and bounded; the soft limit is not
    // re-run once per candidate.
    poolIngestPerBatch: 8,
    poolProtectPerBatch: 8,
    // A pool candidate may enter the formal Need/selection path. The Need is
    // proposalOnly; delivery requires the isolated delivery flag below.
    candidateOpportunity: {
      enabled: true,
      maxPerTurn: 1,
      delivery: false
    },
    poolSoftLimit: 32,
    poolHardLimit: 64,
    poolTtlSteps: 24,
    poolMaxBytes: 131072,
    // P6 is read-only and opt-in. The adapter reads bounded session metadata
    // and memory_diff topic references, then resolves facts through an explicit
    // frozen topic root or read-only fact provider. It never scans all sessions
    // on every step and never treats archive text as a fact.
    historical: {
      enabled: false,
      root: "",
      user: "",
      topicRoot: "",
      maxSessions: 64,
      topSessions: 4,
      maxArchivesPerSession: 3,
      maxBytes: 65536,
      maxCandidates: 16,
      minScore: 0.12,
      cacheTtlMs: 30000
    }
  },
  scope: {
    scopeUri: "",
    space: "admin",
    project: "",
    allowCrossProject: false,
    // "single" keeps one project. "multi-project" allows the session project
    // plus explicitly configured projects, only when the task text names them
    // near a task-basis word (or the host sets need.scopeProject).
    mode: "single",
    projects: [],
    maxCrossProjectScopes: 2,
    crossProjectBasisRequired: true
  },
  openviking: {
    baseUrl: "http://127.0.0.1:1934",
    apiKeyEnv: "OPENVIKING_API_KEY",
    apiKey: "",
    // Optional JSON file with {"api_key": "..."} (e.g. the official CLI's
    // ~/.openviking/ovcli.conf). Used only when neither apiKey nor the env var
    // provide one, so a profile can run without putting a secret in YAML.
    credentialsFile: "",
    authScheme: "bearer", // bearer | x-api-key | both
    timeoutMs: 4000,
    searchPath: "/api/v1/search/search",
    findPath: "/api/v1/search/find",
    readPath: "/api/v1/content/read",
    listPath: "/api/v1/content/list"
  },
  retrieval: {
    route: "auto", // auto | list | find | global | abstain
    allowGlobalOverfetch: false,
    maxTopics: 5,
    maxTransportTokens: 8000,
    maxFactsPerTopic: 60,
    // Diagnostic ablation: false preserves arrival-order truncation (the
    // pre-D-055 behavior). Production keeps this true.
    factRanking: true,
    // Fact-level index is opt-in. OpenViking remains the authority; the local
    // registry/index is a derived cache that can be rebuilt from source URIs.
    factIndex: {
      enabled: false,
      mode: "hybrid", // dense | bm25 | hybrid
      statePath: "state/fact-index.json",
      maxFacts: 4000,
      // The local derived index is part of the base recall path, so it gets a
      // larger slice than the external Fact API before being considered late.
      budgetMs: 1500,
      pruneExpired: true,
      verifyReadback: false,
      embedding: {
        provider: "ollama", // ollama | openai
        baseUrl: "http://127.0.0.1:11434",
        model: "bge-m3",
        dimension: 1024,
        timeoutMs: 4000,
        batchSize: 16
      }
    },
    // Optional read-only Fact API. It can find atomic facts that did not enter
    // the topic Top-K, but its records are re-checked for scope/freshness. The
    // default is off; a failed call degrades to native topic recall.
    factApi: {
      enabled: false,
      apiVersion: "v2",
      requireCurrentSnapshot: true,
      baseUrl: "http://127.0.0.1:1940",
      apiKeyEnv: "FACT_API_KEY",
      apiKey: "",
      // The v2 assertion search serializes whole assertions: 40 results took
      // 5-9 s on the 11k-assertion snapshot, 10 results 2-6 s. The default is
      // sized for the validity/successor role, not bulk candidate recall.
      timeoutMs: 8000,
      maxFacts: 10,
      allowStale: false,
      requireFresh: true,
      allowRemote: false,
      // Pin the Fact API to one registry generation (registry.generated_at).
      // Empty accepts the served generation but still requires validated/read-only.
      // A mismatch degrades to native recall, never mixes generations.
      expectedGeneration: "",
      requireValidated: true,
      requireReadOnly: true,
      healthTtlMs: 60000,
      // Optional enrichment must not delay the base Topic/FactIndex result: the
      // scheduler waits at most this long for extra sources, then publishes the
      // base candidates and drops late enrichment (logged as recall_extra_late).
      extraBudgetMs: 500,
      // When Topic recall returns only an old fact and Fact API search returns
      // nothing, resolve that Topic fact against KSC and follow its successor.
      // This is bounded (2 facts per need) and degrades to the old candidate,
      // which the validity gate will then reject.
      resolveTopicSuccessors: true
    }
  },
  sessionDedup: {
    // P0: opt-in. The existing known-set path remains the B0 compatibility
    // default. When enabled, Context Awareness is a hard dependency.
    enabled: false,
    ledgerWindow: 256,
    requestEvidence: "surface_inferred",
    // At or above this context-window pressure, an unobserved truncation is
    // possible; Report visibility_unknown instead of suppressing a fact.
    pressureUnknownRatio: 0.85
  },
  context: {
    awareness: {
      enabled: false,
      maxUnits: 64,
      maxCandidates: 8,
      useEmbeddings: false,
      minSimilarity: 0.55,
      conflictPolicy: "annotate"
    }
  },
  activationPool: {
    // P1: opt-in bounded candidate cache. The pool is not knowledge; entering it
    // never writes SessionKnown and never creates a Need.
    enabled: false,
    shadowOnly: true,
    capacity: { soft: 24, hard: 48, maxBytes: 65536, maxBytesHard: 131072 },
    lanes: { taskReserve: 0.25, localTtlSteps: 6, taskTtlSteps: 24 },
    // Candidate Discovery is independent of an admitted Need. It runs only when
    // the pool is enabled and the context actually changed; everySteps is a
    // minimum scheduling interval, not an unconditional backend timer.
    discovery: {
      enabled: true,
      maxPerTurn: 2,
      minTaskChars: 8,
      minRelevance: 0.20,
      contextReorientation: true
    },
    // One bounded supplement when a pool candidate passed gap sufficiency but
    // was later dropped by qualification/validity. Never loops.
    postGateSupplement: { enabled: true, maxPerTurn: 1 },
    refresh: { everySteps: 2, maxNewPerRefresh: 8, maxBackendCallsPerRefresh: 2, timeoutMs: 1200 },
    activation: {
      lambda: 0.8,
      weights: { task: 0.30, local: 0.25, entity: 0.20, decision: 0.15, dependency: 0.10 },
      knownPenalty: 0.40,
      redundancyPenalty: 0.25
    },
    eviction: { minKeep: 0.15, counterexampleReserve: 2 },
    limits: { perNeed: 64, inFlight: 4, unmerged: 128, tombstones: 64, sessionIndex: 512 }
  },
  // P2: knowledge-driven potential needs are proposals, not facts and not
  // injection authority. The only supported authority is proposal_only until
  // P3 reliability/applicability/cognitive-cueing contracts are accepted.
  potentialNeed: {
    enabled: false,
    maxPerTurn: 2,
    minRelevance: 0.25,
    minActivation: 0,
    requireDecisionBinding: true,
    // proposal_only is the production contract. active_isolated exists only
    // for a fully scripted, isolated evaluation and grants no production
    // authority even when mode=active.
    injectionAuthority: "proposal_only",
    minReliability: "medium",
    minDelta: 0.05,
    allowCueing: true,
    allowHighUncertainty: false
  },
  // P6: the agent-facing read-only recall tool. It shares the recall service,
  // pool, context coverage and budget with the automatic path; it is not a
  // second memory agent and never writes.
  activeRecall: {
    enabled: true,
    maxCallsPerTurn: 3,
    maxFacts: 6,
    timeoutMs: 4000
  },
  initialRecall: {
    // P1: a real new user turn may spend one shared bounded synchronous recall
    // before the first model request. It is separate from R1.blocking and is
    // disabled by default until the P1 ablation is accepted.
    enabled: false,
    useBoundedSync: true,
    answerQuestions: true,
    asyncPoolWarm: true,
    syncBudgetMs: 800,
    syncBackendCalls: 1,
    maxSyncNeeds: 1
  },
  budgets: {
    maxTokensPerInjection: 600,
    maxTokensPerTurn: 1200,
    sessionRatio: 0.05,
    syncBudgetMs: 800,
    syncBackendCalls: 1,
    taskConcurrencyPerSession: 2,
    taskConcurrencyGlobal: 4,
    httpConcurrency: 2,
    httpCallsPerNeed: 3,
    tier2PerStep: 1,
    tier2PerTurn: 4,
    tier2PerSession: 40,
    tier2TimeoutMs: 1500,
    extractionPerTurn: 3,
    extractionPerTopicPerEpoch: 1,
    extractionTimeoutMs: 4000,
    graphDepth: 2,
    graphNodes: 24,
    graphEdges: 60,
    needOpenCap: 4,
    needThrottlePerTurn: 4,
    counterexampleGroups: 1,
    counterexampleTokens: 200
  },
  extraction: {
    enabled: false,
    marker: "事实：",
    maxFactsPerResult: 4,
    evidenceStatus: "unverified"
  },
  tier2: {
    enabled: false,
    endpoint: "",
    model: "",
    apiKeyEnv: "OPENVIKING_TIER2_API_KEY"
  },
  decision: {
    enabled: true,
    maxObservations: 3,
    maxKnownFacts: 8
  },
  provisional: {
    enabled: false,
    maxProbesPerTurn: 2,
    minScore: 0.35,
    useCachedOnly: true
  },
  need: {
    debounceSteps: 3,
    maxOpen: 4,
    // A local Need that outlives this many steps is stale. Shadow/off sessions
    // must not accumulate execution Needs forever.
    maxOpenAgeSteps: 40,
    // Repeated identical tool failures must not create a new recovery need
    // (and a new injection) every step. 0 disables the check.
    failureDedupeSteps: 10,
    failureSimilarity: 0.75,
    // A tool completion is not new evidence. Bound supplemental re-queries per
    // open need and require either a new observation or a backoff interval.
    supplementMaxAttempts: 3,
    supplementBackoffSteps: 2,
    // R13 (a successful tool output that reveals a new identifier) fired on
    // ordinary file/JSON dumps in real sessions and displaced a real recovery
    // need through the open-need cap. Keep it available, but off by default.
    // Accepted values: false/"off", true/"all" (legacy), "strict".
    // "strict" is the audited alternative: only an investigative, non-delegated
    // success that reveals a new identifier can create a knowledge need.
    successfulToolObservation: "off",
    // Experimental: a successful observation with a concrete binding can be
    // required for the next decision, so recall synchronously instead of
    // letting the async candidate arrive after the model request.
    successObservationBlocking: false
  },
  select: {
    minGapConfidence: 0.55,
    minRelevance: 0.25,
    // "inferred": current compatibility path, trusts parser-inferred answersGap.
    // "strict": requires an answer-shape rule over the question's own gap.
    coverageMode: "inferred",
    // Hard entity/scope/attribute grounding before any relevance or Tier-2 path.
    // Disable only for diagnostics; production must keep this on.
    grounding: true,
    // KSC 1.0 knowledge validity gate. It runs before necessity, context
    // awareness and memory gain: a fact known to be superseded/expired/
    // ineligible must not win on relevance, gain or token price. Unknown
    // lifecycle is not promoted to current; by default it stays an explicitly
    // marked conditional reference, and a strict profile can abstain.
    knowledgeValidity: {
      enabled: true,
      historicalQueryAllowance: true,
      unknownPolicy: "conditional", // conditional | abstain
      allowConditional: true,
      maxRiskLevel: "high"
    },
    // P3 trust: reliability and applicability are judged after hard validity
    // gates and before Memory Gain. Default off keeps the frozen B0 path.
    trust: {
      enabled: false,
      minReliability: "medium",
      allowCueing: true,
      visibleTextChars: 16000
    },
    knowledgeDelta: {
      enabled: false,
      minIncrement: 0.05
    },
    // Legacy cap used only when group generation is disabled. The selector now
    // enumerates bounded seed groups; seedCap=1 is kept for old configs and
    // diagnostics, not as the production selection path.
    seedCap: 1,
    groupGeneration: {
      enabled: true,
      maxSeeds: 4,
      maxSeedFacts: 2,
      maxGroups: 8
    },
    // Marginal knowledge gain is compared with V only when this is non-zero.
    knowledgeWeight: 0,
    // Deterministic attribute-binding tie-breaker (atomicity + explicit value
    // binding + same-clause qualifier). It never bypasses grounding/K=0.
    bindingWeight: 0.18,
    lambdaToken: 0.0002,
    remainingRequests: 10,
    valueEpsilon: 0,
    evidenceWeight: 0.25,
    blockingWeight: 0.35,
    uniquenessWeight: 0.2,
    gapWeight: 0.2,
    unknownConditionPenalty: 0.1,
    redundancyThreshold: 0.9
  },
  injection: {
    sourceKind: "plugin:dsh-memory-reflex",
    plugin: "dsh-memory-reflex",
    // DSH renders a user/message whose source has a known `form` as a
    // context-injection card. "notice" shows a one-line summary and the full
    // block on expand. "snapshot" is available but its UI text says it
    // replaces the previous snapshot, which would be false for incremental
    // memory facts; "recall" matches the official OpenViking card.
    form: "notice",
    pendingTtlSteps: 2,
    maxFactsPerBlock: 8,
    includeDisclaimer: true
  },
  multiAgent: {
    // A DSH subagent child has its own Session (header.origin/delegationDepth).
    // Default deny prevents a child from inheriting this plugin's injection
    // authority; "inherit" is an explicit opt-in for controlled experiments.
    childMode: "disabled" // disabled | inherit
  },
  policy: {
    enabled: false,
    path: ""
  },
  persistence: {
    enabled: false,
    dir: "state/sessions",
    ttlSec: 604800,
    maxCandidates: 64,
    maxReflex2Bytes: 262144
  },
  feedback: {
    enabled: true,
    maxAgeSteps: 2,
    // Read-only audit handoff to Memory Ops. The plugin only appends its own
    // observations; Memory Ops may read them for audit/proposals but must not
    // treat them as write authority or as proof that a fact is correct.
    handoff: {
      enabled: false,
      dir: "state/feedback",
      includeObservedText: false
    }
  },
  isolation: {
    strict: true,
    validateEveryRead: true,
    validateEveryGraphNode: true,
    validateBeforeInjection: true
  },
  shadow: {
    logPath: "state/shadow.jsonl",
    simulateBudget: true
  },
  // Shadow-only (m09221): run inferred/strict/tier2 on the same needs and
  // candidates, log all three, inject none. Never allowed in active mode.
  coverageComparison: {
    enabled: false,
    modes: ["inferred", "strict", "tier2"]
  },
  audit: {
    dir: "state/audit",
    ledger: "injection-ledger.jsonl",
    decisionLog: "decisions.jsonl",
    failureLog: "failures.jsonl",
    feedbackLog: "feedback.jsonl"
  },
  redaction: {
    enabled: true,
    patterns: [
      "(?i)(api[_-]?key|token|password|secret)\\s*[=:]\\s*\\S+"
    ]
  },
  memory: {
    // §11.3: after a compaction replaces an injection, only constraint/recovery
    // needs whose entity survives in the summary may re-fetch conditions/evidence.
    compactionRecovery: true,
    recoveryTtlSteps: 2
  },
  limits: {
    maxFactsTracked: 200,
    maxNeeds: 16,
    maxCandidates: 64,
    maxInjectionRecords: 256
  }
});

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

export function deepMerge(base, patch) {
  if (!isObject(base) || !isObject(patch)) return patch === undefined ? base : patch;
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    out[k] = isObject(v) && isObject(base[k]) ? deepMerge(base[k], v) : v;
  }
  return out;
}

export function normalizeConfig(user = {}) {
  const cfg = deepMerge(structuredClone(DEFAULT_CONFIG), user ?? {});
  if (!["off", "shadow", "active"].includes(cfg.mode)) {
    throw new ConfigError(`mode must be off|shadow|active, got ${cfg.mode}`, { mode: cfg.mode });
  }
  if (cfg.scope.scopeUri && !/^viking:\/\/user\/[^/]+\/memories\/topics\/[^/]+\/$/.test(cfg.scope.scopeUri)) {
    throw new ConfigError("scope.scopeUri must look like viking://user/<space>/memories/topics/<project>/", { scopeUri: cfg.scope.scopeUri });
  }
  if (cfg.scope.scopeUri) {
    const m = cfg.scope.scopeUri.match(/^viking:\/\/user\/([^/]+)\/memories\/topics\/([^/]+)\/$/);
    cfg.scope.space = cfg.scope.space === "admin" ? m[1] : cfg.scope.space;
    if (cfg.scope.space !== m[1]) throw new ConfigError("scope.space disagrees with scopeUri", { space: cfg.scope.space, uri: cfg.scope.scopeUri });
    if (cfg.scope.project && cfg.scope.project !== m[2]) throw new ConfigError("scope.project disagrees with scopeUri", { project: cfg.scope.project, uri: cfg.scope.scopeUri });
    cfg.scope.project = m[2];
  }
  if (!cfg.scope.project && cfg.mode !== "off") {
    throw new ConfigError("scope.project (or scope.scopeUri) is required when mode is shadow/active");
  }
  if (!cfg.scope.scopeUri && cfg.scope.project) {
    cfg.scope.scopeUri = `viking://user/${cfg.scope.space}/memories/topics/${cfg.scope.project}/`;
  }
  if (!["single", "multi-project"].includes(cfg.scope.mode)) {
    throw new ConfigError("scope.mode must be single|multi-project", { mode: cfg.scope.mode });
  }
  if (!Array.isArray(cfg.scope.projects)) throw new ConfigError("scope.projects must be an array", {});
  if (cfg.scope.projects.length > 8) throw new ConfigError("scope.projects allows at most 8 entries", { count: cfg.scope.projects.length });
  if (!Number.isInteger(cfg.scope.maxCrossProjectScopes) || cfg.scope.maxCrossProjectScopes < 1 || cfg.scope.maxCrossProjectScopes > 3) {
    throw new ConfigError("scope.maxCrossProjectScopes must be within [1, 3]", { value: cfg.scope.maxCrossProjectScopes });
  }
  cfg.scope.projects = cfg.scope.projects.map((entry) => {
    const project = typeof entry === "string" ? entry : entry?.project;
    if (!project || typeof project !== "string" || /[\\/]|^\.\.?$/.test(project)) {
      throw new ConfigError("scope.projects entries must be project names or {project, scopeUri}", { entry });
    }
    const scopeUri = (typeof entry === "object" && entry?.scopeUri) || `viking://user/${cfg.scope.space}/memories/topics/${project}/`;
    const m2 = String(scopeUri).match(/^viking:\/\/user\/([^/]+)\/memories\/topics\/([^/]+)\/$/);
    if (!m2 || m2[1] !== cfg.scope.space || m2[2] !== project) {
      throw new ConfigError("scope.projects entry must stay in the session space and match its project", { project, scopeUri });
    }
    return { project, scopeUri };
  });
  if (cfg.scope.mode === "multi-project" && !cfg.scope.allowCrossProject) {
    throw new ConfigError("scope.mode=multi-project requires scope.allowCrossProject=true", {});
  }
  // Joint L2 is an explicitly experimental path: a real semantic request can
  // exceed the legacy 1.5 s/4-per-turn deterministic-tier2 ceiling. Keep the
  // production defaults untouched; only tier2.joint=true opens this range.
  const jointL2 = cfg.tier2?.joint === true;
  const jointRanges = { tier2PerTurn: [0, 20], tier2PerSession: [0, 100], tier2TimeoutMs: [0, 60000] };
  const jointHard = { tier2PerTurn: 20, tier2PerSession: 100, tier2TimeoutMs: 60000 };
  for (const [key, value] of Object.entries(cfg.budgets)) {
    const range = jointL2 && jointRanges[key] ? jointRanges[key] : POLICY_RANGES[key];
    if (range) assertWithinPolicy(key, value, range);
  }
  const ceil = (k, v) => {
    const hard = jointL2 && jointHard[k] ? jointHard[k] : HARD_LIMITS[k];
    if (v > hard) throw new ConfigError(`budget ${k} exceeds hard cap ${hard}`, { key: k, value: v });
    return v;
  };
  for (const [k, v] of Object.entries(cfg.budgets)) if (k in (jointL2 ? { ...HARD_LIMITS, ...jointHard } : HARD_LIMITS)) ceil(k, v);
  if (cfg.retrieval.maxTransportTokens < 64 || cfg.retrieval.maxTransportTokens > 32000) {
    throw new ConfigError("retrieval.maxTransportTokens must be within [64, 32000]", { value: cfg.retrieval.maxTransportTokens });
  }
  if (!Number.isFinite(cfg.openviking.timeoutMs) || cfg.openviking.timeoutMs < 100) {
    throw new ConfigError("openviking.timeoutMs must be >= 100", { value: cfg.openviking.timeoutMs });
  }
  const runtimeInjection = cfg.runtimeInjection;
  if (!runtimeInjection || typeof runtimeInjection !== "object") throw new ConfigError("runtimeInjection must be an object", {});
  if (typeof runtimeInjection.enabled !== "boolean") throw new ConfigError("runtimeInjection.enabled must be boolean", {});
  if (typeof runtimeInjection.defaultEnabled !== "boolean") throw new ConfigError("runtimeInjection.defaultEnabled must be boolean", {});
  for (const key of ["statusPath", "togglePath"]) {
    const value = runtimeInjection[key];
    if (typeof value !== "string" || !value.startsWith("/reflex/runtime/") || value.length > 120 || /[?#\s]/.test(value)) {
      throw new ConfigError("runtimeInjection." + key + " must be a /reflex/runtime/... path", { value });
    }
  }
  if (runtimeInjection.statusPath === runtimeInjection.togglePath) throw new ConfigError("runtimeInjection paths must differ", {});
  const reflex2 = cfg.reflex2;
  if (!reflex2 || typeof reflex2 !== "object") throw new ConfigError("reflex2 must be an object", {});
  for (const key of ["enabled", "sessionTaskModel", "predictiveNeeds", "candidatePool", "retentionRecovery"]) {
    if (typeof reflex2[key] !== "boolean") throw new ConfigError("reflex2." + key + " must be boolean", {});
  }
  for (const key of ["maxPredictiveNeeds", "poolSoftLimit", "poolHardLimit", "poolTtlSteps"]) {
    if (!Number.isInteger(reflex2[key]) || reflex2[key] < 1) throw new ConfigError("reflex2." + key + " must be a positive integer", { value: reflex2[key] });
  }
  if (reflex2.poolSoftLimit > reflex2.poolHardLimit) throw new ConfigError("reflex2.poolSoftLimit must be <= poolHardLimit", {});
  if (!Number.isInteger(reflex2.poolMaxBytes) || reflex2.poolMaxBytes < 4096 || reflex2.poolMaxBytes > 1048576) {
    throw new ConfigError("reflex2.poolMaxBytes must be within [4096, 1048576]", { value: reflex2.poolMaxBytes });
  }
  const historical = reflex2.historical;
  if (!historical || typeof historical !== "object") throw new ConfigError("reflex2.historical must be an object", {});
  if (typeof historical.enabled !== "boolean") throw new ConfigError("reflex2.historical.enabled must be boolean", {});
  for (const key of ["root", "user", "topicRoot"]) {
    if (typeof historical[key] !== "string") throw new ConfigError("reflex2.historical." + key + " must be a string", {});
  }
  if (historical.enabled && (!historical.root.trim() || !historical.user.trim())) {
    throw new ConfigError("reflex2.historical requires root and user when enabled", {});
  }
  for (const key of ["maxSessions", "topSessions", "maxArchivesPerSession", "maxBytes", "maxCandidates"]) {
    if (!Number.isInteger(historical[key]) || historical[key] < 1) throw new ConfigError("reflex2.historical." + key + " must be a positive integer", { value: historical[key] });
  }
  if (historical.topSessions > historical.maxSessions) throw new ConfigError("reflex2.historical.topSessions must be <= maxSessions", {});
  if (historical.maxSessions > 512 || historical.topSessions > 16 || historical.maxCandidates > 64 || historical.maxBytes > 1048576) {
    throw new ConfigError("reflex2.historical bounds exceeded", {});
  }
  if (!Number.isFinite(historical.minScore) || historical.minScore < 0 || historical.minScore > 1) {
    throw new ConfigError("reflex2.historical.minScore must be within [0, 1]", { value: historical.minScore });
  }
  if (!Number.isFinite(historical.cacheTtlMs) || historical.cacheTtlMs < 0 || historical.cacheTtlMs > 600000) {
    throw new ConfigError("reflex2.historical.cacheTtlMs must be within [0, 600000]", { value: historical.cacheTtlMs });
  }
  if (!["notice", "recall", "snapshot"].includes(cfg.injection.form)) {
    throw new ConfigError("injection.form must be notice|recall|snapshot", { value: cfg.injection.form });
  }
  if (!["disabled", "inherit"].includes(cfg.multiAgent.childMode)) {
    throw new ConfigError("multiAgent.childMode must be disabled|inherit", { value: cfg.multiAgent.childMode });
  }
  if (cfg.policy.enabled && !cfg.policy.path) {
    throw new ConfigError("policy.path is required when policy.enabled=true", {});
  }
  if (cfg.persistence.enabled && !cfg.persistence.dir) {
    throw new ConfigError("persistence.dir is required when persistence.enabled=true", {});
  }
  if (!Number.isFinite(cfg.persistence.ttlSec) || cfg.persistence.ttlSec < 0) {
    throw new ConfigError("persistence.ttlSec must be >= 0", { value: cfg.persistence.ttlSec });
  }
  if (!Number.isInteger(cfg.persistence.maxCandidates) || cfg.persistence.maxCandidates < 1 || cfg.persistence.maxCandidates > 256) {
    throw new ConfigError("persistence.maxCandidates must be within [1, 256]", { value: cfg.persistence.maxCandidates });
  }
  if (!Number.isInteger(cfg.persistence.maxReflex2Bytes) || cfg.persistence.maxReflex2Bytes < 4096 || cfg.persistence.maxReflex2Bytes > 1048576) {
    throw new ConfigError("persistence.maxReflex2Bytes must be within [4096, 1048576]", { value: cfg.persistence.maxReflex2Bytes });
  }
  if (!Number.isFinite(cfg.feedback.maxAgeSteps) || cfg.feedback.maxAgeSteps < 1 || cfg.feedback.maxAgeSteps > 10) {
    throw new ConfigError("feedback.maxAgeSteps must be within [1, 10]", { value: cfg.feedback.maxAgeSteps });
  }
  if (typeof cfg.feedback.handoff.enabled !== "boolean") {
    throw new ConfigError("feedback.handoff.enabled must be boolean", {});
  }
  if (cfg.feedback.handoff.enabled && (typeof cfg.feedback.handoff.dir !== "string" || !cfg.feedback.handoff.dir.trim())) {
    throw new ConfigError("feedback.handoff.dir is required when enabled", {});
  }
  if (typeof cfg.feedback.handoff.includeObservedText !== "boolean") {
    throw new ConfigError("feedback.handoff.includeObservedText must be boolean", {});
  }
  const validity = cfg.select.knowledgeValidity;
  if (typeof validity.enabled !== "boolean" || typeof validity.historicalQueryAllowance !== "boolean"
    || typeof validity.allowConditional !== "boolean") {
    throw new ConfigError("select.knowledgeValidity flags must be boolean", {});
  }
  if (!["conditional", "abstain"].includes(validity.unknownPolicy)) {
    throw new ConfigError("select.knowledgeValidity.unknownPolicy must be conditional or abstain", { value: validity.unknownPolicy });
  }
  if (!["low", "medium", "high", "critical"].includes(validity.maxRiskLevel)) {
    throw new ConfigError("select.knowledgeValidity.maxRiskLevel is invalid", { value: validity.maxRiskLevel });
  }
  if (!["inferred", "strict"].includes(cfg.select.coverageMode)) {
    throw new ConfigError("select.coverageMode must be inferred or strict", { value: cfg.select.coverageMode });
  }
  if (!Number.isInteger(cfg.select.seedCap) || cfg.select.seedCap < 1 || cfg.select.seedCap > 8) {
    throw new ConfigError("select.seedCap must be an integer within [1, 8]", { value: cfg.select.seedCap });
  }
  if (typeof cfg.select.groupGeneration.enabled !== "boolean") {
    throw new ConfigError("select.groupGeneration.enabled must be boolean", {});
  }
  for (const key of ["maxSeeds", "maxSeedFacts", "maxGroups"]) {
    if (!Number.isInteger(cfg.select.groupGeneration[key]) || cfg.select.groupGeneration[key] < 1 || cfg.select.groupGeneration[key] > 32) {
      throw new ConfigError(`select.groupGeneration.${key} must be an integer within [1, 32]`, { value: cfg.select.groupGeneration[key] });
    }
  }
  if (!Number.isFinite(cfg.select.knowledgeWeight) || cfg.select.knowledgeWeight < 0 || cfg.select.knowledgeWeight > 1) {
    throw new ConfigError("select.knowledgeWeight must be within [0, 1]", { value: cfg.select.knowledgeWeight });
  }
  if (!Number.isFinite(cfg.select.bindingWeight) || cfg.select.bindingWeight < 0 || cfg.select.bindingWeight > 1) {
    throw new ConfigError("select.bindingWeight must be within [0, 1]", { value: cfg.select.bindingWeight });
  }
  if (!["dense", "bm25", "hybrid"].includes(cfg.retrieval.factIndex.mode)) {
    throw new ConfigError("retrieval.factIndex.mode must be dense|bm25|hybrid", { value: cfg.retrieval.factIndex.mode });
  }
  const factApi = cfg.retrieval.factApi;
  if (typeof factApi.enabled !== "boolean") throw new ConfigError("retrieval.factApi.enabled must be boolean", {});
  if (!Number.isInteger(factApi.timeoutMs) || factApi.timeoutMs < 100 || factApi.timeoutMs > 60000) {
    throw new ConfigError("retrieval.factApi.timeoutMs must be an integer within [100, 60000]", { value: factApi.timeoutMs });
  }
  if (!Number.isInteger(factApi.maxFacts) || factApi.maxFacts < 1 || factApi.maxFacts > 200) {
    throw new ConfigError("retrieval.factApi.maxFacts must be an integer within [1, 200]", { value: factApi.maxFacts });
  }
  if (factApi.apiVersion !== "v1" && factApi.apiVersion !== "v2") {
    throw new ConfigError("retrieval.factApi.apiVersion must be v1 or v2", { value: factApi.apiVersion });
  }
  if (typeof factApi.requireCurrentSnapshot !== "boolean") {
    throw new ConfigError("retrieval.factApi.requireCurrentSnapshot must be boolean", {});
  }
  if (typeof factApi.allowStale !== "boolean" || typeof factApi.requireFresh !== "boolean" || typeof factApi.allowRemote !== "boolean"
    || typeof factApi.requireValidated !== "boolean" || typeof factApi.requireReadOnly !== "boolean"
    || typeof factApi.resolveTopicSuccessors !== "boolean") {
    throw new ConfigError("retrieval.factApi flags must be boolean", {});
  }
  if (factApi.expectedGeneration !== null && factApi.expectedGeneration !== undefined && typeof factApi.expectedGeneration !== "string") {
    throw new ConfigError("retrieval.factApi.expectedGeneration must be a string", { value: factApi.expectedGeneration });
  }
  if (!Number.isInteger(factApi.healthTtlMs) || factApi.healthTtlMs < 0 || factApi.healthTtlMs > 600000) {
    throw new ConfigError("retrieval.factApi.healthTtlMs must be an integer in [0, 600000]", { value: factApi.healthTtlMs });
  }
  if (!Number.isInteger(factApi.extraBudgetMs) || factApi.extraBudgetMs < 0 || factApi.extraBudgetMs > 10000) {
    throw new ConfigError("retrieval.factApi.extraBudgetMs must be an integer in [0, 10000]", { value: factApi.extraBudgetMs });
  }
  if (factApi.baseUrl) {
    let host = "";
    try { host = new URL(factApi.baseUrl).hostname; } catch { throw new ConfigError("retrieval.factApi.baseUrl must be a URL", { value: factApi.baseUrl }); }
    if (!factApi.allowRemote && !["127.0.0.1", "localhost", "::1"].includes(host)) {
      throw new ConfigError("retrieval.factApi.baseUrl must be loopback unless allowRemote=true", { value: host });
    }
  }
  if (!Number.isInteger(cfg.retrieval.factIndex.budgetMs) || cfg.retrieval.factIndex.budgetMs < 0 || cfg.retrieval.factIndex.budgetMs > 10000) {
    throw new ConfigError("retrieval.factIndex.budgetMs must be an integer within [0, 10000]", { value: cfg.retrieval.factIndex.budgetMs });
  }
  if (!["ollama", "openai"].includes(cfg.retrieval.factIndex.embedding.provider)) {
    throw new ConfigError("retrieval.factIndex.embedding.provider must be ollama|openai", {});
  }
  for (const [key, min, max] of [["dimension", 8, 4096], ["timeoutMs", 100, 60000], ["batchSize", 1, 128], ["maxFacts", 1, 20000]]) {
    const value = key === "dimension" ? cfg.retrieval.factIndex.embedding.dimension
      : key === "timeoutMs" ? cfg.retrieval.factIndex.embedding.timeoutMs
      : key === "batchSize" ? cfg.retrieval.factIndex.embedding.batchSize
      : cfg.retrieval.factIndex.maxFacts;
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new ConfigError(`retrieval.factIndex.${key} must be an integer within [${min}, ${max}]`, { value });
    }
  }
  if (typeof cfg.sessionDedup.enabled !== "boolean") {
    throw new ConfigError("sessionDedup.enabled must be boolean", {});
  }
  if (!Number.isInteger(cfg.sessionDedup.ledgerWindow) || cfg.sessionDedup.ledgerWindow < 1 || cfg.sessionDedup.ledgerWindow > 4096) {
    throw new ConfigError("sessionDedup.ledgerWindow must be an integer within [1, 4096]", { value: cfg.sessionDedup.ledgerWindow });
  }
  if (!Number.isFinite(cfg.sessionDedup.pressureUnknownRatio) || cfg.sessionDedup.pressureUnknownRatio < 0 || cfg.sessionDedup.pressureUnknownRatio > 1) {
    throw new ConfigError("sessionDedup.pressureUnknownRatio must be within [0, 1]", { value: cfg.sessionDedup.pressureUnknownRatio });
  }
  if (!["surface_inferred", "unverified"].includes(cfg.sessionDedup.requestEvidence)) {
    throw new ConfigError("sessionDedup.requestEvidence must be surface_inferred|unverified", { value: cfg.sessionDedup.requestEvidence });
  }
  if (cfg.sessionDedup.enabled && !cfg.context.awareness.enabled) {
    throw new ConfigError("sessionDedup.enabled=true requires context.awareness.enabled=true; disable sessionDedup for B0 compatibility", {});
  }
  if (typeof cfg.context.awareness.enabled !== "boolean") {
    throw new ConfigError("context.awareness.enabled must be boolean", {});
  }
  if (!["annotate", "drop"].includes(cfg.context.awareness.conflictPolicy)) {
    throw new ConfigError("context.awareness.conflictPolicy must be annotate or drop", { value: cfg.context.awareness.conflictPolicy });
  }
  for (const key of ["maxUnits", "maxCandidates"]) {
    if (!Number.isInteger(cfg.context.awareness[key]) || cfg.context.awareness[key] < 1 || cfg.context.awareness[key] > 512) {
      throw new ConfigError(`context.awareness.${key} must be an integer within [1, 512]`, { value: cfg.context.awareness[key] });
    }
  }
  const pool = cfg.activationPool;
  if (typeof pool.enabled !== "boolean" || typeof pool.shadowOnly !== "boolean") {
    throw new ConfigError("activationPool.enabled/shadowOnly must be boolean", {});
  }
  if (!Number.isInteger(pool.capacity.soft) || !Number.isInteger(pool.capacity.hard)
    || pool.capacity.soft < 1 || pool.capacity.soft > 512 || pool.capacity.hard < 1 || pool.capacity.hard > 1024
    || pool.capacity.hard < pool.capacity.soft) {
    throw new ConfigError("activationPool.capacity.soft/hard must be integers with 1 <= soft <= hard <= caps", { soft: pool.capacity.soft, hard: pool.capacity.hard });
  }
  if (!Number.isInteger(pool.capacity.maxBytes) || !Number.isInteger(pool.capacity.maxBytesHard)
    || pool.capacity.maxBytes < 1024 || pool.capacity.maxBytes > 16 * 1024 * 1024
    || pool.capacity.maxBytesHard < pool.capacity.maxBytes || pool.capacity.maxBytesHard > 32 * 1024 * 1024) {
    throw new ConfigError("activationPool.capacity byte limits are invalid", { maxBytes: pool.capacity.maxBytes, maxBytesHard: pool.capacity.maxBytesHard });
  }
  if (!Number.isFinite(pool.activation.lambda) || pool.activation.lambda < 0 || pool.activation.lambda > 1) {
    throw new ConfigError("activationPool.activation.lambda must be within [0, 1]", { value: pool.activation.lambda });
  }
  for (const [key, value] of Object.entries(pool.activation.weights)) {
    if (!Number.isFinite(value) || value < 0 || value > 1) throw new ConfigError(`activationPool.activation.weights.${key} must be within [0, 1]`, { value });
  }
  for (const [key, value] of Object.entries({ "capacity.soft": pool.capacity.soft, "capacity.hard": pool.capacity.hard, "lanes.localTtlSteps": pool.lanes.localTtlSteps, "lanes.taskTtlSteps": pool.lanes.taskTtlSteps, "refresh.everySteps": pool.refresh.everySteps, "refresh.maxNewPerRefresh": pool.refresh.maxNewPerRefresh, "refresh.maxBackendCallsPerRefresh": pool.refresh.maxBackendCallsPerRefresh, "refresh.timeoutMs": pool.refresh.timeoutMs, "limits.perNeed": pool.limits.perNeed, "limits.inFlight": pool.limits.inFlight, "limits.unmerged": pool.limits.unmerged, "limits.tombstones": pool.limits.tombstones, "limits.sessionIndex": pool.limits.sessionIndex, "initialRecall.syncBudgetMs": cfg.initialRecall.syncBudgetMs, "initialRecall.syncBackendCalls": cfg.initialRecall.syncBackendCalls, "initialRecall.maxSyncNeeds": cfg.initialRecall.maxSyncNeeds })) {
    if (!Number.isInteger(value) || value < 1) throw new ConfigError(`activationPool.${key} must be a positive integer`, { value });
  }
  const discovery = pool.discovery;
  if (typeof discovery?.enabled !== "boolean") throw new ConfigError("activationPool.discovery.enabled must be boolean", {});
  for (const [key, value] of Object.entries({
    maxPerTurn: discovery.maxPerTurn, minTaskChars: discovery.minTaskChars
  })) {
    if (!Number.isInteger(value) || value < 1) throw new ConfigError("activationPool.discovery." + key + " must be a positive integer", { value });
  }
  if (!Number.isFinite(discovery.minRelevance) || discovery.minRelevance < 0 || discovery.minRelevance > 1) {
    throw new ConfigError("activationPool.discovery.minRelevance must be within [0, 1]", { value: discovery.minRelevance });
  }
  if (typeof discovery.contextReorientation !== "boolean") {
    throw new ConfigError("activationPool.discovery.contextReorientation must be boolean", {});
  }
  if (typeof cfg.initialRecall.enabled !== "boolean" || typeof cfg.initialRecall.useBoundedSync !== "boolean"
    || typeof cfg.initialRecall.answerQuestions !== "boolean" || typeof cfg.initialRecall.asyncPoolWarm !== "boolean") {
    throw new ConfigError("initialRecall flags must be boolean", {});
  }
  if (!Number.isInteger(cfg.initialRecall.syncBudgetMs) || cfg.initialRecall.syncBudgetMs < 50 || cfg.initialRecall.syncBudgetMs > 10000) {
    throw new ConfigError("initialRecall.syncBudgetMs must be an integer within [50, 10000]", { value: cfg.initialRecall.syncBudgetMs });
  }
  if (!Number.isInteger(cfg.initialRecall.syncBackendCalls) || cfg.initialRecall.syncBackendCalls < 1 || cfg.initialRecall.syncBackendCalls > 4) {
    throw new ConfigError("initialRecall.syncBackendCalls must be an integer within [1, 4]", { value: cfg.initialRecall.syncBackendCalls });
  }
  if (!Number.isInteger(cfg.initialRecall.maxSyncNeeds) || cfg.initialRecall.maxSyncNeeds < 1 || cfg.initialRecall.maxSyncNeeds > 8) {
    throw new ConfigError("initialRecall.maxSyncNeeds must be an integer within [1, 8]", { value: cfg.initialRecall.maxSyncNeeds });
  }
  // I2 must be runnable without the pool. Initial Recall falls back to the
  // same unified on-demand recall when activationPool is disabled; a hard
  // config dependency would make the I0-I3 ablation impossible.
  if (cfg.initialRecall.enabled && !cfg.initialRecall.useBoundedSync) {
    throw new ConfigError("initialRecall.enabled=true requires useBoundedSync=true", {});
  }
  const trust = cfg.select?.trust;
  if (trust) {
    if (typeof trust.enabled !== "boolean") throw new ConfigError("select.trust.enabled must be boolean", {});
    if (!["high", "medium", "low", "unknown"].includes(trust.minReliability)) {
      throw new ConfigError("select.trust.minReliability is invalid", { value: trust.minReliability });
    }
    if (typeof trust.allowCueing !== "boolean") throw new ConfigError("select.trust.allowCueing must be boolean", {});
    if (!Number.isInteger(trust.visibleTextChars) || trust.visibleTextChars < 1000 || trust.visibleTextChars > 200000) {
      throw new ConfigError("select.trust.visibleTextChars must be an integer within [1000, 200000]", { value: trust.visibleTextChars });
    }
  }
  const delta = cfg.select?.knowledgeDelta;
  if (delta) {
    if (typeof delta.enabled !== "boolean") throw new ConfigError("select.knowledgeDelta.enabled must be boolean", {});
    if (!Number.isFinite(delta.minIncrement) || delta.minIncrement < 0 || delta.minIncrement > 1) {
      throw new ConfigError("select.knowledgeDelta.minIncrement must be within [0, 1]", { value: delta.minIncrement });
    }
  }
  const potential = cfg.potentialNeed;
  if (typeof potential.enabled !== "boolean") throw new ConfigError("potentialNeed.enabled must be boolean", {});
  if (!["proposal_only", "active_isolated"].includes(potential.injectionAuthority)) {
    throw new ConfigError("potentialNeed.injectionAuthority must be proposal_only or active_isolated", { value: potential.injectionAuthority });
  }
  if (potential.injectionAuthority === "active_isolated" && potential.enabled !== true) {
    throw new ConfigError("potentialNeed.active_isolated requires potentialNeed.enabled", {});
  }
  if (!["high", "medium", "low", "unknown"].includes(potential.minReliability)) {
    throw new ConfigError("potentialNeed.minReliability is invalid", { value: potential.minReliability });
  }
  for (const key of ["maxPerTurn"]) {
    if (!Number.isInteger(potential[key]) || potential[key] < 0 || potential[key] > 16) {
      throw new ConfigError("potentialNeed." + key + " must be an integer within [0, 16]", { value: potential[key] });
    }
  }
  for (const key of ["minRelevance", "minActivation", "minDelta"]) {
    if (!Number.isFinite(potential[key]) || potential[key] < 0 || potential[key] > 1) {
      throw new ConfigError("potentialNeed." + key + " must be within [0, 1]", { value: potential[key] });
    }
  }
  for (const key of ["allowCueing", "allowHighUncertainty"]) {
    if (typeof potential[key] !== "boolean") {
      throw new ConfigError("potentialNeed." + key + " must be boolean", {});
    }
  }
  if (typeof potential.requireDecisionBinding !== "boolean") {
    throw new ConfigError("potentialNeed.requireDecisionBinding must be boolean", {});
  }
  if (!Number.isInteger(cfg.need.failureDedupeSteps) || cfg.need.failureDedupeSteps < 0 || cfg.need.failureDedupeSteps > 100) {
    throw new ConfigError("need.failureDedupeSteps must be an integer within [0, 100]", { value: cfg.need.failureDedupeSteps });
  }
  if (!Number.isFinite(cfg.need.failureSimilarity) || cfg.need.failureSimilarity < 0 || cfg.need.failureSimilarity > 1) {
    throw new ConfigError("need.failureSimilarity must be within [0, 1]", { value: cfg.need.failureSimilarity });
  }
  if (!Number.isInteger(cfg.need.supplementMaxAttempts) || cfg.need.supplementMaxAttempts < 1 || cfg.need.supplementMaxAttempts > 10) {
    throw new ConfigError("need.supplementMaxAttempts must be an integer within [1, 10]", { value: cfg.need.supplementMaxAttempts });
  }
  if (!Number.isInteger(cfg.need.supplementBackoffSteps) || cfg.need.supplementBackoffSteps < 0 || cfg.need.supplementBackoffSteps > 20) {
    throw new ConfigError("need.supplementBackoffSteps must be an integer within [0, 20]", { value: cfg.need.supplementBackoffSteps });
  }
  if (![false, true, "off", "strict", "all"].includes(cfg.need.successfulToolObservation)) {
    throw new ConfigError("need.successfulToolObservation must be false/true or off/strict/all", { value: cfg.need.successfulToolObservation });
  }
  if (typeof cfg.need.successObservationBlocking !== "boolean") {
    throw new ConfigError("need.successObservationBlocking must be a boolean", { value: cfg.need.successObservationBlocking });
  }
  if (!Number.isInteger(cfg.decision.maxObservations) || cfg.decision.maxObservations < 1 || cfg.decision.maxObservations > 8) {
    throw new ConfigError("decision.maxObservations must be an integer within [1, 8]", { value: cfg.decision.maxObservations });
  }
  if (!Number.isInteger(cfg.decision.maxKnownFacts) || cfg.decision.maxKnownFacts < 1 || cfg.decision.maxKnownFacts > 32) {
    throw new ConfigError("decision.maxKnownFacts must be an integer within [1, 32]", { value: cfg.decision.maxKnownFacts });
  }
  if (!Number.isInteger(cfg.provisional.maxProbesPerTurn) || cfg.provisional.maxProbesPerTurn < 0 || cfg.provisional.maxProbesPerTurn > 8) {
    throw new ConfigError("provisional.maxProbesPerTurn must be an integer within [0, 8]", { value: cfg.provisional.maxProbesPerTurn });
  }
  if (typeof cfg.retrieval.factRanking !== "boolean") {
    throw new ConfigError("retrieval.factRanking must be boolean", { value: cfg.retrieval.factRanking });
  }
  if (!Number.isFinite(cfg.provisional.minScore) || cfg.provisional.minScore < 0 || cfg.provisional.minScore > 1) {
    throw new ConfigError("provisional.minScore must be within [0, 1]", { value: cfg.provisional.minScore });
  }
  if (cfg.coverageComparison.enabled && cfg.mode !== "shadow") {
    throw new ConfigError("coverageComparison.enabled is shadow-only", { mode: cfg.mode });
  }
  if (!Array.isArray(cfg.coverageComparison.modes) || cfg.coverageComparison.modes.length === 0) {
    throw new ConfigError("coverageComparison.modes must be a non-empty array", { value: cfg.coverageComparison.modes });
  }
  for (const m of cfg.coverageComparison.modes) {
    if (!["inferred", "strict", "tier2"].includes(m)) {
      throw new ConfigError("coverageComparison.modes may only contain inferred|strict|tier2", { value: m });
    }
  }
  if (cfg.retrieval.allowGlobalOverfetch && cfg.isolation?.strict) {
    throw new ConfigError("retrieval.allowGlobalOverfetch=true contradicts isolation.strict=true; choose one", {});
  }
  return cfg;
}
