import { isWithinScope, normalizeUri } from "../security/scope.mjs";
import { normalizeStatement } from "../util/hash.mjs";

function normalizeList(values) {
  return [...new Set((values ?? []).map((value) => normalizeStatement(String(value ?? ""))).filter(Boolean))].sort();
}

function assertionShape(fact) {
  return {
    statement: normalizeStatement(fact.statement),
    conditions: normalizeList(fact.conditions),
    exceptions: normalizeList(fact.exceptions),
    assertionType: String(fact.assertionType ?? "assertion")
  };
}

function sameAssertion(left, right) {
  const a = assertionShape(left);
  const b = assertionShape(right);
  return a.statement === b.statement
    && a.assertionType === b.assertionType
    && a.conditions.join("|") === b.conditions.join("|")
    && a.exceptions.join("|") === b.exceptions.join("|");
}

function revisionOrdinal(revision) {
  const match = String(revision ?? "").match(/^r?(\d+)$/i);
  return match ? Number(match[1]) : null;
}

function generationRank(generation) {
  const text = String(generation ?? "").trim();
  if (!text) return null;
  // Date generations must be parsed before the numeric-suffix rule: otherwise
  // 2026-12-06 and 2026-12-10 get different prefixes and become incomparable.
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) {
    const parsed = Date.parse(text);
    if (Number.isFinite(parsed)) return { prefix: "date", rank: parsed };
  }
  const trailing = text.match(/^(.*?)(\d+)$/);
  if (trailing) {
    // Compare the numeric suffix only within the same prefix (g1/g2, gen-9/
    // gen-10). String comparison would make gen-10 look older than gen-9.
    return { prefix: trailing[1].toLowerCase(), rank: Number(trailing[2]) };
  }
  return null;
}

function generationOrder(left, right) {
  if (!left || !right || left.prefix !== right.prefix) return null;
  if (left.rank === right.rank) return 0;
  return left.rank < right.rank ? -1 : 1;
}

function evidenceShape(fact) {
  return JSON.stringify({
    evidenceLevel: fact?.evidenceLevel ?? null,
    evidenceStatus: fact?.evidenceStatus ?? null,
    evidenceLevels: normalizeList(fact?.evidenceLevels),
    tags: normalizeList(fact?.tags),
    contradiction: fact?.contradiction === true,
    semanticLoss: fact?.semanticLoss === true,
    apiGeneration: fact?.apiGeneration ?? null
  });
}

function mergeEvidence(existing, fact) {
  for (const key of ["evidenceLevel", "evidenceStatus", "evidenceLevels", "tags", "semanticLoss", "contradiction", "apiGeneration", "sourceOrder", "fetchedAt", "observedAt"]) {
    if (fact[key] !== undefined) existing[key] = fact[key];
  }
  return existing;
}

/**
 * Project-scoped atomic-fact registry.
 *
 * OpenViking remains the long-term authority. This registry is the in-process
 * view used by the fact-level index and selector; it never writes back to
 * OpenViking and refuses facts outside the configured topic scope.
 *
 * A fact id is stable across documents (F + hash(scope|uri|nativeId)); revision
 * changes when the source document revision or statement changes. The registry
 * treats "same id + same revision + different statement" as a contradiction,
 * not as a silent overwrite.
 */
export class FactRegistry {
  constructor({ scopeUri, maxFacts = 5000, now = () => Date.now() } = {}) {
    if (!scopeUri || !String(scopeUri).endsWith("/")) throw new Error("FactRegistry requires a scopeUri ending in /");
    this.scopeUri = scopeUri;
    this.maxFacts = maxFacts;
    this.now = now;
    this.facts = new Map();
    this.bySource = new Map();
    this.byFactUid = new Map();
    this.rejected = [];
    this.conflicts = [];
  }

  get size() { return this.facts.size; }

  validate(fact) {
    if (!fact || typeof fact !== "object") return { ok: false, reason: "not_object" };
    if (!fact.id || typeof fact.id !== "string") return { ok: false, reason: "missing_id" };
    if (typeof fact.statement !== "string" || !fact.statement.trim()) return { ok: false, reason: "missing_statement" };
    if (!fact.scopeUri || !isWithinScope(fact.scopeUri, this.scopeUri)) return { ok: false, reason: "scope_mismatch" };
    if (!fact.revision) return { ok: false, reason: "missing_revision" };
    return { ok: true };
  }

  upsert(fact) {
    const v = this.validate(fact);
    if (!v.ok) {
      this.rejected.push({ id: fact?.id ?? null, reason: v.reason });
      if (this.rejected.length > 100) this.rejected.shift();
      return { ok: false, ...v };
    }
    const existing = this.facts.get(fact.id);
    if (existing) {
      const samePosition = sameAssertion(existing, fact);
      // A registry generation is an authority boundary. An older generation may
      // arrive late (slow HTTP, queued retry) after a newer one was observed; its
      // higher local revision must not replace the newer view.
      const incomingGeneration = generationRank(fact.apiGeneration);
      const existingGeneration = generationRank(existing.apiGeneration);
      if (incomingGeneration != null && existingGeneration != null
        && String(fact.apiGeneration) !== String(existing.apiGeneration)) {
        const order = generationOrder(incomingGeneration, existingGeneration);
        if (order != null && order < 0) {
          return this._conflict(fact, existing, "stale_generation", "late_older_generation");
        }
        if (!samePosition) {
          return this._conflict(fact, existing, "identity_conflict", "generation_boundary_conflict");
        }
      }
      if (existing.revision === fact.revision) {
        if (samePosition) {
          if (evidenceShape(existing) !== evidenceShape(fact)) {
            mergeEvidence(existing, fact);
            existing.revision = fact.revision;
            existing.docRevision = fact.docRevision ?? existing.docRevision;
            return { ok: true, status: "evidence_only", fact: existing };
          }
          return { ok: true, status: "unchanged", fact: existing };
        }
        return this._conflict(fact, existing, "revision_mismatch", "same_revision_different_assertion");
      }
      if (samePosition && existing.sourceUri === fact.sourceUri) {
        // A doc revision changed but the assertion did not: keep the newer
        // revision so freshness checks update without rebuilding the index.
        // New evidence attached to the same proposition is merged, not dropped.
        existing.revision = fact.revision;
        existing.docRevision = fact.docRevision ?? existing.docRevision;
        existing.fetchedAt = fact.fetchedAt ?? this.now();
        mergeEvidence(existing, fact);
        return { ok: true, status: "revision_only", fact: existing };
      }
      // The same id may legitimately move to a new assertion only when the
      // source declares the predecessor revision it replaces. A bare revision
      // bump is not proof: it may be a late old record or a different
      // proposition that collided on the local id.
      const declaredPredecessor = fact.supersedesRevision ?? fact.previousRevision ?? fact.supersedes ?? null;
      if (declaredPredecessor && String(declaredPredecessor) === String(existing.revision)) {
        const stored = this._store(fact, existing);
        return { ok: true, status: "updated_contract", previous: existing, fact: stored };
      }
      const incomingOrdinal = revisionOrdinal(fact.revision);
      const existingOrdinal = revisionOrdinal(existing.revision);
      if (incomingOrdinal != null && existingOrdinal != null && incomingOrdinal < existingOrdinal) {
        return this._conflict(fact, existing, "stale_revision", "late_older_revision");
      }
      if (Number.isFinite(fact.sourceOrder) && Number.isFinite(existing.sourceOrder) && fact.sourceOrder < existing.sourceOrder) {
        return this._conflict(fact, existing, "stale_revision", "late_older_source_order");
      }
      return this._conflict(fact, existing, "identity_conflict", "same_id_different_assertion");
    }
    const uid = fact.factUid ?? fact.assertionId ?? null;
    if (uid && this.byFactUid.has(String(uid))) {
      const prior = this.facts.get(this.byFactUid.get(String(uid)));
      if (prior && !sameAssertion(prior, fact)) {
        return this._conflict(fact, prior, "identity_conflict", "same_fact_uid_different_assertion");
      }
    }
    const native = fact.nativeId ? this.bySource.get(normalizeUri(fact.sourceUri ?? "") + "#" + fact.nativeId) : null;
    if (native instanceof Set) {
      for (const id of native) {
        const prior = this.facts.get(id);
        if (prior && !sameAssertion(prior, fact)) {
          return this._conflict(fact, prior, "identity_conflict", "same_native_id_different_assertion");
        }
      }
    }
    const stored = this._store(fact, null);
    return { ok: true, status: "inserted", fact: stored };
  }

  _conflict(fact, existing, reason, code) {
    const entry = {
      id: fact.id, code, reason,
      existingRevision: existing?.revision ?? null, incomingRevision: fact?.revision ?? null,
      existingSource: existing?.sourceUri ?? null, incomingSource: fact?.sourceUri ?? null,
      statementChanged: normalizeStatement(existing?.statement) !== normalizeStatement(fact?.statement),
      conditionsChanged: normalizeList(existing?.conditions).join("|") !== normalizeList(fact?.conditions).join("|"),
      keptExisting: true, at: this.now()
    };
    this.conflicts.push(entry);
    while (this.conflicts.length > 100) this.conflicts.shift();
    this.rejected.push({ id: fact?.id ?? null, reason });
    while (this.rejected.length > 100) this.rejected.shift();
    return { ok: false, reason, code, existing, fact, conflict: entry };
  }

  _store(fact, previous) {
    const stored = { ...fact };
    if (previous) {
      stored.lineage = [...new Set([...(previous.lineage ?? []), previous.revision].filter(Boolean))].slice(-8);
      stored.replaces = previous.revision ?? null;
      const oldUid = previous.factUid ?? previous.assertionId ?? null;
      const newUid = stored.factUid ?? stored.assertionId ?? null;
      if (oldUid && String(oldUid) !== String(newUid) && this.byFactUid.get(String(oldUid)) === stored.id) {
        this.byFactUid.delete(String(oldUid));
      }
      if (previous.nativeId && previous.nativeId !== stored.nativeId) {
        const oldKey = normalizeUri(previous.sourceUri ?? "") + "#" + previous.nativeId;
        const oldNative = this.bySource.get(oldKey);
        if (oldNative) {
          oldNative.delete(stored.id);
          if (!oldNative.size) this.bySource.delete(oldKey);
        }
      }
      if (previous.sourceUri && previous.sourceUri !== stored.sourceUri) {
        const oldSource = this.bySource.get(normalizeUri(previous.sourceUri));
        if (oldSource) {
          oldSource.delete(stored.id);
          if (!oldSource.size) this.bySource.delete(normalizeUri(previous.sourceUri));
        }
      }
    }
    this.facts.set(stored.id, stored);
    this.indexSource(stored);
    const uid = stored.factUid ?? stored.assertionId ?? null;
    if (uid) this.byFactUid.set(String(uid), stored.id);
    this.trim();
    return stored;
  }

  indexSource(fact) {
    const uri = normalizeUri(fact.sourceUri ?? "");
    if (!uri) return;
    let set = this.bySource.get(uri);
    if (!set) { set = new Set(); this.bySource.set(uri, set); }
    set.add(fact.id);
    if (fact.nativeId) {
      const nativeKey = uri + "#" + fact.nativeId;
      let native = this.bySource.get(nativeKey);
      if (!native) { native = new Set(); this.bySource.set(nativeKey, native); }
      native.add(fact.id);
    }
    const uid = fact.factUid ?? fact.assertionId ?? null;
    if (uid) this.byFactUid.set(String(uid), fact.id);
  }

  get(id) { return this.facts.get(id) ?? null; }
  has(id) { return this.facts.has(id); }
  all() { return [...this.facts.values()]; }
  byUri(uri) {
    const ids = this.bySource.get(normalizeUri(uri)) ?? new Set();
    return [...ids].map((id) => this.facts.get(id)).filter(Boolean);
  }

  remove(id) {
    const fact = this.facts.get(id);
    if (!fact) return false;
    this.facts.delete(id);
    const uri = normalizeUri(fact.sourceUri ?? "");
    const set = this.bySource.get(uri);
    if (set) {
      set.delete(id);
      if (!set.size) this.bySource.delete(uri);
    }
    if (fact.nativeId) {
      const nativeKey = uri + "#" + fact.nativeId;
      const native = this.bySource.get(nativeKey);
      if (native) { native.delete(id); if (!native.size) this.bySource.delete(nativeKey); }
    }
    const uid = fact.factUid ?? fact.assertionId ?? null;
    if (uid && this.byFactUid.get(String(uid)) === id) this.byFactUid.delete(String(uid));
    return true;
  }

  /** Delete every fact from one source document; returns removed ids. */
  removeByUri(uri) {
    const ids = [...(this.bySource.get(normalizeUri(uri)) ?? new Set())];
    for (const id of ids) this.remove(id);
    return ids;
  }

  /** Remove facts whose source document was superseded or whose TTL elapsed. */
  pruneExpired({ maxAgeMs = 0, now = this.now() } = {}) {
    const removed = [];
    for (const fact of this.facts.values()) {
      const expiresAt = Number.isFinite(fact.expiresAt) ? fact.expiresAt : null;
      const expired = expiresAt != null ? expiresAt <= now : (maxAgeMs > 0 && Number.isFinite(fact.fetchedAt) && fact.fetchedAt + maxAgeMs <= now);
      if (expired) { this.remove(fact.id); removed.push(fact.id); }
    }
    return removed;
  }

  trim() {
    while (this.facts.size > this.maxFacts) {
      const oldest = [...this.facts.values()].sort((a, b) => (a.fetchedAt ?? 0) - (b.fetchedAt ?? 0))[0];
      if (!oldest) break;
      this.remove(oldest.id);
    }
  }

  stats() {
    return {
      scopeUri: this.scopeUri,
      facts: this.facts.size,
      sources: this.bySource.size,
      rejected: this.rejected.length,
      conflicts: this.conflicts.length
    };
  }
}
