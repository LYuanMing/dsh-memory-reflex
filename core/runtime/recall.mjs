import { buildQuery } from "../need/query.mjs";
import { estimateText } from "../tokens/estimate.mjs";

class Semaphore {
  constructor(max) { this.max = max; this.active = 0; this.queue = []; }
  acquire() {
    if (this.active < this.max) { this.active++; return Promise.resolve(); }
    return new Promise((resolve) => this.queue.push(resolve));
  }
  release() {
    this.active--;
    const next = this.queue.shift();
    if (next) { this.active++; next(); }
  }
}

/**
 * Async recall. Never injects and never blocks pre-step; results only become
 * candidates with an availability step/cutoff. Shadow runs use a separate pool.
 */
export class RecallScheduler {
  constructor({ config, router, logger = null, globalConcurrency = null }) {
    this.config = config;
    this.router = router;
    this.logger = logger;
    this.global = new Semaphore(globalConcurrency ?? config.budgets.taskConcurrencyGlobal);
    this.perSession = new Map();
    this.tasks = new Map();
  }
  semaphore(sessionId) {
    if (!this.perSession.has(sessionId)) {
      this.perSession.set(sessionId, new Semaphore(this.config.budgets.taskConcurrencyPerSession));
    }
    return this.perSession.get(sessionId);
  }
  schedule({ state, need, mode, reason = "async", onReady = null, onPartial = null, progressive = false, extraSources = [], extraBudgetMs = null }) {
    const taskId = state.nextId("task");
    const sessionSem = this.semaphore(state.sessionId);
    const controller = new AbortController();
    const promise = (async () => {
      await this.global.acquire();
      await sessionSem.acquire();
      const startedAt = Date.now();
      let timer = null;
      let timedOut = false;
      try {
        if (controller.signal.aborted) return { ok: false, cancelled: true };
        const timeout = new Promise((_, reject) => {
          timer = setTimeout(() => {
            timedOut = true;
            controller.abort(new Error("timeout"));
            reject(new Error("recall timeout"));
          }, this.config.openviking.timeoutMs);
        });
        const query = buildQuery(need, { decisionFrame: state.decisionFrame });
        // Optional sources are budgeted independently: a slow Fact API must not
        // discard an already-arrived FactIndex result, and neither may hold the
        // base Topic result past this step.
        const defaultBudget = Math.max(0, Number(extraBudgetMs ?? this.config.retrieval?.factApi?.extraBudgetMs ?? 500));
        const sources = extraSources.map((source) => {
          if (typeof source === "function") return { name: source.name || "extra", run: source };
          return { ...source, budgetMs: Math.max(0, Number(source.budgetMs ?? defaultBudget)) };
        });
        const LATE = Symbol("late");
        const extraPromise = Promise.all(sources.map(async ({ name, run, budgetMs }) => {
          const budget = budgetMs ?? defaultBudget;
          let sourceTimer = null;
          try {
            const pending = Promise.resolve()
              .then(() => run({ query, signal: controller.signal, timeoutMs: this.config.openviking.timeoutMs }))
              .catch((error) => {
                this.logger?.("recall_extra_source_failed", { task: taskId, need: need.id, source: name, error: String(error?.message ?? error) });
                return [];
              });
            const bounded = await Promise.race([
              pending,
              new Promise((resolve) => { sourceTimer = setTimeout(() => resolve(LATE), budget); })
            ]);
            if (bounded === LATE) {
              this.logger?.("recall_extra_late", { task: taskId, need: need.id, source: name, budgetMs: budget });
              return [];
            }
            if (progressive && onPartial) {
              const facts = Array.isArray(bounded) ? bounded : (bounded?.facts ?? []);
              if (facts.length) {
                await onPartial({
                  need, facts, extraFacts: facts, source: name,
                  result: { route: null, items: [], documents: [], errors: [] },
                  mode, reason, durationMs: Date.now() - startedAt, partial: true
                });
              }
            }
            return bounded;
          } finally {
            if (sourceTimer) clearTimeout(sourceTimer);
          }
        }));
        const result = await Promise.race([
          this.router.recall({
            query,
            sessionId: state.sessionId,
            needId: need.id,
            sync: false,
            timeoutMs: this.config.openviking.timeoutMs,
            signal: controller.signal
          }),
          timeout
        ]);
        // Progressive mode publishes the base Topic result first; optional
        // sources merge into the candidate pool when they arrive, without
        // holding the first publish (and the next model step) behind them.
        if (progressive && onPartial) {
          const baseFacts = [];
          for (const doc of result.documents) baseFacts.push(...doc.parsed.facts);
          await onPartial({ need, facts: baseFacts, extraFacts: [], result, mode, reason, durationMs: Date.now() - startedAt, partial: true });
        }
        const extraResultsRaw = await Promise.race([extraPromise, timeout]);
        const extraResults = extraResultsRaw ?? [];
        if (controller.signal.aborted) {
          this.logger?.("recall_cancelled", { task: taskId, need: need.id });
          return { ok: false, cancelled: true };
        }
        const facts = [];
        for (const doc of result.documents) facts.push(...doc.parsed.facts);
        const extraFacts = (extraResults ?? []).flatMap((entry) => Array.isArray(entry) ? entry : (entry?.facts ?? []));
        const allFacts = mergeFacts([...facts], extraFacts);
        const durationMs = Date.now() - startedAt;
        if (onReady) await onReady({ need, facts: allFacts, extraFacts, result, mode, reason, durationMs });
        this.logger?.("recall_ready", { task: taskId, need: need.id, route: result.route, facts: allFacts.length, extraFacts: extraFacts.length, errors: result.errors.length, mode, durationMs });
        return { ok: true, facts, result };
      } catch (error) {
        if (timedOut) {
          this.logger?.("recall_timeout", { task: taskId, need: need.id, timeoutMs: this.config.openviking.timeoutMs, durationMs: Date.now() - startedAt });
          return { ok: false, timeout: true };
        }
        if (controller.signal.aborted) {
          this.logger?.("recall_cancelled", { task: taskId, need: need.id });
          return { ok: false, cancelled: true };
        }
        this.logger?.("recall_failed", { task: taskId, need: need.id, error: String(error?.message ?? error) });
        return { ok: false, error };
      } finally {
        if (timer) clearTimeout(timer);
        sessionSem.release();
        this.global.release();
        if (this.tasks.get(taskId)?.controller === controller) this.tasks.delete(taskId);
      }
    })();
    this.tasks.set(taskId, { needId: need.id, sessionId: state.sessionId, promise, controller });
    return { taskId, promise };
  }
  async drain() {
    await Promise.allSettled([...this.tasks.values()].map((t) => t.promise));
  }
  cancelSession(sessionId) {
    for (const [taskId, task] of this.tasks) {
      if (task.sessionId !== sessionId) continue;
      task.controller?.abort(new Error("cancelled"));
      this.tasks.delete(taskId);
    }
  }
  cancelNeed(sessionId, needId) {
    for (const [taskId, task] of this.tasks) {
      if (task.sessionId !== sessionId || task.needId !== needId) continue;
      task.controller?.abort(new Error("need_closed"));
      this.tasks.delete(taskId);
    }
  }

  cancelAll() {
    for (const task of this.tasks.values()) task.controller?.abort(new Error("cancelled"));
    this.tasks.clear();
  }
}

export function mergeFacts(target, facts, { max = 64 } = {}) {
  const seen = new Set(target.map((f) => f.id));
  for (const f of facts) {
    if (seen.has(f.id)) continue;
    target.push(f);
    seen.add(f.id);
    if (target.length >= max) break;
  }
  return target;
}

export function tokenSizes(facts) {
  return facts.reduce((n, f) => n + estimateText(f.statement), 0);
}
