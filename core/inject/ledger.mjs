export class InjectionLedger {
  constructor({ logger = null } = {}) {
    this.logger = logger;
    this.records = [];
    this.bySession = new Map();
  }
  commit(txn) {
    const record = {
      txnId: txn.id,
      sessionId: txn.sessionId,
      needId: txn.needId,
      messageId: txn.messageId,
      seq: txn.seq,
      tokens: txn.tokens,
      estimated: true,
      facts: txn.facts,
      turn: txn.turn,
      step: txn.step,
      at: new Date().toISOString()
    };
    this.records.push(record);
    if (!this.bySession.has(txn.sessionId)) this.bySession.set(txn.sessionId, []);
    this.bySession.get(txn.sessionId).push(record);
    this.logger?.("injection_committed", record);
    return record;
  }
  wasInjected(sessionId, factId) {
    return (this.bySession.get(sessionId) ?? []).some((r) => r.facts.some((f) => f.id === factId));
  }
  totalTokens(sessionId) {
    return (this.bySession.get(sessionId) ?? []).reduce((n, r) => n + r.tokens, 0);
  }
}
