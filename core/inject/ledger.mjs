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
      needIds: Array.isArray(txn.needIds) ? txn.needIds : (txn.needId ? [txn.needId] : []),
      messageId: txn.messageId,
      seq: txn.seq,
      contextEpoch: txn.contextEpoch ?? null,
      requestEvidence: txn.requestEvidence ?? "surface_inferred",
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
  hydrate(records = []) {
    for (const record of records) {
      if (!record?.txnId || !record?.sessionId) continue;
      if (this.records.some((r) => r.txnId === record.txnId)) continue;
      const r = { ...record, estimated: record.estimated !== false, restored: true };
      this.records.push(r);
      if (!this.bySession.has(r.sessionId)) this.bySession.set(r.sessionId, []);
      this.bySession.get(r.sessionId).push(r);
    }
  }
  wasInjected(sessionId, factId) {
    return (this.bySession.get(sessionId) ?? []).some((r) => r.facts.some((f) => f.id === factId));
  }
  totalTokens(sessionId) {
    return (this.bySession.get(sessionId) ?? []).reduce((n, r) => n + r.tokens, 0);
  }
}
