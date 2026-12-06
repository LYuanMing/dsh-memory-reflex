import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";

export class CallBudgetExceeded extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "CallBudgetExceeded";
    this.code = code;
    this.details = details;
  }
}

const DEFAULT_POLICY = Object.freeze({ maxCalls: 20, maxTokens: 150000 });

function nowIso() { return new Date().toISOString(); }
function emptyLedger(policy) {
  return {
    schemaVersion: 1,
    kind: "p4-call-budget-ledger",
    policy: { ...policy },
    createdAt: nowIso(),
    updatedAt: nowIso(),
    calls: [],
    verification: { totalUsageVerified: false, reason: "ledger_initialized" }
  };
}

export class CallBudget {
  constructor(path, { policy = {}, ledger = null } = {}) {
    this.path = path;
    this.policy = { ...DEFAULT_POLICY, ...policy };
    this.ledger = ledger ?? emptyLedger(this.policy);
    if (!Array.isArray(this.ledger.calls)) throw new Error("invalid ledger: calls must be an array");
  }

  static load(path, options = {}) {
    if (!existsSync(path)) return new CallBudget(path, options);
    const raw = JSON.parse(readFileSync(path, "utf8"));
    return new CallBudget(path, { ...options, ledger: raw });
  }

  save() {
    this.ledger.updatedAt = nowIso();
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify(this.ledger, null, 2) + "\n");
    return this;
  }

  usedCalls() { return this.ledger.calls.length; }
  remainingCalls() { return Math.max(0, this.policy.maxCalls - this.usedCalls()); }

  totals() {
    let observed = 0;
    let reserved = 0;
    let unknownCalls = 0;
    for (const call of this.ledger.calls) {
      if (call.status === "reserved") {
        reserved += Number(call.estimatedTokens) || 0;
        continue;
      }
      if (call.tokens?.unknown || !Number.isFinite(call.tokens?.total)) unknownCalls++;
      if (Number.isFinite(call.tokens?.total)) observed += call.tokens.total;
    }
    return {
      calls: this.usedCalls(),
      remainingCalls: this.remainingCalls(),
      observedTokens: observed,
      reservedTokens: reserved,
      committedTokens: observed + reserved,
      unknownTokenCalls: unknownCalls,
      maxCalls: this.policy.maxCalls,
      maxTokens: this.policy.maxTokens,
      totalUsageVerified: unknownCalls === 0 && this.ledger.verification.totalUsageVerified === true
    };
  }

  canStart({ estimatedTokens = 0 } = {}) {
    const t = this.totals();
    if (t.calls >= t.maxCalls) {
      return { ok: false, code: "call_cap", ...t };
    }
    if (t.committedTokens + Math.max(0, Number(estimatedTokens) || 0) > t.maxTokens) {
      return { ok: false, code: "token_cap", ...t };
    }
    return { ok: true, code: null, ...t };
  }

  assertCanStart(options = {}) {
    const check = this.canStart(options);
    if (!check.ok) {
      throw new CallBudgetExceeded(check.code, "call budget blocked: " + check.code, check);
    }
    return check;
  }

  reserve({ id, kind, estimatedTokens = 0, source = null, meta = {} }) {
    if (!id || !kind) throw new Error("id and kind are required");
    if (this.ledger.calls.some((call) => call.id === id)) {
      throw new CallBudgetExceeded("duplicate_id", "call id already recorded: " + id, { id });
    }
    const check = this.assertCanStart({ estimatedTokens });
    const call = {
      id, kind, status: "reserved", source,
      estimatedTokens: Math.max(0, Number(estimatedTokens) || 0),
      tokens: null, at: nowIso(), meta
    };
    this.ledger.calls.push(call);
    this.verification = { totalUsageVerified: false, reason: "call_reserved" };
    this.save();
    return { call, check: this.canStart() };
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
    } else if (status === "ok") {
      call.tokens = { total: null, unknown: true, estimated: false };
    } else {
      const estimate = Number(call.estimatedTokens) || 0;
      call.tokens = { total: estimate > 0 ? estimate : null, unknown: true, estimated: estimate > 0 };
    }
    call.finishedAt = nowIso();
    const unknown = this.ledger.calls.some((item) => item.tokens?.unknown);
    this.ledger.verification = {
      totalUsageVerified: false,
      reason: unknown ? "one_or_more_calls_have_unknown_token_usage" : "usage_recorded_but_not_explicitly_verified"
    };
    this.save();
    return call;
  }

  setVerification(reason, verified = false) {
    this.ledger.verification = { totalUsageVerified: verified, reason };
    this.save();
    return this.ledger.verification;
  }
}
