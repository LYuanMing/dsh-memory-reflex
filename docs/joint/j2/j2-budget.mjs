import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
  perRunMaxTokens: 60000,
  perRunMaxWallClockMs: 10 * 60 * 1000
});

const iso = (ms) => new Date(ms).toISOString();
const emptyLedger = (policy, nowMs) => ({
  schemaVersion: 1,
  kind: "j2-call-budget-ledger",
  policy: { ...policy },
  createdAt: iso(nowMs),
  updatedAt: iso(nowMs),
  runs: [],
  calls: []
});

export class J2Budget {
  constructor(path, { policy = {}, ledger = null, now = () => Date.now() } = {}) {
    this.path = path;
    this.policy = { ...J2_DEFAULT_POLICY, ...policy };
    this.now = now;
    this.ledger = ledger ?? emptyLedger(this.policy, this.now());
    if (!Array.isArray(this.ledger.runs) || !Array.isArray(this.ledger.calls)) {
      throw new Error("invalid ledger: runs and calls must be arrays");
    }
  }

  static load(path, options = {}) {
    if (!existsSync(path)) return new J2Budget(path, options);
    return new J2Budget(path, { ...options, ledger: JSON.parse(readFileSync(path, "utf8")) });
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
      observedTokens: 0,
      reservedTokens: 0,
      unknownTokenCalls: 0
    };
    this.ledger.runs.push(run);
    this._recountRun(run);
    this.save();
    return run;
  }

  endRun(runId, status = "completed") {
    const run = this.run(runId);
    if (!run) throw new Error("unknown run id: " + runId);
    if (!["completed", "failed"].includes(status)) throw new Error("invalid run status: " + status);
    run.status = status;
    run.endedAt = iso(this.now());
    this._recountRun(run);
    this.save();
    return run;
  }

  totals() {
    let observed = 0;
    let reserved = 0;
    let unknown = 0;
    for (const call of this.ledger.calls) {
      if (call.status === "reserved") {
        reserved += Number(call.estimatedTokens) || 0;
        continue;
      }
      if (call.tokens?.unknown || !Number.isFinite(call.tokens?.total)) unknown++;
      if (Number.isFinite(call.tokens?.total)) observed += call.tokens.total;
    }
    return {
      runs: this.ledger.runs.length,
      calls: this.ledger.calls.length,
      observedTokens: observed,
      reservedTokens: reserved,
      committedTokens: observed + reserved,
      unknownTokenCalls: unknown,
      maxRuns: this.policy.maxRuns,
      maxCalls: this.policy.maxCalls,
      maxTokens: this.policy.maxTokens,
      maxWallClockMs: this.policy.maxWallClockMs
    };
  }

  canStart({ runId, estimatedTokens = 0 } = {}) {
    const run = this.run(runId);
    if (!run) return { ok: false, code: "unknown_run" };
    if (run.status !== "running") return { ok: false, code: "run_not_running" };
    const estimate = Math.max(0, Number(estimatedTokens) || 0);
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
    if (runCommitted + estimate > this.policy.perRunMaxTokens) return { ok: false, code: "per_run_token_cap" };
    if (runElapsed > this.policy.perRunMaxWallClockMs) return { ok: false, code: "per_run_wall_clock" };
    return { ok: true, code: null, runCalls: runCalls.length, runCommittedTokens: runCommitted, overallElapsed };
  }

  assertCanStart(options = {}) {
    const check = this.canStart(options);
    if (!check.ok) throw new J2BudgetExceeded(check.code, "J2 budget blocked: " + check.code, check);
    return check;
  }

  reserve({ id, runId, kind, estimatedTokens = 0, source = null, meta = {} }) {
    if (!id || !kind) throw new Error("id and kind are required");
    if (this.ledger.calls.some((call) => call.id === id)) {
      throw new J2BudgetExceeded("duplicate_id", "call id already recorded: " + id);
    }
    this.assertCanStart({ runId, estimatedTokens });
    const call = {
      id,
      runId,
      kind,
      status: "reserved",
      source,
      estimatedTokens: Math.max(0, Number(estimatedTokens) || 0),
      tokens: null,
      at: iso(this.now()),
      meta
    };
    this.ledger.calls.push(call);
    this._recountRun(this.run(runId));
    this.save();
    return call;
  }

  record(id, { status, tokens = null, latencyMs = null, detail = null } = {}) {
    const call = this.ledger.calls.find((item) => item.id === id);
    if (!call) throw new Error("unknown call id: " + id);
    if (!["ok", "failed", "unknown"].includes(status)) throw new Error("invalid status: " + status);
    call.status = status;
    call.latencyMs = latencyMs;
    call.detail = detail;
    if (tokens && Number.isFinite(tokens.total)) {
      call.tokens = { ...tokens, unknown: false };
    } else {
      const estimate = Number(call.estimatedTokens) || 0;
      call.tokens = { total: estimate > 0 ? estimate : null, unknown: true, estimated: estimate > 0 };
    }
    call.finishedAt = iso(this.now());
    this._recountRun(this.run(call.runId));
    this.save();
    return call;
  }

  _recountRun(run) {
    const calls = this.ledger.calls.filter((call) => call.runId === run.id);
    run.calls = calls.length;
    run.observedTokens = calls.reduce((sum, call) => sum + (Number.isFinite(call.tokens?.total) && !call.tokens?.unknown ? call.tokens.total : 0), 0);
    run.reservedTokens = calls.reduce((sum, call) => sum + (call.status === "reserved" ? (Number(call.estimatedTokens) || 0) : 0), 0);
    run.unknownTokenCalls = calls.filter((call) => call.status !== "reserved" && call.tokens?.unknown).length;
  }
}
