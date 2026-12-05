import { canonicalFactRecord, statementHash } from "../facts/identity.mjs";

/**
 * P0 Session Knowledge State.
 *
 * This is a compact, bounded index over injection records. It answers the
 * observable question "is this exact assertion still visible in this session?"
 * It does not claim final-request verification: record-level requestEvidence is
 * surface_inferred unless an isolated observation produced verified evidence.
 *
 * Coverage and evidence are deliberately orthogonal:
 *   coverage=fully_known + requestEvidence=surface_inferred
 * is a valid runtime state. It may suppress a duplicate, but it must never be
 * reported as verified.
 */
export class SessionKnowledge {
  constructor({ sessionId, maxRecords = 256, requestEvidence = "surface_inferred", pressureUnknownRatio = 0.85 } = {}) {
    this.sessionId = sessionId;
    this.maxRecords = Math.max(1, Number(maxRecords) || 256);
    this.defaultRequestEvidence = requestEvidence === "verified" ? "surface_inferred" : requestEvidence;
    this.pressureUnknownRatio = Number.isFinite(pressureUnknownRatio) ? pressureUnknownRatio : 0.85;
    this.records = [];
    this.byKey = new Map();
  }

  _entry(record, fact, meta = {}) {
    const identity = canonicalFactRecord(fact);
    if (!identity.key) return null;
    const seq = Number.isInteger(meta.seq) ? meta.seq : (Number.isInteger(record?.seq) ? record.seq : null);
    let requestEvidence = meta.requestEvidence ?? record?.requestEvidence ?? this.defaultRequestEvidence;
    // Production has no final-request observation. A record may say verified only
    // when the caller attaches isolated request evidence explicitly; otherwise it
    // is a surface inference and must not leak into a verified report.
    if (requestEvidence === "verified" && meta.verifiedEvidence !== true) requestEvidence = "surface_inferred";
    const visible = meta.visible ?? (requestEvidence !== "unverified");
    return {
      ...identity,
      sessionId: this.sessionId,
      txnId: record?.txnId ?? record?.id ?? null,
      messageId: meta.messageId ?? record?.messageId ?? null,
      seq,
      needId: record?.needId ?? meta.needId ?? null,
      needIds: [...new Set((record?.needIds ?? meta.needIds ?? (record?.needId ? [record.needId] : [])).filter(Boolean))],
      turn: record?.turn ?? meta.turn ?? null,
      step: record?.step ?? meta.step ?? null,
      contextEpoch: meta.contextEpoch ?? record?.contextEpoch ?? null,
      requestEvidence,
      visible: Boolean(visible),
      compacted: Boolean(meta.compacted ?? record?.compacted),
      coverage: visible && !meta.compacted && requestEvidence !== "unverified" ? "fully_known" : "visibility_unknown",
      at: meta.at ?? record?.at ?? new Date().toISOString()
    };
  }

  add(record, facts = record?.facts ?? [], meta = {}) {
    let added = 0;
    for (const fact of facts) {
      const entry = this._entry(record, fact, meta);
      if (!entry) continue;
      const previous = this.byKey.get(entry.key);
      if (previous) {
        const index = this.records.indexOf(previous);
        if (index >= 0) this.records.splice(index, 1);
        // A newer visible record replaces the old status for this exact key.
        if (entry.seq == null && previous.seq != null && !entry.compacted) entry.seq = previous.seq;
      }
      this.byKey.set(entry.key, entry);
      this.records.push(entry);
      added++;
    }
    this._trim();
    return added;
  }

  hydrate(records = []) {
    let added = 0;
    for (const record of records) {
      if (!record) continue;
      if (record.compacted) {
        for (const fact of record.facts ?? []) {
          const identity = canonicalFactRecord(fact);
          const existing = identity.key ? this.byKey.get(identity.key) : null;
          if (existing) {
            existing.compacted = true;
            existing.visible = false;
            existing.coverage = "visibility_unknown";
          } else {
            // Keep the tombstone. Dropping it would make a later hydrate look
            // like the assertion was never injected and allow a duplicate.
            this.add(record, [fact], {
              messageId: record.messageId, seq: record.seq, contextEpoch: record.contextEpoch,
              requestEvidence: record.requestEvidence, visible: false, compacted: true
            });
          }
        }
        continue;
      }
      added += this.add(record, record.facts ?? [], {
        messageId: record.messageId, seq: record.seq, contextEpoch: record.contextEpoch,
        requestEvidence: record.requestEvidence, compacted: record.compacted
      });
    }
    return added;
  }

  markCompacted(startSeq, endSeq, contextEpoch = null) {
    let changed = 0;
    for (const entry of this.records) {
      if (!Number.isInteger(entry.seq)) continue;
      if (entry.seq < startSeq || entry.seq > endSeq) continue;
      entry.compacted = true;
      entry.visible = false;
      entry.coverage = "visibility_unknown";
      if (contextEpoch != null) entry.contextEpoch = contextEpoch;
      changed++;
    }
    return changed;
  }

  assess(fact, { pressureRatio = null } = {}) {
    const identity = canonicalFactRecord(fact);
    if (!identity.key) return { known: false, coverage: "unknown", reason: "no_identity" };
    const entry = this.byKey.get(identity.key);
    if (Number.isFinite(pressureRatio) && pressureRatio >= this.pressureUnknownRatio) {
      return { known: false, coverage: "visibility_unknown", reason: "context_pressure", key: identity.key, entry: entry ?? null };
    }
    if (!entry) return { known: false, coverage: "unknown", reason: "not_in_session_ledger", key: identity.key };
    if (entry.requestEvidence === "unverified" || !entry.visible || entry.compacted) {
      return { known: false, coverage: "visibility_unknown", reason: "not_currently_visible", key: identity.key, entry };
    }
    if (entry.statementHash !== statementHash(fact?.statement)) {
      return { known: false, coverage: "partially_known", reason: "statement_changed", key: identity.key, entry };
    }
    return { known: true, coverage: "fully_known", reason: "visible_exact_assertion", key: identity.key, entry };
  }

  isKnown(fact, options = {}) {
    return this.assess(fact, options).known;
  }

  coverageOf(fact) {
    return this.assess(fact).coverage;
  }

  summary() {
    const counts = { fully_known: 0, visibility_unknown: 0, partial: 0 };
    for (const entry of this.records) {
      if (entry.coverage === "fully_known") counts.fully_known++;
      else if (entry.coverage === "visibility_unknown") counts.visibility_unknown++;
      else counts.partial++;
    }
    return {
      sessionId: this.sessionId, records: this.records.length,
      uniqueAssertions: this.byKey.size, maxRecords: this.maxRecords,
      ...counts,
      requestEvidence: this.records.reduce((acc, entry) => {
        acc[entry.requestEvidence] = (acc[entry.requestEvidence] ?? 0) + 1;
        return acc;
      }, {})
    };
  }

  _trim() {
    while (this.records.length > this.maxRecords) {
      const evicted = this.records.shift();
      if (evicted && this.byKey.get(evicted.key) === evicted) this.byKey.delete(evicted.key);
    }
  }
}
