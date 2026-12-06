import { randomUUID } from "node:crypto";
import { canonicalFactRecord } from "../facts/identity.mjs";

/**
 * prepared -> submitted -> persisted. Only persisted touches the real ledger
 * (D-006); expiry/cancel releases the budget reservation.
 */
export class InjectionTransactions {
  constructor({ pendingTtlSteps = 2, logger = null } = {}) {
    this.ttl = pendingTtlSteps;
    this.logger = logger;
    this.byMessageId = new Map();
  }
  prepare({ sessionId, need, needs = null, facts, tokens, step, turn, text, messageId, contextEpoch = null, requestEvidence = "surface_inferred" }) {
    // One formatted block may serve several groups/needs. The ledger must keep
    // every need it was charged to; needId stays the primary for compatibility.
    const needIds = [...new Set((needs ?? [need]).filter(Boolean).map((n) => n.id))];
    const txn = {
      id: "txn-" + randomUUID(),
      messageId: messageId ?? configSafeMessageId(),
      sessionId,
      needId: need.id,
      needIds,
      contextEpoch,
      requestEvidence,
      facts: facts.map((f) => {
        const identity = canonicalFactRecord(f);
        return {
          id: f.id,
          canonicalKey: identity.key,
          statementHash: identity.statementHash,
          nativeId: f.nativeId ?? null,
          factUid: f.factUid ?? null,
          statement: f.statement,
          evidenceLevel: f.evidenceLevel,
          evidenceStatus: f.evidenceStatus ?? f.evidenceLevel ?? null,
          assertionType: f.assertionType ?? null,
          sourceUri: f.sourceUri,
          scopeUri: f.scopeUri ?? null,
          revision: f.revision ?? null,
          docRevision: f.docRevision ?? null,
          apiGeneration: f.apiGeneration ?? null,
          entities: Array.isArray(f.entities) ? f.entities : [],
          conditions: Array.isArray(f.conditions) ? f.conditions : [],
          exceptions: Array.isArray(f.exceptions) ? f.exceptions : [],
          renderedCoverage: f.renderedCoverage ?? null
        };
      }),
      tokens,
      step,
      turn,
      state: "prepared",
      createdAt: Date.now(),
      text
    };
    this.byMessageId.set(txn.messageId, txn);
    this.logger?.("txn_prepared", { txn: txn.id, messageId: txn.messageId, tokens });
    return txn;
  }
  submitted(messageId) {
    const txn = this.byMessageId.get(messageId);
    if (!txn || txn.state === "persisted") return txn ?? null;
    txn.state = "submitted";
    txn.submittedAt = Date.now();
    this.logger?.("txn_submitted", { txn: txn.id, messageId });
    return txn;
  }
  persisted({ messageId, seq }) {
    const txn = this.byMessageId.get(messageId);
    if (!txn || txn.state === "persisted") return null;
    txn.state = "persisted";
    txn.seq = seq;
    txn.persistedAt = Date.now();
    this.logger?.("txn_persisted", { txn: txn.id, messageId, seq });
    return txn;
  }
  expire(step) {
    const expired = [];
    for (const txn of this.byMessageId.values()) {
      if (txn.state === "persisted") continue;
      if (step - txn.step > this.ttl) {
        txn.state = "expired";
        expired.push(txn);
      }
    }
    for (const txn of expired) this.byMessageId.delete(txn.messageId);
    return expired;
  }
  remove(messageId) {
    const txn = this.byMessageId.get(messageId);
    if (txn) this.byMessageId.delete(messageId);
    return txn ?? null;
  }
  pending() {
    return [...this.byMessageId.values()].filter((t) => t.state !== "persisted");
  }
}

function configSafeMessageId() {
  return "reflex-" + randomUUID();
}
