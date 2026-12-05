import { BudgetExceeded } from "../errors.mjs";

const DEFAULT_CONTEXT_WINDOW = 100000;

/**
 * The only place that enforces §4.4 caps. Injection tokens are reserved before
 * formatting is submitted and committed only after a session/event proves the
 * message persisted (D-006).
 */
export class BudgetController {
  constructor(config, { contextWindow = null } = {}) {
    this.config = config;
    this.contextWindow = contextWindow;
    this.sessions = new Map();
  }
  setContextWindow(tokens) {
    if (Number.isFinite(tokens) && tokens > 0) this.contextWindow = tokens;
  }
  state(sessionId) {
    let s = this.sessions.get(sessionId);
    if (!s) {
      s = {
        committedTokens: 0,
        turn: null,
        turnTokens: 0,
        reservations: new Map(),
        httpCalls: new Map(),
        tier2Step: new Map(),
        tier2Turn: 0,
        tier2Session: 0,
        syncTurn: 0,
        extractionsTurn: 0,
        extractionEpochs: new Map()
      };
      this.sessions.set(sessionId, s);
    }
    return s;
  }
  sessionCap() {
    const window = this.contextWindow ?? DEFAULT_CONTEXT_WINDOW;
    return Math.max(1, Math.floor(window * this.config.budgets.sessionRatio));
  }
  startTurn(sessionId, turn) {
    const s = this.state(sessionId);
    if (s.turn !== turn) {
      s.turn = turn;
      s.turnTokens = 0;
      s.tier2Turn = 0;
      s.syncTurn = 0;
      s.tier2Step.clear();
      s.extractionsTurn = 0;
    }
    return s;
  }
  reserveInjection({ sessionId, txnId, tokens, turn, step }) {
    if (!Number.isInteger(tokens) || tokens <= 0) {
      throw new BudgetExceeded("injection", tokens, 0, { reason: "invalid_tokens" });
    }
    if (tokens > this.config.budgets.maxTokensPerInjection) {
      throw new BudgetExceeded("maxTokensPerInjection", tokens, this.config.budgets.maxTokensPerInjection);
    }
    const s = this.startTurn(sessionId, turn);
    if (s.reservations.has(txnId)) return s.reservations.get(txnId);
    const pending = [...s.reservations.values()].reduce((n, r) => n + r.tokens, 0);
    const turnLeft = this.config.budgets.maxTokensPerTurn - s.turnTokens - pending;
    if (tokens > turnLeft) throw new BudgetExceeded("maxTokensPerTurn", tokens, Math.max(0, turnLeft), { sessionId });
    const sessionLeft = this.sessionCap() - s.committedTokens - pending;
    if (tokens > sessionLeft) throw new BudgetExceeded("sessionRatio", tokens, Math.max(0, sessionLeft), { sessionId, cap: this.sessionCap() });
    const reservation = { txnId, tokens, turn, step, state: "reserved", at: Date.now() };
    s.reservations.set(txnId, reservation);
    return reservation;
  }
  commit(txnId, sessionId) {
    const s = this.state(sessionId);
    const r = s.reservations.get(txnId);
    if (!r) return null;
    s.reservations.delete(txnId);
    r.state = "committed";
    s.committedTokens += r.tokens;
    if (s.turn === r.turn) s.turnTokens += r.tokens;
    return r;
  }
  release(txnId, sessionId, reason = "released") {
    const s = this.state(sessionId);
    const r = s.reservations.get(txnId);
    if (!r) return null;
    s.reservations.delete(txnId);
    r.state = reason;
    return r;
  }
  pendingTokens(sessionId) {
    const s = this.state(sessionId);
    return [...s.reservations.values()].reduce((n, r) => n + r.tokens, 0);
  }
  reserveHttp(sessionId, needId) {
    const s = this.state(sessionId);
    const used = s.httpCalls.get(needId) ?? 0;
    if (used >= this.config.budgets.httpCallsPerNeed) {
      throw new BudgetExceeded("httpCallsPerNeed", 1, 0, { needId, used });
    }
    s.httpCalls.set(needId, used + 1);
    return used + 1;
  }
  httpUsed(sessionId, needId) {
    return this.state(sessionId).httpCalls.get(needId) ?? 0;
  }
  reserveTier2(sessionId, turn, step) {
    const s = this.startTurn(sessionId, turn);
    const perStep = s.tier2Step.get(step) ?? 0;
    if (perStep >= this.config.budgets.tier2PerStep) throw new BudgetExceeded("tier2PerStep", 1, 0, { step });
    if (s.tier2Turn >= this.config.budgets.tier2PerTurn) throw new BudgetExceeded("tier2PerTurn", 1, 0, { turn });
    if (s.tier2Session >= this.config.budgets.tier2PerSession) throw new BudgetExceeded("tier2PerSession", 1, 0, {});
    s.tier2Step.set(step, perStep + 1);
    s.tier2Turn++;
    s.tier2Session++;
    return true;
  }
  // §4.4: at most one bounded synchronous backend call per turn. The cap is a
  // ceiling; policy may narrow it but never widen it.
  reserveSync(sessionId, turn, needId = null, limit = this.config.budgets.syncBackendCalls) {
    const s = this.startTurn(sessionId, turn);
    const cap = Math.min(Number(limit) || this.config.budgets.syncBackendCalls, this.config.budgets.syncBackendCalls);
    if (s.syncTurn >= cap) {
      throw new BudgetExceeded("syncBackendCalls", 1, 0, { turn, needId, cap });
    }
    s.syncTurn++;
    return s.syncTurn;
  }
  syncUsed(sessionId) {
    return this.state(sessionId).syncTurn ?? 0;
  }
  reserveExtraction(sessionId, turn, topicUri, epoch) {
    const s = this.startTurn(sessionId, turn);
    if (s.extractionsTurn >= this.config.budgets.extractionPerTurn) throw new BudgetExceeded("extractionPerTurn", 1, 0, { turn });
    const key = `${topicUri}#${epoch}`;
    if ((s.extractionEpochs.get(key) ?? 0) >= this.config.budgets.extractionPerTopicPerEpoch) {
      throw new BudgetExceeded("extractionPerTopicPerEpoch", 1, 0, { topicUri });
    }
    s.extractionsTurn++;
    s.extractionEpochs.set(key, (s.extractionEpochs.get(key) ?? 0) + 1);
    return true;
  }
  dispose(sessionId) {
    this.sessions.delete(sessionId);
  }
}
