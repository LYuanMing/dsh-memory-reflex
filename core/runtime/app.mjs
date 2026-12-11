import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename as basenamePath, join as joinPath, relative as relativePath, resolve as resolvePath } from "node:path";
import { normalizeConfig } from "../config/schema.mjs";
import { BudgetController } from "../budget/controller.mjs";
import { Redactor } from "../log/redact.mjs";
import { JsonlLogger } from "../log/jsonl.mjs";
import { StateStore } from "../state/store.mjs";
import { OpenVikingClient } from "../retrieval/client.mjs";
import { RetrievalRouter } from "../retrieval/router.mjs";
import { FactGraph } from "../graph/index.mjs";
import { NeedDetector } from "../need/detector.mjs";
import { InjectionTransactions } from "../inject/transaction.mjs";
import { InjectionLedger } from "../inject/ledger.mjs";
import { InjectionController } from "../inject/controller.mjs";
import { RecallScheduler } from "./recall.mjs";
import { RuntimeInjectionGate } from "./injection-gate.mjs";
import { RuntimeExplainability } from "./explainability.mjs";
import { runtimeBuild } from "./build.mjs";
import { factsFromDocuments, mergeRanked, rankFacts } from "../retrieval/rank.mjs";
import { summarizeDecisionFrame, updateDecisionFrame } from "../need/decision-frame.mjs";
import { probeProvisional } from "../need/provisional.mjs";
import { select } from "../select/pipeline.mjs";
import { revalidateGroups, validityGate, attachValidity, isHistoricalQuery } from "../select/validity.mjs";
import { qualifySelectedFacts } from "../select/qualify.mjs";
import { compareCoverageModes } from "../select/compare-coverage.mjs";
import { SemanticAssessor } from "../select/semantic.mjs";
import { estimateText } from "../tokens/estimate.mjs";
import { bigramContainment, detectHedge, jaccardBigrams, looksLikeFailure, normalizeSpace } from "../util/text.mjs";
import { extractMarkedFacts } from "../facts/extract.mjs";
import { extractEntities, extractQuestionEntities } from "../facts/parser.mjs";
import { extractTaskFrame, isCheckpointMessage, isDelegatedMessage, toolQuestion } from "../need/task-frame.mjs";
import { activationSourceClass, finishDiscovery, isTaskLikeFrame, planDiscovery, recordDiscoveryPlan } from "../activation/discovery.mjs";
import { assessGapCoverage } from "../select/necessity.mjs";
import { assessGrounding } from "../select/grounding.mjs";
import { derivePotentialNeeds, inferBehaviorIntent, summarizePotential } from "../need/bidirectional.mjs";
import { assessReliability } from "../knowledge/reliability.mjs";
import { assessApplicability } from "../knowledge/applicability.mjs";
import { computeKnowledgeDelta, deltaSummary } from "../knowledge/delta.mjs";
import { adjudicatePotentialNeed, summarizeAdjudication } from "../knowledge/adjudicate.mjs";
import { createNeed } from "../need/model.mjs";
import { candidateFactKey } from "../facts/identity.mjs";
import { conflictsWithInjected, isIdentifierLike, isInvestigativeTask, isStatusOnlyOutput, novelEntities, resultSignature, successBindings, successDisclosure } from "../need/signals.mjs";
import { classifyTaskAsk } from "../need/task-intent.mjs";
import { applyPolicy, loadPolicy } from "../policy/policy.mjs";
import { SessionPersistence } from "../state/persistence.mjs";
import { FeedbackRecorder } from "../feedback/signals.mjs";
import { FeedbackHandoff } from "../feedback/handoff.mjs";
import { sha256 } from "../util/hash.mjs";
import { injectionMemoryId, markCompacted, markCompactedSeqs, transitionNeed, trimWorkingMemory } from "../state/working-memory.mjs";
import { CompactionTracker } from "../session/context-epoch.mjs";
import { SessionTaskModel } from "../session/task-model.mjs";
import { generatePredictiveNeeds } from "../session/predictive-needs.mjs";
import { RollingCandidatePool } from "../session/candidate-pool.mjs";
import { SessionArchiveAdapter } from "../session/session-archive.mjs";
import { recoverSurfaceInjections } from "../state/recover.mjs";
import { ContextKnowledge, contextUnitsFromLog, contextUnitsFromMessages, declarativeUserText, mergeContextUnits } from "../context/awareness.mjs";
import { BgeEmbeddingClient } from "../retrieval/embedding.mjs";
import { makeFactIndexFromConfig } from "../retrieval/fact-index.mjs";
import { FactApiClient } from "../retrieval/fact-api.mjs";
import { kscFromFact } from "../ksc/contract.mjs";
import { resolveEffectiveScopes } from "../security/scope-policy.mjs";
import { classifyToolFailure, classifyToolFailureDetail, pickErrorFocusEntities, stripVolatilePaths } from "../need/subject.mjs";

// English words that appear in almost every tool failure and name no subject.

/** The operation a tool call actually performs, without JSON key boilerplate. */
function operationText(args) {
  const raw = String(args ?? "");
  try {
    const parsed = JSON.parse(raw);
    const values = [];
    const walk = (value) => {
      if (typeof value === "string") values.push(value);
      else if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === "object") Object.values(value).forEach(walk);
    };
    walk(parsed);
    const text = normalizeSpace(values.join(" "));
    return text.slice(0, 500);
  } catch {
    return normalizeSpace(raw).slice(0, 500);
  }
}

function toolIntentText(args) {
  try {
    const parsed = typeof args === "string" ? JSON.parse(args) : args;
    for (const key of ["description", "query", "intent", "reason", "purpose"]) {
      const value = parsed?.[key];
      if (typeof value === "string" && value.trim()) return value.trim().slice(0, 300);
    }
  } catch { /* not JSON */ }
  return "";
}


import { cognitiveContext, noteToolResult, noteToolStart, noteUserText, rememberTopicUris, summarizeContext } from "../need/context.mjs";

export function isRealUserMessage(message) {
  return message?.role === "user" && message?.source?.kind === "user";
}

function contentText(message) {
  if (!Array.isArray(message?.content)) return "";
  return message.content.map((p) => (typeof p?.text === "string" ? p.text : "")).join("\n");
}

function isAssistantTextMessage(message) {
  return message?.role === "assistant" && Boolean(contentText(message).trim());
}

function eventText(event) {
  const data = event?.data;
  const direct = contentText(data);
  if (direct) return direct;
  if (Array.isArray(data?.summary)) return contentText({ content: data.summary });
  return typeof data?.summary === "string" ? data.summary : "";
}

function childSessionInfo(agent) {
  const header = agent?.session?.header ?? agent?.session?.meta ?? {};
  const depth = Number(header?.delegationDepth ?? 0);
  if (header?.origin === "subagent" || (Number.isSafeInteger(depth) && depth > 0)) {
    return { child: true, reason: header?.origin === "subagent" ? "origin:subagent" : "delegationDepth:" + depth };
  }
  return { child: false, reason: null };
}

function originCounts(facts) {
  const out = {};
  for (const fact of facts ?? []) {
    const key = fact?.origin === "fact-api" ? "fact-api" : fact?.origin === "fact-index" ? "fact-index" : "topic";
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}

export class MemoryReflexApp {
  constructor(ctx, userConfig = {}, deps = {}) {
    this.ctx = ctx;
    let cfg = deps.config ?? normalizeConfig(userConfig);
    if (!deps.config && cfg.policy?.enabled) cfg = applyPolicy(cfg, loadPolicy(cfg.policy.path));
    this.config = cfg;
    this.mode = this.config.mode;
    // Stamped on every agent_created row so a Shadow window can be tied to the
    // exact runtime files that produced it, not to a Git ref that docs move.
    this.build = deps.build ?? runtimeBuild();
    this.redactor = deps.redactor ?? new Redactor(this.config.redaction.patterns, this.config.redaction.enabled);
    const auditDir = this.config.audit.dir;
    const mk = (name) => new JsonlLogger(`${auditDir}/${name}`, { redactor: this.redactor });
    this.loggers = {
      decisions: deps.decisionLogger ?? mk(this.config.audit.decisionLog),
      failures: deps.failureLogger ?? mk(this.config.audit.failureLog),
      ledger: deps.ledgerLogger ?? mk(this.config.audit.ledger),
      shadow: deps.shadowLogger ?? new JsonlLogger(this.config.shadow.logPath, { redactor: this.redactor }),
      feedback: deps.feedbackLogger ?? mk(this.config.audit.feedbackLog ?? "feedback.jsonl")
    };
    this.store = deps.store ?? new StateStore(this.config);
    this.runtimeInjection = deps.runtimeInjection ?? new RuntimeInjectionGate({
      enabled: this.config.runtimeInjection.enabled && this.config.runtimeInjection.defaultEnabled
    });
    this.runtimeExplain = deps.runtimeExplain ?? new RuntimeExplainability();
    this.budget = deps.budget ?? new BudgetController(this.config, { contextWindow: 100000 });
    this.client = deps.client ?? new OpenVikingClient(this.config, { redactor: this.redactor, fetchImpl: deps.fetchImpl });
    this.router = deps.router ?? new RetrievalRouter({ config: this.config, client: this.client, logger: (k, f) => this.loggers.failures.write(k, f), budget: this.budget });
    this.detector = new NeedDetector({ config: this.config, logger: (k, f) => this.loggers.failures.write(k, f) });
    this.transactions = deps.transactions ?? new InjectionTransactions({ pendingTtlSteps: this.config.injection.pendingTtlSteps, logger: (k, f) => this.loggers.decisions.write(k, f) });
    this.ledger = deps.ledger ?? new InjectionLedger({ logger: (k, f) => this.loggers.ledger.write(k, f) });
    this.controller = new InjectionController({
      config: this.config, budget: this.budget, transactions: this.transactions, ledger: this.ledger,
      logger: (k, f) => {
        this.loggers.decisions.write(k, f);
        // The dedicated shadow record (§15 shadow.logPath) must actually exist,
        // not just be a configured path nobody writes to.
        if (k === "shadow_decision") this.loggers.shadow.write(k, f);
      },
      redactor: this.redactor
    });
    // Tier-2 is optional and disabled by default. It annotates a candidate for
    // one need; it never decides on its own and never sees a fact as covered
    // when the adapter fails open.
    this.assessor = deps.assessor ?? new SemanticAssessor(this.config, {
      logger: (k, f) => this.loggers.failures.write(k, f),
      redactor: this.redactor
    });
    this.recall = deps.recall ?? new RecallScheduler({ config: this.config, router: this.router, logger: (k, f) => this.loggers.decisions.write(k, f) });
    this.feedback = deps.feedbackRecorder ?? new FeedbackRecorder({ logger: (k, f) => this.loggers.feedback.write(k, f), maxAgeSteps: this.config.feedback.maxAgeSteps });
    // Memory Ops receives append-only observations, never write authority.
    this.handoff = deps.feedbackHandoff ?? (this.config.feedback.handoff?.enabled
      ? new FeedbackHandoff({
        dir: this.config.feedback.handoff.dir,
        mode: this.mode,
        codeVersion: process.env.REFLEX_CODE_VERSION ?? null
      })
      : null);
    this.persistence = deps.persistence ?? (this.config.persistence.enabled ? new SessionPersistence({
      dir: this.config.persistence.dir,
      ttlSec: this.config.persistence.ttlSec,
      maxFacts: this.config.limits.maxFactsTracked,
      maxCandidates: this.config.persistence.maxCandidates,
      maxReflex2Bytes: this.config.persistence.maxReflex2Bytes
    }) : null);
    this.sessionArchive = deps.sessionArchive ?? (this.config.reflex2?.enabled && this.config.reflex2?.historical?.enabled
      ? new SessionArchiveAdapter({
        root: this.config.reflex2.historical.root,
        user: this.config.reflex2.historical.user,
        scopeUri: this.config.scope.scopeUri,
        topicRoot: this.config.reflex2.historical.topicRoot || null,
        maxSessions: this.config.reflex2.historical.maxSessions,
        topSessions: this.config.reflex2.historical.topSessions,
        maxArchivesPerSession: this.config.reflex2.historical.maxArchivesPerSession,
        maxBytes: this.config.reflex2.historical.maxBytes,
        maxCandidates: this.config.reflex2.historical.maxCandidates,
        minScore: this.config.reflex2.historical.minScore,
        cacheTtlMs: this.config.reflex2.historical.cacheTtlMs,
        factProvider: deps.historicalFactProvider ?? null
      })
      : null);
    // Context awareness is computed from the visible session surface, never from
    // the injected ledger alone. Embeddings are optional and only guide
    // candidate discovery; equality is still decided by lexical/value checks.
    this.contextEmbedder = deps.contextEmbedder ?? (this.config.context.awareness.useEmbeddings
      ? new BgeEmbeddingClient(this.config.retrieval.factIndex.embedding) : null);
    this.factIndex = deps.factIndex ?? (this.config.retrieval.factIndex.enabled
      ? makeFactIndexFromConfig(this.config, { embedder: deps.factIndexEmbedder ?? null }) : null);
    this.factIndexPath = this.factIndex ? resolvePath(this.config.retrieval.factIndex.statePath) : null;
    const factApiConfig = this.config.retrieval.factApi;
    this.factApi = deps.factApi ?? (factApiConfig?.enabled
      ? new FactApiClient({
        baseUrl: factApiConfig.baseUrl, apiKey: factApiConfig.apiKey, apiKeyEnv: factApiConfig.apiKeyEnv,
        timeoutMs: factApiConfig.timeoutMs, maxFacts: factApiConfig.maxFacts, allowStale: factApiConfig.allowStale,
        requireFresh: factApiConfig.requireFresh, scopeUri: this.config.scope.scopeUri,
        expectedGeneration: factApiConfig.expectedGeneration, requireValidated: factApiConfig.requireValidated,
        requireReadOnly: factApiConfig.requireReadOnly, healthTtlMs: factApiConfig.healthTtlMs,
        apiVersion: factApiConfig.apiVersion, requireCurrentSnapshot: factApiConfig.requireCurrentSnapshot
      }) : null);
    this.graphs = new Map();
    this.shadowGraphs = new Map();
    this.disposed = new Set();
    this.contextWindowSeen = false;
  }
  handoffObservation(text, { kind = "unknown", tool = null, outcome = null, step = null } = {}) {
    const body = String(text ?? "");
    return {
      kind, tool, outcome, step,
      observedChars: body.length,
      observedTextSha256: sha256(body),
      observedExcerpt: this.config.feedback.handoff?.includeObservedText ? body.slice(0, 160) : null
    };
  }
  emitFeedbackRows(state, rows, observation) {
    if (!this.handoff || !rows?.length) return 0;
    try { return this.handoff.recordVerdicts({ state, rows, observation }); } catch (error) { this.recordFailure(error); return 0; }
  }
  recordFailure(error) {
    this.loggers.failures.write("failure", { error: String(error?.stack ?? error?.message ?? error) });
  }
  logNonEnter(decision) {
    this.loggers.decisions.write("pre_step_non_enter", {
      kind: decision?.kind ?? null,
      reason: decision?.reason ?? null
    });
  }
  probeContextWindow(target) {
    const session = target?.session ?? target;
    if (!session) return null;
    try {
      const meter = this.ctx?.get?.("tokenMeter");
      const p = meter?.contextPressure?.(session);
      if (Number.isFinite(p?.contextWindow)) {
        this.budget.setContextWindow(p.contextWindow);
        this.contextWindowSeen = true;
      }
      if (p && (Number.isFinite(p.pressureTokens) || Number.isFinite(p.projectedTokens))) {
        this.loggers.decisions.write("token_pressure", {
          sessionId: session.id ?? null,
          pressureTokens: p.pressureTokens ?? null,
          projectedTokens: p.projectedTokens ?? null,
          contextWindow: p.contextWindow ?? null
        });
      }
      return p ?? null;
    } catch { return null; }
  }
  recordProviderUsage(state, event) {
    const usage = event?.data?.usage;
    const messageId = event?.data?.message?.id ?? null;
    if (!usage || !Number.isFinite(usage.inputTokens) || !Number.isFinite(usage.outputTokens)) return null;
    const seenKey = messageId ?? [
      event?.seq ?? "?", event?.data?.turn ?? "?", event?.data?.step ?? "?",
      usage.inputTokens, usage.outputTokens, usage.totalTokens ?? "?"
    ].join(":");
    if (state.usage.seen.has(seenKey)) return null;
    state.usage.seen.add(seenKey);
    state.usage.inputTokens += usage.inputTokens;
    state.usage.outputTokens += usage.outputTokens;
    state.usage.totalTokens += Number.isFinite(usage.totalTokens)
      ? usage.totalTokens
      : usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0) + usage.outputTokens;
    state.usage.cacheReadTokens += Number.isFinite(usage.cacheReadTokens) ? usage.cacheReadTokens : 0;
    state.usage.cacheWriteTokens += Number.isFinite(usage.cacheWriteTokens) ? usage.cacheWriteTokens : 0;
    state.usage.reasoningTokens += Number.isFinite(usage.reasoningTokens) ? usage.reasoningTokens : 0;
    state.usage.requests += 1;
    const record = {
      sessionId: state.sessionId, messageId, turn: event.data?.turn ?? state.turn,
      step: event.data?.step ?? state.step,
      inputTokens: usage.inputTokens, outputTokens: usage.outputTokens,
      totalTokens: usage.totalTokens ?? null,
      cacheReadTokens: usage.cacheReadTokens ?? null, cacheWriteTokens: usage.cacheWriteTokens ?? null,
      cumulativeTokens: state.usage.totalTokens, requests: state.usage.requests
    };
    this.loggers.decisions.write("assistant_usage", record);
    return record;
  }
  probeTokenUsage(agent, state, turn) {
    const session = agent?.session ?? agent;
    if (!session) return null;
    try {
      const meter = this.ctx?.get?.("tokenMeter");
      const measurement = meter?.measure?.(session);
      if (!measurement) return null;
      const baseline = measurement.baseline ?? {};
      const record = {
        sessionId: state?.sessionId ?? session.id ?? null,
        turn,
        baselineKind: baseline.kind ?? "none",
        baselineTokens: Number.isFinite(baseline.tokens) ? baseline.tokens : null,
        totalTokens: Number.isFinite(measurement.totalTokens) ? measurement.totalTokens : null,
        surfaceTokens: Number.isFinite(measurement.surfaceTokens) ? measurement.surfaceTokens : null,
        surfaceDeltaTokens: Number.isFinite(measurement.surfaceDeltaTokens) ? measurement.surfaceDeltaTokens : null,
        logRevision: measurement.logRevision ?? null,
        providerTotalTokens: state?.usage?.totalTokens ?? null,
        providerRequests: state?.usage?.requests ?? null,
        estimateVsProviderDelta: state?.usage
          ? (Number.isFinite(measurement.totalTokens) ? measurement.totalTokens - state.usage.totalTokens : null)
          : null
      };
      this.loggers.decisions.write("token_usage", record);
      return record;
    } catch (error) {
      this.loggers.failures.write("token_usage_probe_failed", { sessionId: state?.sessionId ?? null, error: String(error?.message ?? error) });
      return null;
    }
  }
  saveFactIndex() {
    if (!this.factIndex || !this.factIndexPath) return null;
    try { return this.factIndex.save(this.factIndexPath); }
    catch (error) { this.loggers.failures.write("fact_index_save_failed", { path: this.factIndexPath, error: String(error?.message ?? error) }); return null; }
  }
  graphFor(state, mode) {
    const map = mode === "shadow" ? this.shadowGraphs : this.graphs;
    let g = map.get(state.agentId);
    if (!g) { g = new FactGraph(); map.set(state.agentId, g); }
    return g;
  }
  /**
   * A Fact API registry generation is the version boundary for every fact that
   * came from that API. When the served generation changes, old candidates are
   * not merely less fresh: they belong to a different registry. Drop them before
   * merging the new generation so one selection never mixes two registries.
   */
  applyFactApiGeneration(state, view, generation) {
    const next = String(generation ?? "").trim() || null;
    if (!next) return { changed: false, previous: null, generation: null, removed: 0 };
    const prior = state.factApiGeneration ?? null;
    state.factApiGeneration = next;
    if (!prior || prior === next) {
      if (!prior) this.loggers.decisions.write("fact_api_generation_observed", { sessionId: state.sessionId, generation: next });
      return { changed: false, previous: prior, generation: next, removed: 0 };
    }
    const views = [...new Set([view, state, state.shadowView].filter(Boolean))];
    const removed = [];
    for (const v of views) {
      for (const [id, fact] of [...(v.facts ?? new Map())]) {
        if (fact?.origin !== "fact-api") continue;
        v.facts.delete(id);
        removed.push(id);
      }
      for (const [needId, rec] of [...(v.candidates ?? new Map())]) {
        const kept = (rec.facts ?? []).filter((f) => f?.origin !== "fact-api");
        if (kept.length === (rec.facts ?? []).length) continue;
        if (!kept.length) v.candidates.delete(needId);
        else rec.facts = kept;
      }
    }
    const unique = [...new Set(removed)];
    // Successors belong to the registry that served them.
    state.successorsByKey?.clear?.();
    for (const id of unique) this.graphFor(state, this.mode).removeFact(id);
    if (state.shadowView) for (const id of unique) this.graphFor(state, "shadow").removeFact(id);
    this.loggers.decisions.write("fact_api_generation_changed", {
      sessionId: state.sessionId, previous: prior, generation: next, removedFacts: unique.length
    });
    return { changed: true, previous: prior, generation: next, removed: unique.length };
  }
  /**
   * KSC validity gate, applied before context awareness and Tier-2 assessment.
   * It removes facts already known to be superseded/expired/ineligible so they
   * cannot even influence knowledge-state classification or marginal gain.
   * The selector runs the same gate again; this pass is the ordering guarantee.
   */
  applyKnowledgeValidity({ open, view, state }) {
    const dropped = [];
    for (const need of open) {
      const entry = view.candidates.get(need.id);
      if (!entry?.facts?.length) continue;
      const gate = validityGate({
        facts: entry.facts, need, config: this.config, now: Date.now(),
        runtimeFacts: {
          knowledgeGeneration: state.factApiGeneration ?? null,
          assertionRevisions: state.assertionRevisions,
          sourceRevisions: state.sourceRevisions,
          relationRevision: state.relationRevision
        }
      });
      for (const fact of gate.usable) attachValidity(fact, gate.assessments.get(fact.id) ?? null);
      for (const rejected of gate.rejected) dropped.push({ need: need.id, ...rejected });
      if (gate.rejected.length) {
        entry.facts = gate.usable;
        entry.validityRejected = gate.rejected.slice(0, 8);
      }
    }
    if (dropped.length) {
      this.loggers.decisions.write("knowledge_validity", {
        sessionId: state.sessionId, step: state.step, dropped: dropped.slice(0, 16), count: dropped.length
      });
    }
    return { dropped };
  }
  async buildContextKnowledge(payload, open, view, state) {
    const cfg = this.config.context.awareness;
    const currentUserIds = new Set((payload.messages ?? [])
      .filter((m) => m?.role === "user" && (m?.source?.kind ?? "user") === "user")
      .map((m) => m?.id)
      .filter(Boolean));
    const taskQuestions = new Set([state.taskSummary, ...(open ?? []).map((n) => n.question)]
      .map((q) => normalizeSpace(String(q ?? "")))
      .filter(Boolean));
    const currentUserText = new Map();
    for (const m of payload.messages ?? []) {
      if (m?.id && currentUserIds.has(m.id)) {
        const raw = Array.isArray(m.content) ? m.content.map((part) => part?.text ?? "").join("\n") : String(m.content ?? m.text ?? "");
        currentUserText.set(m.id, declarativeUserText(raw, taskQuestions));
      }
    }
    const units = mergeContextUnits(
      contextUnitsFromLog(payload.agent?.session?.log ?? []),
      contextUnitsFromMessages(payload.messages ?? [])
    ).flatMap((u) => {
      if (!currentUserIds.has(u.messageId)) return [u];
      const text = currentUserText.get(u.messageId);
      return text ? [{ ...u, text, assertionType: undefined }] : [];
    }).filter((u) => !(u.kind === "user" && taskQuestions.has(normalizeSpace(u.text))));
    const ctx = new ContextKnowledge({
      units, embedder: cfg.useEmbeddings ? this.contextEmbedder : null,
      maxUnits: cfg.maxUnits, candidateLimit: cfg.maxCandidates
    });
    if (ctx.embedder) {
      await ctx.prepare();
      const facts = [];
      for (const need of open) facts.push(...this.candidatesFor(view, need.id, state.step));
      await ctx.prepareFacts(facts);
    }
    this.loggers.decisions.write("context_awareness", {
      sessionId: state.sessionId, ...ctx.summary()
    });
    return ctx;
  }
  view(state, mode) {
    if (mode !== "shadow") return {
      needs: state.needs, candidates: state.candidates, facts: state.facts, graph: this.graphFor(state, mode)
    };
    if (!state.shadowView) state.shadowView = { needs: new Map(), candidates: new Map(), facts: new Map() };
    return { ...state.shadowView, graph: this.graphFor(state, mode) };
  }
  indexFacts(view, facts) {
    for (const f of facts) {
      view.facts.set(f.id, f);
      view.graph.addFact(f);
    }
  }
  candidatesFor(view, needId, step = null) {
    const c = view.candidates.get(needId);
    if (!c) return [];
    if (step != null && c.expiresAtStep != null && c.expiresAtStep < step) return [];
    return c.facts;
  }
  graphEdgesFor(kind) {
    // §9.3 ALLOWED_EDGES, reduced to the edge kinds this parser can actually
    // produce. Never treats inferred edges as hard dependencies.
    const map = {
      constraint: ["required_condition", "required_definition", "required_version", "required_exception", "supporting_evidence", "contradicts"],
      procedure: ["supporting_evidence", "required_condition", "depends_on"],
      knowledge: ["supporting_evidence", "required_definition"],
      counterevidence: ["contradicts", "supersedes", "supporting_evidence"],
      recovery: ["contradicts", "supporting_evidence", "required_condition"]
    };
    return new Set(map[kind] ?? map.knowledge);
  }
  async assessSemantics({ open, view, state, turn }) {
    if (!this.assessor?.enabled) return;
    for (const need of open) {
      if (need.status !== "open") continue;
      const facts = this.candidatesFor(view, need.id, state.step)
        .filter((fact) => !fact.semanticCoverageByNeed?.[need.id]);
      if (!facts.length) continue;
      const fact = [...facts].sort((a, b) => {
        const relevance = bigramContainment(need.question ?? "", b.statement ?? "") - bigramContainment(need.question ?? "", a.statement ?? "");
        if (relevance !== 0) return relevance;
        return (a.statement?.length ?? 0) - (b.statement?.length ?? 0);
      })[0];
      try {
        this.budget.reserveTier2(state.sessionId, turn, state.step);
      } catch (error) {
        this.loggers.failures.write("tier2_budget_exhausted", { need: need.id, error: String(error?.message ?? error) });
        return;
      }
      const verdict = await this.assessor.assess({ need, fact });
      if (verdict.ok === null) {
        this.loggers.decisions.write("tier2_unknown", { need: need.id, fact: fact.id, method: verdict.method, reason: verdict.reason });
        continue;
      }
      fact.semanticCoverageByNeed = {
        ...(fact.semanticCoverageByNeed ?? {}),
        [need.id]: { covers: verdict.ok, confidence: verdict.confidence, method: verdict.method }
      };
      this.loggers.decisions.write("tier2_assessed", {
        need: need.id, fact: fact.id, covers: verdict.ok, confidence: verdict.confidence, method: verdict.method
      });
    }
  }
  /**
   * Joint L2 adjudication at the real pre-request decision point. L1 is a
   * provisional attempt, not ground truth: L2 sees all open Needs, the current
   * task/plan/tool context, visible context, candidate facts with source and
   * lifecycle, and L1's selection/rejection reasons. It may re-judge soft
   * semantic rejections (entity/gap wording), but the hard gates still run
   * afterwards; L2 never grants scope, authority or lifecycle.
   */
  async assessJointSemantics({ open, view, state, payload, selection }) {
    if (!this.assessor?.enabled || this.config.tier2?.joint === false) return { changed: false, skipped: "disabled" };
    const needs = open.filter((need) => need.status === "open");
    if (!needs.length) return { changed: false, skipped: "no_open_need" };
    const byId = new Map();
    const addFact = (fact, needId = null) => {
      if (!fact?.id || !fact.statement) return;
      const row = byId.get(fact.id) ?? { fact, needIds: new Set() };
      if (needId) row.needIds.add(needId);
      byId.set(fact.id, row);
    };
    for (const need of needs) for (const fact of this.candidatesFor(view, need.id, state.step)) addFact(fact, need.id);
    const poolFacts = state.rollingPool?.snapshot?.({ includeFacts: true }) ?? [];
    for (const entry of poolFacts) {
      if (entry.status === "expired" || entry.status === "superseded") continue;
      addFact(entry.fact ?? entry, entry.needId ?? null);
    }
    for (const fact of state.opportunityFacts?.values?.() ?? []) addFact(fact, null);
    for (const entry of selection?.abstained ?? []) {
      for (const rejected of entry.rejected ?? []) addFact(rejected.fact ?? rejected, entry.need ?? null);
    }
    const all = [...byId.values()];
    const keyEvidence = /反例|撤回|未验证|未证实|不能|无法|限制|仅当|前提|失败|不支持|冲突|否证|未知|上限|边界|栅格/.test(JSON.stringify(all.map((row) => row.fact.statement)));
    all.sort((a, b) => {
      const score = (row) => {
        const text = String(row.fact.statement ?? "");
        const lexical = bigramContainment(needs.map((n) => n.question).join(" "), text);
        return lexical + (keyEvidence && /\u53cd\u4f8b|\u64a4\u56de|\u672a\u9a8c\u8bc1|\u4e0d\u80fd|\u65e0\u6cd5|\u9650\u5236|\u5931\u8d25|\u4e0d\u652f\u6301|\u51b2\u7a81|\u5426\u8bc1|\u4e0a\u9650|\u8fb9\u754c|\u6805\u683c/.test(text) ? 0.3 : 0);
      };
      return score(b) - score(a);
    });
    const selectedRows = all.slice(0, Math.max(8, Number(this.config.tier2?.jointMaxCandidates ?? 24)));
    const candidates = selectedRows.map(({ fact, needIds }) => ({
      ...fact,
      needIds: [...needIds]
    }));
    const visibleContext = [];
    for (const rec of state.injections?.values?.() ?? []) {
      for (const fact of rec.facts ?? []) if (fact?.statement) visibleContext.push({ fact_id: fact.id, statement: fact.statement });
    }
    for (const row of state.activeRecall?.values?.() ?? []) {
      if (row?.statement) visibleContext.push({ fact_id: row.factId ?? row.nativeId ?? null, statement: row.statement });
    }
    const caseRecord = {
      id: [state.sessionId, payload.turn, payload.step, needs.map((n) => n.id).join(",")].join(":"),
      taskContext: {
        primary_goal: state.taskModel?.primaryGoal ?? state.taskSummary ?? "",
        task_generation: state.taskModel?.taskGeneration ?? state.taskGeneration ?? 0,
        current_step: state.taskModel?.currentStep ?? "",
        plan: (state.taskModel?.executionPlan ?? []).slice(0, 8).map((row) => row.text),
        recent_tools: (state.recentTools ?? []).slice(-5).map((row) => ({ tool: row.tool, outcome: row.outcome, summary: String(row.text ?? "").slice(0, 240) })),
        constraints: state.taskModel?.constraints ?? []
      },
      decisionContext: state.decisionFrame ? {
        objective: state.decisionFrame.objective,
        pending: state.decisionFrame.pendingDecision,
        status: state.decisionFrame.status,
        known: state.decisionFrame.known,
        missing: state.decisionFrame.missing
      } : null,
      visibleContext: visibleContext.slice(-12),
      needs: needs.map((need) => ({
        id: need.id, question: need.question, kind: need.kind, gap: need.gap?.type ?? null,
        blocking: need.blocking === true, focus: need.structure?.focus ?? null,
        requiredAttribute: need.structure?.requiredAttribute ?? null,
        taskGeneration: need.taskGeneration ?? 0
      })),
      candidates,
      l1: {
        decision: selection?.decision ?? "unknown",
        groups: (selection?.groups ?? []).map((group) => ({ need: group.need?.id ?? null, fact_ids: (group.facts ?? []).map((fact) => fact.id) })),
        abstained: (selection?.abstained ?? []).slice(0, 8).map((row) => ({ need: row.need, reason: row.reason })),
        rejected: (selection?.rejected ?? []).slice(0, 8).map((row) => ({ need: row.need ?? null, reason: row.reason ?? null }))
      }
    };
    try {
      this.budget.reserveTier2(state.sessionId, payload.turn, payload.step);
    } catch (error) {
      this.loggers.failures.write("tier2_joint_budget_exhausted", { sessionId: state.sessionId, error: String(error?.message ?? error) });
      return { changed: false, skipped: "budget" };
    }
    const verdict = await this.assessor.assessJoint({ caseRecord });
    const record = {
      at: new Date().toISOString(), caseId: caseRecord.id, step: payload.step, turn: payload.turn,
      l1: caseRecord.l1, verdict: verdict.ok === null ? { ok: null, reason: verdict.reason, detail: verdict.detail } : {
        need: verdict.need, covered: verdict.covered, applicability: verdict.applicability,
        action: verdict.action, selectedFactIds: verdict.selectedFactIds, targetNeedId: verdict.targetNeedId,
        risk: verdict.risk, confidence: verdict.confidence, evidence: verdict.evidence,
        abstainReason: verdict.abstainReason, method: verdict.method, usage: verdict.usage, cached: verdict.cached
      },
      selected: [], hardGate: null
    };
    state.jointAssessments ??= [];
    state.jointAssessments.push(record);
    while (state.jointAssessments.length > 32) state.jointAssessments.shift();
    if (verdict.ok === null) {
      this.loggers.decisions.write("tier2_joint_unknown", { sessionId: state.sessionId, caseId: caseRecord.id, reason: verdict.reason, detail: verdict.detail });
      return { changed: false, record, skipped: "unknown" };
    }
    this.loggers.decisions.write("tier2_joint_assessed", {
      sessionId: state.sessionId, caseId: caseRecord.id, step: payload.step, turn: payload.turn,
      need: verdict.need, covered: verdict.covered, applicability: verdict.applicability,
      action: verdict.action, selected: verdict.selectedFactIds, targetNeed: verdict.targetNeedId,
      confidence: verdict.confidence, risk: verdict.risk, evidence: verdict.evidence,
      abstainReason: verdict.abstainReason, l1Decision: selection?.decision ?? null,
      l1Abstained: (selection?.abstained ?? []).map((row) => row.reason).slice(0, 6),
      usage: verdict.usage ?? null
    });
    if (verdict.action === "abstain" && (verdict.need === "no" || verdict.covered === "yes") && selection?.groups?.length) {
      this.loggers.decisions.write("tier2_joint_suppressed_l1", {
        sessionId: state.sessionId, caseId: caseRecord.id, groups: selection.groups.length,
        reason: verdict.abstainReason ?? "l2_abstain"
      });
      return { changed: true, record, suppress: true, skipped: null };
    }
    if (!["supplement", "cue"].includes(verdict.action) || !verdict.selectedFactIds.length) {
      return { changed: false, record, skipped: "no_selection" };
    }
    for (const factId of verdict.selectedFactIds) {
      const row = byId.get(factId);
      if (!row) continue;
      const fact = row.fact;
      const targetIds = verdict.targetNeedId ? [verdict.targetNeedId] : [...row.needIds];
      if (!targetIds.length && needs.length === 1) targetIds.push(needs[0].id);
      for (const needId of targetIds) {
        const need = needs.find((n) => n.id === needId);
        if (!need) continue;
        const coverage = {
          covers: true, confidence: verdict.confidence, method: "tier2_joint",
          allowEntityOverride: true, caseId: caseRecord.id,
          evidence: verdict.evidence ?? [], risk: verdict.risk
        };
        fact.semanticCoverageByNeed = { ...(fact.semanticCoverageByNeed ?? {}), [needId]: coverage };
        // The same logical fact can exist as different object instances in the
        // pool and the per-need candidate list. Apply the L2 verdict to every
        // instance, otherwise select() may keep the instance that has no coverage.
        for (const candidateEntry of view.candidates.values()) {
          for (const existing of candidateEntry.facts ?? []) {
            if (existing.id !== fact.id) continue;
            existing.semanticCoverageByNeed = { ...(existing.semanticCoverageByNeed ?? {}), [needId]: coverage };
          }
        }
        const entry = view.candidates.get(needId) ?? { facts: [], source: "tier2_joint" };
        if (!entry.facts.some((item) => item.id === fact.id)) entry.facts.push(fact);
        view.candidates.set(needId, entry);
      }
      record.selected.push({ factId, needIds: targetIds });
    }
    this.loggers.decisions.write("tier2_joint_overlay", {
      sessionId: state.sessionId, caseId: caseRecord.id, action: verdict.action,
      selected: record.selected, targetNeed: verdict.targetNeedId
    });
    return { changed: true, record, suppress: false, skipped: null };
  }

    expandGraphCandidates(view, state) {
    const added = {};
    for (const need of view.needs.values()) {
      if (need.status !== "open") continue;
      const entry = view.candidates.get(need.id);
      if (!entry?.facts?.length) continue;
      const allowed = this.graphEdgesFor(need.kind);
      const have = new Set(entry.facts.map((f) => f.id));
      let count = 0;
      for (const seed of [...entry.facts]) {
        if (count >= 4) break;
        const expansion = view.graph.expand(seed.id, { depth: 1, maxNodes: 8, maxEdges: 16 });
        for (const edge of expansion.edges) {
          if (!allowed.has(edge.type)) continue;
          const next = view.graph.get(edge.to);
          if (!next || have.has(next.id)) continue;
          if (entry.facts.length >= this.config.limits.maxCandidates) break;
          entry.facts.push(next);
          have.add(next.id);
          count++;
        }
      }
      if (count) added[need.id] = count;
    }
    if (Object.keys(added).length) {
      this.loggers.decisions.write("graph_expansion", { sessionId: state.sessionId, added });
    }
    return added;
  }
  /**
   * Independent fact-level retrieval. It must not depend on the topic Top-K:
   * the local hybrid index is preloaded from a frozen/derived registry and is
   * queried directly, exactly like the Fact API path. Topic facts are still
   * upserted first so the index tracks newly seen revisions.
   */
  async fetchFactIndexCandidates({ state, need, query, seedFacts = null, signal = null }) {
    if (!this.factIndex) return [];
    try {
      const changed = seedFacts?.length ? this.factIndex.upsert(seedFacts) : null;
      const fi = this.config.retrieval.factIndex;
      const wantVectors = fi.mode === "dense" || fi.mode === "hybrid";
      if (wantVectors && this.factIndex.embedder) await this.factIndex.ensureVectors();
      const indexed = await this.factIndex.search({ query, mode: fi.mode, limit: this.config.limits.maxCandidates });
      this.loggers.decisions.write("fact_index_query", {
        sessionId: state.sessionId, need: need.id, mode: fi.mode,
        indexed: this.factIndex.size, changed: changed?.changedIds?.length ?? 0,
        returned: indexed.facts.length, counts: indexed.counts,
        denseUnavailable: indexed.denseUnavailable, durationMs: indexed.durationMs
      });
      return indexed.facts.map((fact) => ({ ...fact, origin: fact.origin ?? "fact-index" }));
    } catch (error) {
      this.loggers.failures.write("fact_index_failed", { need: need.id, error: String(error?.message ?? error) });
      return [];
    }
  }
  /** Track the newest KSC revisions seen from the authoritative read path. A
   * cached candidate that predates a later fetch is rejected by validityGate. */
  recordFactApiRevisions(state, facts) {
    for (const fact of facts ?? []) {
      const ksc = kscFromFact(fact);
      if (!ksc) continue;
      if (ksc.assertionRevision && fact.id) state.assertionRevisions.set(fact.id, String(ksc.assertionRevision));
      const sourceUri = fact.sourceUri ?? fact.source_uri ?? null;
      // Source revisions are only comparable within one retrieval origin. The
      // registry snapshot and the live topic can legitimately have different
      // revisions for the same URI; comparing them would reject the newer topic.
      const sourceKey = sourceUri ? `${fact.origin === "fact-api" ? "fact-api" : "topic"}|${sourceUri}` : null;
      if (ksc.sourceRevision && sourceKey) state.sourceRevisions.set(sourceKey, String(ksc.sourceRevision));
      if (ksc.relationRevision) state.relationRevision = String(ksc.relationRevision);
    }
  }
  /**
   * A successor may be returned before Memory Ops commits the relation. In that
   * case it is not "current": it is explicitly conditional (eligibility
   * status=conditional) or unknown. Conditional is allowed; definite is not.
   * Ineligible/retracted/unavailable successors are never used.
   */
  usableSuccessor(fact) {
    const lifecycle = String(fact?.lifecycleStatus ?? "").toLowerCase();
    if (lifecycle === "current" || lifecycle === "active" || lifecycle === "validated") return true;
    const eligibility = String(fact?.eligibilityStatus ?? "").toLowerCase();
    const resolution = String(fact?.ksc?.resolutionStatus ?? "").toLowerCase();
    if (eligibility !== "conditional") return false;
    return !["retracted", "invalid", "not_found", "stale_snapshot", "unavailable"].includes(resolution);
  }
  /**
   * A current query may only recall an old fact whose successor is available.
   * Resolve at most two knowledge keys per need through the read-only KSC
   * current route; the result still runs through the same validity gate.
   */
  async resolveFactApiSuccessors({ state, need, facts = [], scopeUri = null, timeoutMs = null, signal = null }) {
    if (!this.factApi || this.factApi.apiVersion !== "v2" || !facts.length) return [];
    const keys = new Map();
    for (const fact of facts) {
      const key = fact.ksc?.knowledgeKey ?? null;
      const lifecycle = String(fact.lifecycleStatus ?? "").toLowerCase();
      const stale = ["superseded", "outdated", "retired", "historical", "expired"].includes(lifecycle)
        || (fact.ksc?.supersession?.supersededBy?.length ?? 0) > 0;
      if (key && stale && !keys.has(key)) keys.set(key, fact);
      if (keys.size >= 2) break;
    }
    const out = [];
    for (const [key] of keys) {
      try {
        const payload = await this.factApi.assertionCurrent(key, { timeoutMs, signal });
        const converted = this.factApi.toFactsV2(payload, { scopeUri: scopeUri ?? this.config.scope.scopeUri, generation: this.factApi.lastHealth?.generation ?? null });
        for (const fact of converted.facts) {
          if (this.usableSuccessor(fact)) {
            out.push(fact);
            state.successorsByKey.set(key, fact);
          }
        }
      } catch (error) {
        this.loggers.failures.write("fact_api_successor_failed", {
          sessionId: state.sessionId, need: need.id, key, error: String(error?.message ?? error), fallback: "old_fact_rejected"
        });
      }
    }
    return out;
  }
  /**
   * Topic recall can return a stale fact while Fact API search returns nothing
   * (the query may name the old value). Resolve up to two Topic facts by URI
   * and local id, then follow the KSC successor. The old candidate is kept and
   * still goes through the validity gate; this path never fabricates a current
   * fact or bypasses scope/revision checks.
   */
  async resolveTopicSuccessors({ state, need, facts = [], scopeUri = null, timeoutMs = null, signal = null }) {
    if (!this.factApi || this.factApi.apiVersion !== "v2") return [];
    if (this.config.retrieval.factApi.resolveTopicSuccessors === false) return [];
    const candidates = facts
      .filter((fact) => fact.origin !== "fact-api" && fact.sourceUri && fact.nativeId)
      .slice(0, 2);
    if (!candidates.length) return [];
    const cfg = this.config.retrieval.factApi;
    const effectiveTimeout = Math.min(cfg.timeoutMs, timeoutMs ?? cfg.timeoutMs);
    const effectiveScope = scopeUri ?? this.config.scope.scopeUri;
    const out = [];
    const seen = new Set();
    for (const candidate of candidates) {
      try {
        const resolved = await this.factApi.resolve(candidate.sourceUri, candidate.nativeId, {
          timeoutMs: effectiveTimeout, signal, scopeUri: effectiveScope
        });
        const old = resolved?.facts?.[0] ?? null;
        if (!old) {
          this.loggers.decisions.write("fact_api_topic_resolve_unresolved", {
            sessionId: state.sessionId, need: need.id, topicUri: candidate.sourceUri, localFactId: candidate.nativeId
          });
          continue;
        }
        const lifecycle = String(old.lifecycleStatus ?? "").toLowerCase();
        const stale = ["superseded", "outdated", "retired", "historical", "expired"].includes(lifecycle)
          || (old.ksc?.supersession?.supersededBy?.length ?? 0) > 0;
        if (!stale) {
          this.loggers.decisions.write("fact_api_topic_resolve_current", {
            sessionId: state.sessionId, need: need.id, topicUri: candidate.sourceUri, localFactId: candidate.nativeId,
            assertionId: old.id, lifecycle
          });
          continue;
        }
        // The Topic row predates KSC and therefore carries no lifecycle. The
        // resolve response proves it is stale; attach that provenance to the
        // candidate so the validity gate can reject it instead of treating an
        // old topic line as merely "unknown". This mutates the candidate only,
        // never the authoritative Topic document.
        candidate.ksc = old.ksc ?? null;
        candidate.lifecycleStatus = old.lifecycleStatus ?? candidate.lifecycleStatus ?? null;
        candidate.lifecycleBasis = old.lifecycleBasis ?? candidate.lifecycleBasis ?? null;
        candidate.eligibilityStatus = old.eligibilityStatus ?? candidate.eligibilityStatus ?? null;
        candidate.riskOverlay = old.riskOverlay ?? candidate.riskOverlay ?? null;
        candidate.factUid = old.factUid ?? candidate.factUid ?? null;
        const key = old.ksc?.knowledgeKey ?? null;
        if (!key) {
          this.loggers.decisions.write("fact_api_topic_successor_unkeyed", {
            sessionId: state.sessionId, need: need.id, assertionId: old.id, lifecycle
          });
          continue;
        }
        const payload = await this.factApi.assertionCurrent(key, { timeoutMs: effectiveTimeout, signal });
        const converted = this.factApi.toFactsV2(payload, {
          scopeUri: effectiveScope, generation: this.factApi.lastHealth?.generation ?? null
        });
        const current = (converted.facts ?? []).filter((fact) => this.usableSuccessor(fact));
        if (!current.length) {
          this.loggers.decisions.write("fact_api_topic_successor_unavailable", {
            sessionId: state.sessionId, need: need.id, assertionId: old.id, knowledgeKey: key
          });
          continue;
        }
        for (const fact of current.slice(0, 1)) {
          state.successorsByKey.set(key, fact);
          if (!seen.has(fact.id)) { seen.add(fact.id); out.push(fact); }
        }
        this.loggers.decisions.write("fact_api_topic_successor_resolved", {
          sessionId: state.sessionId, need: need.id, topicUri: candidate.sourceUri, localFactId: candidate.nativeId,
          knowledgeKey: key, oldAssertionId: old.id, oldLifecycle: lifecycle,
          currentAssertionIds: current.map((fact) => fact.id)
        });
      } catch (error) {
        this.loggers.failures.write("fact_api_topic_successor_failed", {
          sessionId: state.sessionId, need: need.id, topicUri: candidate.sourceUri, localFactId: candidate.nativeId,
          error: String(error?.message ?? error), fallback: "keep_old_candidate_for_validity_gate"
        });
      }
    }
    return out;
  }
  async fetchFactApiCandidates({ state, need, query, signal = null, timeoutMs = null, sync = false, scopeUri = null }) {
    if (!this.factApi) return [];
    if (this.factApi.apiVersion === "v1" && !state.factApiV1Degraded) {
      state.factApiV1Degraded = true;
      this.loggers.decisions.write("fact_api_v1_degraded", {
        sessionId: state.sessionId, need: need.id,
        missing: ["knowledgeValidity", "assertionSearch", "currentResolution", "history", "successor", "eligibility", "relations", "risk"],
        note: "v1 keeps compatibility only; validity/lifecycle/eligibility are unknown, not current"
      });
    }
    const cfg = this.config.retrieval.factApi;
    const effectiveTimeout = Math.min(cfg.timeoutMs, timeoutMs ?? cfg.timeoutMs, sync ? this.config.budgets.syncBudgetMs : cfg.timeoutMs);
    try {
      const apiResult = await this.factApi.searchFacts({ query, limit: cfg.maxFacts, timeoutMs: effectiveTimeout, signal, includeHistorical: isHistoricalQuery(need.question ?? ""), ...(scopeUri ? { scopeUri } : {}) });
      this.recordFactApiRevisions(state, apiResult.facts);
      if (this.factApi?.lastHealth?.riskRevision) state.factApiRiskRevision = String(this.factApi.lastHealth.riskRevision);
      this.loggers.decisions.write("fact_api_query", {
        sessionId: state.sessionId, need: need.id, scopeUri: scopeUri ?? this.config.scope.scopeUri, returned: apiResult.facts.length,
        refused: (apiResult.refused ?? []).slice(0, 8), total: apiResult.total, truncated: apiResult.truncated,
        apiVersion: this.factApi.lastHealth?.apiVersion ?? null,
        relationRevision: this.factApi.lastHealth?.relationRevision ?? null,
        corpusCompleteness: this.factApi.lastHealth?.corpusCompleteness ?? null,
        generation: this.factApi.lastHealth?.generation ?? null,
        // Record which assertions came back, not just how many: without the
        // identities an audit cannot tell whether v2 supplied a candidate or
        // whether a base Topic fact won selection.
        facts: apiResult.facts.slice(0, 10).map((f) => ({
          id: f.id, nativeId: f.nativeId ?? null, uri: f.sourceUri ?? null,
          lifecycle: f.lifecycleStatus ?? null, eligibility: f.eligibilityStatus ?? null,
          origin: f.origin ?? null
        }))
      });
      const resolved = await this.resolveFactApiSuccessors({ state, need, facts: apiResult.facts, scopeUri, timeoutMs: effectiveTimeout, signal });
      if (resolved.length) {
        this.recordFactApiRevisions(state, resolved);
        this.loggers.decisions.write("fact_api_successor_resolved", {
          sessionId: state.sessionId, need: need.id, returned: resolved.length,
          facts: resolved.map((f) => ({ id: f.id, nativeId: f.nativeId, lifecycle: f.lifecycleStatus, key: f.ksc?.knowledgeKey ?? null }))
        });
      }
      return [...apiResult.facts, ...resolved];
    } catch (error) {
      this.loggers.failures.write("fact_api_failed", {
        sessionId: state.sessionId, need: need.id, error: String(error?.message ?? error),
        code: error?.details?.code ?? null, generation: this.factApi.lastHealth?.generation ?? null, fallback: "topic"
      });
      return [];
    }
  }
  async recallFor({ state, view, need, mode, reason, sync = false, budgetMs = null }) {
    if (!this.runtimeEnabled(state)) {
      this.loggers.decisions.write("runtime_injection_retrieval_suppressed", {
        sessionId: state.sessionId, need: need?.id ?? null, reason, why: "runtime_off", sync
      });
      return { facts: [], result: { route: null, items: [], documents: [], errors: ["runtime_injection_off"], degraded: true } };
    }
    // Per-run automatic retrieval cap. This is enforced at the retrieval entry,
    // not inferred after the run; active recall has its own turn cap.
    const maxRunRetrievals = Number(this.config.budgets?.maxRunRetrievals ?? 0);
    if (maxRunRetrievals > 0) {
      state.autoRetrievals = Number(state.autoRetrievals ?? 0);
      if (state.autoRetrievals >= maxRunRetrievals) {
        this.loggers.decisions.write("recall_skipped", {
          sessionId: state.sessionId, need: need?.id ?? null, reason: "run_retrieval_cap",
          used: state.autoRetrievals, max: maxRunRetrievals
        });
        return { facts: [], result: { route: null, items: [], documents: [], errors: ["run_retrieval_cap"], degraded: true } };
      }
      state.autoRetrievals += 1;
      this.loggers.decisions.write("recall_used", {
        sessionId: state.sessionId, need: need?.id ?? null, used: state.autoRetrievals, max: maxRunRetrievals, reason
      });
    }
    this.runtimeInjection.markRetrieval(this.runtimeGateKey(state), {
      needId: need?.id ?? null, reason, source: "recall", sync
    });
    const startedAt = Date.now();
    const { buildQuery } = await import("../need/query.mjs");
    const query = buildQuery(need, { decisionFrame: state.decisionFrame });
    const scopePlan = resolveEffectiveScopes({ config: this.config, need, frame: state.decisionFrame });
    need.effectiveScopeUris = scopePlan.scopes.map((s) => s.scopeUri);
    if (scopePlan.multiProject) {
      this.loggers.decisions.write("effective_scopes", {
        sessionId: state.sessionId, need: need.id,
        scopes: scopePlan.scopes.map((s) => ({ project: s.project, scopeUri: s.scopeUri, basis: s.basis })),
        denied: scopePlan.denied
      });
    }
    const timeoutMs = sync ? (budgetMs ?? this.config.budgets.syncBudgetMs) : this.config.openviking.timeoutMs;
    const deadline = sync ? Date.now() + timeoutMs : null;
    const overBudget = () => Boolean(deadline && Date.now() > deadline);
    let result;
    if (scopePlan.scopes.length === 1) {
      result = await this.router.recall({ query, sessionId: state.sessionId, needId: need.id, sync, timeoutMs });
    } else {
      const items = [];
      const documents = [];
      const errors = [];
      const routes = [];
      for (const scope of scopePlan.scopes) {
        if (overBudget()) break;
        const part = await this.router.withScope(scope.scopeUri).recall({ query, sessionId: state.sessionId, needId: need.id, sync, timeoutMs });
        routes.push(part.route);
        items.push(...part.items);
        documents.push(...part.documents);
        errors.push(...part.errors);
      }
      result = { route: routes.join("+"), items, documents, errors, degraded: documents.length === 0 };
    }
    // A synchronous result that arrived after the shared Initial Recall
    // deadline is not a completed candidate. Keeping it would let a slow
    // backend inject unverified knowledge into the same first request the
    // budget was meant to protect.
    const timedOut = overBudget();
    if (timedOut) {
      result = { ...result, items: [], documents: [], errors: [...(result.errors ?? []), "sync_deadline_elapsed"], degraded: true, timedOut: true };
    }
    this.loggers.failures.write("recall_result", {
      needId: need.id, sync, route: result.route, items: result.items.length,
      documents: result.documents.length, degraded: Boolean(result.degraded), errors: result.errors,
      timedOut, scopes: need.effectiveScopeUris, durationMs: Date.now() - startedAt
    });
    this.runtimeExplain.recordRecall(this.runtimeGateKey(state), {
      needId: need.id, need, reason, source: "recall", sync,
      route: result.route ?? null, durationMs: Date.now() - startedAt,
      error: Array.isArray(result.errors) && result.errors.length ? result.errors.join("; ") : null
    });
    rememberTopicUris(state, result.items);
    let facts = factsFromDocuments(result.documents, { need, decisionFrame: state.decisionFrame, config: this.config });
    if (this.factIndex && !overBudget()) {
      const indexedFacts = await this.fetchFactIndexCandidates({ state, need, query, seedFacts: facts });
      if (indexedFacts.length) facts = mergeRanked(facts, indexedFacts, { max: this.config.limits.maxCandidates, need, decisionFrame: state.decisionFrame, config: this.config, extraOrigin: "fact-index" });
    }
    let apiFacts = [];
    if (overBudget()) {
      this.loggers.decisions.write("sync_budget_elapsed", {
        sessionId: state.sessionId, needId: need.id, reason, budgetMs: timeoutMs, elapsedMs: Date.now() - startedAt
      });
    } else if (scopePlan.scopes.length === 1) {
      apiFacts = await this.fetchFactApiCandidates({ state, need, query, sync });
    } else {
      for (const scope of scopePlan.scopes) {
        apiFacts.push(...await this.fetchFactApiCandidates({ state, need, query, sync, scopeUri: scope.scopeUri }));
      }
    }
    const factApiGeneration = this.factApi?.lastHealth?.generation ?? null;
    if (factApiGeneration) this.applyFactApiGeneration(state, view, factApiGeneration);
    if (apiFacts.length) {
      facts = mergeRanked(facts, apiFacts, { max: this.config.limits.maxCandidates, need, decisionFrame: state.decisionFrame, config: this.config });
    } else if (!overBudget() && this.factApi?.apiVersion === "v2" && this.config.retrieval.factApi.resolveTopicSuccessors !== false) {
      // Only Topic/FactIndex candidates exist. Follow KSC successors for at
      // most two of them so an old Topic value is not the only candidate.
      const resolvedSuccessors = await this.resolveTopicSuccessors({
        state, need, facts, timeoutMs: sync ? this.config.budgets.syncBudgetMs : null
      });
      if (resolvedSuccessors.length) {
        this.recordFactApiRevisions(state, resolvedSuccessors);
        facts = mergeRanked(facts, resolvedSuccessors, { max: this.config.limits.maxCandidates, need, decisionFrame: state.decisionFrame, config: this.config });
      }
    }
    this.indexFacts(view, facts);
    const existing = view.candidates.get(need.id)?.facts ?? [];
    const merged = mergeRanked(existing, facts, { max: this.config.limits.maxCandidates, need, decisionFrame: state.decisionFrame, config: this.config });
    this.logFactRanking(need, facts, state);
    view.candidates.set(need.id, {
      needId: need.id,
      facts: merged,
      readyAt: Date.now(),
      createdAtStep: state.step,
      expiresAtStep: state.step + this.config.injection.pendingTtlSteps + 2,
      route: result.route,
      degraded: result.degraded,
      errors: result.errors
    });
    this.noteActivation({ state, facts: merged, need, mode, lane: sync ? "task" : "local", source: reason });
    return { facts: merged, result };
  }
  refreshDecisionFrame(state, stimulus, view, { log = false } = {}) {
    if (!this.config.decision.enabled) {
      state.decisionFrame = null;
      return null;
    }
    const frame = updateDecisionFrame({ state, stimulus, openNeeds: view.needs.values(), knownFacts: [], epoch: state.epoch });
    if (log) this.loggers.decisions.write("decision_frame", summarizeDecisionFrame(frame));
    return frame;
  }
  poolFor(state, mode) {
    if (!state) return null;
    return mode === "shadow" ? (state.shadowActivationPool ?? null) : (state.activationPool ?? null);
  }

  activationSignals({ state, fact, source = "unknown", need = null }) {
    const taskText = state.taskFrame?.question ?? state.taskSummary ?? "";
    const task = taskText ? bigramContainment(taskText, fact?.statement ?? "") : 0;
    const localText = state.recentTools?.at(-1)?.text ?? state.lastObservation?.text ?? "";
    const local = localText ? bigramContainment(localText, fact?.statement ?? "") : 0;
    const actualEntities = new Set((state.entities ?? []).values());
    const entityHit = (fact?.entities ?? []).some((e) => actualEntities.has(e) || String(fact?.statement ?? "").toLowerCase().includes(String(e).toLowerCase()));
    const decision = need?.decision?.id && state.decisionFrame?.decisionKey === need.decision.id ? 0.8 : 0;
    const dependency = Array.isArray(fact?.dependsOn) && fact.dependsOn.length ? 0.6 : 0;
    return {
      task, local, entity: entityHit ? 0.8 : 0, decision, dependency,
      known: state.sessionKnowledge?.isKnown?.(fact) ? 1 : 0,
      redundancy: 0,
      stale: 0,
      source,
      sourceClass: activationSourceClass(source)
    };
  }

  reflex2On() {
    return this.config.reflex2?.enabled === true;
  }
  observeTaskModelUser(state, text, messageId = null) {
    if (!state?.taskModel) return null;
    const raw = String(text ?? "");
    const flat = normalizeSpace(raw);
    if (!flat || flat === state.reflex2LastUserText) return null;
    state.reflex2LastUserText = flat;
    // Keep the raw newlines/headings: the task-book section parser needs them.
    const snapshot = state.taskModel.applyUserMessage(raw, { messageId, at: new Date().toISOString() });
    this.loggers.decisions.write("reflex2_task_model_user", {
      sessionId: state.sessionId, version: snapshot.version,
      semanticVersion: snapshot.semanticVersion ?? null,
      taskGeneration: snapshot.taskGeneration ?? state.taskModel.taskGeneration ?? 0,
      goalChars: snapshot.primaryGoal.length,
      entities: snapshot.entities.length, openQuestions: snapshot.openQuestions.length
    });
    return snapshot;
  }
  observeTaskModelAssistant(state, message, plan = null) {
    if (!this.reflex2On() || !state?.taskModel) return null;
    const snapshot = state.taskModel.applyAssistantMessage(message, { messageId: message?.id ?? null, plan });
    this.loggers.decisions.write("reflex2_task_model_assistant", {
      sessionId: state.sessionId, version: snapshot.version, planSteps: snapshot.executionPlan.length,
      currentStep: snapshot.currentStep.slice(0, 120)
    });
    return snapshot;
  }
  ingestRollingCandidates(state, facts = [], { origin = "active", needId = null, step = 0, epoch = 0, source = "recall" } = {}) {
    if (!this.reflex2On() || !state?.rollingPool) return 0;
    if (needId) {
      const need = state.needs.get(needId);
      const generation = state.taskModel?.taskGeneration ?? state.taskGeneration ?? 0;
      if (!need || (need.status !== "open" && need.status !== "partially_satisfied")
        || (need.taskGeneration ?? 0) !== generation) {
        this.loggers.decisions.write("recall_stale_dropped", {
          sessionId: state.sessionId, need: needId, step, origin,
          needStatus: need?.status ?? "missing",
          needGeneration: need?.taskGeneration ?? null, taskGeneration: generation,
          facts: facts.length
        });
        return 0;
      }
    }
    // P5: a recall result is a ranked batch, not a dump into a 32-entry cache.
    // Rank first, take a bounded head, and enforce once at the end. Adding 64
    // candidates one at a time ran the soft-limit eviction 64 times per query,
    // which is where added/merged/expired/evicted churn came from.
    const limit = Math.max(1, Number(this.config.reflex2?.poolIngestPerBatch ?? 8));
    const question = state.needs.get(needId)?.question ?? "";
    const scored = [];
    const seen = new Set();
    for (const fact of facts) {
      if (!fact?.statement) continue;
      const key = candidateFactKey(fact);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const relevance = needId ? Math.max(0.2, bigramContainment(question, fact.statement)) : 0.2;
      scored.push({ fact, relevance });
    }
    scored.sort((a, b) => b.relevance - a.relevance);
    const head = scored.slice(0, limit);
    // Bounded protection: a counterexample/limit/condition fact outside the
    // lexical head can be exactly the evidence the decision needs. Keep a
    // small protected quota per batch instead of dropping it silently.
    const protectLimit = Math.max(0, Number(this.config.reflex2?.poolProtectPerBatch ?? 8));
    const PROTECT_GAPS = new Set(["counterexample", "condition", "parameter"]);
    const tail = protectLimit && scored.length > limit ? scored.slice(limit) : [];
    const isKeyEvidence = ({ fact }) => /(反例|撤回|未验证|未证实|不能|无法|限制|仅当|前提|失败|不支持|冲突|否证|未知)/.test(String(fact.statement ?? ""));
    // All key evidence is protected from soft-limit eviction; the gap-type
    // quota stays bounded. Hard limits still apply.
    const keyProtected = tail.filter(isKeyEvidence);
    const gapProtected = tail
      .filter((row) => !isKeyEvidence(row) && (row.fact.answersGap ?? []).some((gap) => PROTECT_GAPS.has(gap)))
      .slice(0, protectLimit);
    const protectedFacts = [...keyProtected, ...gapProtected];
    let added = 0;
    for (const { fact, relevance } of [...head, ...protectedFacts]) {
      const entry = state.rollingPool.add(fact, {
        origin, needId, relevance, status: "retrieved", contextEpoch: epoch,
        why: protectedFacts.some((row) => row.fact === fact) ? "protected_key_evidence" : source,
        protected: keyProtected.some((row) => row.fact === fact),
        step, at: new Date().toISOString(), enforce: false
      });
      if (entry) added++;
    }
    if (added) state.rollingPool.enforce(step);
    return added;
  }
  async associateHistoricalForTask(state, { step = 0 } = {}) {
    if (!this.reflex2On() || !this.sessionArchive) return null;
    const generation = state.taskModel?.taskGeneration ?? state.taskGeneration ?? 0;
    if (state.historicalAssociation?.taskGeneration === generation) return state.historicalAssociation;
    const task = state.taskModel;
    const taskText = task?.taskText?.() ?? task?.primaryGoal ?? state.taskSummary ?? "";
    const entities = [...(task?.entities ?? [])].slice(0, 16);
    const project = this.config.scope.project ?? "";
    let result = null;
    try {
      result = await this.sessionArchive.search({ taskText, entities, project, taskGeneration: generation, limit: this.config.reflex2.historical.topSessions });
    } catch (error) {
      state.historicalAssociation = {
        schema: "reflex2.session-association.v1", status: "failed", taskGeneration: generation,
        at: new Date().toISOString(), sessions: [], facts: [], unresolved: [], limitations: [String(error?.message ?? error)].slice(0, 4)
      };
      this.loggers.failures.write("reflex2_historical_association_failed", {
        sessionId: state.sessionId, step, taskGeneration: generation, error: String(error?.message ?? error)
      });
      return state.historicalAssociation;
    }
    let added = 0;
    let merged = 0;
    const candidateIds = [];
    for (const row of result.facts ?? []) {
      const fact = row?.fact;
      if (!fact?.statement) continue;
      const lexical = bigramContainment(taskText, fact.statement);
      const relevance = Math.max(0, Math.min(1, Math.max(Number(row.score) || 0, lexical)));
      const existed = state.rollingPool?.get(fact) ?? null;
      const entry = state.rollingPool?.add(fact, {
        origin: "historical_session", needId: null, subGoalId: null,
        relevance, status: "retrieved", contextEpoch: state.epoch,
        why: "historical_session:" + (row.historicalSources?.[0]?.sessionId ?? "unknown"),
        step, at: new Date().toISOString(), historicalSources: row.historicalSources ?? [],
        factEvidence: row.factEvidence ?? null,
        associationIsOriginalEvidence: row.associationIsOriginalEvidence ?? null,
        taskGeneration: generation
      });
      if (entry) {
        candidateIds.push(entry.candidateId);
        if (existed) merged++;
        else added++;
      }
    }
    state.historicalAssociation = {
      schema: result.schema, status: "ready", taskGeneration: generation, at: result.at,
      scannedSessions: result.scannedSessions, selectedSessions: result.selectedSessions,
      sessions: (result.sessions ?? []).map((row) => ({
        sessionId: row.sessionId, score: row.score, title: row.title, updatedAt: row.updatedAt,
        messageCount: row.messageCount, commitCount: row.commitCount,
        archives: row.archives ?? [], topics: (row.topics ?? []).map((topic) => ({ topicUri: topic.topicUri, archiveUri: topic.archiveUri, facts: topic.facts }))
      })),
      candidateIds, candidateCount: candidateIds.length, added, merged,
      unresolved: (result.unresolved ?? []).slice(0, 16),
      limitations: (result.limitations ?? []).slice(0, 16),
      facts: [] // The pool owns bounded fact snapshots; the status view only carries provenance.
    };
    this.loggers.decisions.write("reflex2_historical_association", {
      sessionId: state.sessionId, step, taskGeneration: generation,
      scanned: result.scannedSessions, selected: result.selectedSessions,
      facts: candidateIds.length, added, merged, unresolved: result.unresolved?.length ?? 0,
      limitations: result.limitations ?? []
    });
    return state.historicalAssociation;
  }
  addPredictiveNeeds(state, view, { step = 0, epoch = 0, mode = this.mode, runtimeGateEnabled = false } = {}) {
    if (!this.reflex2On() || !this.config.reflex2.predictiveNeeds || !state?.taskModel) return [];
    // Only a material task-model revision may regenerate predictive Needs.
    // Tool steps and ordinary assistant messages advance version but must not
    // trigger another full predictive recall.
    const version = state.taskModel.semanticVersion ?? state.taskModel.version;
    const generation = state.taskModel.taskGeneration ?? 0;
    if (state.predictiveSemanticVersion === version && state.predictiveTaskGeneration === generation) return [];
    state.predictiveSemanticVersion = version;
    state.predictiveTaskGeneration = generation;
    const generated = generatePredictiveNeeds({
      taskModel: state.taskModel,
      step, epoch,
      maxNeeds: this.config.reflex2.maxPredictiveNeeds
    });
    const added = [];
    // A compound capability judgement is already decomposed into sub-propositions.
    // The old feasibility template duplicates it and can never be covered as a
    // single condition, so it only adds gap_not_covered noise.
    const compound = [...state.needs.values()].find((n) => n.structure?.compound && n.status === "open");
    const compoundFocus = String(compound?.structure?.focus ?? "").toLowerCase();
    for (const need of generated) {
      if (state.needs.has(need.id)) continue;
      if (compound && /^在什么条件下/.test(need.question)
        && (need.entities ?? []).some((e) => String(e).toLowerCase() === compoundFocus)) continue;
      need.taskGeneration = generation;
      if (need.source && typeof need.source === "object") need.source.taskGeneration = generation;
      state.needs.set(need.id, need);
      state.needBasis ??= new Map();
      state.needBasis.set(need.id, { type: "predictive", tool: null, text: need.question ?? "", isError: false, failureClass: null, step, turn: state.turn });
      this.runtimeExplain.recordNeed(this.runtimeGateKey(state), need, state.needBasis.get(need.id), state);
      added.push(need);
      this.loggers.decisions.write("reflex2_predictive_need", {
        sessionId: state.sessionId, needId: need.id, kind: need.kind, question: need.question,
        taskVersion: version, epoch, step
      });
      const poolMatch = state.rollingPool?.candidatesForNeed(need, { limit: 4 }) ?? [];
      if (poolMatch.length) {
        this.loggers.decisions.write("reflex2_predictive_pool_hit", {
          sessionId: state.sessionId, needId: need.id, candidates: poolMatch.map((item) => item.candidateId), step
        });
      } else if (runtimeGateEnabled && mode !== "off") {
        this.scheduleRecall({ state, need, mode, reason: "predictive_task_model" });
      }
    }
    if (added.length) {
      this.loggers.decisions.write("reflex2_predictive_batch", {
        sessionId: state.sessionId, count: added.length, taskVersion: version, step
      });
    }
    return added;
  }
  applyRollingCandidates(state, view, open = [], step = 0) {
    if (!this.reflex2On() || !state?.rollingPool) return 0;
    let applied = 0;
    for (const need of open) {
      if (this.candidatesFor(view, need.id, step).length) continue;
      const matches = state.rollingPool.candidatesForNeed(need, { limit: Math.min(8, this.config.limits.maxCandidates) });
      if (!matches.length) continue;
      const facts = matches.map((item) => item.fact).filter(Boolean);
      if (!facts.length) continue;
      this.indexFacts(view, facts);
      view.candidates.set(need.id, { facts, source: "rolling_pool", expiresAtStep: step + 2 });
      for (const fact of facts) state.rollingPool.mark(fact, "selected", "served:" + need.id);
      applied++;
      this.loggers.decisions.write("reflex2_pool_served", {
        sessionId: state.sessionId, needId: need.id, facts: facts.map((fact) => fact.id), step,
        taskGeneration: state.taskModel?.taskGeneration ?? state.taskGeneration ?? 0,
        candidateEpoch: state.epoch
      });
    }
    return applied;
  }
  /**
   * P4: candidates can reveal knowledge the agent has not asked for yet:
   * retracted conclusions, counter-evidence, stated limits and decision-relevant
   * history. These are recorded as opportunities only. They are never a Need and
   * never injection authority; selection still decides delivery.
   */
  observeCandidateOpportunities(state, open = [], step = 0) {
    if (!this.reflex2On() || !state?.rollingPool) return 0;
    const taskText = state.taskFrame?.question ?? state.taskSummary ?? "";
    state.opportunities ??= [];
    const seen = new Set(state.opportunities.map((row) => row.factKey));
    let added = 0;
    for (const entry of state.rollingPool.entries.values()) {
      if (!["retrieved", "qualified", "selected"].includes(entry.status)) continue;
      const fact = entry.fact ?? {};
      const key = entry.factUid ?? entry.localFactId ?? entry.candidateId;
      if (!key || seen.has(key)) continue;
      const metadata = [...(fact.answersGap ?? []), ...(fact.tags ?? [])].join(" ");
      const lifecycle = String(fact.lifecycleStatus ?? entry.lifecycle ?? "");
      const retracted = ["superseded", "revoked", "expired", "retracted"].includes(lifecycle);
      const counter = /反例|失败|限制|例外|推翻|counterexample|limitation/i.test(metadata);
      const lexical = taskText ? bigramContainment(taskText, entry.statement ?? "") : 0;
      if (!retracted && !counter && lexical < 0.25) continue;
      const reason = retracted ? "retracted_or_updated" : counter ? "counterexample_or_limit" : "decision_relevant";
      state.opportunityFacts ??= new Map();
      state.opportunityFacts.set(key, fact);
      state.opportunities.push({
        factKey: key, factId: fact.id ?? null, nativeId: fact.nativeId ?? null,
        statement: String(entry.statement ?? "").slice(0, 240),
        sourceUri: fact.sourceUri ?? null, lifecycleStatus: lifecycle || null,
        reason, lexical: Number(lexical.toFixed(4)), step, at: new Date().toISOString()
      });
      seen.add(key);
      added++;
      if (added >= 4) break;
    }
    while (state.opportunities.length > 16) state.opportunities.shift();
    if (added) {
      this.loggers.decisions.write("candidate_opportunity", {
        sessionId: state.sessionId, step, added,
        reasons: state.opportunities.slice(-added).map((row) => ({ factId: row.factId, nativeId: row.nativeId, reason: row.reason })),
        note: "proposal only; no Need and no injection authority"
      });
    }
    return added;
  }

  /**
   * P2.3: a candidate opportunity enters the formal Need/selection path only
   * when the fact itself passes grounding for one of its declared gaps. The
   * Need is proposalOnly: selection may evaluate it, but delivery still needs
   * the isolated opportunity-delivery flag.
   */
  admitCandidateOpportunities(state, open = [], step = 0) {
    const cfg = this.config.reflex2?.candidateOpportunity ?? {};
    if (cfg.enabled === false) return 0;
    if (!state?.opportunities?.length) return 0;
    const perTurn = Math.max(0, Number(cfg.maxPerTurn ?? 1));
    const turn = String(state.turn ?? "?");
    state.opportunityAdmissions ??= new Map();
    const used = state.opportunityAdmissions.get(turn) ?? 0;
    if (used >= perTurn) return 0;
    let added = 0;
    for (const row of state.opportunities) {
      if (row.admittedNeedId) continue;
      if (row.decision === "rejected") continue;
      const fact = state.opportunityFacts?.get(row.factKey);
      if (!fact?.statement) continue;
      const entities = [...new Set([...(fact.entities ?? []), ...(state.taskFrame?.entities ?? []).map((e) => e.value ?? e)])].filter(Boolean);
      const focus = entities.find((e) => String(fact.statement).toLowerCase().includes(String(e).toLowerCase()));
      if (!focus) continue;
      const gaps = [...new Set([...(fact.answersGap ?? []), "condition", "counterexample"])];
      let chosen = null;
      for (const gap of gaps) {
        const probe = {
          id: "probe", kind: "knowledge", question: fact.statement, entities: [focus],
          gap: { type: gap }, structure: { focus, requiredAttribute: gap },
          scopeUri: this.config.scope.scopeUri
        };
        try { if (assessGrounding({ need: probe, fact }).ok) { chosen = gap; break; } } catch {}
      }
      if (!chosen) continue;
      const need = createNeed({
        id: state.nextId("need"),
        kind: "knowledge",
        question: "历史知识是否改变当前决策：" + String(fact.statement).slice(0, 120),
        entities: [focus],
        gap: { type: chosen, description: "candidate_opportunity:" + row.reason },
        blocking: false,
        confidence: 0.5,
        ruleId: "P4-OPP",
        epoch: state.epoch,
        step,
        scopeUri: this.config.scope.scopeUri,
        layer: "local",
        origin: "memory_opportunity",
        memoryBasis: { kind: "candidate_opportunity", reason: row.reason, blockingEvidence: false },
        structure: {
          focus,
          requiredAttribute: chosen,
          conditions: fact.conditions ?? [],
          evidenceRequired: "answer",
          goal: state.taskFrame?.question ?? null,
          proposalOnly: true,
          opportunityKey: row.factKey
        },
        source: { type: "potential-need", factKey: row.factKey, reason: row.reason }
      });
      const admitted = this.detector.admit(state, need);
      if (!admitted.admitted) continue;
      state.candidates.set(need.id, { facts: [fact], source: "candidate_opportunity", expiresAtStep: step + 2 });
      row.admittedNeedId = need.id;
      row.decision = "admitted";
      added++;
      state.opportunityAdmissions.set(turn, (state.opportunityAdmissions.get(turn) ?? 0) + 1);
      this.loggers.decisions.write("candidate_opportunity_admitted", {
        sessionId: state.sessionId, step, needId: need.id, factId: fact.id,
        nativeId: fact.nativeId ?? null, reason: row.reason, gap: chosen,
        note: "proposalOnly; selection evaluates, delivery needs the isolated flag"
      });
      if (added >= perTurn) break;
    }
    return added;
  }

  noteActivation({ state, facts = [], need = null, mode, lane = "local", source = "unknown", evidenceId = null }) {
    if (mode !== "off" && this.reflex2On()) {
      const origin = /initial|predictive|pool-warm/i.test(source)
        ? "predictive"
        : need?.source?.kind === "recovery" || need?.kind === "recovery" ? "recovery" : "active";
      this.ingestRollingCandidates(state, facts, {
        origin, needId: need?.id ?? null, step: state.step, epoch: state.epoch, source
      });
    }
    const pool = this.poolFor(state, mode);
    if (!this.config.activationPool.enabled || !pool || mode === "off") return 0;
    let added = 0;
    for (const fact of facts) {
      if (!fact?.statement) continue;
      // One reinforcement per assertion per step. Recall, selection and a
      // repeated callback for the same fact must not compound into a stronger
      // signal just because the same knowledge appeared on several paths.
      const key = candidateFactKey(fact);
      const marker = key ? key + "@" + state.step : null;
      if (marker) {
        if (!state.activationSeen) state.activationSeen = new Map();
        if (state.activationSeen.has(marker)) continue;
        state.activationSeen.set(marker, 1);
        while (state.activationSeen.size > 512) {
          state.activationSeen.delete(state.activationSeen.keys().next().value);
        }
      }
      const signals = this.activationSignals({ state, fact, source, need });
      const result = pool.upsert(fact, signals, {
        step: state.step, lane, source, needId: need?.id ?? null,
        decisionValue: signals.decision, dependency: signals.dependency > 0,
        evidenceId, counterexample: /反例|失败|限制|例外/.test((fact.tags ?? []).join(" "))
      });
      if (result) added++;
    }
    if (added) {
      this.loggers.decisions.write("activation_pool_upsert", {
        sessionId: state.sessionId, step: state.step, lane, source,
        needId: need?.id ?? null, facts: added, pool: mode === "shadow" ? "shadow" : "primary", stats: pool.stats()
      });
    }
    return added;
  }

  observeActivationPool({ state, text, entities = [], mode, evidenceId = null }) {
    const pool = this.poolFor(state, mode);
    if (!this.config.activationPool.enabled || !pool || mode === "off") return 0;
    const hay = normalizeSpace(String(text ?? "")).slice(0, 2000);
    if (hay.length < 4) return 0;
    const wanted = new Set((entities ?? []).map((e) => String(e).toLowerCase()));
    let touched = 0;
    for (const entry of [...pool.entries.values()]) {
      const statement = entry.fact?.statement ?? "";
      const lexical = bigramContainment(hay, statement);
      const entityHit = entry.entities.some((e) => wanted.has(e))
        || [...wanted].some((e) => statement.toLowerCase().includes(e));
      if (lexical < 0.15 && !entityHit) continue;
      const signals = this.activationSignals({ state, fact: entry.fact, source: "tool-observation" });
      signals.local = Math.max(signals.local, lexical, entityHit ? 0.55 : 0);
      pool.upsert(entry.fact, signals, {
        step: state.step, lane: "local", source: "tool-observation",
        decisionValue: signals.decision, dependency: signals.dependency > 0,
        evidenceId, counterexample: entry.counterexample
      });
      touched++;
    }
    if (touched) {
      this.loggers.decisions.write("activation_pool_observed", {
        sessionId: state.sessionId, step: state.step, touched, pool: mode === "shadow" ? "shadow" : "primary", stats: pool.stats()
      });
    }
    return touched;
  }

  matchActivationPool({ state, view, need, mode }) {
    const pool = this.poolFor(state, mode);
    if (!this.config.activationPool.enabled || !pool || mode === "off") return [];
    const existing = this.candidatesFor(view, need.id, state.step);
    if (existing.length) return [];
    const matched = pool.match(need, {
      step: state.step, limit: Math.min(this.config.activationPool.limits.perNeed, this.config.limits.maxCandidates)
    });
    if (!matched.length) return [];
    const facts = matched.map((m) => m.fact);
    this.indexFacts(view, facts);
    view.candidates.set(need.id, {
      needId: need.id, facts, readyAt: Date.now(), createdAtStep: state.step,
      expiresAtStep: state.step + this.config.injection.pendingTtlSteps + 2,
      route: "activation-pool",
      poolScores: matched.map((m) => ({ id: m.fact.id, score: m.score, relevance: m.relevance }))
    });
    this.loggers.decisions.write("activation_pool_hit", {
      sessionId: state.sessionId, needId: need.id, step: state.step,
      pool: mode === "shadow" ? "shadow" : "primary",
      facts: facts.length, top: matched.slice(0, 5).map((m) => ({ id: m.fact.id, score: m.score, relevance: m.relevance }))
    });
    return matched;
  }

  warmActivationPool({ state, mode, taskText }) {
    if (!this.runtimeEnabled(state)) return null;
    this.runtimeInjection.markRetrieval(this.runtimeGateKey(state), { reason: "pool_warm", source: "pool", sync: false });
    const pool = this.poolFor(state, mode);
    if (!this.config.activationPool.enabled || !this.config.initialRecall.asyncPoolWarm || !pool) return null;
    const text = normalizeSpace(taskText ?? "");
    if (text.length < 4) return null;
    // Pool warm is speculative: only spend a backend call when the decision
    // frame reports an actual knowledge gap. A neutral instruction still has
    // a task frame, but its missing count is zero.
    if ((state.decisionFrame?.missing ?? 0) < 1) return null;
    const need = createNeed({
      id: state.nextId("pool"), kind: "knowledge", question: text.slice(0, 500),
      entities: [...state.entities].slice(0, 20), gap: { type: "definition" },
      blocking: false, ruleId: "R-POOL", epoch: state.epoch, step: state.step
    });
    const startedAt = Date.now();
    let added = 0;
    this.recall.schedule({
      state, need, mode, reason: "pool_warm", progressive: true,
      onReady: async ({ facts }) => {
        added = this.noteActivation({ state, facts, need: null, mode, lane: "task", source: "initial-pool-warm" });
        this.loggers.decisions.write("initial_pool_warm", {
          sessionId: state.sessionId, step: state.step, facts: facts.length, added,
          durationMs: Date.now() - startedAt, pool: mode === "shadow" ? "shadow" : "primary", stats: pool.stats()
        });
      }
    });
    return need.id;
  }

  /**
   * P1 Candidate Discovery. Unlike warmActivationPool, this path is allowed
   * when decisionFrame.missing is zero: a task/object transition can be a real
   * context change without an admitted Need. It never admits the synthetic
   * need and never injects; only later qualification can use the candidates.
   */
  discoverActivation({ state, mode, trigger = "task", text = "", entities = [], objectText = "" }) {
    if (!this.runtimeEnabled(state)) return null;
    this.runtimeInjection.markRetrieval(this.runtimeGateKey(state), { reason: "discovery", source: "discovery", sync: false });
    const plan = planDiscovery({
      state, config: this.config, trigger, text, entities, objectText, mode,
      newUserTurn: false
    });
    if (!plan.fire) {
      if (!["duplicate", "same_step", "min_interval", "turn_cap", "inflight"].includes(plan.reason)) {
        this.loggers.decisions.write("activation_discovery_skipped", {
          sessionId: state.sessionId, step: state.step, trigger, reason: plan.reason
        });
      }
      return null;
    }
    const pool = this.poolFor(state, mode);
    if (!pool) return null;
    recordDiscoveryPlan(state, plan, state.step);
    const scope = {
      sessionId: state.sessionId, agentId: state.agentId, contextEpoch: state.epoch,
      taskText: plan.taskText, poolGeneration: pool.generation, mode
    };
    const startedAt = Date.now();
    let settled = false;
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      finishDiscovery(state, payload);
    };
    this.loggers.decisions.write("activation_discovery_scheduled", {
      sessionId: state.sessionId, step: state.step, trigger, needId: plan.need.id,
      taskChars: plan.taskText.length, entities: plan.need.entities.slice(0, 8),
      pool: mode === "shadow" ? "shadow" : "primary"
    });
    const scheduled = this.recall.schedule({
      state, need: plan.need, mode, reason: "activation_discovery", progressive: false,
      onReady: async ({ facts }) => {
        const currentTask = normalizeSpace(state.taskFrame?.question ?? state.taskSummary ?? "").slice(0, 360);
        const stale = state.sessionId !== scope.sessionId
          || state.agentId !== scope.agentId
          || state.epoch !== scope.contextEpoch
          || (scope.taskText && currentTask && currentTask !== scope.taskText)
          || mode !== this.mode
          || pool.generation !== scope.poolGeneration;
        if (stale) {
          finish({ prepared: 0, stale: true });
          this.loggers.decisions.write("activation_discovery_stale", {
            sessionId: state.sessionId, step: state.step, needId: plan.need.id,
            durationMs: Date.now() - startedAt,
            scheduled: scope, current: { contextEpoch: state.epoch, task: currentTask.slice(0, 120), generation: pool.generation }
          });
          return;
        }
        const limit = Math.max(1, Number(this.config.activationPool.refresh?.maxNewPerRefresh ?? 8));
        const bounded = (facts ?? []).filter((f) => f?.statement).slice(0, limit);
        const added = this.noteActivation({
          state, facts: bounded, need: null, mode, lane: "task",
          source: "activation-discovery", evidenceId: plan.fingerprint
        });
        finish({ prepared: added });
        this.loggers.decisions.write("activation_discovery_ready", {
          sessionId: state.sessionId, step: state.step, needId: plan.need.id,
          durationMs: Date.now() - startedAt, facts: bounded.length, prepared: added,
          trigger, pool: mode === "shadow" ? "shadow" : "primary", stats: pool.stats()
        });
      }
    });
    if (scheduled?.promise?.then) {
      scheduled.promise.then((result) => {
        if (settled) return;
        finish({ prepared: 0 });
        if (!result?.ok) {
          this.loggers.decisions.write("activation_discovery_incomplete", {
            sessionId: state.sessionId, step: state.step, needId: plan.need.id,
            timeout: Boolean(result?.timeout), cancelled: Boolean(result?.cancelled)
          });
        }
      }).catch(() => finish({ prepared: 0 }));
    }
    return plan.need.id;
  }

  /**
   * A pool hit proves a related candidate exists, not that the current Need is
   * answered. Classify candidate/eligible/sufficient, then spend one bounded
   * synchronous supplement only when the need is still open and the pool
   * candidate cannot cover its gap under the same gates.
   */
  async supplementPoolInsufficiency({ state, view, open, mode, contextKnowledge = null }) {
    if (!this.config.activationPool.enabled || !state.poolHitNeedIds?.size) return 0;
    let supplemented = 0;
    for (const need of open) {
      if (!state.poolHitNeedIds.has(need.id) || need.status !== "open") continue;
      let didSupplement = false;
      const facts = this.candidatesFor(view, need.id, state.step);
      if (!facts.length) {
        state.poolMetrics.backfillSkipped += 1;
        continue;
      }
      const coverage = assessGapCoverage({ need, facts, config: this.config });
      if (coverage.covered.length) {
        state.poolMetrics.sufficientHits += 1;
        state.poolMetrics.eligibleHits += 1;
        state.poolSufficientNeedIds.add(need.id);
        state.poolHitNeedIds.delete(need.id);
        continue;
      }
      const eligible = facts.some((fact) => {
        try { return assessGrounding({ need, fact }).ok; } catch { return false; }
      });
      if (eligible) state.poolMetrics.eligibleHits += 1;
      const fullyKnown = contextKnowledge
        ? facts.some((fact) => contextKnowledge.classify(fact, { need })?.state === "fully_known")
        : false;
      if (fullyKnown) {
        state.poolMetrics.backfillSkipped += 1;
        state.poolHitNeedIds.delete(need.id);
        this.loggers.decisions.write("pool_backfill_skipped", {
          sessionId: state.sessionId, needId: need.id, step: state.step,
          reason: "already_covered_by_context", facts: facts.length
        });
        continue;
      }
      // The pool is a cache, not a recall boundary. A stale/ineligible/partial
      // candidate still permits one query against the long-term backend.
      state.poolHitNeedIds.delete(need.id);
      let syncBudget = 0;
      try {
        this.budget.reserveSync(state.sessionId, state.turn, need.id, 1);
        this.budget.reserveHttp(state.sessionId, need.id);
        syncBudget = 1;
      } catch (error) {
        syncBudget = 0;
      }
      state.poolSupplementedNeedIds.add(need.id);
      if (syncBudget && !state.syncTurnExhausted && this.config.retrieval.route !== "abstain") {
        state.poolMetrics.backfills += 1;
        need.syncAttempted = true;
        try {
          const result = await this.recallFor({
            state, view, need, mode, reason: "sync_pool_supplement", sync: true,
            budgetMs: Math.min(this.config.initialRecall.syncBudgetMs, this.config.budgets.syncBudgetMs)
          });
          const after = this.candidatesFor(view, need.id, state.step);
          const covered = assessGapCoverage({ need, facts: after, config: this.config }).covered.length > 0;
          if (covered) state.poolMetrics.backfillSuccess += 1;
          this.loggers.decisions.write("pool_backfill_sync", {
            sessionId: state.sessionId, needId: need.id, step: state.step,
            before: facts.length, after: after.length, facts: result?.facts?.length ?? 0,
            covered, eligible, reason: coverage.rejected?.slice(0, 2).map((r) => r.reason) ?? []
          });
          supplemented += 1;
          didSupplement = true;
        } catch (error) {
          if (error?.name === "BudgetExceeded") {
            state.syncTurnExhausted = true;
            need.syncBudgetExhausted = true;
          } else {
            this.recordFailure(error);
          }
        }
      }
      if (!didSupplement) {
        state.poolMetrics.backfillAsync += 1;
        this.scheduleRecall({ state, need, mode, reason: "pool_insufficient_async" });
        this.loggers.decisions.write("pool_backfill_async", {
          sessionId: state.sessionId, needId: need.id, step: state.step,
          reason: syncBudget ? "sync_exhausted" : "no_sync_budget", facts: facts.length
        });
      }
    }
    return supplemented;
  }

  updateBehaviorIntent({ state, tool, text, isError = false, repeated = false, successNovelty = false }) {
    const intent = inferBehaviorIntent({ state, tool, text, isError, repeated, successNovelty });
    state.behaviorIntent = { ...intent, step: state.step };
    if (intent.action !== "none") {
      this.loggers.decisions.write("behavior_intent", {
        sessionId: state.sessionId, step: state.step, tool: tool ?? null, ...intent
      });
    }
    return intent;
  }

  visibleTextFor(payload, state) {
    const limit = this.config.select?.trust?.visibleTextChars ?? 16000;
    const parts = [];
    for (const message of payload?.messages ?? []) {
      if (typeof message?.content === "string") parts.push(message.content);
      else if (Array.isArray(message?.content)) parts.push(message.content.map((p) => typeof p?.text === "string" ? p.text : "").join("\n"));
    }
    const records = this.mode === "shadow" ? state.shadowInjections : state.injections;
    for (const rec of records) {
      if (!rec?.compacted && rec?.text) parts.push(rec.text);
    }
    return normalizeSpace(parts.join("\n")).slice(0, limit);
  }

  discoverPotentialNeeds({ state, view, open, contextKnowledge, mode, visibleText = "" }) {
    if (!this.config.potentialNeed.enabled) return [];
    if (state.potentialThisTurn >= this.config.potentialNeed.maxPerTurn) return [];
    const pool = this.poolFor(state, mode);
    if (!pool) return [];
    const activated = [...pool.entries.values()]
      .filter((entry) => !state.potentialFacts.has(entry.key))
      .map((entry) => ({ fact: entry.fact, activation: entry.activation, key: entry.key }));
    if (!activated.length) return [];
    const remaining = this.config.potentialNeed.maxPerTurn - state.potentialThisTurn;
    const proposals = derivePotentialNeeds({
      facts: activated,
      openNeeds: open,
      decisionFrame: state.decisionFrame,
      contextKnowledge,
      intent: state.behaviorIntent?.action ?? "none",
      config: this.config.potentialNeed,
      situation: mode === "shadow" ? "shadow" : "active-proposal",
      max: remaining,
      idFactory: (prefix) => state.nextId(prefix),
      step: state.step
    });
    if (!proposals.length) return [];
    state.potentialThisTurn += proposals.length;
    for (const p of proposals) {
      state.potentialNeeds.set(p.id, p);
      if (p.provenance?.factKey) state.potentialFacts.add(p.provenance.factKey);
    }
    const byKey = new Map([...this.poolFor(state, mode)?.entries.values() ?? []].map((entry) => [entry.key, entry.fact]));
    const adjudications = [];
    const activeIsolated = this.config.potentialNeed.injectionAuthority === "active_isolated";
    for (const p of proposals) {
      const fact = byKey.get(p.provenance?.factKey) ?? null;
      const reliability = fact ? assessReliability(fact, { config: this.config, currentObservation: state.lastObservation?.text ?? "" }) : null;
      const applicability = fact ? assessApplicability({
        fact, taskText: state.taskFrame?.question ?? state.taskSummary ?? "",
        decisionFrame: state.decisionFrame, runtimeFacts: {
          platform: process.platform, allowedScopes: [this.config.scope.scopeUri], currentObservation: state.lastObservation?.text ?? ""
        }, config: this.config
      }) : null;
      const delta = fact ? computeKnowledgeDelta({
        fact, visibleText, known: false, contextState: contextKnowledge?.classify?.(fact, { need: p })?.state ?? null
      }) : null;
      const adjudication = adjudicatePotentialNeed({
        proposal: p, fact, reliability, applicability, delta, openNeeds: open,
        config: this.config.potentialNeed, decisionFrame: state.decisionFrame, mode
      });
      // Keep adjudication.delta numeric; the human-readable delta description
      // is separate so downstream evaluation does not read an object as a score.
      p.adjudication = adjudication;
      p.delta = deltaSummary(delta);
      p.reliability = reliability;
      p.applicability = applicability;
      adjudications.push(adjudication);
      if (!activeIsolated || adjudication.status !== "accepted") continue;
      const gapType = /failure/.test(p.reason) ? "failure_cause"
        : /counterexample|conflict/.test(p.reason) ? "counterexample"
        : /dependency/.test(p.reason) ? "definition" : "condition";
      const need = createNeed({
        id: state.nextId("need"), kind: adjudication.usage === "cueing" ? "counterevidence" : "knowledge",
        question: p.question, entities: p.entities ?? [], gap: { type: gapType },
        blocking: false, confidence: 0.6, ruleId: "P3-POTENTIAL", epoch: state.epoch, step: state.step,
        scopeUri: this.config.scope.scopeUri, decision: state.decisionFrame,
        structure: {
          focus: p.binding?.focus ?? p.entities?.[0] ?? null,
          requiredAttribute: gapType,
          // A condition-gap proposal must carry the exact condition it wants
          // checked; otherwise the grounding gate sees a condition need with no
          // wanted condition and rejects the very fact that raised the gap.
          conditions: p.binding?.conditions?.length ? p.binding.conditions : (p.gap?.description ? [p.gap.description] : []),
          goal: state.decisionFrame?.objective ?? null,
          decisionId: state.decisionFrame?.decisionKey ?? null
        },
        source: { type: "potential-need", potential: true, proposalId: p.id, implementation: "active_isolated" }
      });
      const admitted = this.detector.admit({
        ...state, needs: state.needs, facts: view.facts, injections: state.injections,
        step: state.step, epoch: state.epoch, turnNewNeeds: state.turnNewNeeds, nextId: state.nextId.bind(state)
      }, need);
      if (admitted.admitted) {
        open.push(need);
        const matched = this.matchActivationPool({ state, view, need, mode });
        this.loggers.decisions.write("potential_need_admitted", {
          sessionId: state.sessionId, step: state.step, mode, proposal: p.id, need: need.id,
          usage: adjudication.usage, poolMatches: matched.length
        });
      }
    }
    this.loggers.decisions.write("potential_need_proposed", {
      sessionId: state.sessionId, step: state.step, mode,
      summary: summarizePotential(proposals), adjudication: summarizeAdjudication(adjudications), proposals: proposals.map((p) => ({
        id: p.id, reason: p.reason, factId: p.provenance?.factId ?? null,
        impact: p.impact, authority: p.authority, adjudication: p.adjudication?.status ?? null
      }))
    });
    return proposals;
  }

  logFactRanking(need, facts, state) {
    if (!facts.length || this.config.retrieval.factRanking === false) return;
    const ranked = rankFacts({ facts, need, decisionFrame: state.decisionFrame, config: this.config });
    // Annotate only for runtime explainability; selection uses its own score.
    for (const row of ranked) { try { row.fact._relevance = row.score; } catch { /* frozen fact */ } }
    const top = ranked.slice(0, 5)
      .map((r) => ({ id: r.fact.id, score: r.score, components: r.components }));
    this.loggers.decisions.write("fact_ranking", { sessionId: state.sessionId, need: need.id, decisionKey: state.decisionFrame?.decisionKey ?? null, candidates: facts.length, top });
  }
  scheduleRecall({ state, need, mode, reason }) {
    if (!this.runtimeEnabled(state)) {
      this.loggers.decisions.write("runtime_injection_retrieval_suppressed", {
        sessionId: state.sessionId, need: need?.id ?? null, reason, why: "runtime_off"
      });
      return null;
    }
    this.runtimeInjection.markRetrieval(this.runtimeGateKey(state), {
      needId: need?.id ?? null, reason, source: "schedule", sync: false
    });
    this.runtimeExplain.recordRecall(this.runtimeGateKey(state), {
      needId: need?.id ?? null, need, reason, source: "schedule", sync: false, route: null
    });
    const view = this.view(state, mode);
    // Capture the task boundary at scheduling time. A result that returns after
    // a task switch, context-epoch change or Agent replacement must not merge
    // into the new task's candidate pool.
    const scope = {
      sessionId: state.sessionId,
      agentId: state.agentId,
      contextEpoch: state.epoch,
      taskKey: state.taskFrame?.question ?? state.taskSummary ?? null,
      taskGeneration: state.taskModel?.taskGeneration ?? state.taskGeneration ?? 0,
      mode
    };
    const meta = state.recallMeta.get(need.id) ?? {
      attempts: 0, lastStep: null, evidenceVersion: null, inflight: false, lastStatus: null
    };
    const suppress = (why) => {
      this.loggers.decisions.write("recall_suppressed", {
        sessionId: state.sessionId, need: need.id, reason, why,
        attempts: meta.attempts, step: state.step, evidenceVersion: state.evidenceVersion
      });
      return null;
    };
    if (meta.inflight) return suppress("inflight");
    if (reason === "post_execute_supplement") {
      const maxAttempts = this.config.need.supplementMaxAttempts ?? 3;
      const backoff = this.config.need.supplementBackoffSteps ?? 2;
      if (meta.attempts >= maxAttempts) return suppress("attempts_exhausted");
      // A tool completion is not new evidence. Once a need has been queried at
      // the current evidence version, further completions must not re-query it;
      // only a new entity, observation, conflict or compaction bumps evidence.
      if (meta.evidenceVersion === state.evidenceVersion && meta.lastStep != null) {
        return suppress("no_new_evidence");
      }
    }
    meta.inflight = true;
    meta.attempts += 1;
    meta.lastStep = state.step;
    meta.evidenceVersion = state.evidenceVersion;
    state.recallMeta.set(need.id, meta);
    const publishReady = async ({ facts, extraFacts = [], result, durationMs, partial = false }) => {
        const currentTask = state.taskFrame?.question ?? state.taskSummary ?? null;
        const currentGeneration = state.taskModel?.taskGeneration ?? state.taskGeneration ?? 0;
        const stale = state.sessionId !== scope.sessionId
          || state.agentId !== scope.agentId
          || state.epoch !== scope.contextEpoch
          || currentGeneration !== scope.taskGeneration
          || (scope.taskKey !== null && currentTask !== null && currentTask !== scope.taskKey)
          || this.mode !== scope.mode;
        if (stale) {
          this.loggers.decisions.write("async_recall_stale", {
            sessionId: state.sessionId, needId: need.id, stepAtReady: state.step,
            reason: "task_boundary_changed", partial, durationMs: durationMs ?? null,
            scheduled: scope, current: { contextEpoch: state.epoch, taskKey: currentTask, taskGeneration: currentGeneration, mode: this.mode }
          });
          return;
        }
        if (result?.errors?.length || result?.degraded) {
          this.loggers.failures.write("async_recall_result", {
            needId: need.id, route: result.route, items: result.items.length,
            documents: result.documents.length, degraded: Boolean(result.degraded), errors: result.errors,
            durationMs: durationMs ?? null
          });
        }
        rememberTopicUris(state, result?.items);
        // A generation switch can land while an async recall is in flight. The
        // synchronous path already invalidates at recallFor; without the same
        // check here, an async-only session would merge a new registry into
        // candidates that still hold facts from the old one.
        const factApiGeneration = this.factApi?.lastHealth?.generation ?? null;
        if (factApiGeneration) this.applyFactApiGeneration(state, view, factApiGeneration);
        const freshExtra = (extraFacts ?? []).filter((f) => f?.origin !== "fact-api"
          || !factApiGeneration || !f.apiGeneration || String(f.apiGeneration) === String(factApiGeneration));
        if (freshExtra.length !== (extraFacts ?? []).length) {
          this.loggers.decisions.write("fact_api_stale_candidates_dropped", {
            sessionId: state.sessionId, needId: need.id,
            dropped: (extraFacts ?? []).length - freshExtra.length, generation: factApiGeneration
          });
        }
        const rankedFacts = [...factsFromDocuments(result?.documents ?? [], { need, decisionFrame: state.decisionFrame, config: this.config }), ...freshExtra];
        // The async path previously stopped at Topic/FactIndex/FactApi. A query
        // that names the old value can return only the old Topic fact while the
        // Fact API search is empty; follow its successor here too.
        let successors = 0;
        if (!partial && !freshExtra.some((fact) => fact?.origin === "fact-api")) {
          const resolvedSuccessors = await this.resolveTopicSuccessors({
            state, need, facts: rankedFacts, timeoutMs: this.config.openviking.timeoutMs
          });
          if (resolvedSuccessors.length) {
            this.recordFactApiRevisions(state, resolvedSuccessors);
            for (const fact of resolvedSuccessors) {
              if (!rankedFacts.some((existing) => existing.id === fact.id)) rankedFacts.push(fact);
            }
            successors = resolvedSuccessors.length;
          }
        }
        this.loggers.decisions.write(partial ? "async_recall_partial" : "async_recall_ready", {
          sessionId: state.sessionId, needId: need.id, stepAtReady: state.step,
          facts: rankedFacts.length, successors, partial, durationMs: durationMs ?? null, route: result?.route ?? null
        });
        if (!partial) {
          this.runtimeExplain.recordRecall(this.runtimeGateKey(state), {
            needId: need.id, need, reason, source: "async_ready", sync: false,
            route: result?.route ?? null, durationMs: durationMs ?? null
          });
        }
        this.indexFacts(view, rankedFacts);
        const existing = view.candidates.get(need.id)?.facts ?? [];
        const merged = mergeRanked(existing, rankedFacts, { max: this.config.limits.maxCandidates, need, decisionFrame: state.decisionFrame, config: this.config });
        this.logFactRanking(need, rankedFacts, state);
        view.candidates.set(need.id, {
          needId: need.id, facts: merged, readyAt: Date.now(), createdAtStep: state.step,
          expiresAtStep: state.step + this.config.injection.pendingTtlSteps + 2, route: "async"
        });
        this.noteActivation({ state, facts: merged, need, mode, lane: "local", source: "async-recall" });
    };
    const scheduled = this.recall.schedule({
      state, need, mode, reason, progressive: true,
      extraSources: [
        { name: "fact-index", budgetMs: this.config.retrieval.factIndex.budgetMs, run: ({ query, signal }) => this.fetchFactIndexCandidates({ state, need, query, signal }) },
        { name: "fact-api", run: ({ query, signal, timeoutMs }) => this.fetchFactApiCandidates({ state, need, query, signal, timeoutMs }) }
      ],
      onPartial: async (payload) => publishReady({ ...payload, partial: true }),
      onReady: async (payload) => publishReady({ ...payload, partial: false })
    });
    if (scheduled?.promise?.then) {
      scheduled.promise.then((r) => {
        meta.inflight = false;
        meta.lastStatus = r?.ok ? "ready" : (r?.timeout ? "timeout" : r?.cancelled ? "cancelled" : "failed");
      }).catch(() => { meta.inflight = false; meta.lastStatus = "failed"; });
    } else {
      meta.inflight = false;
    }
    this.loggers.decisions.write("recall_scheduled", {
      task: scheduled.taskId, need: need.id, reason, mode, attempt: meta.attempts,
      evidenceVersion: state.evidenceVersion
    });
    return scheduled;
  }
  async onAgentCreated(agent, source) {
    const state = this.store.ensure(agent?.id ?? "unknown");
    state.sessionId = agent?.id ?? state.sessionId;
    // Task understanding and lifecycle are product invariants, not optional
    // predictive features. They must exist even when reflex2 is disabled.
    state.taskModel ??= new SessionTaskModel({
      sessionId: state.sessionId,
      scopeUri: this.config.scope.scopeUri ?? ""
    });
    if (this.config.reflex2.enabled) {
      state.rollingPool ??= new RollingCandidatePool({
        sessionId: state.sessionId,
        softLimit: this.config.reflex2.poolSoftLimit,
        hardLimit: this.config.reflex2.poolHardLimit,
        ttlSteps: this.config.reflex2.poolTtlSteps,
        maxBytes: this.config.reflex2.poolMaxBytes,
        taskGeneration: state.taskModel.taskGeneration ?? 0
      });
    }
    this.runtimeInjection.ensure(state.sessionId);
    const child = childSessionInfo(agent);
    if (child.child && this.config.multiAgent.childMode === "disabled") {
      state.disabled = true;
      state.disabledReason = "child_session:" + child.reason;
      this.loggers.decisions.write("agent_disabled", {
        agentId: state.agentId, source: source ?? null, mode: this.mode,
        reason: state.disabledReason, childMode: this.config.multiAgent.childMode
      });
      return;
    }
    if (this.persistence) {
      try {
        const snap = this.persistence.load(state.sessionId);
        if (snap && this.persistence.restore(state, snap, this.ledger)) {
          state.snapshotRestored = true;
          state.snapshotRestoredAt = new Date().toISOString();
          // A restored local Need belongs to a previous process/step space. It
          // must not hold a live slot; task-level knowledge Needs survive.
          this.reconcileRestoredNeeds(state);
          const graph = this.graphFor(state, this.mode);
          for (const fact of state.facts.values()) graph.addFact(fact);
          this.loggers.decisions.write("state_restored", {
            sessionId: state.sessionId, epoch: state.epoch, facts: state.facts.size,
            injections: state.injections.size, ledger: this.ledger.bySession.get(state.sessionId)?.length ?? 0
          });
        }
      } catch (error) {
        this.loggers.failures.write("state_restore_failed", { sessionId: state.sessionId, error: String(error?.message ?? error) });
      }
    }
    // D-034: the snapshot is written a few milliseconds after the host publishes
    // the injected message. If the process dies inside that window the message is
    // permanent but the snapshot is not, so a resume would re-inject the same fact.
    // Rebuild the minimum knowledge from the plugin's own earlier blocks.
    if (state.injectedSeqs.size === 0 && this.mode !== "off") {
      const recovered = recoverSurfaceInjections(state, agent?.session?.log);
      if (recovered.length) {
        this.ledger.hydrate(recovered.map((rec) => ({
          txnId: rec.id, sessionId: state.sessionId, needId: rec.needId, messageId: rec.messageId,
          seq: rec.seq, tokens: rec.tokens, estimated: true, facts: rec.facts, turn: null, step: null
        })));
        this.loggers.decisions.write("state_recovered_from_surface", {
          sessionId: state.sessionId, injections: recovered.length,
          facts: recovered.reduce((n, r) => n + r.facts.length, 0),
          tokens: recovered.reduce((n, r) => n + r.tokens, 0),
          seqs: recovered.map((r) => r.seq)
        });
      }
    }
    if (this.config.sessionDedup.enabled) {
      try {
        const summary = this.hydrateSessionKnowledge(state);
        this.loggers.decisions.write("session_knowledge_hydrated", {
          sessionId: state.sessionId, ...summary
        });
      } catch (error) {
        this.loggers.failures.write("session_knowledge_hydrate_failed", { sessionId: state.sessionId, error: String(error?.message ?? error) });
      }
    }
    if (this.factIndex && this.factIndexPath && existsSync(this.factIndexPath)) {
      try {
        const loaded = this.factIndex.load(this.factIndexPath);
        this.loggers.decisions.write("fact_index_loaded", { path: this.factIndexPath, ...loaded, stats: this.factIndex.stats() });
      } catch (error) {
        this.loggers.failures.write("fact_index_load_failed", { path: this.factIndexPath, error: String(error?.message ?? error) });
      }
    }
    this.probeContextWindow(agent);
    this.loggers.decisions.write("agent_created", {
      agentId: state.agentId, source: source ?? null, mode: this.mode,
      build: this.build,
      child: child.child, childReason: child.reason, childMode: this.config.multiAgent.childMode
    });
  }
  hydrateSessionKnowledge(state) {
    const ledgerRecords = this.ledger.bySession.get(state.sessionId) ?? [];
    // The ledger keeps history beyond the 256-entry injection snapshot. Feed it
    // first, then let the snapshot's compacted flags override the same keys.
    state.sessionKnowledge.hydrate(ledgerRecords);
    state.sessionKnowledge.hydrate([...state.injections.values()]);
    state.shadowKnowledge.hydrate([...state.shadowInjections.values()]);
    for (const range of state.compactedRanges ?? []) {
      state.sessionKnowledge.markCompacted(range.startSeq, range.endSeq, range.contextEpoch ?? null);
      state.shadowKnowledge.markCompacted(range.startSeq, range.endSeq, range.contextEpoch ?? null);
    }
    return {
      session: state.sessionKnowledge.summary(),
      shadow: state.shadowKnowledge.summary()
    };
  }
  /**
   * m31928: a relation_revision or risk_revision cached in memory is not a
   * guarantee that the backend has not moved on. Before the final validity
   * check, force a health read when the candidates carry KSC revisions. If the
   * read fails, the next validity pass rejects those revision-bearing facts
   * (revision_unverified) instead of pretending the cached revision still holds.
   * The 1s floor keeps one pre-step from issuing duplicate health reads.
   */
  async refreshBackendRevisions({ state, open, view } = {}) {
    const fa = this.factApi;
    if (!fa || fa.apiVersion !== "v2" || typeof fa.ensureReady !== "function") return;
    if (!this.config.retrieval.factApi.enabled || !open?.length) return;
    const candidates = open.flatMap((need) => this.candidatesFor(view, need.id, state.step));
    const hasRelation = candidates.some((fact) => fact.ksc?.relationRevision !== null && fact.ksc?.relationRevision !== undefined);
    const hasRisk = candidates.some((fact) => fact.ksc?.riskRevision !== null && fact.ksc?.riskRevision !== undefined);
    if (!hasRelation && !hasRisk) return;
    const now = Date.now();
    if (this.lastRevisionRefreshAt && now - this.lastRevisionRefreshAt < 1000) return;
    try {
      const health = await fa.ensureReady({ force: true, timeoutMs: Math.min(800, fa.timeoutMs || 800) });
      const relationRevision = health?.relationRevision ?? null;
      const riskRevision = health?.riskRevision ?? null;
      // A generation switch is a registry boundary, not a revision bump. Clear
      // old fact-api candidates before they can be merged into the new registry;
      // a relation/risk counter alone may stay unchanged across a rebuild.
      const generation = health?.generation ?? null;
      let generationChanged = false;
      if (generation) {
        const change = this.applyFactApiGeneration(state, view, generation);
        generationChanged = Boolean(change?.changed);
      }
      state.relationRevision = relationRevision;
      state.factApiRiskRevision = riskRevision;
      // A missing revision is not revision 0. If the fact carries a KSC
      // revision but the backend does not expose the corresponding counter,
      // the validity pass must degrade to a conditional reference, not treat
      // the fact as confirmed current.
      state.relationRevisionUnverified = hasRelation && relationRevision === null;
      state.riskRevisionUnverified = hasRisk && riskRevision === null;
      state.revisionUnverified = false;
      this.lastRevisionRefreshAt = now;
      this.loggers.decisions.write("fact_api_revision_refresh", {
        sessionId: state.sessionId, step: state.step,
        relationRevision, riskRevision,
        relationRevisionUnverified: state.relationRevisionUnverified,
        riskRevisionUnverified: state.riskRevisionUnverified,
        generation: health?.generation ?? null,
        generationChanged
      });
    } catch (error) {
      state.revisionUnverified = true;
      state.relationRevisionUnverified = false;
      state.riskRevisionUnverified = false;
      this.loggers.failures.write("fact_api_revision_unverified", {
        sessionId: state.sessionId, step: state.step,
        code: error?.code ?? null, error: String(error?.message ?? error)
      });
    }
  }
  /**
   * Task lifecycle maintenance. Runs before the off/shadow retrieval gate so a
   * disabled or shadow runtime never accumulates stale task Needs. Closing is
   * expiry (task_closed/task_completed), never a fabricated satisfaction.
   */
  maintainTaskLifecycle(state, payload, mode = this.mode) {
    if (!state) return { changed: false };
    state.taskModel ??= new SessionTaskModel({ sessionId: state.sessionId, scopeUri: this.config.scope.scopeUri ?? "" });
    const model = state.taskModel;
    const beforeGeneration = model.taskGeneration ?? 0;
    const beforeTransitionAt = model.lastTransition?.at ?? null;
    const beforeStatus = model.taskStatus;
    for (const message of payload.messages ?? []) {
      if (isRealUserMessage(message)) this.observeTaskModelUser(state, contentText(message), message.id ?? null);
      else if (isAssistantTextMessage(message)) this.observeTaskModelAssistant(state, message);
    }
    const transition = model.lastTransition ?? null;
    const transitionNew = Boolean(transition && transition.at !== beforeTransitionAt);
    const generation = model.taskGeneration ?? 0;
    const boundary = generation !== beforeGeneration
      || (transitionNew && ["new_task", "correction"].includes(transition?.type));
    const completed = model.taskStatus === "completed" && beforeStatus !== "completed";
    if (!boundary && !completed) {
      state.taskGeneration = generation;
      return { changed: false };
    }
    const closed = [];
    for (const need of state.needs?.values?.() ?? []) {
      if (need.status !== "open" && need.status !== "partially_satisfied") continue;
      const oldGeneration = need.taskGeneration ?? 0;
      if (boundary && oldGeneration === generation) continue;
      transitionNeed(need, "expired", {
        step: payload.step, closedAtStep: payload.step,
        closedBy: boundary ? "task_closed" : "task_completed",
        taskGeneration: generation
      });
      state.candidates?.delete(need.id);
      this.recall?.cancelNeed?.(state.sessionId, need.id);
      closed.push(need.id);
      this.loggers.decisions.write("need_closed", {
        sessionId: state.sessionId, need: need.id, step: payload.step, status: "expired",
        by: boundary ? "task_closed" : "task_completed",
        origin: need.origin ?? null, ruleId: need.ruleId ?? null,
        previousGeneration: oldGeneration, taskGeneration: generation
      });
    }
    let pool = null;
    if (boundary && state.rollingPool?.rebaseTask) {
      pool = state.rollingPool.rebaseTask({
        taskGeneration: generation,
        taskText: model.primaryGoal ?? "",
        minRelevance: this.config.reflex2?.poolRebaseMinRelevance ?? 0.12
      });
      this.loggers.decisions.write("task_pool_rebased", {
        sessionId: state.sessionId, step: payload.step, taskGeneration: generation,
        kept: pool.kept, expired: pool.expired
      });
    }
    state.taskGeneration = generation;
    state.historicalAssociation = null;
    this.loggers.decisions.write("task_boundary", {
      sessionId: state.sessionId, step: payload.step,
      previousGeneration: beforeGeneration, taskGeneration: generation,
      previousStatus: beforeStatus, status: model.taskStatus,
      transition: transition?.type ?? null,
      goal: (model.primaryGoal ?? "").slice(0, 200),
      closedNeeds: closed, pool
    });
    return { changed: true, closed, pool, taskGeneration: generation };
  }

  async onPreStep(payload, decision) {
    if (decision.kind !== "enter") return decision;
    const state = this.store.ensure(payload.agent?.id ?? "unknown");
    state.sessionId = state.sessionId ?? payload.agent?.id;
    for (const pool of [state.activationPool, state.shadowActivationPool]) {
      if (pool && !pool.logger) pool.logger = (k, f) => this.loggers.decisions.write(k, f);
    }
    if (state.disabled) return decision;
    const child = childSessionInfo(payload.agent);
    if (child.child && this.config.multiAgent.childMode === "disabled") {
      state.disabled = true;
      state.disabledReason = "child_session:" + child.reason;
      this.loggers.decisions.write("agent_disabled", {
        agentId: state.agentId, source: "pre-step", mode: this.mode,
        reason: state.disabledReason, childMode: this.config.multiAgent.childMode
      });
      return decision;
    }
    const pressure = this.probeContextWindow(payload.agent);
    if (pressure && Number.isFinite(pressure.pressureTokens)) {
      state.pressureTokens = pressure.pressureTokens;
      if (Number.isFinite(pressure.contextWindow) && pressure.contextWindow > 0) {
        state.pressureRatio = pressure.pressureTokens / pressure.contextWindow;
      }
    }
    const newUserTurn = payload.turn !== state.turn;
    if (payload.turn !== state.turn) {
      state.turn = payload.turn;
      state.turnNewNeeds = 0;
      state.tier2CallsThisTurn = 0;
      state.extractionsThisTurn = 0;
      state.syncTurnExhausted = false;
      state.provisionalThisTurn = 0;
      state.potentialThisTurn = 0;
    }
    state.step = payload.step;
    this.budget.startTurn(state.sessionId, payload.turn);
    const mode = this.mode;
    const runtimeGateKey = this.runtimeGateKey(state);
    const runtimeGateEnabled = this.runtimeEnabled(state);
    const gateAttempt = this.runtimeInjection.beginAttempt(runtimeGateKey, {
      turn: payload.turn, step: payload.step, mode, enabled: runtimeGateEnabled
    });
    this.runtimeExplain.beginAttempt({
      sessionId: runtimeGateKey,
      attemptId: gateAttempt?.id ?? null,
      turn: payload.turn, step: payload.step, mode, enabled: runtimeGateEnabled,
      requestSeq: this.runtimeInjection.snapshot(runtimeGateKey).requestSeq ?? null
    });
    const explainNeeds = new Map();
    for (const openNeed of state.needs?.values?.() ?? []) explainNeeds.set(openNeed.id, openNeed);
    for (const openNeed of state.shadowView?.needs?.values?.() ?? []) explainNeeds.set(openNeed.id, openNeed);
    for (const openNeed of explainNeeds.values()) {
      this.runtimeExplain.recordNeed(runtimeGateKey, openNeed, state.needBasis?.get(openNeed.id) ?? null, state);
    }
    // Lifecycle maintenance is independent of retrieval mode: OFF/Shadow must
    // still close the previous task's Needs and release their resources.
    this.maintainTaskLifecycle(state, payload, mode);
    if (mode === "off") {
      this.runtimeInjection.markAbstained(runtimeGateKey, "mode_off");
      return decision;
    }
    if (!runtimeGateEnabled) {
      this.runtimeInjection.markAbstained(runtimeGateKey, "runtime_off");
    }
    const experiment = this.config.experiment ?? {};
    if (runtimeGateEnabled && experiment.oracleFact && !state.experimentOracleInjected) {
      // D2 diagnostic: inject one known-correct private fact before automatic
      // retrieval. This tests whether the model can use the correct memory,
      // separately from whether Reflex can find it.
      const oracle = experiment.oracleFact;
      const need = {
        id: "oracle-" + (state.turn ?? 0) + "-" + payload.step,
        kind: oracle.needKind ?? "parameter",
        gap: { type: oracle.gapType ?? "parameter" },
        epoch: state.epoch ?? 0,
        question: oracle.question ?? "oracle",
        status: "open",
        injectionCount: 0
      };
      const fact = {
        id: oracle.id ?? "ORACLE-001",
        nativeId: oracle.nativeId ?? oracle.id ?? "ORACLE-001",
        statement: oracle.statement,
        sourceUri: oracle.sourceUri ?? (this.config.scope.scopeUri + "oracle/" + (oracle.id ?? "ORACLE-001") + ".md"),
        evidenceLevel: oracle.evidenceLevel ?? "verified",
        evidenceStatus: oracle.evidenceStatus ?? oracle.evidenceLevel ?? "verified",
        lifecycleStatus: oracle.lifecycleStatus ?? "current",
        conditions: oracle.conditions ?? [],
        exceptions: oracle.exceptions ?? [],
        revision: oracle.revision ?? "oracle-1"
      };
      const selection = {
        decision: "inject",
        groups: [{ need, facts: [fact], score: { v: 1, rank: 1, tokens: 0 }, contextStates: [] }],
        abstained: [],
        rejected: []
      };
      const attempt = this.controller.attempt({ state, selection, turn: payload.turn, step: payload.step, mode });
      this.loggers.decisions.write("experiment_oracle_injection", {
        sessionId: state.sessionId, turn: payload.turn, step: payload.step,
        factIds: [fact.id], injected: Boolean(attempt.message), reason: attempt.reason
      });
      if (attempt.message) {
        state.experimentOracleInjected = true;
        for (const item of selection.groups[0].facts) item.lastUsedStep = payload.step;
        transitionNeed(need, "partially_satisfied", { lastInjectedStep: payload.step, injectionCount: 1 });
        this.transactions.submitted(attempt.message.id);
        return { ...decision, messages: [...(decision.messages ?? []), attempt.message] };
      }
    }
    const view = this.view(state, mode);
    for (const expired of this.transactions.expire(payload.step)) this.controller.onExpired(expired, state);
    const stimuli = [];
    for (const m of (payload.messages ?? []).filter(isRealUserMessage)) {
      const text = contentText(m);
      const frame = extractTaskFrame(text);
      // Keep the delegated brief as execution context even though it must not
      // become a user need; tool failures later still need its subject.
      state.taskFrame = frame;
      state.taskSummary = frame.question;
      for (const e of extractQuestionEntities(frame.question)) state.entities.add(e);
      if (isCheckpointMessage(text) || isDelegatedMessage(text)) {
        // A dsh-mnemon checkpoint is a machine envelope, not a user decision
        // request. Treating it as a task produced R12/R7 needs with no subject.
        this.loggers.decisions.write("stimulus_suppressed", {
          sessionId: state.sessionId, step: payload.step, type: "user-message",
          reason: "delegated_checkpoint", chars: text.length
        });
        continue;
      }
      state.bumpEvidence();
      noteUserText(state, frame.question || text, payload.step);
      // Detect on the current-task section, not on background/decisions/future
      // tasks from the same task book.
      const detectText = frame.taskBook?.currentText && frame.taskBook.currentText.length >= 40
        ? frame.taskBook.currentText : text;
      stimuli.push({
        type: "user-message", text: detectText, entities: extractQuestionEntities(frame.question || text),
        question: frame.question, taskFrame: frame, knowledgeGaps: frame.knowledgeGaps, confidence: 0.7
      });
    }
    // A new task invalidates the previous task's candidate cache. Late async
    // results are independently rejected by scheduleRecall's task boundary;
    // resetting here prevents a stale candidate from matching before that
    // result arrives.
    const currentTaskKey = normalizeSpace(state.taskFrame?.question ?? state.taskSummary ?? "").slice(0, 300);
    // A follow-up question is a new turn but not necessarily a new task. Keep a
    // pool entry that is still lexically or entity-bound to the new request;
    // only an unrelated task boundary clears the cache.
    const poolHasRelatedTask = [state.activationPool, state.shadowActivationPool].some((pool) => pool
      && [...pool.entries.values()].some((entry) => {
        const lexical = bigramContainment(currentTaskKey, entry.fact?.statement ?? "");
        const entityHit = (entry.entities ?? []).some((e) => currentTaskKey.toLowerCase().includes(String(e).toLowerCase()));
        return lexical >= 0.15 || entityHit;
      }));
    if (newUserTurn && currentTaskKey && state.poolTaskKey && currentTaskKey !== state.poolTaskKey
      && isTaskLikeFrame(state.taskFrame) && !poolHasRelatedTask) {
      const primaryReset = state.activationPool?.resetTask(payload.step, "task_changed") ?? 0;
      const shadowReset = state.shadowActivationPool?.resetTask(payload.step, "task_changed") ?? 0;
      if (primaryReset || shadowReset) {
        this.loggers.decisions.write("activation_pool_task_reset", {
          sessionId: state.sessionId, step: payload.step, primaryReset, shadowReset, taskKey: currentTaskKey.slice(0, 80)
        });
      }
    }
    if (newUserTurn) {
      state.poolHitNeedIds = new Set();
      state.poolSufficientNeedIds = new Set();
      state.poolSupplementedNeedIds = new Set();
      state.postGateBackfillThisTurn = 0;
    }
    state.poolTaskKey = currentTaskKey;
    if (this.reflex2On() && newUserTurn && this.sessionArchive) {
      // P6 discovery is one bounded association per task generation, not a
      // scan on every step/tool result. A late result is added to the unified
      // pool and still passes every existing qualification/selection gate.
      await this.associateHistoricalForTask(state, { step: payload.step });
    }
    this.refreshDecisionFrame(state, stimuli.at(-1) ?? null, view, { log: true });
    const syncNeeds = [];
    let stimulusNeedCount = 0;
    for (const s of stimuli) for (const n of this.detector.detectAndAdmit(s, { ...state, needs: view.needs, facts: view.facts, injections: state.injections, step: state.step, epoch: state.epoch, turnNewNeeds: state.turnNewNeeds, nextId: state.nextId.bind(state) })) {
      state.turnNewNeeds++;
      stimulusNeedCount++;
      this.logAdmission(n, s, state);
      state.needBasis ??= new Map();
      state.needBasis.set(n.id, { type: s?.type ?? null, tool: s?.tool ?? null, text: s?.text ?? "", isError: s?.isError === true, failureClass: s?.failureClass ?? null, step: state.step, turn: state.turn });
      this.runtimeExplain.recordNeed(runtimeGateKey, n, state.needBasis.get(n.id), state);
      // P1: a pool candidate is checked before any backend call. Entering the
      // pool is not knowledge; selection still runs validity/context/gain.
      const poolMatched = this.matchActivationPool({ state, view, need: n, mode });
      if (poolMatched.length) {
        state.poolHitNeedIds.add(n.id);
        state.poolMetrics.candidateHits += 1;
        continue;
      }
      const initialQuestion = newUserTurn && this.config.initialRecall.enabled
        && this.config.initialRecall.answerQuestions
        && ["R1", "R7", "R12", "R14", "R15"].includes(n.ruleId);
      n.initialRecall = Boolean(initialQuestion);
      // A blocking need is answered by the bounded synchronous path below;
      // launching an async task for the same need would duplicate HTTP calls
      // inside the per-need budget. Non-blocking needs stay async unless the
      // P1 Initial Recall path is explicitly enabled for this new user turn.
      if (n.blocking || initialQuestion) syncNeeds.push(n);
      else if (runtimeGateEnabled) this.scheduleRecall({ state, need: n, mode, reason: "stimulus" });
    }
    if (this.config.provisional.enabled) {
      try {
        const provisional = probeProvisional({ state, frame: state.decisionFrame, view, config: this.config, detector: this.detector });
        if (provisional?.need) {
          state.turnNewNeeds++;
          this.logAdmission(provisional.need, { type: "provisional", tool: null, text: provisional.need.question }, state);
          this.loggers.decisions.write("provisional_probe", { sessionId: state.sessionId, need: provisional.need.id, key: provisional.key, hits: provisional.facts.length, scores: provisional.ranked.map((r) => r.score) });
        } else if (provisional) {
          this.loggers.decisions.write("provisional_probe", { sessionId: state.sessionId, skipped: provisional.skipped, key: provisional.key ?? null, scanned: provisional.scanned ?? null });
        }
      } catch (error) {
        this.loggers.failures.write("provisional_probe_failed", { error: String(error?.message ?? error) });
      }
    }
    this.refreshDecisionFrame(state, stimuli.at(-1) ?? null, view);
    trimWorkingMemory(state, this.config, (k, f) => this.loggers.decisions.write(k, f));
    if (this.reflex2On()) {
      this.addPredictiveNeeds(state, view, {
        step: payload.step, epoch: state.epoch, mode, runtimeGateEnabled
      });
      state.rollingPool?.evaluate({
        taskModel: state.taskModel ?? null,
        needs: [...view.needs.values()],
        contextEpoch: state.epoch,
        step: payload.step
      });
      this.loggers.decisions.write("reflex2_pool_evaluated", {
        sessionId: state.sessionId, step: payload.step, epoch: state.epoch,
        stats: state.rollingPool?.stats() ?? null
      });
    }
    // A compound parent is a bookkeeping summary; selection and recall only see
    // its sub-propositions.
    const open = [...view.needs.values()].filter((n) => n.status === "open" && !n.structure?.compound);
    // Recompute the effective scope of every open need from the current task
    // text. A cross-project permission granted on an earlier turn must not
    // survive into a turn whose task no longer names that project.
    for (const need of open) {
      const plan = resolveEffectiveScopes({ config: this.config, need, frame: state.decisionFrame, currentTaskOnly: true });
      const next = plan.scopes.map((scope) => scope.scopeUri);
      const previous = need.effectiveScopeUris ?? null;
      if (next.length) need.effectiveScopeUris = next;
      if (previous && previous.join("|") !== next.join("|")) {
        this.loggers.decisions.write("need_scope_changed", {
          sessionId: state.sessionId, needId: need.id, turn: payload.turn, step: payload.step,
          previous, effective: next, denied: plan.denied
        });
      }
    }
    this.loggers.decisions.write("cognitive_context", summarizeContext(cognitiveContext(state, {
      project: this.config.scope.project,
      contextWindow: this.budget.contextWindow
    })));
    if (syncNeeds.length === 0) {
      // A blocking need admitted by a tool result was prefetched asynchronously
      // (D-006); if that prefetch has not landed by this decision, the bounded
      // synchronous path is the only way to answer it in time.
      const fallback = open.find((n) => n.blocking && !n.syncAttempted && !n.syncBudgetExhausted
        && this.candidatesFor(view, n.id, state.step).length === 0);
      if (fallback) syncNeeds.push(fallback);
    }
    // Do not let a candidate belonging to another need suppress the blocking
    // need's bounded sync recall. In a real tool-error turn the user need can
    // have 64 candidates while the recovery need has none; the old
    // "any candidate anywhere" guard then skipped sync and the turn ended with
    // a blocking need unanswered.
    let initialRecallRan = false;
    const need = syncNeeds.find((n) => this.candidatesFor(view, n.id, state.step).length === 0);
    if (runtimeGateEnabled && need && this.config.retrieval.route !== "abstain") {
      initialRecallRan = need.initialRecall === true;
      if (state.syncTurnExhausted) {
        this.loggers.decisions.write("sync_turn_suppressed", { need: need.id, turn: payload.turn, why: "budget_exhausted" });
      } else {
      try {
        const initialSync = need.initialRecall === true;
        const syncLimit = initialSync ? this.config.initialRecall.syncBackendCalls : this.config.budgets.syncBackendCalls;
        this.budget.reserveSync(state.sessionId, payload.turn, need.id, syncLimit);
        this.budget.reserveHttp(state.sessionId, need.id);
        need.syncAttempted = true;
        const syncStarted = Date.now();
        const syncResult = await this.recallFor({
          state, view, need, mode,
          reason: initialSync ? "sync_initial" : "sync_blocking",
          sync: true,
          budgetMs: initialSync ? this.config.initialRecall.syncBudgetMs : null
        });
        if (initialSync) {
          this.loggers.decisions.write("initial_recall_completed", {
            sessionId: state.sessionId, needId: need.id, ruleId: need.ruleId, turn: payload.turn,
            budgetMs: this.config.initialRecall.syncBudgetMs, elapsedMs: Date.now() - syncStarted,
            facts: syncResult?.facts?.length ?? 0, route: syncResult?.result?.route ?? null,
            degraded: Boolean(syncResult?.result?.degraded)
          });
          this.noteActivation({ state, facts: syncResult?.facts ?? [], need, mode, lane: "task", source: "initial-recall" });
        }
      } catch (error) {
        if (error?.name === "BudgetExceeded") {
          need.syncAttempted = true;
          need.syncBudgetExhausted = true;
          state.syncTurnExhausted = true;
          this.loggers.decisions.write("sync_budget_exhausted", { need: need.id, turn: payload.turn, limit: error.limit ?? null });
        } else {
          this.loggers.failures.write("sync_recall_failed", { need: need.id, error: String(error?.message ?? error) });
        }
      }
      }
    }
    // P1: when the first request had no synchronous recall, warm the pool in
    // the background. This is not a Need and cannot inject; a later need can
    // match it, and selection still revalidates every fact.
    // When a stimulus already owns an async recall, that recall feeds the pool
    // through noteActivation. A second pool-warm request would duplicate the
    // same query; warm only when the first request has no Need-driven recall.
    let warmedPoolNeed = null;
    if (runtimeGateEnabled && newUserTurn && this.config.initialRecall.enabled && !initialRecallRan && stimuli.length && stimulusNeedCount === 0) {
      warmedPoolNeed = this.warmActivationPool({ state, mode, taskText: state.taskFrame?.question ?? state.taskSummary });
    }
    // Candidate Discovery does not require an admitted Need. It is scheduled
    // only for a task-like new turn and only when the pool-warm path did not
    // already issue the same speculative query.
    // A pool hit already answers this turn's first decision. Prefetching again
    // would spend a backend call for candidates the pool already holds.
    if (runtimeGateEnabled && newUserTurn && !warmedPoolNeed && state.poolHitNeedIds.size === 0 && this.config.activationPool.enabled) {
      this.discoverActivation({
        state, mode, trigger: "task",
        text: state.taskFrame?.question ?? state.taskSummary ?? "",
        entities: [...(state.taskFrame?.entities ?? [])]
      });
    }
    this.expandGraphCandidates(view, state);
    if (this.reflex2On()) this.applyRollingCandidates(state, view, open, payload.step);
    if (this.reflex2On()) this.observeCandidateOpportunities(state, open, payload.step);
    if (this.reflex2On()) this.admitCandidateOpportunities(state, open, payload.step);
    this.applyKnowledgeValidity({ open, view, state });
    for (const need of open) {
      const facts = this.candidatesFor(view, need.id, state.step);
      if (facts.length) this.runtimeInjection.markCandidates(runtimeGateKey, {
        needId: need.id, factIds: facts.map((fact) => fact.id), source: "pre-step"
      });
      if (facts.length) this.runtimeExplain.recordCandidates(runtimeGateKey, {
        needId: need.id, facts, source: "pre-step"
      });
    }
    if (!runtimeGateEnabled) {
      // The gate stops the retrieval/injection path, not Need or task-context
      // maintenance. A later ON therefore starts from the latest observation.
      this.runtimeInjection.markAbstained(runtimeGateKey, "runtime_off");
      this.loggers.decisions.write("runtime_injection_decision", {
        sessionId: state.sessionId, turn: payload.turn, step: payload.step, mode,
        enabled: false, decision: "off", needs: open.map((n) => n.id),
        candidates: open.reduce((n, need) => n + this.candidatesFor(view, need.id, state.step).length, 0)
      });
      return decision;
    }
    const canJointL2 = this.assessor?.enabled && this.config.tier2?.joint !== false
      && typeof this.assessor.assessJoint === "function";
    if (!canJointL2) await this.assessSemantics({ open, view, state, turn: payload.turn });
    this.verifyActiveRecallVisibility(state, payload.messages ?? [], payload.step);
    const injectedFactIds = new Set();
    const injectedNativeIds = new Set();
    const knownFactRevisions = new Map();
    const knownFactUids = new Set();
    const knownNativeStatements = new Map();
    const injectionRecords = mode === "shadow" ? state.shadowInjections.values() : state.injections.values();
    // P6: facts returned by the agent's own memory_recall are in the request as
    // tool output. They count as covered until compaction (state.activeRecall is
    // cleared on compaction), so the automatic path must not inject them again.
    for (const row of state.activeRecall?.values?.() ?? []) {
      // Only a fact observed in the actual request suppresses automatic
      // delivery. A returned-but-not-yet-visible tool result must not count.
      if (row?.status !== "delivered") continue;
      if (row?.factId) injectedFactIds.add(row.factId);
      if (row?.nativeId) injectedNativeIds.add(row.nativeId);
      if (row?.factUid) knownFactUids.add(row.factUid);
      if (row?.nativeId && row?.statement) knownNativeStatements.set(row.nativeId, row.statement);
    }
    for (const rec of injectionRecords) {
      // A compacted injection is no longer visible in the request: its facts may
      // be re-fetched by §11.3 recovery, so they must not count as "already known".
      if (rec.compacted) continue;
      for (const f of rec.facts ?? []) {
        if (f?.id) {
          injectedFactIds.add(f.id);
          knownFactRevisions.set(f.id, f.revision ?? null);
        }
        if (f?.nativeId) injectedNativeIds.add(f.nativeId);
        if (f?.factUid) knownFactUids.add(f.factUid);
        if (f?.nativeId && f?.statement) knownNativeStatements.set(f.nativeId, f.statement);
      }
    }
    await this.refreshBackendRevisions({ state, open, view });
    let contextKnowledge = null;
    if (this.config.context.awareness.enabled) {
      try {
        contextKnowledge = await this.buildContextKnowledge(payload, open, view, state);
      } catch (error) {
        this.loggers.failures.write("context_awareness_failed", { error: String(error?.message ?? error) });
      }
    }
    const visibleText = this.visibleTextFor(payload, state);
    await this.supplementPoolInsufficiency({ state, view, open, mode, contextKnowledge });
    this.discoverPotentialNeeds({ state, view, open, contextKnowledge, mode, visibleText });
    const sessionDedup = this.config.sessionDedup.enabled;
    const sessionKnowledge = mode === "shadow" ? state.shadowKnowledge : state.sessionKnowledge;
    const runtimeFacts = {
      platform: process.platform,
      scopeUri: this.config.scope.scopeUri,
      allowedScopes: [this.config.scope.scopeUri, ...(this.config.scope.projects ?? [])].filter(Boolean),
      knownFactIds: injectedFactIds,
      knownNativeIds: injectedNativeIds,
      knownFactUids,
      knownNativeStatements,
      knownFactRevisions,
      decisionFrame: state.decisionFrame ?? null,
      contextKnowledge,
      sessionKnowledge: sessionDedup ? sessionKnowledge.summary() : null,
      sessionDedupAuthoritative: sessionDedup,
      isKnownFact: sessionDedup ? (fact) => sessionKnowledge.isKnown(fact, {
        pressureRatio: state.pressureRatio,
        // P0 closure: the ledger is an injection/visibility index, not the
        // whole Effective Context. Deterministic context units (real user
        // messages, visible tool results, injections) can prove knowledge that
        // the bounded ledger no longer holds; a conflict/outdated verdict
        // overrides a positive ledger entry.
        contextKnowledge
      }) : null,
      knowledgeGeneration: state.factApiGeneration ?? null,
      assertionRevisions: state.assertionRevisions,
      sourceRevisions: state.sourceRevisions,
      relationRevision: state.relationRevision,
      successorsByKey: state.successorsByKey ?? null,
      riskRevision: this.factApi?.lastHealth?.riskRevision ?? state.factApiRiskRevision ?? null,
      backendRevisionUnverified: state.revisionUnverified === true,
      relationRevisionUnverified: state.relationRevisionUnverified === true,
      riskRevisionUnverified: state.riskRevisionUnverified === true,
      // The current user request, used to revoke a fact whose stated condition
      // the task explicitly negates ("we are not running VLM").
      taskText: state.taskFrame?.question ?? state.decisionFrame?.question ?? "",
      // Deterministic visibility fallback: selection must not inject a fact the
      // current request already states, even when optional context awareness/
      // P3 Delta are off. p3Trust keeps the stricter qualifier-aware copy.
      visibleText,
      // P3 trust context. The text is the actual serialized request surface
      // (current messages plus non-compacted injections), not candidate metadata.
      p3Trust: {
        enabled: this.config.select?.trust?.enabled === true,
        taskText: state.taskFrame?.question ?? state.decisionFrame?.question ?? state.taskSummary ?? "",
        visibleText,
        // Prefer the latest independent tool observation over the user's own
        // question: the request text cannot confirm or contradict a fact about
        // what a tool returned. Fall back to the user message only when no tool
        // observation exists yet.
        currentObservation: state.lastObservation?.kind === "tool-result"
          ? state.lastObservation.text
          : (state.recentTools?.at(-1)?.text ?? state.lastObservation?.text ?? ""),
        minReliability: this.config.select?.trust?.minReliability ?? "medium",
        allowCueing: this.config.select?.trust?.allowCueing !== false,
        lineage: [...injectedFactIds]
      },
      now: Date.now()
    };
    const runSelection = () => select({
      needs: open,
      candidatesFor: (needId) => this.candidatesFor(view, needId, state.step),
      graph: view.graph,
      runtimeFacts,
      config: this.config,
      logger: (k, f) => this.loggers.decisions.write(k, f)
    });
    let selection = runSelection();
    // Joint L2 runs after the provisional L1 selection and before qualification.
    // L1 rejection reasons are part of the input; a soft semantic rejection may
    // be reconsidered, but scope/authority/lifecycle gates still run below.
    let joint = { changed: false };
    if (canJointL2) {
      joint = await this.assessJointSemantics({ open, view, state, payload, selection });
      if (joint.suppress) {
        selection = {
          ...selection,
          decision: "abstain",
          groups: [],
          abstained: [...(selection.abstained ?? []), { need: null, reason: "tier2_joint_abstain" }]
        };
      } else if (joint.changed) {
        const before = selection.groups?.length ?? 0;
        selection = runSelection();
        this.loggers.decisions.write("tier2_joint_selection", {
          sessionId: state.sessionId, step: payload.step, turn: payload.turn,
          beforeGroups: before, afterGroups: selection.groups?.length ?? 0,
          selected: joint.record?.selected ?? []
        });
      }
    }
    // A FactIndex/Topic candidate carries no KSC lifecycle; resolve the selected
    // rows before they are injected, so an old assertion cannot slip through
    // merely because the selector saw only its text. This never replaces a
    // fact with a successor: a stale group is dropped. If that removes the
    // group, selection runs once more without the stale rows so a current
    // sibling is not silently ignored.
    const factApi = this.factApi;
    const useV2 = factApi?.apiVersion === "v2" && this.config.retrieval.factApi.apiVersion === "v2";
    const applyQualification = async (candidateSelection) => qualifySelectedFacts({
      groups: candidateSelection.groups,
      scopeUri: runtimeFacts.allowedScopes?.[0] ?? null,
      timeoutMs: Math.min(this.config.retrieval.factApi.timeoutMs ?? 1200, 1200),
      resolve: useV2 ? (fact, opts) => factApi.resolve(fact.sourceUri, fact.nativeId, opts) : null
    });
    let qualified = await applyQualification(selection);
    if (qualified.dropped.length) {
      const dropped = qualified.dropped;
      this.loggers.decisions.write("selected_facts_qualified", {
        sessionId: state.sessionId, turn: payload.turn, step: payload.step,
        dropped, annotated: qualified.annotated, remainingGroups: qualified.groups.length, retried: true
      });
      for (const item of dropped) {
        const candidate = view.candidates.get(item.needId);
        if (candidate) candidate.facts = candidate.facts.filter((fact) => fact.id !== item.factId);
      }
      selection = runSelection();
      qualified = await applyQualification(selection);
      this.loggers.decisions.write("selection_retried", {
        sessionId: state.sessionId, turn: payload.turn, step: payload.step,
        dropped, remainingGroups: qualified.groups.length
      });
    }
    if (qualified.changed) {
      selection.groups = qualified.groups;
      if (!selection.groups.length) selection.decision = "abstain";
      this.loggers.decisions.write("selected_facts_qualified", {
        sessionId: state.sessionId, turn: payload.turn, step: payload.step,
        dropped: qualified.dropped, annotated: qualified.annotated, remainingGroups: selection.groups.length
      });
    }
    // Final pre-injection check: a concurrent registry generation change or a
    // late invalidation must not be injected merely because the selector saw it
    // earlier in the same step. Dependency facts are rechecked too.
    const revalidated = revalidateGroups({
      groups: selection.groups, needsById: new Map(open.map((n) => [n.id, n])),
      config: this.config, now: Date.now(), runtimeFacts
    });
    if (revalidated.changed) {
      selection.groups = revalidated.groups;
      if (!selection.groups.length) selection.decision = "abstain";
      this.loggers.decisions.write("knowledge_revalidated", {
        sessionId: state.sessionId, turn: payload.turn, step: payload.step,
        dropped: revalidated.dropped, annotated: revalidated.annotated, remainingGroups: revalidated.groups.length
      });
    }
    if (joint?.record?.selected?.length) {
      const finalFactIds = new Set((selection.groups ?? []).flatMap((group) => (group.facts ?? []).map((fact) => fact.id)));
      const dropped = joint.record.selected.filter((row) => !finalFactIds.has(row.factId));
      joint.record.hardGate = dropped.length
        ? { passed: false, dropped: dropped.map((row) => row.factId) }
        : { passed: true };
      if (dropped.length) {
        const reasons = new Map();
        for (const entry of selection.abstained ?? []) {
          for (const rejected of entry.rejected ?? []) {
            const factId = rejected.fact?.id ?? rejected.factId ?? rejected.id;
            if (factId) reasons.set(factId, rejected.reason ?? rejected.method ?? "unknown");
          }
        }
        this.loggers.decisions.write("tier2_joint_hard_gate_rejected", {
          sessionId: state.sessionId, step: payload.step, turn: payload.turn,
          dropped: dropped.map((row) => row.factId),
          reasons: Object.fromEntries(dropped.map((row) => [row.factId, reasons.get(row.factId) ?? "not_in_candidate_set"]))
        });
      } else {
        this.loggers.decisions.write("tier2_joint_hard_gate_passed", {
          sessionId: state.sessionId, step: payload.step, turn: payload.turn,
          facts: joint.record.selected.map((row) => row.factId)
        });
      }
    }
    // A pool candidate can be sufficient for the gap yet still be dropped by a
    // later validity/qualification gate. Spend at most one bounded synchronous
    // supplement for that need, then rerun selection once. No loop: the need is
    // marked postGateSupplemented before the backend call and the supplement
    // set is not cleared for this turn.
    let postGateSupplemented = false;
    const postGateCfg = this.config.activationPool?.postGateSupplement;
    if (this.config.activationPool?.enabled && postGateCfg?.enabled !== false
      && state.poolSufficientNeedIds?.size && state.postGateBackfillThisTurn < (postGateCfg?.maxPerTurn ?? 1)) {
      const selectedNeedIds = new Set(selection.groups.map((g) => g.need?.id));
      const abstainedReasons = new Map(selection.abstained.map((entry) => [entry.need, entry.reason]));
      const target = open.find((need) => need.status === "open"
        && state.poolSufficientNeedIds.has(need.id)
        && !selectedNeedIds.has(need.id)
        && !["already_injected", "fully_known_context", "already_selected"].includes(abstainedReasons.get(need.id))
        && !state.poolSupplementedNeedIds.has(need.id)
        && !need.postGateSupplemented);
      if (target) {
        let syncBudget = 0;
        if (!state.syncTurnExhausted && this.config.retrieval.route !== "abstain") {
          try {
            this.budget.reserveSync(state.sessionId, state.turn, target.id, 1);
            this.budget.reserveHttp(state.sessionId, target.id);
            syncBudget = 1;
          } catch { syncBudget = 0; }
        }
        target.postGateSupplemented = true;
        if (syncBudget) {
          state.poolSupplementedNeedIds.add(target.id);
          state.postGateBackfillThisTurn += 1;
          state.poolMetrics.postGateBackfills += 1;
          const beforeFacts = this.candidatesFor(view, target.id, state.step).length;
          try {
            await this.recallFor({
              state, view, need: target, mode, reason: "post_gate_pool_supplement", sync: true,
              budgetMs: Math.min(this.config.initialRecall.syncBudgetMs, this.config.budgets.syncBudgetMs)
            });
            const afterFacts = this.candidatesFor(view, target.id, state.step).length;
            const covered = assessGapCoverage({ need: target, facts: this.candidatesFor(view, target.id, state.step), config: this.config }).covered.length > 0;
            if (covered) state.poolMetrics.postGateBackfillSuccess += 1;
            postGateSupplemented = true;
            this.loggers.decisions.write("pool_post_gate_backfill", {
              sessionId: state.sessionId, turn: payload.turn, step: payload.step, needId: target.id,
              before: beforeFacts, after: afterFacts, covered, supplementBudget: 1
            });
          } catch (error) {
            state.poolMetrics.postGateBackfillSkipped += 1;
            this.loggers.decisions.write("pool_post_gate_backfill_skipped", {
              sessionId: state.sessionId, turn: payload.turn, step: payload.step, needId: target.id,
              reason: error?.name === "BudgetExceeded" ? "budget" : "error"
            });
            if (error?.name === "BudgetExceeded") state.syncTurnExhausted = true;
          }
        } else {
          state.poolMetrics.postGateBackfillSkipped += 1;
          this.loggers.decisions.write("pool_post_gate_backfill_skipped", {
            sessionId: state.sessionId, turn: payload.turn, step: payload.step, needId: target.id,
            reason: state.syncTurnExhausted ? "sync_exhausted" : "retrieval_abstain"
          });
        }
      }
    }
    if (postGateSupplemented) {
      selection = runSelection();
      qualified = await applyQualification(selection);
      if (qualified.changed) {
        selection.groups = qualified.groups;
        if (!selection.groups.length) selection.decision = "abstain";
      }
      const retryRevalidated = revalidateGroups({
        groups: selection.groups, needsById: new Map(open.map((n) => [n.id, n])),
        config: this.config, now: Date.now(), runtimeFacts
      });
      if (retryRevalidated.changed) {
        selection.groups = retryRevalidated.groups;
        if (!selection.groups.length) selection.decision = "abstain";
      }
      this.loggers.decisions.write("pool_post_gate_selection_retried", {
        sessionId: state.sessionId, turn: payload.turn, step: payload.step,
        groups: selection.groups.length, qualifiedDropped: qualified.dropped?.length ?? 0,
        revalidatedDropped: retryRevalidated.dropped?.length ?? 0
      });
    }
    if (this.config.reflex2?.candidateOpportunity?.delivery !== true && selection.groups?.length) {
      const kept = [];
      for (const group of selection.groups) {
        if (group?.need?.structure?.proposalOnly) {
          selection.abstained = [...(selection.abstained ?? []), {
            need: group.need.id, reason: "proposal_only",
            factIds: (group.facts ?? []).map((fact) => fact.id)
          }];
          this.loggers.decisions.write("candidate_opportunity_proposal_only", {
            sessionId: state.sessionId, need: group.need.id, step: payload.step,
            factIds: (group.facts ?? []).map((fact) => fact.id)
          });
          continue;
        }
        kept.push(group);
      }
      selection.groups = kept;
      if (!kept.length) selection.decision = "abstain";
    }
    const runtimePassedFacts = selection.groups.flatMap((group) => (group.facts ?? []).map((fact) => fact.id));
    this.runtimeExplain.recordSelection(runtimeGateKey, { selection, needs: open });
    this.runtimeInjection.markPassed(runtimeGateKey, {
      needId: selection.groups[0]?.need?.id ?? null,
      factIds: runtimePassedFacts,
      rejected: selection.rejected,
      abstained: selection.abstained
    });
    if (!selection.groups.length) {
      this.runtimeInjection.markAbstained(runtimeGateKey,
        selection.abstained?.[0]?.reason ?? selection.decision ?? "no_selected_group");
    }
    const alreadyInjectedNeeds = new Set(selection.abstained.filter((a) => a.reason === "already_injected" || a.reason === "fully_known_context").map((a) => a.need));
    for (const need of open) {
      if (need.status !== "open" || !alreadyInjectedNeeds.has(need.id)) continue;
      transitionNeed(need, "satisfied", { closedAtStep: payload.step, closedBy: "existing_context" });
      this.loggers.decisions.write("need_satisfied_by_existing_context", { need: need.id });
    }
    if (mode === "shadow" && this.config.coverageComparison.enabled) {
      // m09221: compare coverage rules on the same needs/candidates/budget.
      // The comparison is a record, not a decision: it cannot inject, close a
      // need or spend injection budget.
      try {
        const comparison = compareCoverageModes({
          modes: this.config.coverageComparison.modes,
          needs: open,
          candidatesFor: (needId) => this.candidatesFor(view, needId, state.step),
          graph: view.graph,
          runtimeFacts,
          config: this.config
        });
        this.loggers.decisions.write("coverage_comparison", {
          sessionId: state.sessionId, turn: payload.turn, step: payload.step,
          disagree: comparison.disagree, decisions: comparison.decisions, results: comparison.results
        });
      } catch (error) {
        // Diagnostics must never break the host turn.
        this.loggers.failures.write("coverage_comparison_failed", { error: String(error?.message ?? error) });
      }
    }
    if (selection.groups.length) {
      this.noteActivation({
        state, facts: selection.groups.flatMap((g) => g.facts ?? []), mode,
        lane: "task", source: "pre-step-selection"
      });
    }
    let attempt;
    if (this.config.experiment?.injectKnowledge === false) {
      // D0 keeps Need admission, recall and selection active, but withholds the
      // injection message. The selection is logged, never shown to the model.
      attempt = { message: null, reason: "experiment_no_injection" };
      this.runtimeInjection.markAbstained(runtimeGateKey, "experiment_no_injection");
      this.loggers.decisions.write("experiment_injection_suppressed", {
        sessionId: state.sessionId, turn: payload.turn, step: payload.step, mode,
        decision: selection.decision, groups: selection.groups.length,
        factIds: selection.groups.flatMap((group) => (group.facts ?? []).map((fact) => fact.id))
      });
    } else {
      attempt = this.controller.attempt({ state, selection, turn: payload.turn, step: payload.step, mode });
    }
    this.loggers.decisions.write("pre_step_decision", {
      sessionId: state.sessionId, turn: payload.turn, step: payload.step, mode,
      decisionFrame: summarizeDecisionFrame(state.decisionFrame),
      needs: open.map((n) => ({ id: n.id, kind: n.kind, gap: n.gap.type, question: n.question, blocking: n.blocking, decisionId: n.decision?.id ?? null, focus: n.structure?.focus ?? null, requiredAttribute: n.structure?.requiredAttribute ?? null })),
      candidates: open.map((n) => {
        const facts = this.candidatesFor(view, n.id, state.step);
        return { need: n.id, candidateIds: facts.map((f) => f.id), candidateOrigins: originCounts(facts) };
      }),
      selectedOrigins: originCounts(selection.groups.flatMap((g) => g.facts ?? [])),
      decision: selection.decision, groups: selection.groups.map((g) => ({ need: g.need.id, facts: g.facts.map((f) => f.id), v: g.score.v, rank: g.score.rank ?? g.score.v, tokens: g.score.tokens, decisionUtility: g.score.components?.decisionUtility ?? null, knowledgeGain: g.score.knowledgeGain ?? null, contextStates: g.contextStates ?? [] })),
      context: contextKnowledge ? contextKnowledge.summary() : null,
      abstained: selection.abstained, rejected: selection.rejected, attempt: attempt.reason,
      runtimeInjection: this.runtimeInjection.snapshot(runtimeGateKey),
      validityRejected: selection.validityRejected ?? [],
      validityConditional: selection.groups.flatMap((g) => (g.facts ?? []).filter((f) => f.knowledgeValidity?.status === "conditional").map((f) => ({ id: f.id, reason: f.knowledgeValidity.reason })))
    });
    if (attempt.shadow) {
      // Shadow stops before any external effect, but it still maintains its own
      // simulated ledger so repeated steps are judged against simulated context.
      const shadowRecord = {
        id: "shadow-" + payload.step + "-" + payload.turn,
        facts: attempt.facts, tokens: attempt.tokens, needIds: attempt.needIds,
        step: payload.step, turn: payload.turn, contextEpoch: state.epoch,
        requestEvidence: "surface_inferred"
      };
      state.shadowInjections.set("shadow-" + attempt.facts.map((f) => f.id).join("-"), shadowRecord);
      if (this.config.sessionDedup.enabled) state.shadowKnowledge.add(shadowRecord, attempt.facts, {
        messageId: null, seq: null, visible: true, contextEpoch: state.epoch
      });
      for (const g of selection.groups) {
        for (const f of g.facts) f.lastUsedStep = payload.step;
        transitionNeed(g.need, "partially_satisfied", { lastInjectedStep: payload.step, injectionCount: (g.need.injectionCount ?? 0) + 1 });
      }
      this.runtimeExplain.recordShadow(runtimeGateKey, {
        needIds: selection.groups.map((group) => group.need?.id).filter(Boolean),
        factIds: runtimePassedFacts
      });
      this.runtimeInjection.markAbstained(runtimeGateKey, "shadow_only");
      return decision;
    }
    if (attempt.message) {
      this.runtimeExplain.recordSerialized(runtimeGateKey, {
        needIds: selection.groups.map((group) => group.need?.id).filter(Boolean),
        factIds: runtimePassedFacts,
        messageId: attempt.message.id ?? null
      });
      for (const g of selection.groups) {
        for (const f of g.facts) f.lastUsedStep = payload.step;
        // Injection is not satisfaction (§11.1). The need stays partially
        // satisfied until a feedback signal or a later success closes it.
        transitionNeed(g.need, "partially_satisfied", { lastInjectedStep: payload.step, injectionCount: (g.need.injectionCount ?? 0) + 1 });
      }
      this.runtimeInjection.markInjected(runtimeGateKey, {
        messageId: attempt.message.id,
        needId: selection.groups[0]?.need?.id ?? null,
        factIds: runtimePassedFacts,
        tokens: attempt.tokens ?? null
      });
      this.loggers.decisions.write("runtime_injection_injected", {
        sessionId: state.sessionId, turn: payload.turn, step: payload.step,
        messageId: attempt.message.id, factIds: runtimePassedFacts,
        needIds: selection.groups.map((group) => group.need?.id).filter(Boolean),
        stage: this.runtimeInjection.snapshot(runtimeGateKey).stage,
        stageName: this.runtimeInjection.snapshot(runtimeGateKey).stageName,
        requestSeq: this.runtimeInjection.snapshot(runtimeGateKey).requestSeq
      });
      this.transactions.submitted(attempt.message.id);
      return { ...decision, messages: [...decision.messages, attempt.message] };
    }
    this.runtimeInjection.markAbstained(runtimeGateKey, attempt.reason ?? "controller_abstained");
    return decision;
  }
  logAdmission(need, stimulus, state) {
    this.loggers.decisions.write("need_admitted", {
      sessionId: state.sessionId,
      id: need.id, needKind: need.kind, needLayer: need.layer ?? "local", persistent: Boolean(need.persistent), gap: need.gap?.type ?? null, blocking: Boolean(need.blocking),
      origin: need.origin ?? null, memoryBasis: need.memoryBasis ?? null,
      ruleId: need.ruleId ?? null, stimulus: stimulus.type, tool: stimulus.tool ?? null,
      question: String(need.question ?? "").slice(0, 600),
      questionChars: String(need.question ?? "").length,
      decisionId: need.decision?.id ?? null, focus: need.structure?.focus ?? null, requiredAttribute: need.structure?.requiredAttribute ?? null,
      askKind: need.structure?.askKind ?? null, decisionObject: need.structure?.decisionObject ?? null,
      uncertain: need.structure?.uncertain === true,
      stimulusChars: typeof stimulus.text === "string" ? stimulus.text.length : null,
      longMessage: stimulus.type === "user-message" ? String(stimulus.text ?? "").length > 800 : null,
      step: state.step, turn: state.turn
    });
  }

  /**
   * P1: every tool failure is an execution observation first. Only a Need with
   * positive memory evidence may be admitted above it. Observations are
   * bounded history, never injection authority.
   */
  recordObservation({ state, tool, isError, detail, text, step, turn }) {
    if (!isError || detail.failureClass === "routine") return null;
    state.executionObservations ??= [];
    const observation = {
      id: "obs-" + String(state.executionObservations.length + 1) + "-" + step,
      tool: tool ?? null, step, turn,
      failureClass: detail.failureClass, basis: detail.basis,
      signature: this.detector.failureSignature(text).slice(0, 200),
      head: String(text ?? "").slice(0, 160),
      chars: String(text ?? "").length,
      memoryRelevant: detail.memoryRelevant === true,
      needAdmitted: null,
      reason: null,
      resolvedAtStep: null, resolvedBy: null,
      at: new Date().toISOString()
    };
    state.executionObservations.push(observation);
    while (state.executionObservations.length > 64) state.executionObservations.shift();
    return observation;
  }

  /**
   * A successful call is evidence only when it retries the same failed
   * operation on the same object. A different command from the same tool must
   * not close the Need.
   */
  resolvesFailure(need, { tool, args, text }) {
    if ((need.source?.tool ?? null) !== tool) return false;
    const failedArgs = operationText(need.source?.args ?? "");
    const nextArgs = operationText(args ?? "");
    if (!failedArgs) return false; // restored/legacy Need: never guess
    if (failedArgs === nextArgs) return true;
    // JSON keys/punctuation are shared boilerplate; compare the operation text.
    const similarity = jaccardBigrams(failedArgs, nextArgs);
    const object = normalizeSpace(need.source?.object ?? need.structure?.focus ?? "").toLowerCase();
    const objectSeen = Boolean(object) && (nextArgs.toLowerCase().includes(object) || String(text ?? "").toLowerCase().includes(object));
    return similarity >= 0.6 || (similarity >= 0.4 && objectSeen);
  }

  resolveNeedsForToolSuccess(state, { tool, step, turn, args = "", text = "" }) {
    if (!state?.needs) return 0;
    let closed = 0;
    for (const need of state.needs.values()) {
      if (need.status !== "open" && need.status !== "partially_satisfied") continue;
      if (need.kind !== "recovery") continue;
      if (Number(need.createdAtStep ?? 0) >= Number(step)) continue;
      if (!this.resolvesFailure(need, { tool, args, text })) continue;
      transitionNeed(need, "satisfied", { step, closedBy: "resolved_by_retry", resolvedBy: tool });
      need.resolution = "resolved";
      state.candidates?.delete(need.id);
      closed++;
      this.loggers.decisions.write("need_resolved", {
        sessionId: state.sessionId, need: need.id, step, turn, by: "tool_success", tool, ruleId: need.ruleId ?? null
      });
    }
    for (const observation of state.executionObservations ?? []) {
      if (observation.resolvedAtStep != null) continue;
      if (observation.tool !== (tool ?? null)) continue;
      if (Number(observation.step ?? 0) >= Number(step)) continue;
      observation.resolvedAtStep = step;
      observation.resolvedBy = "tool_success";
    }
    return closed;
  }
  async onToolStart(exec) {
    const state = this.store.get(exec.agent?.id ?? "unknown") ?? this.store.ensure(exec.agent?.id ?? "unknown");
    if (state.disabled || this.mode === "off") return;
    const args = typeof exec.arguments === "string" ? exec.arguments : JSON.stringify(exec.arguments ?? {});
    const known = new Set(state.entities ?? []);
    const repeated = state.execHistory.some((h) =>
      h.name === exec.name && h.args === args && (exec.callId == null || h.callId !== exec.callId));
    noteToolStart(state, exec);
    if (state.execHistory.length > 20) state.execHistory.shift();
    const text = `${exec.name} ${args}`.slice(0, 800);
    // R5 must not fire on every path or code identifier. Read the tool's own
    // natural-language intent (description/query/reason), not the raw payload.
    const intent = toolIntentText(args);
    // A tool call is not a knowledge gap. R5 may only fire when the tool's own
    // intent names a question or a constraint; otherwise every action summary
    // ("Read X", "Compress Y") becomes a knowledge need that can never be
    // covered, fills the open-need cap and starves real needs.
    const intentNeedsKnowledge = /[?？]/.test(intent)
      || /(怎么|如何|什么|哪些|哪个|多少|是否|为什么|需要|必须|限制|权限|条件|默认值|上限|下限|阈值|参数|配置|版本|步骤)/.test(intent);
    const newEntities = intent && intentNeedsKnowledge
      ? novelEntities({ text: intent, known, max: 3 })
        .filter((e) => isIdentifierLike(e))
        .filter((e) => !/\.(mjs|js|cjs|ts|py|json|jsonl|md|txt|ya?ml|ps1|sh|log|csv|html)$/i.test(e))
        .slice(0, 1)
      : [];
    if (!newEntities.length) return;
    const question = toolQuestion({
      taskSummary: state.taskFrame?.question ?? state.taskSummary,
      tool: exec.name, args: intent, outcome: "start"
    });
    const stimulus = {
      type: "tool-start", text, tool: exec.name,
      entities: newEntities, newEntities, repeated, question, confidence: 0.55
    };
    const view = this.view(state, this.mode);
    this.refreshDecisionFrame(state, stimulus, view);
    const toolStartRows = this.feedback.observe({ state, text: "", toolArgs: args, step: state.step, outcome: "tool_start" });
    this.emitFeedbackRows(state, toolStartRows, this.handoffObservation(args, { kind: "tool_start", tool: exec.name, outcome: "tool_start", step: state.step }));
    for (const need of this.detector.detectAndAdmit(stimulus, { ...state, needs: view.needs, facts: view.facts, injections: state.injections, step: state.step, epoch: state.epoch, turnNewNeeds: state.turnNewNeeds, nextId: state.nextId.bind(state) })) {
      this.logAdmission(need, stimulus, state);
      state.needBasis ??= new Map();
      state.needBasis.set(need.id, { type: stimulus?.type ?? null, tool: stimulus?.tool ?? null, text: stimulus?.text ?? "", isError: stimulus?.isError === true, failureClass: stimulus?.failureClass ?? null, step: state.step, turn: state.turn });
      this.runtimeExplain.recordNeed(this.runtimeGateKey(state), need, state.needBasis.get(need.id), state);
      this.scheduleRecall({ state, need, mode: this.mode, reason: "predictive_prefetch" });
    }
  }
  async onToolResult(exec, result) {
    const state = this.store.get(exec.agent?.id ?? "unknown");
    if (!state || state.disabled || this.mode === "off") return;
    const args = typeof exec.arguments === "string" ? exec.arguments : JSON.stringify(exec.arguments ?? {});
    const text = Array.isArray(result?.content) ? result.content.map((c) => c?.text ?? "").join("\n") : String(result?.value ?? "");
    const repeated = state.execHistory.some((h) =>
      h.name === exec.name && h.args === args && (exec.callId == null || h.callId !== exec.callId));
    // The result callback must stand on its own: a host that emits results
    // without a matching pre-execute still needs repeat detection.
    state.execHistory.push({ name: exec.name, args, callId: exec.callId ?? null, atStep: state.step });
    if (state.execHistory.length > 20) state.execHistory.shift();
    noteToolResult(state, result, text);
    // D-035: a tool result rarely names the task's subject by itself, so an empty
    // entity list made every recovery need fail grounding with no_focus_entity.
    const errorEntities = pickErrorFocusEntities(text.slice(0, 800)).filter((e) => isIdentifierLike(e));
    const isError = Boolean(result?.isError) || looksLikeFailure(text);
    const failureDetail = isError ? classifyToolFailureDetail(text) : { failureClass: null, basis: null, memoryRelevant: false };
    const failureClass = failureDetail.failureClass;
    // A successful call of the failing tool closes the local recovery Need
    // before the new observation is admitted; otherwise the resolved error
    // stays blocking for the rest of the session.
    if (!isError) this.resolveNeedsForToolSuccess(state, { tool: exec.name ?? null, step: state.step, turn: state.turn, args, text });
    state.taskModel?.applyToolResult({
      tool: exec.name, args, outcome: isError ? "error" : "success", text, failureClass,
      at: new Date().toISOString()
    });
    const visible = this.mode === "shadow" ? state.shadowInjections.values() : state.injections.values();
    const conflicts = conflictsWithInjected({
      text, entities: [...new Set([...(state.entities ?? []), ...errorEntities])], injections: [...visible]
    });
    const known = new Set(state.entities ?? []);
    const newEntities = novelEntities({ text: stripVolatilePaths(text.slice(0, 1200)), known, max: 2 })
      .filter((e) => isIdentifierLike(e))
      .filter((e) => !/\.(mjs|js|cjs|ts|py|json|jsonl|md|txt|ya?ml|ps1|sh|log|csv|html)$/i.test(e));
    const investigative = isInvestigativeTask(state.taskFrame?.question ?? state.taskSummary);
    // A successful observation may reveal a new subject worth recalling, but
    // only during investigative work, only for identifier-like entities, and at
    // most two per result. Every new word is not a cognitive need.
    const delegatedTask = Boolean(state.taskFrame?.delegated) || isDelegatedMessage(state.taskFrame?.question ?? "");
    const bindings = !isError && !repeated && investigative && !delegatedTask
      ? successBindings({ text, entities: [...(state.entities ?? []), ...newEntities] })
      : [];
    const successNovelty = !isError && !repeated && investigative && !delegatedTask && newEntities.length > 0;
    const disclosure = !isError && !repeated && investigative && !delegatedTask
      ? successDisclosure({ text, entities: [...(state.entities ?? []), ...newEntities] })
      : null;
    const successBinding = (bindings.length > 0 || Boolean(disclosure)) && !isStatusOnlyOutput(text);
    if (conflicts.length || (isError && newEntities.length) || successNovelty || successBinding) state.bumpEvidence();
    // The failure's subject is in the error text, not the task title. Using the
    // task entities as the focus made every recovery need fail entity grounding.
    // A routine file/path/command-location failure is solved with tools, not
    // long-term memory. Keep the task entities as context but do not make a
    // volatile path segment the focus of a blocking recovery need.
    const focusEntities = isError
      ? (failureClass === "routine" ? [...(state.entities ?? [])] : errorEntities.length ? errorEntities : [...(state.entities ?? [])])
      : (newEntities.length ? newEntities : errorEntities);
    const stimulus = {
      type: "tool-result", text: text.slice(0, 1200), tool: exec.name,
      isError, failureClass, failureBasis: failureDetail.basis, memoryRelevant: failureDetail.memoryRelevant === true,
      empty: !text.trim(), repeated,
      entities: [...new Set(focusEntities)].slice(0, 8),
      newEntities, conflictsWithInjected: conflicts.length > 0 ? conflicts : null,
      successNovelty, successBinding, bindings, disclosure, investigative,
      question: toolQuestion({
        taskSummary: state.taskFrame?.question ?? state.taskSummary,
        tool: exec.name, args, detail: text.slice(0, 200), outcome: isError ? "error" : "success"
      }),
      confidence: isError ? 0.75 : 0.45
    };
    const observation = this.recordObservation({ state, tool: exec.name ?? null, isError, detail: failureDetail, text, step: state.step, turn: state.turn });
    const view = this.view(state, this.mode);
    this.refreshDecisionFrame(state, stimulus, view);
    const toolResultRows = this.feedback.observe({
      state, text, toolArgs: args,
      step: state.step, outcome: isError ? "tool_error" : "tool_ok"
    });
    this.emitFeedbackRows(state, toolResultRows, this.handoffObservation(text, { kind: "tool_result", tool: exec.name, outcome: isError ? "tool_error" : "tool_ok", step: state.step }));
    if (this.handoff && conflicts.length) {
      try {
        this.handoff.recordContradictions({
          state, conflicts,
          observation: this.handoffObservation(text, { kind: "tool_result", tool: exec.name, outcome: "contradicted", step: state.step })
        });
      } catch (error) { this.recordFailure(error); }
    }
    this.loggers.decisions.write("tool_result_observed", {
      sessionId: state.sessionId, tool: exec.name ?? null, isError, failureClass, empty: stimulus.empty,
      repeated, newEntities, bindings, disclosure, conflicts: conflicts.map((c) => ({ factId: c.factId, reason: c.reason })),
      successNovelty, successBinding, investigative, chars: text.length, head: text.slice(0, 120), step: state.step
    });
    // A real tool observation is a local activation signal for candidates the
    // task pool already holds. This never creates a Need, never writes Known,
    // and never injects by itself.
    this.updateBehaviorIntent({
      state, tool: exec.name, text, isError, repeated,
      successNovelty: Boolean(successNovelty || successBinding)
    });
    this.observeActivationPool({
      state, text, mode: this.mode,
      entities: [...new Set([...(focusEntities ?? []), ...(state.entities ?? [])])].slice(0, 20),
      evidenceId: exec.callId ?? (exec.name + ":" + state.step + ":" + state.execHistory.length)
    });
    // A successful observation can change the operation object even when no
    // Need was admitted. Discovery is asynchronous and never blocks the turn.
    if (newEntities.length || conflicts.length || successBinding || disclosure) {
      this.discoverActivation({
        state, mode: this.mode, trigger: "tool-observation",
        text: state.taskFrame?.question ?? state.taskSummary ?? "",
        entities: [...new Set([...(state.taskFrame?.entities ?? []), ...(focusEntities ?? [])])].slice(0, 12),
        objectText: (newEntities.length ? newEntities : focusEntities).join(" ") || text.slice(0, 160)
      });
    }
    if (this.config.extraction.enabled && text.includes(this.config.extraction.marker)) {
      const extracted = extractMarkedFacts({
        text,
        uri: "tool://" + String(exec.callId ?? exec.name ?? "result"),
        docRevision: String(exec.callId ?? Date.now()),
        scopeUri: this.config.scope.scopeUri,
        evidenceStatus: this.config.extraction.evidenceStatus,
        limit: this.config.extraction.maxFactsPerResult
      });
      this.indexFacts(view, extracted);
      this.loggers.decisions.write("extraction", { callId: exec.callId ?? null, accepted: extracted.length });
    }
    const admitted = this.detector.detectAndAdmit(stimulus, { ...state, needs: view.needs, facts: view.facts, injections: state.injections, step: state.step, epoch: state.epoch, turnNewNeeds: state.turnNewNeeds, nextId: state.nextId.bind(state) });
    for (const need of admitted) {
      if (need.kind === "recovery" && need.source) {
        // Resolution needs the failed operation, not only the tool name.
        need.source.args = normalizeSpace(args).slice(0, 500);
        need.source.object = need.structure?.focus ?? null;
      }
      this.logAdmission(need, stimulus, state);
      state.needBasis ??= new Map();
      state.needBasis.set(need.id, { type: stimulus?.type ?? null, tool: stimulus?.tool ?? null, text: stimulus?.text ?? "", isError: stimulus?.isError === true, failureClass: stimulus?.failureClass ?? null, step: state.step, turn: state.turn });
      this.runtimeExplain.recordNeed(this.runtimeGateKey(state), need, state.needBasis.get(need.id), state);
      this.scheduleRecall({ state, need, mode: this.mode, reason: isError ? "tool_result" : "success_observation" });
    }
    if (observation) {
      observation.needAdmitted = admitted.length > 0;
      observation.reason = admitted.length ? "need_admitted" : (observation.memoryRelevant ? "memory_relevant_not_admitted" : "no_memory_basis");
      observation.panelNote = observation.needAdmitted
        ? "已记录工具错误，并建立了记忆需求。"
        : "已记录工具错误，当前没有充分依据表明需要历史记忆。";
      this.loggers.decisions.write("execution_observation", {
        sessionId: state.sessionId, id: observation.id, step: state.step, turn: state.turn,
        tool: observation.tool, failureClass: observation.failureClass, basis: observation.basis,
        head: observation.head, chars: observation.chars, repeated,
        needAdmitted: observation.needAdmitted, reason: observation.reason,
        admittedNeedIds: admitted.map((need) => need.id),
        panelNote: observation.panelNote
      });
    }
  }
  onPostExecute(exec, result) {
    const state = this.store.get(exec.agent?.id ?? "unknown");
    if (!state || state.disabled || this.mode === "off" || !this.runtimeEnabled(state)) return;
    const view = this.view(state, this.mode);
    for (const need of view.needs.values()) {
      if (need.status !== "open") continue;
      if (this.candidatesFor(view, need.id, state.step).length > 0) continue;
      this.scheduleRecall({ state, need, mode: this.mode, reason: "post_execute_supplement" });
    }
  }
  onTurnStopping(agent, turn) {
    const state = this.store.get(agent?.id ?? "unknown");
    if (!state || state.disabled) return;
    const finalized = this.feedback.finalizeStale({ state, step: state.step });
    if (this.handoff && finalized.length) {
      try { this.handoff.recordIgnored({ state, rows: finalized }); } catch (error) { this.recordFailure(error); }
    }
    // P3: an open local Need that outlives its turn is stale. Without this a
    // shadow/off session accumulates Needs forever (the observed TypeError Need
    // survived ~100 steps). Task-level needs are exempt: they describe the task.
    const maxAge = Number(this.config.need?.maxOpenAgeSteps ?? 40);
    for (const need of state.needs.values()) {
      if (need.status !== "open") continue;
      if ((need.layer ?? "local") !== "local") continue;
      if (Number(state.step) - Number(need.createdAtStep ?? 0) <= maxAge) continue;
      transitionNeed(need, "expired", { step: state.step, closedAtStep: state.step, closedBy: "age" });
      state.candidates?.delete(need.id);
      this.loggers.decisions.write("need_closed", {
        sessionId: state.sessionId, need: need.id, step: state.step, status: "expired", by: "age",
        ageSteps: Number(state.step) - Number(need.createdAtStep ?? 0), origin: need.origin ?? null, ruleId: need.ruleId ?? null
      });
    }
    for (const need of state.needs.values()) {
      if (need.status !== "partially_satisfied") continue;
      const recs = [...state.injections.values()].filter((r) => r.needId === need.id);
      const positive = recs.some((r) => Number(r.feedback?.weight ?? 0) > 0);
      if (positive) {
        transitionNeed(need, "satisfied", { closedAtStep: state.step, closedBy: "feedback" });
      } else if (Number(need.lastInjectedStep ?? 0) + 2 < state.step) {
        transitionNeed(need, "expired", { closedAtStep: state.step, closedBy: "no_feedback" });
      }
    }
    const tokenUsage = this.probeTokenUsage(agent, state, turn);
    this.loggers.decisions.write("turn_stopping", {
      sessionId: state.sessionId, turn, needs: state.needs.size, candidates: state.candidates.size,
      tokenUsageKind: tokenUsage?.baselineKind ?? null,
      providerInputTokens: state.usage.inputTokens,
      providerOutputTokens: state.usage.outputTokens,
      providerTotalTokens: state.usage.totalTokens,
      providerRequests: state.usage.requests,
      injectedTokens: this.ledger.totalTokens(state.sessionId), feedbackFinalized: finalized.length
    });
    for (const expired of this.transactions.expire(state.step + 1)) this.controller.onExpired(expired, state);
    state.turnNewNeeds = 0;
  }
  handleCompactionLifecycle(state, event) {
    const type = String(event?.type ?? "");
    if (!type.startsWith("compaction/") && type !== "user/message") return false;
    state.compactionTracker ??= new CompactionTracker({ sessionId: state.sessionId });
    const tracker = state.compactionTracker;
    if (type === "compaction/start" || type === "compaction/summary") {
      tracker.observe(event);
      return true;
    }
    if (type === "compaction/end") {
      tracker.observe(event);
      return false;
    }
    if (type !== "user/message" || !tracker.active) return false;
    const sourceSeqs = event?.sourceEventSeqs ?? event?.data?.sourceEventSeqs ?? [];
    const surfaceOp = event?.surfaceOp ?? event?.data?.surfaceOp ?? null;
    const isCheckpoint = surfaceOp?.op === "replace" || Array.isArray(sourceSeqs);
    if (!isCheckpoint) return false;
    tracker.observe(event);
    const records = [...state.injections.values()];
    const epoch = tracker.finalize({ records, taskModel: state.taskModel ?? null });
    if (!epoch) return false;
    const compactedRecords = records.filter((record) => Number.isInteger(record.seq) && epoch.shadowedSeqs.includes(record.seq) && !record.compacted);
    const retainedFull = new Set(epoch.retention.filter((item) => item.retention === "retained_full").map((item) => item.seq));
    const compactedSeqs = epoch.shadowedSeqs.filter((seq) => !retainedFull.has(seq));
    const compacted = markCompactedSeqs(state, compactedSeqs);
    state.bumpEpoch();
    // P6: tool output is part of the surface. Once it is compacted the fact is
    // no longer "already in context", so a later active recall may return it
    // again; until then the mark prevents duplicate delivery.
    if (state.activeRecall?.size) {
      this.loggers.decisions.write("active_recall_cleared", {
        sessionId: state.sessionId, epoch: state.epoch, count: state.activeRecall.size
      });
      state.activeRecall.clear();
    }
    state.compactionEpochs.push(epoch);
    while (state.compactionEpochs.length > 32) state.compactionEpochs.shift();
    state.lastCompactionEpoch = epoch;
    state.compactedRanges.push({ seqs: [...epoch.shadowedSeqs], contextEpoch: state.epoch, compactionId: epoch.compactionId, at: epoch.createdAt });
    while (state.compactedRanges.length > 64) state.compactedRanges.shift();
    if (this.config.sessionDedup.enabled) {
      state.sessionKnowledge.markCompactedSeqs(compactedSeqs, state.epoch);
      state.shadowKnowledge.markCompactedSeqs(compactedSeqs, state.epoch);
    }
    const retention = epoch.retention.reduce((acc, item) => {
      acc[item.retention] = (acc[item.retention] ?? 0) + 1;
      return acc;
    }, {});
    this.loggers.decisions.write("compaction_epoch", {
      sessionId: state.sessionId, epoch: state.epoch, compactionId: epoch.compactionId,
      epochId: epoch.epochId, shadowedSeqs: epoch.shadowedSeqs, compactedSeqs, compacted,
      retention, needsReinjection: epoch.needsReinjection, summarySeq: epoch.summarySeq
    });
    this.runtimeInjection.markRetention(this.runtimeGateKey(state), {
      epoch: state.epoch,
      retainedFactIds: epoch.retention.filter((item) => item.retention === "retained_full").map((item) => item.factId),
      needsReinjection: epoch.needsReinjection
    });
    state.taskModel?.applyCompactionSummary(epoch.summaryText, { compactionId: epoch.compactionId });
    if (this.reflex2On() && this.config.reflex2.retentionRecovery) {
      this.seedRetentionRecovery(state, epoch, records, state.step);
    } else if (compactedRecords.length && epoch.summaryText) {
      this.recoverAfterCompaction(state, compactedRecords, epoch.summaryText, state.step);
    }
    this.persistState(state, "after_compaction_epoch");
    return true;
  }
  seedRetentionRecovery(state, epoch, records, step) {
    const items = (epoch.retention ?? []).filter((item) => item.needsReinjection);
    if (!items.length) return [];
    const factById = new Map();
    for (const record of records) for (const fact of record.facts ?? []) if (fact?.id) factById.set(fact.id, fact);
    const created = [];
    for (const item of items) {
      const fact = factById.get(item.factId);
      if (!fact) continue;
      const oldNeed = (item.needIds ?? []).map((id) => state.needs.get(id)).find(Boolean);
      if (!oldNeed) continue;
      const duplicate = [...state.needs.values()].some((need) => need.recoveryOf === oldNeed.id
        && (need.status === "open" || need.status === "partially_satisfied"));
      if (duplicate) continue;
      const need = {
        ...oldNeed,
        id: state.nextId("need"),
        status: "open",
        recoveryOf: oldNeed.id,
        recoveryReason: "compaction_retention",
        recoveryFactId: fact.id,
        createdAtStep: step,
        epoch: state.epoch,
        injectionCount: 0,
        lastInjectedStep: null,
        closedAtStep: null,
        closedBy: null,
        source: { ...(oldNeed.source ?? {}), kind: "recovery", reason: "compaction_retention" }
      };
      state.needs.set(need.id, need);
      state.candidates.set(need.id, {
        facts: [fact],
        expiresAtStep: step + (this.config.memory.recoveryTtlSteps ?? 2),
        source: "compaction_retention"
      });
      state.rollingPool?.mark(fact, "qualified", "compaction_needs_reinjection");
      created.push(need.id);
      this.loggers.decisions.write("compaction_retention_recovery", {
        sessionId: state.sessionId, oldNeed: oldNeed.id, newNeed: need.id,
        fact: fact.id, retention: item.retention, epoch: state.epoch
      });
    }
    return created;
  }
  onSessionEvent(session, event) {
    const state = this.store.get(session?.id ?? session?.sessionId ?? "unknown") ?? this.store.get(session?.agentId ?? "");
    if (!state || state.disabled) return;
    if (event?.type === "request/header") {
      const runtimeKey = this.runtimeGateKey(state);
      const at = event.time ?? Date.now();
      this.runtimeInjection.markRequestHeader(runtimeKey, { seq: event.seq ?? null, at });
      this.runtimeExplain.recordRequest(runtimeKey, { seq: event.seq ?? null, at });
    }
    if (event?.type === "user/message") {
      const message = event.data ?? {};
      if (event.surfaceOp === "append" && message.id) {
        const txn = this.transactions.byMessageId.get(message.id);
        if (txn && txn.state !== "persisted") {
          const committed = this.controller.onPersisted({ state, messageId: message.id, seq: event.seq });
          if (committed) {
            committed.messageId = message.id;
            committed.seq = event.seq;
            committed.memoryId = injectionMemoryId(message.id, committed.facts);
            state.injections.set(committed.memoryId, committed);
            if (this.config.sessionDedup.enabled) state.sessionKnowledge.add(committed, committed.facts, {
              messageId: committed.messageId, seq: committed.seq,
              contextEpoch: committed.contextEpoch, requestEvidence: committed.requestEvidence,
              visible: true
            });
            if (this.handoff) {
              try { this.handoff.recordInjection({ state, record: committed, need: state.needs.get(committed.needId) ?? null }); } catch (error) { this.recordFailure(error); }
            }
          }
          state.injectedSeqs.set(message.id, event.seq);
          trimWorkingMemory(state, this.config, (k, f) => this.loggers.decisions.write(k, f));
          this.persistState(state, "after_persisted");
        } else if (message.source?.kind === this.config.injection.sourceKind) {
          state.injectedSeqs.set(message.id, event.seq);
        }
      }
    }
    if (this.handleCompactionLifecycle(state, event)) return;
    if (event?.type === "assistant/message") {
      const inner = event.data?.message ?? event.data ?? {};
      state.taskModel?.applyAssistantMessage(inner, { messageId: inner.id ?? null });
      this.recordProviderUsage(state, event);
      const assistantRows = this.feedback.observe({ state, text: contentText(inner), step: event.data?.step ?? state.step, outcome: "assistant" });
      this.emitFeedbackRows(state, assistantRows, this.handoffObservation(contentText(inner), { kind: "assistant_message", outcome: "assistant", step: event.data?.step ?? state.step }));
    }
    if (event?.type === "tool/message") {
      const inner = event.data?.message ?? event.data ?? {};
      const toolMessageRows = this.feedback.observe({ state, text: contentText(inner), step: event.data?.step ?? state.step, outcome: "tool" });
      this.emitFeedbackRows(state, toolMessageRows, this.handoffObservation(contentText(inner), { kind: "tool_message", outcome: "tool", step: event.data?.step ?? state.step }));
    }
    if (event?.type !== "system/message" && event?.surfaceOp && typeof event.surfaceOp === "object" && event.surfaceOp.op === "replace") {
      const { startSeq, endSeq } = event.surfaceOp;
      const compactedRecords = [...state.injections.values()].filter((r) =>
        Number.isInteger(r.seq) && r.seq >= startSeq && r.seq <= endSeq && !r.compacted
      );
      const compacted = markCompacted(state, startSeq, endSeq);
      if (compacted > 0) {
        state.bumpEpoch();
        state.compactedRanges.push({ startSeq, endSeq, contextEpoch: state.epoch, at: new Date().toISOString() });
        if (state.compactedRanges.length > 64) state.compactedRanges.splice(0, state.compactedRanges.length - 64);
        if (this.config.sessionDedup.enabled) {
          state.sessionKnowledge.markCompacted(startSeq, endSeq, state.epoch);
          state.shadowKnowledge.markCompacted(startSeq, endSeq, state.epoch);
        }
        this.loggers.decisions.write("compaction_observed", { sessionId: state.sessionId, startSeq, endSeq, compacted, epoch: state.epoch });
        this.recoverAfterCompaction(state, compactedRecords, eventText(event), state.step);
        // R9: compaction removes visible conditions. The recovery path above
        // only handles constraint/recovery needs; the detector path records the
        // condition gap itself so it can be selected at the next pre-step.
        const summary = eventText(event);
        if (summary) {
          state.bumpEvidence();
          const stimulus = {
            type: "compaction", text: summary, entities: extractEntities(summary),
            question: "上下文压缩后需要恢复的条件：" + (extractTaskFrame(summary).question || summary.slice(0, 200)),
            confidence: 0.5
          };
          const view = this.view(state, this.mode);
          this.refreshDecisionFrame(state, stimulus, view);
          for (const need of this.detector.detectAndAdmit(stimulus, {
            ...state, needs: view.needs, facts: view.facts, injections: state.injections,
            step: state.step, epoch: state.epoch, turnNewNeeds: state.turnNewNeeds, nextId: state.nextId.bind(state)
          })) {
            this.logAdmission(need, stimulus, state);
      state.needBasis ??= new Map();
      state.needBasis.set(need.id, { type: stimulus?.type ?? null, tool: stimulus?.tool ?? null, text: stimulus?.text ?? "", isError: stimulus?.isError === true, failureClass: stimulus?.failureClass ?? null, step: state.step, turn: state.turn });
      this.runtimeExplain.recordNeed(this.runtimeGateKey(state), need, state.needBasis.get(need.id), state);
            this.scheduleRecall({ state, need, mode: this.mode, reason: "compaction" });
          }
        }
        this.persistState(state, "after_compaction");
      }
    }
  }
  persistState(state, reason) {
    if (!this.persistence || !state) return null;
    try {
      const path = this.persistence.save(state, this.ledger);
      this.loggers.decisions.write("state_saved", { sessionId: state.sessionId, path, reason });
      return path;
    } catch (error) {
      this.loggers.failures.write("state_save_failed", { sessionId: state.sessionId, reason, error: String(error?.message ?? error) });
      return null;
    }
  }
  recoverAfterCompaction(state, records, summaryText, step) {
    if (!this.config.memory?.compactionRecovery || !records.length) return [];
    const summary = String(summaryText ?? "").toLowerCase();
    if (!summary) return [];
    const created = [];
    for (const rec of records) {
      const need = state.needs.get(rec.needId);
      if (!need) continue;
      if (need.kind !== "constraint" && need.kind !== "recovery") continue;
      if (need.status !== "open" && need.status !== "partially_satisfied") continue;
      const entities = [...new Set([
        ...(need.entities ?? []),
        ...extractEntities((rec.facts ?? []).map((f) => f.statement ?? "").join(" "))
      ])].filter(Boolean);
      const hit = entities.find((e) => summary.includes(String(e).toLowerCase()));
      if (!hit) continue;
      const duplicate = [...state.needs.values()].some((n) => n.recoveryOf === need.id && (n.status === "open" || n.status === "partially_satisfied"));
      if (duplicate) continue;
      const facts = (rec.facts ?? []).map((f) => state.facts.get(f.id)).filter(Boolean);
      if (!facts.length) continue;
      const recovered = {
        ...need,
        id: state.nextId("need"),
        status: "open",
        recoveryOf: need.id,
        recoveryEntity: hit,
        createdAtStep: step,
        epoch: state.epoch,
        injectionCount: 0,
        lastInjectedStep: null,
        closedAtStep: null,
        closedBy: null
      };
      state.needs.set(recovered.id, recovered);
      state.candidates.set(recovered.id, {
        facts,
        expiresAtStep: step + (this.config.memory.recoveryTtlSteps ?? 2),
        source: "compaction_recovery"
      });
      created.push(recovered.id);
      this.loggers.decisions.write("compaction_recovery", {
        sessionId: state.sessionId, oldNeed: need.id, newNeed: recovered.id,
        entity: hit, facts: facts.map((f) => f.id), epoch: state.epoch
      });
    }
    return created;
  }
  runtimeGateKey(stateOrId) {
    if (typeof stateOrId === "string") return stateOrId;
    return stateOrId?.sessionId ?? stateOrId?.agentId ?? "unknown";
  }

  runtimeEnabled(state) {
    if (!this.config.runtimeInjection.enabled) return false;
    return this.runtimeInjection.isEnabled(this.runtimeGateKey(state));
  }

  /** Expire restored local Needs that belong to a previous process/step space. */
  reconcileRestoredNeeds(state) {
    let expired = 0;
    for (const need of state.needs.values()) {
      if (need.status !== "open" && need.status !== "partially_satisfied") continue;
      // A snapshot Need belongs to an earlier process/task generation. Do not
      // restore it as active: a new process must re-establish the gap.
      transitionNeed(need, "expired", { step: 0, closedAtStep: 0, closedBy: "restored_stale" });
      state.candidates?.delete(need.id);
      expired++;
      this.loggers.decisions.write("need_closed", {
        sessionId: state.sessionId, need: need.id, step: 0, status: "expired", by: "restored_stale",
        origin: need.origin ?? null, ruleId: need.ruleId ?? null
      });
    }
    return expired;
  }

  /**
   * Experiment guardrails: enforce the read line/byte cap and keep grep bounded.
   * Returns a refusal string or null. Disabled unless config.guardrails.enabled.
   */
  guardToolCall(exec) {
    const g = this.config.guardrails ?? {};
    if (g.enabled !== true) return null;
    const name = String(exec?.name ?? "");
    let args = {};
    try { args = typeof exec?.arguments === "string" ? JSON.parse(exec.arguments) : (exec?.arguments ?? {}); } catch { return "invalid tool arguments"; }
    if (name === "read") {
      const maxLines = Math.max(1, Number(g.readMaxLines ?? 300));
      const maxBytes = Math.max(1000, Number(g.readMaxBytes ?? 8192));
      const limit = Number(args.limit ?? 2000);
      if (!Number.isFinite(limit) || limit <= 0 || limit > maxLines) {
        return "read limit must be between 1 and " + maxLines + "; use offset/limit to page";
      }
      try {
        const text = readFileSync(String(args.file_path ?? ""), "utf8");
        const lines = text.split(/\r?\n/);
        const start = Math.max(0, Number(args.offset ?? 1) - 1);
        const slice = lines.slice(start, start + limit).join("\n");
        if (Buffer.byteLength(slice, "utf8") > maxBytes) {
          return "requested read range exceeds " + maxBytes + " bytes; use a smaller limit";
        }
      } catch { /* the read tool reports missing files itself */ }
      return null;
    }
    if (name === "grep") return "grep is disabled in this experiment; use memory_grep (bounded, max 20 matches)";
    return null;
  }

  /** Bounded grep over the staged corpus; no shell, no unbounded output. */
  boundedGrep({ pattern, path: target, include } = {}) {
    const g = this.config.guardrails ?? {};
    const maxMatches = Math.max(1, Number(g.grepMaxMatches ?? 20));
    const maxBytes = Math.max(1000, Number(g.grepMaxBytes ?? 8192));
    if (!pattern) return { status: "error", reason: "pattern_required", matches: [] };
    let re;
    try { re = new RegExp(String(pattern), "i"); } catch (error) { return { status: "error", reason: "invalid_pattern", error: String(error?.message ?? error), matches: [] }; }
    const root = resolvePath(String(target ?? "."));
    const files = [];
    const walk = (dir, depth) => {
      if (files.length >= 20 || depth > 3) return;
      let entries = [];
      try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        if (entry.name.startsWith(".")) continue;
        const full = joinPath(dir, entry.name);
        if (entry.isDirectory()) walk(full, depth + 1);
        else if (entry.isFile()) {
          if (include && !full.toLowerCase().endsWith(String(include).replace(/^\*/, "").toLowerCase())) continue;
          files.push(full);
        }
      }
    };
    let fileTarget = false;
    try {
      if (statSync(root).isDirectory()) walk(root, 0);
      else { fileTarget = true; files.push(root); }
    } catch { return { status: "error", reason: "path_not_found", matches: [] }; }
    const matches = [];
    let bytes = 0;
    for (const file of files) {
      let lines = [];
      try { lines = readFileSync(file, "utf8").split(/\r?\n/); } catch { continue; }
      for (let i = 0; i < lines.length; i++) {
        if (!re.test(lines[i])) continue;
        const text = lines[i].slice(0, 200);
        bytes += Buffer.byteLength(text, "utf8") + 40;
        if (bytes > maxBytes) return { status: "truncated", reason: "byte_cap", matches, files: files.length };
        matches.push({ path: (fileTarget ? basenamePath(file) : relativePath(root, file)).replace(/\\/g, "/"), line: i + 1, text });
        if (matches.length >= maxMatches) return { status: "truncated", reason: "match_cap", matches, files: files.length };
      }
    }
    return { status: "ok", matches, files: files.length };
  }

  /**
   * Coverage is granted by actual request visibility, not by the tool's return
   * value. The statement must appear in the messages of this request.
   */
  verifyActiveRecallVisibility(state, messages = [], step = 0) {
    if (!state?.activeRecall?.size) return 0;
    const surface = normalizeSpace(JSON.stringify(messages ?? []));
    if (!surface) return 0;
    let changed = 0;
    for (const row of state.activeRecall.values()) {
      if (row?.status === "delivered") continue;
      const signature = normalizeSpace(row?.statement ?? "").slice(0, 80);
      if (!signature || signature.length < 12) continue;
      if (!surface.includes(signature)) continue;
      row.status = "delivered";
      row.visibleAtStep = step;
      row.visibleAt = new Date().toISOString();
      changed++;
    }
    if (changed) {
      this.loggers.decisions.write("active_recall_visible", {
        sessionId: state.sessionId, step, count: changed,
        factIds: [...state.activeRecall.values()].filter((r) => r.status === "delivered").map((r) => r.factId)
      });
    }
    return changed;
  }

  /**
   * P6: agent-initiated, read-only recall. It is not a Need and never creates
   * one; it shares the router, fact identity, rolling pool, context coverage,
   * budget and ContextEpoch with the automatic path. Failures return an empty
   * result instead of a recovery loop.
   */
  async activeRecall(state, { query, limit = 4, turn = null } = {}) {
    const text = normalizeSpace(String(query ?? "")).slice(0, 400);
    if (!text) return { status: "empty", reason: "empty_query", facts: [], alreadyInContext: 0 };
    if (!this.config.activeRecall?.enabled) return { status: "tool_disabled", reason: "disabled", facts: [], alreadyInContext: 0 };
    if (this.config.activeRecall?.permission && this.config.activeRecall.permission !== "allowed") {
      return { status: "permission_denied", reason: "permission", facts: [], alreadyInContext: 0 };
    }
    if (this.mode === "off") return { status: "unavailable", reason: "mode_off", facts: [], alreadyInContext: 0 };
    state.activeRecallCalls ??= new Map();
    const turnKey = String(turn ?? state.turn ?? "?");
    const used = state.activeRecallCalls.get(turnKey) ?? 0;
    const maxCalls = Math.max(1, Number(this.config.activeRecall.maxCallsPerTurn ?? 3));
    if (used >= maxCalls) return { status: "budget", reason: "turn_call_cap", facts: [], alreadyInContext: 0, used, maxCalls };
    state.activeRecallCalls.set(turnKey, used + 1);
    const maxFacts = Math.max(1, Math.min(8, Number(limit) || Number(this.config.activeRecall.maxFacts ?? 4)));
    const timeoutMs = Math.max(100, Number(this.config.activeRecall.timeoutMs ?? 4000));
    const startedAt = Date.now();
    const { buildQuery } = await import("../need/query.mjs");
    const entities = extractQuestionEntities(text);
    const synthetic = createNeed({
      id: "active-recall-" + String(state.step) + "-" + String(Date.now()),
      kind: "knowledge", question: text, entities,
      gap: { type: "definition" }, ruleId: "ACTIVE-RECALL", epoch: state.epoch, step: state.step,
      scopeUri: this.config.scope.scopeUri, layer: "local",
      structure: { focus: entities[0] ?? null, requiredAttribute: "definition", goal: state.taskFrame?.question ?? null }
    });
    synthetic.structure.requiredAttribute = "definition";
    const recallQuery = buildQuery(synthetic, { decisionFrame: state.decisionFrame });
    // The isolated frozen index is a real read-only backend. The remote router
    // may be unavailable; local facts still answer the tool, and the two are
    // distinguished in the result instead of being merged silently.
    const localSearch = this.factIndex
      ? this.factIndex.search({
          query: text,
          mode: this.config.retrieval?.factIndex?.mode ?? "bm25",
          limit: Math.max(maxFacts * 3, 8),
          useEmbedding: false
        }).then((row) => row?.facts ?? []).catch(() => [])
      : Promise.resolve([]);
    const routerCall = this.router.recall({ query: recallQuery, sessionId: state.sessionId, needId: null, sync: true, timeoutMs })
      .then((row) => ({ ok: true, row }))
      .catch((error) => ({ ok: false, error: String(error?.message ?? error) }));
    const timedOut = Symbol("timeout");
    const timer = new Promise((resolve) => setTimeout(() => resolve(timedOut), timeoutMs));
    const settled = await Promise.race([routerCall, timer]);
    const localFacts = await localSearch;
    let backendStatus = "ok";
    let result = null;
    if (settled === timedOut) backendStatus = "timeout";
    else if (!settled.ok) backendStatus = "backend_unavailable";
    else result = settled.row;
    if (settled === timedOut || !settled.ok) {
      this.loggers.failures.write("active_recall_backend", {
        sessionId: state.sessionId, step: state.step, query: text.slice(0, 160),
        status: backendStatus, localFacts: localFacts.length,
        error: settled === timedOut ? "timeout" : settled.error
      });
    }
    const remoteFacts = result
      ? factsFromDocuments(result?.documents ?? [], { need: synthetic, decisionFrame: state.decisionFrame, config: this.config })
      : [];
    const seen = new Set();
    let facts = [];
    for (const fact of [...localFacts, ...remoteFacts]) {
      if (!fact?.statement) continue;
      const key = fact.factUid ?? fact.id ?? candidateFactKey(fact);
      if (seen.has(key)) continue;
      seen.add(key);
      facts.push(fact);
    }
    if (!facts.length) {
      const status = backendStatus === "timeout" ? "timeout" : backendStatus === "backend_unavailable" ? "backend_unavailable" : "empty";
      this.loggers.decisions.write("active_recall", {
        sessionId: state.sessionId, step: state.step, turn: state.turn, query: text.slice(0, 160),
        returned: 0, delivered: 0, alreadyInContext: 0, status,
        backendStatus, localFacts: localFacts.length,
        errors: (result?.errors ?? []).slice(0, 4), durationMs: Date.now() - startedAt
      });
      return { status, reason: backendStatus === "ok" ? "no_candidates" : backendStatus, facts: [], alreadyInContext: 0, query: text, backendStatus };
    }
    // Context coverage: never return a fact the current request already carries.
    const covered = new Set();
    for (const row of state.activeRecall?.values?.() ?? []) {
      if (row?.factId) covered.add(row.factId);
      if (row?.factUid) covered.add(row.factUid);
    }
    for (const rec of [...state.injections.values()].filter((r) => !r.compacted)) {
      for (const fact of rec.facts ?? []) { if (fact?.id) covered.add(fact.id); if (fact?.factUid) covered.add(fact.factUid); }
    }
    const visible = normalizeSpace((state.lastObservation?.text ?? "") + " " + String(state.taskFrame?.question ?? ""));
    const delivered = [];
    let already = 0;
    for (const fact of facts) {
      if (!fact?.statement) continue;
      if (covered.has(fact.id) || covered.has(fact.factUid)) { already++; continue; }
      // A statement already fully visible in the current context is covered too.
      if (visible.length >= 200 && bigramContainment(visible, fact.statement) >= 0.9) { already++; continue; }
      delivered.push(fact);
      if (delivered.length >= maxFacts) break;
    }
    state.activeRecall ??= new Map();
    for (const fact of delivered) {
      state.activeRecall.set(fact.id ?? candidateFactKey(fact), {
        factId: fact.id ?? null, factUid: fact.factUid ?? null, nativeId: fact.nativeId ?? null,
        statement: String(fact.statement ?? "").slice(0, 400),
        sourceUri: fact.sourceUri ?? null, topicUri: fact.topicUri ?? null,
        evidenceStatus: fact.evidenceStatus ?? null, evidenceLevel: fact.evidenceLevel ?? null,
        lifecycleStatus: fact.lifecycleStatus ?? fact.status ?? null,
        epoch: state.epoch, step: state.step, turn: state.turn,
        query: text.slice(0, 160), at: new Date().toISOString(),
        // Coverage is not granted on return. It is granted only when the next
        // actual request contains this statement (verifyActiveRecallVisibility).
        status: "pending", visibleAtStep: null, visibleAt: null
      });
    }
    if (delivered.length) {
      this.ingestRollingCandidates(state, delivered, { origin: "agent_recall", needId: null, step: state.step, epoch: state.epoch, source: "active_recall" });
    }
    this.loggers.decisions.write("active_recall", {
      sessionId: state.sessionId, step: state.step, turn: state.turn, query: text.slice(0, 160),
      returned: facts.length, delivered: delivered.length, alreadyInContext: already,
      status: delivered.length ? "ok" : "covered", backendStatus, localFacts: localFacts.length,
      factIds: delivered.map((f) => f.id),
      route: result?.route ?? null, durationMs: Date.now() - startedAt, errors: (result?.errors ?? []).slice(0, 4)
    });
    return {
      status: delivered.length ? "ok" : "covered", backendStatus,
      query: text, returned: facts.length, alreadyInContext: already,
      facts: delivered.map((fact) => ({
        factId: fact.id ?? null, nativeId: fact.nativeId ?? null, factUid: fact.factUid ?? null,
        statement: String(fact.statement ?? "").slice(0, 400),
        sourceUri: fact.sourceUri ?? null, topicUri: fact.topicUri ?? null,
        evidenceStatus: fact.evidenceStatus ?? null, evidenceLevel: fact.evidenceLevel ?? null,
        lifecycleStatus: fact.lifecycleStatus ?? fact.status ?? null,
        revision: fact.revision ?? null,
        conditions: fact.conditions ?? [], exceptions: fact.exceptions ?? []
      }))
    };
  }

  /** Adapter used by the model-facing tool. */
  async activeRecallTool(args, exec) {
    try {
      const sessionId = exec?.agent?.session?.id ?? null;
      if (!sessionId) return { status: "unavailable", reason: "no_session", facts: [] };
      const state = this.store.get(sessionId);
      if (!state || state.disabled) return { status: "unavailable", reason: "no_state", facts: [] };
      const row = await this.activeRecall(state, { query: args?.query, limit: args?.limit, turn: state.turn });
      return { ...row, sessionId };
    } catch (error) {
      this.recordFailure(error);
      return { status: "unavailable", reason: "tool_error", facts: [], error: String(error?.message ?? error).slice(0, 200) };
    }
  }

  runtimeStatus(sessionId) {
    const key = this.runtimeGateKey(sessionId);
    const gate = this.runtimeInjection.snapshot(key);
    const configuredMode = this.mode;
    const effective = configuredMode === "off"
      ? "off"
      : configuredMode === "shadow"
        ? "shadow_only"
        : (gate.enabled ? "active" : "disabled");
    const state = this.store.get(key);
    let reflex2 = null;
    if (state) {
      const currentEpoch = state.epoch ?? 0;
      const currentGeneration = state.taskModel?.taskGeneration ?? state.taskGeneration ?? 0;
      const records = [...state.injections.values()];
      const delivered = records.filter((record) => record.contextEpoch === currentEpoch && !record.compacted).map((record) => ({
        messageId: record.messageId ?? null,
        needId: record.needId ?? null,
        needIds: (record.needs ?? []).map((need) => need.id),
        factIds: (record.facts ?? []).map((fact) => fact.id),
        tokens: record.tokens ?? null,
        contextEpoch: record.contextEpoch ?? null,
        seq: record.seq ?? null,
        source: record.need?.source?.kind ?? "active"
      }));
      const deliveredFactIds = new Set(delivered.flatMap((row) => row.factIds));
      const pool = state.rollingPool?.snapshot({ includeFacts: true }) ?? [];
      const candidatePool = pool.map((entry) => ({
        ...entry,
        fact: undefined,
        statement: entry.fact?.statement ?? null,
        nativeId: entry.fact?.nativeId ?? null,
        topicUri: entry.fact?.topicUri ?? entry.fact?.sourceUri ?? null,
        sourceUri: entry.fact?.sourceUri ?? null,
        evidenceStatus: entry.fact?.evidenceStatus ?? null,
        evidenceLevel: entry.fact?.evidenceLevel ?? null,
        conditions: entry.fact?.conditions ?? [],
        exceptions: entry.fact?.exceptions ?? [],
        factEvidence: entry.factEvidence ?? null,
        associationIsOriginalEvidence: entry.associationIsOriginalEvidence === true,
        inCurrentContext: deliveredFactIds.has(entry.fact?.id)
      }));
      const reinjected = records.filter((record) => record.need?.source?.kind === "recovery"
        || (record.needs ?? []).some((need) => need?.source?.kind === "recovery")).map((record) => ({
        messageId: record.messageId ?? null,
        needId: record.needId ?? null,
        factIds: (record.facts ?? []).map((fact) => fact.id),
        contextEpoch: record.contextEpoch ?? null,
        recoveryOf: record.need?.recoveryOf ?? null,
        reason: record.need?.recoveryReason ?? record.need?.source?.reason ?? null
      }));
      reflex2 = {
        enabled: this.reflex2On(),
        task: state.taskModel ? {
          sessionId: state.taskModel.sessionId,
          taskId: state.taskModel.taskId,
          generation: state.taskModel.taskGeneration ?? 0,
          status: state.taskModel.taskStatus ?? "idle",
          primaryGoal: state.taskModel.primaryGoal ?? "",
          currentStep: state.taskModel.currentStep ?? "",
          subGoals: (state.taskModel.subGoals ?? []).map((item) => ({ ...item })),
          pendingTasks: [...(state.taskModel.pendingTasks ?? [])],
          history: (state.taskModel.taskHistory ?? []).slice(-12).map((item) => ({ ...item })),
          completionClaim: state.taskModel.completionClaim ? { ...state.taskModel.completionClaim } : null,
          lastTransition: state.taskModel.lastTransition ? { ...state.taskModel.lastTransition } : null
        } : null,
        runtimeLifecycle: {
          snapshotRestored: state.snapshotRestored === true,
          restoredAt: state.snapshotRestoredAt ?? null,
          live: state.snapshotRestored !== true
        },
        taskModel: state.taskModel?.snapshot() ?? null,
        candidatePool,
        candidateStats: state.rollingPool?.stats() ?? null,
        candidateEvents: state.rollingPool?.snapshotEvents?.(64) ?? [],
        // P7: one lifecycle per Need, not one row per step.
        needs: {
          current: [...state.needs.values()]
            .filter((need) => (need.status === "open" || need.status === "partially_satisfied")
              && (need.taskGeneration ?? 0) === currentGeneration)
            .map((need) => ({
              id: need.id, kind: need.kind, origin: need.origin ?? null, layer: need.layer ?? "local",
              gap: need.gap?.type ?? null, question: need.question, blocking: need.blocking === true,
              focus: need.structure?.focus ?? null, requiredAttribute: need.structure?.requiredAttribute ?? null,
              askKind: need.structure?.askKind ?? null, decisionObject: need.structure?.decisionObject ?? null,
              uncertain: need.structure?.uncertain === true,
              compound: need.structure?.compound === true,
              coverage: need.structure?.compound === true ? {
                kind: need.structure?.askKind ?? null,
                subNeeds: (need.structure?.subNeedIds ?? []).map((id) => {
                  const sub = state.needs.get(id);
                  if (!sub) return { id, role: null, status: "missing", coveredFacts: [] };
                  const facts = this.candidatesFor(this.view(state, this.mode), id, state.step).map((fact) => fact.id);
                  return { id, role: sub.structure?.subRole ?? null, status: sub.status, coveredFacts: facts };
                })
              } : null,
              status: need.status, createdAtStep: need.createdAtStep ?? null,
              closedAtStep: need.closedAtStep ?? null, closedBy: need.closedBy ?? null,
              memoryBasis: need.memoryBasis ?? null, ruleId: need.ruleId ?? null,
              mergedRules: need.mergedRules ?? null,
              evidenceKinds: need.structure?.evidenceKinds ?? null,
              taskGeneration: need.taskGeneration ?? 0,
              injectionCount: need.injectionCount ?? 0, lastInjectedStep: need.lastInjectedStep ?? null,
              events: (need.events ?? []).slice(-16)
            })),
          // Open Needs from an older task generation are not current; keep them
          // visible as stale instead of hiding the fact that they still hold a slot.
          stale: [...state.needs.values()]
            .filter((need) => (need.status === "open" || need.status === "partially_satisfied")
              && (need.taskGeneration ?? 0) !== currentGeneration)
            .map((need) => ({
              id: need.id, status: need.status, question: need.question,
              taskGeneration: need.taskGeneration ?? 0, ruleId: need.ruleId ?? null,
              origin: need.origin ?? null, layer: need.layer ?? "local"
            })),
          closed: [...state.needs.values()]
            .filter((need) => need.status !== "open" && need.status !== "partially_satisfied")
            .slice(-24)
            .map((need) => ({
              id: need.id, kind: need.kind, origin: need.origin ?? null, layer: need.layer ?? "local",
              question: need.question, status: need.status, taskGeneration: need.taskGeneration ?? 0,
              createdAtStep: need.createdAtStep ?? null, closedAtStep: need.closedAtStep ?? null,
              closedBy: need.closedBy ?? null, ruleId: need.ruleId ?? null,
              events: (need.events ?? []).slice(-8)
            }))
        },
        observations: (state.executionObservations ?? []).slice(-32).map((row) => ({ ...row })),
        opportunities: (state.opportunities ?? []).slice(-12).map((row) => ({ ...row })),
        activeRecall: [...(state.activeRecall?.values?.() ?? [])].slice(-32).map((row) => ({ ...row })),
        jointAssessments: (state.jointAssessments ?? []).slice(-12).map((row) => ({ ...row })),
        compactionEpochs: (state.compactionEpochs ?? []).length,
        contextEpoch: {
          current: currentEpoch,
          lastCompactedAt: state.lastCompactionEpoch?.createdAt ?? null,
          delivered,
          reinjected,
          deliveredFactCount: deliveredFactIds.size,
          retention: state.lastCompactionEpoch ? {
            epoch: state.lastCompactionEpoch.epoch,
            compactionId: state.lastCompactionEpoch.compactionId,
            shadowedSeqs: state.lastCompactionEpoch.shadowedSeqs,
            needsReinjection: state.lastCompactionEpoch.needsReinjection,
            rows: state.lastCompactionEpoch.retention,
            retainedFull: state.lastCompactionEpoch.retention.filter((item) => item.retention === "retained_full"),
            lost: state.lastCompactionEpoch.retention.filter((item) => item.retention === "lost"),
            partial: state.lastCompactionEpoch.retention.filter((item) => item.retention === "retained_partial"),
            conditionLost: state.lastCompactionEpoch.retention.filter((item) => item.retention === "condition_lost"),
            evidenceLost: state.lastCompactionEpoch.retention.filter((item) => item.retention === "evidence_lost"),
            unknown: state.lastCompactionEpoch.retention.filter((item) => item.retention === "unknown")
          } : null
        },
        latestCompaction: state.lastCompactionEpoch ? {
          epoch: state.lastCompactionEpoch.epoch,
          compactionId: state.lastCompactionEpoch.compactionId,
          shadowedSeqs: state.lastCompactionEpoch.shadowedSeqs,
          needsReinjection: state.lastCompactionEpoch.needsReinjection,
          retention: state.lastCompactionEpoch.retention
        } : null
      };
    }
    return {
      ...gate,
      reflex2,
      explain: this.runtimeExplain.snapshot(key),
      configuredMode,
      effective,
      canInject: configuredMode === "active" && gate.enabled === true,
      featureEnabled: this.config.runtimeInjection.enabled === true,
      mode: "runtime"
    };
  }

  setRuntimeInjection(sessionId, enabled, source = "api") {
    const key = this.runtimeGateKey(sessionId);
    if (!this.config.runtimeInjection.enabled) {
      throw new Error("runtime injection feature is disabled by configuration");
    }
    const before = this.runtimeInjection.snapshot(key);
    const changed = this.runtimeInjection.setEnabled(key, enabled === true, { source });
    this.loggers.decisions.write("runtime_injection_toggled", {
      sessionId: key,
      enabled: changed.enabled,
      previous: before.enabled,
      source,
      at: changed.lastToggleAt
    });
    return this.runtimeStatus(key);
  }

  async onDisposed(agent) {
    const id = agent?.id ?? "unknown";
    this.disposed.add(id);
    this.recall.cancelSession(id);
    const state = this.store.get(id);
    if (this.persistence && state) this.persistState(state, "before_dispose");
    this.saveFactIndex();
    for (const txn of this.transactions.pending()) this.controller.onExpired(txn, this.store.get(id) ?? { sessionId: txn.sessionId });
    this.store.dispose(id);
    this.graphs.delete(id);
    this.shadowGraphs.delete(id);
  }
}
