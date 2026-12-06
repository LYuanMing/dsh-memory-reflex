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
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) {
    const parsed = Date.parse(text);
    if (Number.isFinite(parsed)) return { prefix: "date", rank: parsed };
  }
  const trailing = text.match(/^(.*?)(\d+)$/);
  if (trailing) {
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

function sourceKey(fact) {
  return normalizeUri(fact?.sourceUri ?? fact?.documentUri ?? fact?.topicUri ?? fact?.uri ?? "");
}

function assertionKey(fact) {
  const id = fact?.assertionId ?? fact?.ksc?.assertionId ?? null;
  if (!id) return null;
  const source = sourceKey(fact);
  return source ? source + "|" + id : null;
}

function aliasKey(fact) {
  return fact?.identityAlias ?? fact?.migrationKey ?? fact?.ksc?.identityAlias ?? null;
}

function uidKey(fact) {
  return fact?.factUid ?? null;
}

/**
 * Project-scoped atomic-fact registry.
 *
 * OpenViking remains the long-term authority. This registry is the in-process
 * view used by the fact-level index and selector; it never writes back to
 * OpenViking and refuses facts outside the configured topic scope.
 *
 * Identity rules (P4):
 * - A FactUid is a parent identity and may legitimately have several Assertion
 *   children. Different fact ids sharing a factUid are not a collision.
 * - An AssertionId is a child identity; the same AssertionId with a different
 *   proposition is a real collision.
 * - A source/native id may be reused after a legal Topic migration or split.
 *   Multiple assertions under it are recorded, not rejected; an explicit
 *   identityAlias preserves continuity for session dedup.
 * - A bare same-id revision change is still not proof of a replacement; an
 *   explicit predecessor is required.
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
    this.byAssertion = new Map();
    this.byAlias = new Map();
    this.rejected = [];
    this.conflicts = [];
    this.identityNotes = [];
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

  _ids(map, key) {
    if (!key) return new Set();
    return map.get(String(key)) ?? new Set();
  }

  _add(map, key, id) {
    if (!key) return;
    let set = map.get(String(key));
    if (!set) { set = new Set(); map.set(String(key), set); }
    set.add(id);
  }

  _drop(map, key, id) {
    if (!key) return;
    const set = map.get(String(key));
    if (!set) return;
    set.delete(id);
    if (!set.size) map.delete(String(key));
  }

  _note(fact, reason, prior = null) {
    this.identityNotes.push({
      id: fact?.id ?? null, reason,
      priorId: prior?.id ?? null,
      source: fact?.sourceUri ?? null,
      nativeId: fact?.nativeId ?? null,
      assertionId: fact?.assertionId ?? null,
      factUid: fact?.factUid ?? null,
      at: this.now()
    });
    while (this.identityNotes.length > 100) this.identityNotes.shift();
  }

  _removeIndexes(fact) {
    this._drop(this.byFactUid, uidKey(fact), fact.id);
    this._drop(this.byAssertion, assertionKey(fact), fact.id);
    this._drop(this.byAlias, aliasKey(fact), fact.id);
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
        existing.revision = fact.revision;
        existing.docRevision = fact.docRevision ?? existing.docRevision;
        existing.fetchedAt = fact.fetchedAt ?? this.now();
        mergeEvidence(existing, fact);
        return { ok: true, status: "revision_only", fact: existing };
      }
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

    // A child assertion has its own authority. The same AssertionId may not
    // silently denote a different proposition.
    const assertion = assertionKey(fact);
    for (const id of this._ids(this.byAssertion, assertion)) {
      const prior = this.facts.get(id);
      if (prior && !sameAssertion(prior, fact)) {
        return this._conflict(fact, prior, "identity_conflict", "assertion_id_different_assertion");
      }
    }
    // A migration alias is an explicit, reviewed mapping. It may span Topics,
    // but it may not merge two different propositions.
    const alias = aliasKey(fact);
    let aliased = null;
    for (const id of this._ids(this.byAlias, alias)) {
      const prior = this.facts.get(id);
      if (prior && !sameAssertion(prior, fact)) {
        return this._conflict(fact, prior, "identity_conflict", "alias_assertion_conflict");
      }
      if (prior && !aliased) aliased = prior;
    }
    if (aliased && aliased.id !== fact.id) {
      // Both records remain addressable for audit, but they share a semantic
      // alias and must not be injected twice.
      this._note(fact, "alias_points_to_existing_assertion", aliased);
    }

    const uid = uidKey(fact);
    for (const id of this._ids(this.byFactUid, uid)) {
      const prior = this.facts.get(id);
      if (prior && assertionKey(prior) && assertionKey(fact) && assertionKey(prior) === assertionKey(fact) && !sameAssertion(prior, fact)) {
        return this._conflict(fact, prior, "identity_conflict", "same_assertion_under_fact_uid");
      }
      if (prior && !sameAssertion(prior, fact)) {
        // Legitimate parent/child relationship. Record it for audit; do not
        // reject solely because a FactUid has several Assertions.
        this._note(fact, "fact_uid_has_multiple_assertions", prior);
      }
    }

    const native = fact.nativeId ? this.bySource.get(sourceKey(fact) + "#" + fact.nativeId) : null;
    if (native instanceof Set) {
      for (const id of native) {
        const prior = this.facts.get(id);
        if (!prior) continue;
        if (sameAssertion(prior, fact)) {
          return { ok: true, status: "duplicate_native_assertion", fact: prior };
        }
        const priorAssertion = assertionKey(prior);
        const factAssertion = assertionKey(fact);
        if (priorAssertion && factAssertion && priorAssertion !== factAssertion) {
          this._note(fact, "same_native_id_multiple_assertions", prior);
          continue;
        }
        // Without authoritative child ids, a native id reused for a different
        // statement is recorded rather than automatically rejected. A Topic
        // split can legally renumber local F ids; the alias map is the proof.
        this._note(fact, "same_native_id_different_assertion", prior);
      }
    }
    const stored = this._store(fact, null);
    return { ok: true, status: aliased ? "inserted_alias" : "inserted", fact: stored };
  }

  _store(fact, previous) {
    const stored = { ...fact };
    if (fact.identityAlias) {
      Object.defineProperty(stored, "identityAlias", { value: fact.identityAlias, enumerable: false, configurable: true, writable: true });
    }
    if (previous) {
      stored.lineage = [...new Set([...(previous.lineage ?? []), previous.revision].filter(Boolean))].slice(-8);
      stored.replaces = previous.revision ?? null;
      this._removeIndexes(previous);
      if (previous.sourceUri !== stored.sourceUri || previous.nativeId !== stored.nativeId) {
        const oldUri = sourceKey(previous);
        if (oldUri) {
          const oldSource = this.bySource.get(oldUri);
          if (oldSource) { oldSource.delete(stored.id); if (!oldSource.size) this.bySource.delete(oldUri); }
        }
        if (previous.nativeId) {
          const oldKey = oldUri + "#" + previous.nativeId;
          const oldNative = this.bySource.get(oldKey);
          if (oldNative) { oldNative.delete(stored.id); if (!oldNative.size) this.bySource.delete(oldKey); }
        }
      }
    }
    this.facts.set(stored.id, stored);
    this.indexSource(stored);
    return stored;
  }

  indexSource(fact) {
    const uri = sourceKey(fact);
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
    this._add(this.byFactUid, uidKey(fact), fact.id);
    this._add(this.byAssertion, assertionKey(fact), fact.id);
    this._add(this.byAlias, aliasKey(fact), fact.id);
  }

  get(id) { return this.facts.get(id) ?? null; }
  has(id) { return this.facts.has(id); }
  all() { return [...this.facts.values()]; }
  byUri(uri) {
    const ids = this.bySource.get(normalizeUri(uri)) ?? new Set();
    return [...ids].map((id) => this.facts.get(id)).filter(Boolean);
  }
  childrenOfFactUid(uid) {
    return [...this._ids(this.byFactUid, uid)].map((id) => this.facts.get(id)).filter(Boolean);
  }
  factsByAlias(alias) {
    return [...this._ids(this.byAlias, alias)].map((id) => this.facts.get(id)).filter(Boolean);
  }

  remove(id) {
    const fact = this.facts.get(id);
    if (!fact) return false;
    this.facts.delete(id);
    this._removeIndexes(fact);
    const uri = sourceKey(fact);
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
    return true;
  }

  removeByUri(uri) {
    const ids = [...(this.bySource.get(normalizeUri(uri)) ?? new Set())];
    for (const id of ids) this.remove(id);
    return ids;
  }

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
      factUidGroups: this.byFactUid.size,
      assertionIds: this.byAssertion.size,
      aliases: this.byAlias.size,
      identityNotes: this.identityNotes.length,
      rejected: this.rejected.length,
      conflicts: this.conflicts.length
    };
  }
}
