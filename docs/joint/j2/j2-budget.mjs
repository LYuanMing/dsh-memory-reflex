import { closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export class J2BudgetExceeded extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "J2BudgetExceeded";
    this.code = code;
    this.details = details;
  }
}

export const J2_DEFAULT_POLICY = Object.freeze({
  maxCalls: 160,
  maxTokens: 480000,
  maxWallClockMs: 90 * 60 * 1000,
  maxRuns: 8,
  perRunMaxCalls: 20,
  perRunMaxModelRequests: 20,
  perRunMaxTokens: 60000,
  perRunMaxWallClockMs: 10 * 60 * 1000,
  perRunMaxToolCalls: 25,
  perRunMaxMemoryRetrievals: 12,
  perRunMaxPromptTokens: 50000,
  perRunMaxCompletionTokens: 10000,
  maxConcurrentCalls: 2
});

const POLICY_KEYS = [
  "maxCalls", "maxTokens", "maxWallClockMs", "maxRuns",
  "perRunMaxCalls", "perRunMaxModelRequests", "perRunMaxTokens", "perRunMaxWallClockMs",
  "perRunMaxToolCalls", "perRunMaxMemoryRetrievals",
  "perRunMaxPromptTokens", "perRunMaxCompletionTokens", "maxConcurrentCalls"
];

function normalizePolicy(policy) {
  const out = {};
  for (const key of POLICY_KEYS) {
    const value = Number(policy?.[key] ?? J2_DEFAULT_POLICY[key]);
    const minimum = key === "perRunMaxMemoryRetrievals" ? 0 : 1;
    if (!Number.isFinite(value) || value < minimum) throw new Error("invalid J2 policy value: " + key);
    out[key] = value;
  }
  return out;
}

// Every policy field is an upper bound. When an explicit policy conflicts with
// the persisted policy, adopt the stricter value instead of silently widening
// the authorization. A narrower policy is always safe to adopt mid-run.
function stricterPolicy(a, b) {
  const left = normalizePolicy(a);
  const right = normalizePolicy(b);
  const out = {};
  for (const key of POLICY_KEYS) out[key] = Math.min(left[key], right[key]);
  return out;
}

const iso = (ms) => new Date(ms).toISOString();
const sleep = (ms) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { /* bounded synchronous lock wait */ }
};
const emptyLedger = (policy, nowMs) => ({
  schemaVersion: 2,
  kind: "j2-call-budget-ledger",
  policy: { ...policy },
  createdAt: iso(nowMs),
  updatedAt: iso(nowMs),
  runs: [],
  calls: [],
  cacheHits: []
});

function normalizeLedger(ledger, policy, nowMs) {
  if (!ledger || typeof ledger !== "object") return emptyLedger(policy, nowMs);
  if (!Array.isArray(ledger.runs) || !Array.isArray(ledger.calls)) {
    throw new Error("invalid ledger: runs and calls must be arrays");
  }
  if (!Array.isArray(ledger.cacheHits)) ledger.cacheHits = [];
  if (!ledger.policy || typeof ledger.policy !== "object") ledger.policy = { ...policy };
  ledger.policy = stricterPolicy({ ...policy, ...ledger.policy }, policy);
  return ledger;
}

export class J2Budget {
  constructor(path, { policy = null, ledger = null, now = () => Date.now() } = {}) {
    this.path = path;
    this.now = now;
    const saved = ledger?.policy && typeof ledger.policy === "object" ? ledger.policy : null;
    const base = saved ? normalizePolicy(saved) : { ...J2_DEFAULT_POLICY };
    this.policy = policy ? stricterPolicy(base, { ...base, ...policy }) : base;
    this.policyConflict = Boolean(policy && saved && POLICY_KEYS.some((key) => policy[key] !== undefined && Number(policy[key]) !== Number(saved[key])));
    this.violation = null;
    this.ledger = normalizeLedger(ledger, this.policy, this.now());
    this.lockWaitMs = 10000;
  }

  static load(path, options = {}) {
    if (!existsSync(path)) return new J2Budget(path, options);
    const ledger = JSON.parse(readFileSync(path, "utf8"));
    return new J2Budget(path, { ...options, ledger });
  }

  _locked(fn) {
    if (!this.path) return fn();
    const lockPath = this.path + ".lock";
    let fd = null;
    const started = Date.now();
    while (fd === null) {
      try {
        fd = openSync(lockPath, "wx");
      } catch (error) {
        if (error?.code !== "EEXIST") throw error;
        if (Date.now() - started > this.lockWaitMs) {
          throw new J2BudgetExceeded("ledger_lock_timeout", "could not acquire J2 budget ledger lock");
        }
        sleep(5);
      }
    }
    try {
      if (existsSync(this.path)) {
        const disk = JSON.parse(readFileSync(this.path, "utf8"));
        // A concurrent writer may carry a narrower policy. Adopt it; never
        // adopt a wider one.
        if (disk?.policy && typeof disk.policy === "object") this.policy = stricterPolicy(this.policy, { ...this.policy, ...disk.policy });
        this.ledger = normalizeLedger(disk, this.policy, this.now());
      }
      return fn();
    } finally {
      try { closeSync(fd); } catch { /* ignore */ }
      try { unlinkSync(lockPath); } catch { /* ignore */ }
    }
  }

  save() {
    this.ledger.updatedAt = iso(this.now());
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify(this.ledger, null, 2) + "\n");
    return this;
  }

  run(runId) {
    return this.ledger.runs.find((run) => run.id === runId) ?? null;
  }

  startRun(runId) {
    if (!runId) throw new Error("runId is required");
    return this._locked(() => {
      if (this.run(runId)) throw new J2BudgetExceeded("duplicate_run", "run id already recorded: " + runId);
      if (this.ledger.runs.length >= this.policy.maxRuns) {
        throw new J2BudgetExceeded("run_cap", "run budget blocked: run_cap", { runs: this.ledger.runs.length });
      }
      if (this.ledger.runs.some((run) => run.status === "running")) {
        throw new J2BudgetExceeded("run_active", "another run is already active");
      }
      const run = {
        id: runId,
        status: "running",
        startedAt: iso(this.now()),
        endedAt: null,
        calls: 0,
        modelRequests: 0,
        toolCalls: 0,
        memoryRetrievals: 0,
        promptTokens: 0,
        completionTokens: 0,
        observedTokens: 0,
        reservedTokens: 0,
        unknownTokenCalls: 0
      };
      this.ledger.runs.push(run);
      this._recountRun(run);
      this.save();
      return run;
    });
  }

  endRun(runId, status = "completed") {
    return this._locked(() => {
      const run = this.run(runId);
      if (!run) throw new Error("unknown run id: " + runId);
      if (!["completed", "failed"].includes(status)) throw new Error("invalid run status: " + status);
      run.status = status;
      run.endedAt = iso(this.now());
      this._recountRun(run);
      this.save();
      return run;
    });
  }

  remainingMs(runId) {
    const run = this.run(runId);
    if (!run || run.status !== "running") return 0;
    const now = this.now();
    const first = this.ledger.runs.reduce((min, item) => Math.min(min, Date.parse(item.startedAt)), Infinity);
    const overall = Number.isFinite(first) ? this.policy.maxWallClockMs - (now - first) : this.policy.maxWallClockMs;
    const perRun = this.policy.perRunMaxWallClockMs - (now - Date.parse(run.startedAt));
    return Math.max(0, Math.min(overall, perRun));
  }

  totals() {
    let observed = 0;
    let charged = 0;
    let reserved = 0;
    let unknown = 0;
    for (const call of this.ledger.calls) {
      if (call.status === "reserved") {
        reserved += Number(call.estimatedTokens) || 0;
        continue;
      }
      if (call.tokens?.unknown || !Number.isFinite(call.tokens?.total)) unknown++;
      if (Number.isFinite(call.tokens?.total)) {
        charged += call.tokens.total;
        if (!call.tokens?.unknown) observed += call.tokens.total;
      }
    }
    return {
      runs: this.ledger.runs.length,
      calls: this.ledger.calls.length,
      modelRequests: this.ledger.calls.filter((call) => call.kind === "completion").length,
      toolCalls: this.ledger.runs.reduce((sum, run) => sum + (Number(run.toolCalls) || 0), 0),
      memoryRetrievals: this.ledger.runs.reduce((sum, run) => sum + (Number(run.memoryRetrievals) || 0), 0),
      promptTokens: this.ledger.runs.reduce((sum, run) => sum + (Number(run.promptTokens) || 0), 0),
      completionTokens: this.ledger.runs.reduce((sum, run) => sum + (Number(run.completionTokens) || 0), 0),
      observedTokens: observed,
      chargedTokens: charged,
      reservedTokens: reserved,
      committedTokens: charged + reserved,
      unknownTokenCalls: unknown,
      cacheHits: this.ledger.cacheHits.reduce((sum, hit) => sum + (Number(hit.count) || 0), 0),
      maxRuns: this.policy.maxRuns,
      maxCalls: this.policy.maxCalls,
      maxTokens: this.policy.maxTokens,
      maxWallClockMs: this.policy.maxWallClockMs,
      policy: { ...this.policy },
      budgetViolation: this.violation ?? null
    };
  }

  canStart({ runId, kind = null, estimatedTokens = 0, estimatedPromptTokens = 0, estimatedCompletionTokens = 0 } = {}) {
    if (this.violation || this.ledger.budgetViolation) return { ok: false, code: "budget_violation", detail: this.violation ?? this.ledger.budgetViolation };
    const run = this.run(runId);
    if (!run) return { ok: false, code: "unknown_run" };
    if (run.status !== "running") return { ok: false, code: "run_not_running" };
    const estimate = Number(estimatedTokens);
    if (!Number.isFinite(estimate) || estimate <= 0) {
      return { ok: false, code: "missing_estimate", detail: "estimatedTokens must be a positive finite number" };
    }
    const promptEstimate = Number(estimatedPromptTokens);
    const completionEstimate = Number(estimatedCompletionTokens);
    const totals = this.totals();
    const runCalls = this.ledger.calls.filter((call) => call.runId === runId);
    const runCommitted = runCalls.reduce((sum, call) => {
      if (call.status === "reserved") return sum + (Number(call.estimatedTokens) || 0);
      if (Number.isFinite(call.tokens?.total)) return sum + call.tokens.total;
      return sum + (Number(call.estimatedTokens) || 0);
    }, 0);
    const now = this.now();
    const runElapsed = now - Date.parse(run.startedAt);
    const first = this.ledger.runs.reduce((min, item) => Math.min(min, Date.parse(item.startedAt)), Infinity);
    const overallElapsed = Number.isFinite(first) ? now - first : 0;
    if (totals.calls >= this.policy.maxCalls) return { ok: false, code: "overall_call_cap" };
    if (totals.committedTokens + estimate > this.policy.maxTokens) return { ok: false, code: "overall_token_cap" };
    if (overallElapsed > this.policy.maxWallClockMs) return { ok: false, code: "overall_wall_clock" };
    if (runCalls.length >= this.policy.perRunMaxCalls) return { ok: false, code: "per_run_call_cap" };
    if (kind === "completion" && Number(run.modelRequests) >= this.policy.perRunMaxModelRequests) return { ok: false, code: "per_run_model_request_cap" };
    if (runCommitted + estimate > this.policy.perRunMaxTokens) return { ok: false, code: "per_run_token_cap" };
    if (runElapsed > this.policy.perRunMaxWallClockMs) return { ok: false, code: "per_run_wall_clock" };
    if (Number(run.activeCalls) >= this.policy.maxConcurrentCalls) return { ok: false, code: "concurrent_call_cap" };
    if (Number.isFinite(promptEstimate) && promptEstimate > 0
      && Number(run.promptTokens) + promptEstimate > this.policy.perRunMaxPromptTokens) {
      return { ok: false, code: "per_run_prompt_token_cap", detail: { used: run.promptTokens, estimate: promptEstimate, cap: this.policy.perRunMaxPromptTokens } };
    }
    if (Number.isFinite(completionEstimate) && completionEstimate > 0
      && Number(run.completionTokens) + completionEstimate > this.policy.perRunMaxCompletionTokens) {
      return { ok: false, code: "per_run_completion_token_cap", detail: { used: run.completionTokens, estimate: completionEstimate, cap: this.policy.perRunMaxCompletionTokens } };
    }
    return { ok: true, code: null, runCalls: runCalls.length, runCommittedTokens: runCommitted, overallElapsed };
  }

  assertCanStart(options = {}) {
    const check = this.canStart(options);
    if (!check.ok) throw new J2BudgetExceeded(check.code, "J2 budget blocked: " + check.code, check);
    return check;
  }

  reserve({ id, runId, kind, estimatedTokens, estimatedPromptTokens = 0, estimatedCompletionTokens = 0, source = null, meta = {} }) {
    if (!id || !kind) throw new Error("id and kind are required");
    if (!Number.isFinite(Number(estimatedTokens)) || Number(estimatedTokens) <= 0) {
      throw new J2BudgetExceeded("missing_estimate", "reservation requires a positive estimatedTokens value");
    }
    return this._locked(() => {
      if (this.ledger.calls.some((call) => call.id === id)) {
        throw new J2BudgetExceeded("duplicate_id", "call id already recorded: " + id);
      }
      this.assertCanStart({ runId, kind, estimatedTokens, estimatedPromptTokens, estimatedCompletionTokens });
      const call = {
        id,
        runId,
        kind,
        status: "reserved",
        source,
        estimatedTokens: Math.ceil(Number(estimatedTokens)),
        estimatedPromptTokens: Math.ceil(Number(estimatedPromptTokens) || 0),
        estimatedCompletionTokens: Math.ceil(Number(estimatedCompletionTokens) || 0),
        tokens: null,
        at: iso(this.now()),
        reservedAt: iso(this.now()),
        settledAt: null,
        meta
      };
      this.ledger.calls.push(call);
      this._recountRun(this.run(runId));
      this.save();
      return call;
    });
  }

  record(id, { status, tokens = null, latencyMs = null, detail = null } = {}) {
    if (!["ok", "failed", "unknown"].includes(status)) throw new Error("invalid status: " + status);
    return this._locked(() => {
      const call = this.ledger.calls.find((item) => item.id === id);
      if (!call) throw new Error("unknown call id: " + id);
      if (call.status !== "reserved" || call.settledAt) {
        throw new J2BudgetExceeded("already_settled", "call already settled: " + id, { status: call.status });
      }
      const estimate = Number(call.estimatedTokens) || 0;
      const total = Number(tokens?.total);
      if (Number.isFinite(total) && total > 0) {
        const unknown = tokens?.unknown === true;
        call.tokens = { ...tokens, total, unknown };
        if (unknown) call.usageMissing = true;
      } else {
        call.tokens = { total: estimate, unknown: true, estimated: true };
        if (status === "ok") call.usageMissing = true;
      }
      call.status = status;
      call.latencyMs = latencyMs;
      call.detail = detail;
      call.finishedAt = iso(this.now());
      call.settledAt = iso(this.now());
      this._recountRun(this.run(call.runId));
      // Save the real consumption even when it exceeds the reservation or an
      // authorization cap. Compliance comes from stopping, not truncating.
      const totals = this.totals();
      const run = this.run(call.runId);
      const violations = [];
      if (Number.isFinite(total) && total > estimate) violations.push("reservation_exceeded");
      if (totals.chargedTokens > this.policy.maxTokens) violations.push("overall_token_cap");
      if (run && Number(run.chargedTokens) > this.policy.perRunMaxTokens) violations.push("per_run_token_cap");
      if (run && Number(run.promptTokens) > this.policy.perRunMaxPromptTokens) violations.push("per_run_prompt_token_cap");
      if (run && Number(run.completionTokens) > this.policy.perRunMaxCompletionTokens) violations.push("per_run_completion_token_cap");
      if (run && Number(run.toolCalls) > this.policy.perRunMaxToolCalls) violations.push("per_run_tool_call_cap");
      if (run && Number(run.memoryRetrievals) > this.policy.perRunMaxMemoryRetrievals) violations.push("per_run_memory_retrieval_cap");
      if (violations.length) {
        call.budgetViolation = violations;
        this.violation = { callId: call.id, runId: call.runId, violations, chargedTokens: totals.chargedTokens, at: iso(this.now()) };
        this.ledger.budgetViolation = this.violation;
      }
      this.save();
      return call;
    });
  }

  recordCacheHit({ id, kind, count = 1, source = null, meta = {} } = {}) {
    return this._locked(() => {
      this.ledger.cacheHits.push({ id: id ?? null, kind: kind ?? "cache", count, source, meta, at: iso(this.now()) });
      this.save();
      return this.ledger.cacheHits.at(-1);
    });
  }

  remainingPromptTokens(runId) {
    const run = this.run(runId);
    if (!run) return 0;
    return Math.max(0, this.policy.perRunMaxPromptTokens - Number(run.promptTokens || 0));
  }

  remainingCompletionTokens(runId) {
    const run = this.run(runId);
    if (!run) return 0;
    return Math.max(0, this.policy.perRunMaxCompletionTokens - Number(run.completionTokens || 0));
  }

  observeToolCalls({ runId, toolCalls = [], memoryRetrievals = 0, source = null } = {}) {
    return this._locked(() => {
      const run = this.run(runId);
      if (!run) throw new Error("unknown run id: " + runId);
      const names = toolCalls.map((item) => typeof item === "string" ? item : item?.name).filter(Boolean);
      const memoryNames = names.filter((name) => /^mcp__openviking__/i.test(String(name)));
      const memory = Math.max(0, Number(memoryRetrievals) || 0) + memoryNames.length;
      run.toolCalls = Number(run.toolCalls || 0) + names.length;
      run.memoryRetrievals = Number(run.memoryRetrievals || 0) + memory;
      const violations = [];
      if (run.toolCalls > this.policy.perRunMaxToolCalls) violations.push("per_run_tool_call_cap");
      if (run.memoryRetrievals > this.policy.perRunMaxMemoryRetrievals) violations.push("per_run_memory_retrieval_cap");
      if (violations.length) this._markViolation({ runId, violations, detail: { toolCalls: run.toolCalls, memoryRetrievals: run.memoryRetrievals, source } });
      this.save();
      return {
        ok: violations.length === 0,
        code: violations[0] ?? null,
        violations,
        toolCalls: run.toolCalls,
        memoryRetrievals: run.memoryRetrievals,
        limitToolCalls: this.policy.perRunMaxToolCalls,
        limitMemoryRetrievals: this.policy.perRunMaxMemoryRetrievals
      };
    });
  }

  observeMemoryRetrieval(runId, count = 1, source = null) {
    return this._locked(() => {
      const run = this.run(runId);
      if (!run) throw new Error("unknown run id: " + runId);
      run.memoryRetrievals = Number(run.memoryRetrievals || 0) + Math.max(0, Number(count) || 0);
      const violations = run.memoryRetrievals > this.policy.perRunMaxMemoryRetrievals ? ["per_run_memory_retrieval_cap"] : [];
      if (violations.length) this._markViolation({ runId, violations, detail: { memoryRetrievals: run.memoryRetrievals, source } });
      this.save();
      return { ok: violations.length === 0, code: violations[0] ?? null, violations, memoryRetrievals: run.memoryRetrievals };
    });
  }

  _markViolation({ callId = null, runId = null, violations, detail = null }) {
    this.violation = { callId, runId, violations, detail, at: iso(this.now()) };
    this.ledger.budgetViolation = this.violation;
  }

  _recountRun(run) {
    if (!run) return;
    const calls = this.ledger.calls.filter((call) => call.runId === run.id);
    run.calls = calls.length;
    run.modelRequests = calls.filter((call) => call.kind === "completion").length;
    run.promptTokens = calls.reduce((sum, call) => sum + (Number.isFinite(call.tokens?.prompt) ? call.tokens.prompt : 0), 0);
    run.completionTokens = calls.reduce((sum, call) => sum + (Number.isFinite(call.tokens?.completion) ? call.tokens.completion : 0), 0);
    run.observedTokens = calls.reduce((sum, call) => sum + (Number.isFinite(call.tokens?.total) && !call.tokens?.unknown ? call.tokens.total : 0), 0);
    run.chargedTokens = calls.reduce((sum, call) => sum + (Number.isFinite(call.tokens?.total) ? call.tokens.total : 0), 0);
    run.reservedTokens = calls.reduce((sum, call) => sum + (call.status === "reserved" ? (Number(call.estimatedTokens) || 0) : 0), 0);
    run.unknownTokenCalls = calls.filter((call) => call.status !== "reserved" && call.tokens?.unknown).length;
    run.activeCalls = calls.filter((call) => call.status === "reserved").length;
    if (!Number.isFinite(run.toolCalls)) run.toolCalls = 0;
    if (!Number.isFinite(run.memoryRetrievals)) run.memoryRetrievals = 0;
  }
}
