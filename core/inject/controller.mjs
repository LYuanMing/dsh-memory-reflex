import { candidateFactKey } from "../facts/identity.mjs";
import { formatInjection } from "./format.mjs";
import { BudgetExceeded } from "../errors.mjs";

/**
 * The single injection decision point. Active returns a message for pre-step to
 * append; shadow runs the same pipeline but only records a decision.
 */
export class InjectionController {
  constructor({ config, budget, transactions, ledger, logger = null, redactor = null }) {
    this.config = config;
    this.budget = budget;
    this.transactions = transactions;
    this.ledger = ledger;
    this.logger = logger;
    this.redactor = redactor;
  }
  attempt({ state, selection, turn, step, mode }) {
    if (selection.decision !== "inject" || !selection.groups.length) {
      return { message: null, reason: "no_selection" };
    }
    const groups = selection.groups;
    const uniqueFacts = [...new Map(groups.flatMap((g) => g.facts).map((f) => [candidateFactKey(f), f])).values()];
    const messageId = "reflex-" + (globalThis.crypto?.randomUUID?.() ?? Date.now());
    const formatted = formatInjection({ groups, config: this.config, messageId });
    if (!formatted.ok) {
      this.logger?.("injection_rejected", { reason: formatted.reason, tokens: formatted.tokens });
      return { message: null, reason: formatted.reason };
    }
    if (mode === "shadow") {
      this.logger?.("shadow_decision", {
        sessionId: state.sessionId,
        turn,
        step,
        needIds: groups.map((g) => g.need.id),
        needs: groups.map((g) => ({ id: g.need.id, kind: g.need.kind, gap: g.need.gap?.type, question: g.need.question })),
        tokens: formatted.tokens,
        factIds: groups.flatMap((g) => g.facts.map((f) => f.id)),
        text: this.redactor ? this.redactor.text(formatted.text) : formatted.text
      });
      return { message: null, shadow: true, tokens: formatted.tokens, facts: uniqueFacts, needIds: groups.map((g) => g.need.id), reason: "shadow" };
    }
    const primary = groups[0];
    const txn = this.transactions.prepare({
      sessionId: state.sessionId,
      need: primary.need,
      needs: groups.map((g) => g.need),
      facts: uniqueFacts,
      tokens: formatted.tokens,
      step,
      turn,
      contextEpoch: state.epoch ?? null,
      requestEvidence: "surface_inferred",
      text: formatted.text,
      messageId
    });
    try {
      txn.reservation = this.budget.reserveInjection({ sessionId: state.sessionId, txnId: txn.id, tokens: formatted.tokens, turn, step });
    } catch (error) {
      this.transactions.remove(messageId);
      if (error instanceof BudgetExceeded) {
        this.logger?.("budget_rejected", { reason: error.message });
        return { message: null, reason: "budget" };
      }
      throw error;
    }
    formatted.message.id = messageId;
    return { message: formatted.message, txn, reason: "inject" };
  }
  onPersisted({ state, messageId, seq }) {
    const txn = this.transactions.persisted({ messageId, seq });
    if (!txn) return null;
    this.budget.commit(txn.id, state.sessionId);
    this.ledger.commit(txn);
    this.transactions.remove(messageId);
    return txn;
  }
  onExpired(txn, state) {
    this.budget.release(txn.id, state.sessionId, "expired");
    this.transactions.remove(txn.messageId);
    this.logger?.("txn_expired_released", { txn: txn.id, tokens: txn.tokens });
  }
}
