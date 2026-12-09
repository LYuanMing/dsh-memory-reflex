import { canonicalFactRecord, statementHash } from "../facts/identity.mjs";
import { coverageSignature, renderedCoverageSignature, coverageHash, compareCoverage, coverageStateFor } from "../facts/coverage.mjs";

const NEGATIVE_CONTEXT_STATES = new Set([
  "partially_known", "condition_missing", "evidence_insufficient", "conflicted", "outdated"
]);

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
 *
 * Since P0 closure the ledger is not the only source of Known. When the ledger
 * entry is absent, evicted, compacted or under pressure, a deterministic
 * ContextKnowledge verdict may supply fully_known. A negative context verdict
 * (conflict, outdated, missing condition/evidence) always wins over a positive
 * ledger entry: the same statement is not enough when its meaning changed.
 */
export class SessionKnowledge {
  constructor({ sessionId, maxRecords = 256, requestEvidence = "surface_inferred", pressureUnknownRatio = 0.85 } = {}) {
    this.sessionId = sessionId;
    this.maxRecords = Math.max(1, Number(maxRecords) || 256);
    this.defaultRequestEvidence = requestEvidence === "verified" ? "surface_inferred" : requestEvidence;
    this.pressureUnknownRatio = Number.isFinite(pressureUnknownRatio) ? pressureUnknownRatio : 0.85;
    this.records = [];
    this.byKey = new Map();
    // A bounded tombstone index for entries evicted by the ledger window. The
    // assertion is not thereby absent from the effective context; this only
    // remembers that the ledger can no longer prove visibility.
    this.evictedKeys = new Map();
    this.maxEvicted = this.maxRecords;
    this._contextCache = new WeakMap();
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
    const semantic = renderedCoverageSignature(fact, fact.renderedCoverage);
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
      semantic,
      semanticHash: coverageHash(semantic),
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
        // The fact may have been charged to several needs; retain every owner
        // even when a later injection repeats the assertion.
        entry.needIds = [...new Set([...(previous.needIds ?? []), ...(entry.needIds ?? [])])];
      }
      this.evictedKeys.delete(entry.key);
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

  markCompactedSeqs(seqs, contextEpoch = null) {
    const set = seqs instanceof Set ? seqs : new Set(seqs ?? []);
    let changed = 0;
    for (const entry of this.records) {
      if (!Number.isInteger(entry.seq) || !set.has(entry.seq)) continue;
      entry.compacted = true;
      entry.visible = false;
      entry.coverage = "visibility_unknown";
      if (contextEpoch != null) entry.contextEpoch = contextEpoch;
      changed++;
    }
    return changed;
  }

  _contextVerdict(fact, contextKnowledge) {
    if (!contextKnowledge || typeof contextKnowledge.classify !== "function") return null;
    let cache = this._contextCache.get(contextKnowledge);
    if (!cache) {
      cache = new Map();
      this._contextCache.set(contextKnowledge, cache);
    }
    const identity = canonicalFactRecord(fact);
    if (!identity.key) return null;
    const key = identity.key + "|" + identity.statementHash + "|" + coverageHash(coverageSignature(fact));
    if (cache.has(key)) return cache.get(key);
    let verdict = null;
    try {
      verdict = contextKnowledge.classify(fact);
    } catch {
      verdict = null;
    }
    cache.set(key, verdict);
    return verdict;
  }

  _contextKnown(verdict) {
    return verdict?.state === "fully_known";
  }

  _knownFromContext(verdict, identity, extra = {}) {
    return {
      known: true,
      coverage: "fully_known",
      reason: "context_fully_known",
      source: "effective_context",
      key: identity.key,
      entry: null,
      contextState: verdict.state,
      contextReason: verdict.reason ?? null,
      ...extra
    };
  }

  assess(fact, { pressureRatio = null, contextKnowledge = null } = {}) {
    const identity = canonicalFactRecord(fact);
    if (!identity.key) return { known: false, coverage: "unknown", reason: "no_identity" };
    const contextVerdict = this._contextVerdict(fact, contextKnowledge);
    const entry = this.byKey.get(identity.key);

    // Pressure is a recheck signal, not proof that this assertion is gone. If
    // the deterministic context still covers it exactly, it remains known.
    if (Number.isFinite(pressureRatio) && pressureRatio >= this.pressureUnknownRatio) {
      if (this._contextKnown(contextVerdict)) {
        return this._knownFromContext(contextVerdict, identity, { reason: "context_fully_known_under_pressure", pressureRatio });
      }
      return {
        known: false, coverage: "visibility_unknown", reason: "context_pressure",
        key: identity.key, entry: entry ?? null, source: "pressure_signal",
        contextState: contextVerdict?.state ?? null, contextReason: contextVerdict?.reason ?? null
      };
    }

    if (!entry) {
      if (this._contextKnown(contextVerdict)) {
        return this._knownFromContext(contextVerdict, identity, {
          reason: "context_fully_known", ledgerEvicted: this.evictedKeys.has(identity.key)
        });
      }
      if (this.evictedKeys.has(identity.key)) {
        return {
          known: false, coverage: "visibility_unknown", reason: "ledger_evicted",
          key: identity.key, source: "session_ledger",
          contextState: contextVerdict?.state ?? null, contextReason: contextVerdict?.reason ?? null
        };
      }
      return {
        known: false, coverage: "unknown", reason: "not_in_session_ledger",
        key: identity.key, source: "session_ledger",
        contextState: contextVerdict?.state ?? null, contextReason: contextVerdict?.reason ?? null
      };
    }

    if (entry.requestEvidence === "unverified" || !entry.visible || entry.compacted) {
      if (this._contextKnown(contextVerdict)) {
        return {
          known: true, coverage: "fully_known", reason: "context_fully_known",
          source: "effective_context", key: identity.key, entry,
          contextState: contextVerdict.state, contextReason: contextVerdict.reason ?? null
        };
      }
      return {
        known: false, coverage: "visibility_unknown", reason: "not_currently_visible",
        key: identity.key, entry, source: "session_ledger",
        contextState: contextVerdict?.state ?? null, contextReason: contextVerdict?.reason ?? null
      };
    }

    if (entry.statementHash !== statementHash(fact?.statement)) {
      return { known: false, coverage: "partially_known", reason: "statement_changed", key: identity.key, entry, source: "session_ledger" };
    }

    // Identity says "same assertion"; coverage asks whether the injected text
    // already carried the current conditions, exceptions, evidence and
    // lifecycle. A revision-only edit has an equal signature and stays known.
    const semantic = renderedCoverageSignature(fact, fact.renderedCoverage);
    const comparison = compareCoverage(entry.semantic, semantic);
    if (comparison.changed && comparison.substantive) {
      const mapped = coverageStateFor(comparison.changes);
      return {
        known: false, coverage: mapped.coverage, reason: mapped.reason,
        key: identity.key, entry, source: "session_ledger",
        changes: comparison.changes, semanticHash: coverageHash(semantic)
      };
    }
    if (contextVerdict && NEGATIVE_CONTEXT_STATES.has(contextVerdict.state)) {
      return {
        known: false, coverage: contextVerdict.state, reason: contextVerdict.reason ?? "context_not_fully_known",
        key: identity.key, entry, source: "effective_context",
        contextState: contextVerdict.state, contextReason: contextVerdict.reason ?? null
      };
    }
    return {
      known: true, coverage: "fully_known", reason: "visible_exact_assertion",
      key: identity.key, entry, source: contextVerdict ? "session_ledger+context" : "session_ledger",
      contextState: contextVerdict?.state ?? null
    };
  }

  isKnown(fact, options = {}) {
    return this.assess(fact, options).known;
  }

  coverageOf(fact, options = {}) {
    return this.assess(fact, options).coverage;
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
      evicted: this.evictedKeys.size,
      ...counts,
      requestEvidence: this.records.reduce((acc, entry) => {
        acc[entry.requestEvidence] = (acc[entry.requestEvidence] ?? 0) + 1;
        return acc;
      }, {})
    };
  }

  _rememberEvicted(entry) {
    this.evictedKeys.delete(entry.key);
    this.evictedKeys.set(entry.key, {
      key: entry.key, statementHash: entry.statementHash, semanticHash: entry.semanticHash,
      evictedAt: new Date().toISOString()
    });
    while (this.evictedKeys.size > this.maxEvicted) {
      const oldest = this.evictedKeys.keys().next().value;
      this.evictedKeys.delete(oldest);
    }
  }

  _trim() {
    while (this.records.length > this.maxRecords) {
      const evicted = this.records.shift();
      if (evicted && this.byKey.get(evicted.key) === evicted) this.byKey.delete(evicted.key);
      if (evicted) this._rememberEvicted(evicted);
    }
  }
}