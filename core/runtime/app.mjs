import { randomUUID } from "node:crypto";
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
import { RecallScheduler, mergeFacts } from "./recall.mjs";
import { select } from "../select/pipeline.mjs";
import { compareCoverageModes } from "../select/compare-coverage.mjs";
import { SemanticAssessor } from "../select/semantic.mjs";
import { estimateText } from "../tokens/estimate.mjs";
import { bigramContainment, detectHedge, looksLikeFailure } from "../util/text.mjs";
import { extractMarkedFacts } from "../facts/extract.mjs";
import { extractEntities } from "../facts/parser.mjs";
import { applyPolicy, loadPolicy } from "../policy/policy.mjs";
import { SessionPersistence } from "../state/persistence.mjs";
import { FeedbackRecorder } from "../feedback/signals.mjs";
import { injectionMemoryId, markCompacted, transitionNeed, trimWorkingMemory } from "../state/working-memory.mjs";
import { recoverSurfaceInjections } from "../state/recover.mjs";

// English words that appear in almost every tool failure and name no subject.
const GENERIC_ERROR_WORDS = new Set(["stderr", "stdout", "exception", "error", "errors", "failed", "failure", "cannot", "could", "open", "access", "denied", "timeout", "exit", "code", "command", "probe", "traceback", "warning"]);
function isIdentifierLike(entity) {
  const s = String(entity ?? "");
  if (s.length < 2) return false;
  if (GENERIC_ERROR_WORDS.has(s.toLowerCase())) return false;
  // Identifiers, paths, ports, versions and CJK nouns are usable subjects; a bare
  // English verb or adjective is not.
  return /[0-9]/.test(s) || /[\/._-]/.test(s) || /[A-Z].*[A-Z]/.test(s) || /[\u4e00-\u9fff]/.test(s);
}
import { cognitiveContext, noteToolResult, noteToolStart, noteUserText, rememberTopicUris, summarizeContext } from "../need/context.mjs";

export function isRealUserMessage(message) {
  return message?.role === "user" && message?.source?.kind === "user";
}

function contentText(message) {
  if (!Array.isArray(message?.content)) return "";
  return message.content.map((p) => (typeof p?.text === "string" ? p.text : "")).join("\n");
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

export class MemoryReflexApp {
  constructor(ctx, userConfig = {}, deps = {}) {
    this.ctx = ctx;
    let cfg = deps.config ?? normalizeConfig(userConfig);
    if (!deps.config && cfg.policy?.enabled) cfg = applyPolicy(cfg, loadPolicy(cfg.policy.path));
    this.config = cfg;
    this.mode = this.config.mode;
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
    this.recall = new RecallScheduler({ config: this.config, router: this.router, logger: (k, f) => this.loggers.decisions.write(k, f) });
    this.feedback = deps.feedbackRecorder ?? new FeedbackRecorder({ logger: (k, f) => this.loggers.feedback.write(k, f), maxAgeSteps: this.config.feedback.maxAgeSteps });
    this.persistence = deps.persistence ?? (this.config.persistence.enabled ? new SessionPersistence({ dir: this.config.persistence.dir, ttlSec: this.config.persistence.ttlSec, maxFacts: this.config.limits.maxFactsTracked }) : null);
    this.graphs = new Map();
    this.shadowGraphs = new Map();
    this.disposed = new Set();
    this.contextWindowSeen = false;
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
  graphFor(state, mode) {
    const map = mode === "shadow" ? this.shadowGraphs : this.graphs;
    let g = map.get(state.agentId);
    if (!g) { g = new FactGraph(); map.set(state.agentId, g); }
    return g;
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
  async recallFor({ state, view, need, mode, reason, sync = false }) {
    const startedAt = Date.now();
    const result = await this.router.recall({
      query: (await import("../need/query.mjs")).buildQuery(need),
      sessionId: state.sessionId,
      needId: need.id,
      sync,
      timeoutMs: sync ? this.config.budgets.syncBudgetMs : this.config.openviking.timeoutMs
    });
    this.loggers.failures.write("recall_result", {
      needId: need.id, sync, route: result.route, items: result.items.length,
      documents: result.documents.length, degraded: Boolean(result.degraded), errors: result.errors,
      durationMs: Date.now() - startedAt
    });
    rememberTopicUris(state, result.items);
    const facts = [];
    for (const doc of result.documents) facts.push(...doc.parsed.facts);
    this.indexFacts(view, facts);
    const existing = view.candidates.get(need.id)?.facts ?? [];
    mergeFacts(existing, facts, { max: this.config.limits.maxCandidates });
    view.candidates.set(need.id, {
      needId: need.id,
      facts: existing,
      readyAt: Date.now(),
      createdAtStep: state.step,
      expiresAtStep: state.step + this.config.injection.pendingTtlSteps + 2,
      route: result.route,
      degraded: result.degraded,
      errors: result.errors
    });
    return { facts: existing, result };
  }
  scheduleRecall({ state, need, mode, reason }) {
    const view = this.view(state, mode);
    const scheduled = this.recall.schedule({
      state, need, mode, reason,
      onReady: ({ facts, result, durationMs }) => {
        this.loggers.decisions.write("async_recall_ready", {
          sessionId: state.sessionId, needId: need.id, stepAtReady: state.step,
          facts: facts.length, durationMs: durationMs ?? null, route: result?.route ?? null
        });
        if (result?.errors?.length || result?.degraded) {
          this.loggers.failures.write("async_recall_result", {
            needId: need.id, route: result.route, items: result.items.length,
            documents: result.documents.length, degraded: Boolean(result.degraded), errors: result.errors,
            durationMs: durationMs ?? null
          });
        }
        rememberTopicUris(state, result?.items);
        this.indexFacts(view, facts);
        const existing = view.candidates.get(need.id)?.facts ?? [];
        mergeFacts(existing, facts, { max: this.config.limits.maxCandidates });
        view.candidates.set(need.id, {
          needId: need.id, facts: existing, readyAt: Date.now(), createdAtStep: state.step,
          expiresAtStep: state.step + this.config.injection.pendingTtlSteps + 2, route: "async"
        });
      }
    });
    this.loggers.decisions.write("recall_scheduled", {
      task: scheduled.taskId, need: need.id, reason, mode
    });
    return scheduled;
  }
  async onAgentCreated(agent, source) {
    const state = this.store.ensure(agent?.id ?? "unknown");
    state.sessionId = agent?.id ?? state.sessionId;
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
    this.probeContextWindow(agent);
    this.loggers.decisions.write("agent_created", {
      agentId: state.agentId, source: source ?? null, mode: this.mode,
      child: child.child, childReason: child.reason, childMode: this.config.multiAgent.childMode
    });
  }
  async onPreStep(payload, decision) {
    if (decision.kind !== "enter") return decision;
    const state = this.store.ensure(payload.agent?.id ?? "unknown");
    state.sessionId = state.sessionId ?? payload.agent?.id;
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
    if (payload.turn !== state.turn) {
      state.turn = payload.turn;
      state.turnNewNeeds = 0;
      state.tier2CallsThisTurn = 0;
      state.extractionsThisTurn = 0;
    }
    state.step = payload.step;
    this.budget.startTurn(state.sessionId, payload.turn);
    const mode = this.mode;
    if (mode === "off") return decision;
    const view = this.view(state, mode);
    for (const expired of this.transactions.expire(payload.step)) this.controller.onExpired(expired, state);
    const stimuli = (payload.messages ?? []).filter(isRealUserMessage).map((m) => {
      const text = contentText(m);
      noteUserText(state, text, payload.step);
      return { type: "user-message", text, entities: extractEntities(text), confidence: 0.7 };
    });
    const syncNeeds = [];
    for (const s of stimuli) for (const n of this.detector.detectAndAdmit(s, { ...state, needs: view.needs, facts: view.facts, injections: state.injections, step: state.step, epoch: state.epoch, turnNewNeeds: state.turnNewNeeds, nextId: state.nextId.bind(state) })) {
      state.turnNewNeeds++;
      this.logAdmission(n, s, state);
      // A blocking need is answered by the bounded synchronous path below;
      // launching an async task for the same need would duplicate HTTP calls
      // inside the per-need budget. Non-blocking needs stay async.
      if (n.blocking) syncNeeds.push(n);
      else this.scheduleRecall({ state, need: n, mode, reason: "stimulus" });
    }
    trimWorkingMemory(state, this.config, (k, f) => this.loggers.decisions.write(k, f));
    const open = [...view.needs.values()].filter((n) => n.status === "open");
    this.loggers.decisions.write("cognitive_context", summarizeContext(cognitiveContext(state, {
      project: this.config.scope.project,
      contextWindow: this.budget.contextWindow
    })));
    const anyCandidates = open.some((n) => this.candidatesFor(view, n.id, state.step).length > 0);
    if (syncNeeds.length === 0) {
      // A blocking need admitted by a tool result was prefetched asynchronously
      // (D-006); if that prefetch has not landed by this decision, the bounded
      // synchronous path is the only way to answer it in time.
      const fallback = open.find((n) => n.blocking && !n.syncAttempted
        && this.candidatesFor(view, n.id, state.step).length === 0);
      if (fallback) syncNeeds.push(fallback);
    }
    if (!anyCandidates && syncNeeds.length && this.config.retrieval.route !== "abstain") {
      const need = syncNeeds[0];
      try {
        this.budget.reserveSync(state.sessionId, payload.turn, need.id);
        this.budget.reserveHttp(state.sessionId, need.id);
        need.syncAttempted = true;
        await this.recallFor({ state, view, need, mode, reason: "sync_blocking", sync: true });
      } catch (error) {
        if (error?.name === "BudgetExceeded") {
          this.loggers.decisions.write("sync_budget_exhausted", { need: need.id, turn: payload.turn, limit: error.limit ?? null });
        } else {
          this.loggers.failures.write("sync_recall_failed", { need: need.id, error: String(error?.message ?? error) });
        }
      }
    }
    this.expandGraphCandidates(view, state);
    await this.assessSemantics({ open, view, state, turn: payload.turn });
    const injectedFactIds = new Set();
    const injectedNativeIds = new Set();
    const injectionRecords = mode === "shadow" ? state.shadowInjections.values() : state.injections.values();
    for (const rec of injectionRecords) {
      // A compacted injection is no longer visible in the request: its facts may
      // be re-fetched by §11.3 recovery, so they must not count as "already known".
      if (rec.compacted) continue;
      for (const f of rec.facts ?? []) {
        if (f?.id) injectedFactIds.add(f.id);
        if (f?.nativeId) injectedNativeIds.add(f.nativeId);
      }
    }
    const runtimeFacts = {
      platform: process.platform,
      scopeUri: this.config.scope.scopeUri,
      knownFactIds: injectedFactIds,
      knownNativeIds: injectedNativeIds
    };
    const selection = select({
      needs: open,
      candidatesFor: (needId) => this.candidatesFor(view, needId, state.step),
      graph: view.graph,
      runtimeFacts,
      config: this.config,
      logger: (k, f) => this.loggers.decisions.write(k, f)
    });
    const alreadyInjectedNeeds = new Set(selection.abstained.filter((a) => a.reason === "already_injected").map((a) => a.need));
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
    const attempt = this.controller.attempt({ state, selection, turn: payload.turn, step: payload.step, mode });
    this.loggers.decisions.write("pre_step_decision", {
      sessionId: state.sessionId, turn: payload.turn, step: payload.step, mode,
      needs: open.map((n) => ({ id: n.id, kind: n.kind, gap: n.gap.type, question: n.question, blocking: n.blocking })),
      candidates: open.map((n) => ({ need: n.id, candidateIds: this.candidatesFor(view, n.id, state.step).map((f) => f.id) })),
      decision: selection.decision, groups: selection.groups.map((g) => ({ need: g.need.id, facts: g.facts.map((f) => f.id), v: g.score.v, tokens: g.score.tokens })),
      abstained: selection.abstained, rejected: selection.rejected, attempt: attempt.reason
    });
    if (attempt.shadow) {
      // Shadow stops before any external effect, but it still maintains its own
      // simulated ledger so repeated steps are judged against simulated context.
      state.shadowInjections.set("shadow-" + attempt.facts.map((f) => f.id).join("-"), {
        id: "shadow-" + payload.step + "-" + payload.turn,
        facts: attempt.facts, tokens: attempt.tokens, needIds: attempt.needIds, step: payload.step
      });
      for (const g of selection.groups) {
        for (const f of g.facts) f.lastUsedStep = payload.step;
        transitionNeed(g.need, "partially_satisfied", { lastInjectedStep: payload.step, injectionCount: (g.need.injectionCount ?? 0) + 1 });
      }
      return decision;
    }
    if (attempt.message) {
      for (const g of selection.groups) {
        for (const f of g.facts) f.lastUsedStep = payload.step;
        // Injection is not satisfaction (§11.1). The need stays partially
        // satisfied until a feedback signal or a later success closes it.
        transitionNeed(g.need, "partially_satisfied", { lastInjectedStep: payload.step, injectionCount: (g.need.injectionCount ?? 0) + 1 });
      }
      this.transactions.submitted(attempt.message.id);
      return { ...decision, messages: [...decision.messages, attempt.message] };
    }
    return decision;
  }
  logAdmission(need, stimulus, state) {
    this.loggers.decisions.write("need_admitted", {
      id: need.id, needKind: need.kind, gap: need.gap?.type ?? null, blocking: Boolean(need.blocking),
      ruleId: need.ruleId ?? null, stimulus: stimulus.type, tool: stimulus.tool ?? null,
      questionChars: String(need.question ?? "").length,
      stimulusChars: typeof stimulus.text === "string" ? stimulus.text.length : null,
      longMessage: stimulus.type === "user-message" ? String(stimulus.text ?? "").length > 800 : null,
      step: state.step, turn: state.turn
    });
  }
  async onToolStart(exec) {
    const state = this.store.get(exec.agent?.id ?? "unknown") ?? this.store.ensure(exec.agent?.id ?? "unknown");
    if (state.disabled) return;
    const args = typeof exec.arguments === "string" ? exec.arguments : JSON.stringify(exec.arguments ?? {});
    noteToolStart(state, exec);
    const repeated = state.execHistory.some((h) => h.name === exec.name && h.args === args);
    state.execHistory.push({ name: exec.name, args, at: Date.now() });
    if (state.execHistory.length > 20) state.execHistory.shift();
    if (this.mode === "off") return;
    const text = `${exec.name} ${args}`.slice(0, 500);
    if (!/烧录|flash|配置|config|版本|firmware|固件|com\d+|串口/i.test(text) && !repeated) return;
    const stimulus = { type: "tool-start", text, tool: exec.name, entities: extractEntities(text), repeated, confidence: 0.55 };
    const view = this.view(state, this.mode);
    this.feedback.observe({ state, text: "", toolArgs: args, step: state.step, outcome: "tool_start" });
    for (const need of this.detector.detectAndAdmit(stimulus, { ...state, needs: view.needs, facts: view.facts, injections: state.injections, step: state.step, epoch: state.epoch, turnNewNeeds: state.turnNewNeeds, nextId: state.nextId.bind(state) })) {
      this.logAdmission(need, stimulus, state);
      this.scheduleRecall({ state, need, mode: this.mode, reason: "predictive_prefetch" });
    }
  }
  async onToolResult(exec, result) {
    const state = this.store.get(exec.agent?.id ?? "unknown");
    if (!state || state.disabled || this.mode === "off") return;
    const text = Array.isArray(result?.content) ? result.content.map((c) => c?.text ?? "").join("\n") : String(result?.value ?? "");
    noteToolResult(state, result, text);
    // D-035: a tool result rarely names the task's subject by itself, so an empty
    // entity list made every recovery need fail grounding with no_focus_entity.
    // The error text's own identifiers plus the task entities already observed in
    // this session are the honest context of "this tool failed while doing X".
    const errorEntities = extractEntities(text.slice(0, 800)).filter((e) => isIdentifierLike(e));
    const stimulus = {
      type: "tool-result", text: text.slice(0, 800), tool: exec.name,
      // Anchored, not "contains error": a file read that merely quotes
      // BudgetExceeded is not a tool failure (D-038).
      isError: Boolean(result?.isError) || looksLikeFailure(text),
      empty: !text.trim(),
      // Task entities lead: "COM15 打不开" + "cannot open COM15" must ground on
      // COM15, not on the first English word the naive extractor saw ("stderr").
      entities: [...new Set([...(state.entities ?? []), ...errorEntities])].slice(0, 8),
      confidence: 0.75
    };
    const view = this.view(state, this.mode);
    this.feedback.observe({
      state, text, toolArgs: typeof exec.arguments === "string" ? exec.arguments : JSON.stringify(exec.arguments ?? {}),
      step: state.step, outcome: stimulus.isError ? "tool_error" : "tool_ok"
    });
    this.loggers.decisions.write("tool_result_observed", {
      sessionId: state.sessionId, tool: exec.name ?? null, isError: stimulus.isError, empty: stimulus.empty,
      chars: text.length, head: text.slice(0, 120), step: state.step
    });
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
    for (const need of this.detector.detectAndAdmit(stimulus, { ...state, needs: view.needs, facts: view.facts, injections: state.injections, step: state.step, epoch: state.epoch, turnNewNeeds: state.turnNewNeeds, nextId: state.nextId.bind(state) })) {
      this.logAdmission(need, stimulus, state);
      this.scheduleRecall({ state, need, mode: this.mode, reason: "tool_result" });
    }
  }
  onPostExecute(exec, result) {
    const state = this.store.get(exec.agent?.id ?? "unknown");
    if (!state || state.disabled || this.mode === "off") return;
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
  onSessionEvent(session, event) {
    const state = this.store.get(session?.id ?? session?.sessionId ?? "unknown") ?? this.store.get(session?.agentId ?? "");
    if (!state || state.disabled) return;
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
          }
          state.injectedSeqs.set(message.id, event.seq);
          trimWorkingMemory(state, this.config, (k, f) => this.loggers.decisions.write(k, f));
          this.persistState(state, "after_persisted");
        } else if (message.source?.kind === this.config.injection.sourceKind) {
          state.injectedSeqs.set(message.id, event.seq);
        }
      }
    }
    if (event?.type === "assistant/message") {
      const inner = event.data?.message ?? event.data ?? {};
      this.recordProviderUsage(state, event);
      this.feedback.observe({ state, text: contentText(inner), step: event.data?.step ?? state.step, outcome: "assistant" });
    }
    if (event?.type === "tool/message") {
      const inner = event.data?.message ?? event.data ?? {};
      this.feedback.observe({ state, text: contentText(inner), step: event.data?.step ?? state.step, outcome: "tool" });
    }
    if (event?.surfaceOp && typeof event.surfaceOp === "object" && event.surfaceOp.op === "replace") {
      const { startSeq, endSeq } = event.surfaceOp;
      const compactedRecords = [...state.injections.values()].filter((r) =>
        Number.isInteger(r.seq) && r.seq >= startSeq && r.seq <= endSeq && !r.compacted
      );
      const compacted = markCompacted(state, startSeq, endSeq);
      if (compacted > 0) {
        state.bumpEpoch();
        this.loggers.decisions.write("compaction_observed", { sessionId: state.sessionId, startSeq, endSeq, compacted, epoch: state.epoch });
        this.recoverAfterCompaction(state, compactedRecords, eventText(event), state.step);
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
  async onDisposed(agent) {
    const id = agent?.id ?? "unknown";
    this.disposed.add(id);
    this.recall.cancelSession(id);
    const state = this.store.get(id);
    if (this.persistence && state) this.persistState(state, "before_dispose");
    for (const txn of this.transactions.pending()) this.controller.onExpired(txn, this.store.get(id) ?? { sessionId: txn.sessionId });
    this.store.dispose(id);
    this.graphs.delete(id);
    this.shadowGraphs.delete(id);
  }
}
