import { isWithinScope, normalizeUri } from "../security/scope.mjs";
import { normalizeStatement } from "../util/hash.mjs";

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
    this.rejected = [];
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
      const samePosition = normalizeStatement(existing.statement) === normalizeStatement(fact.statement);
      if (existing.revision === fact.revision) {
        if (samePosition) return { ok: true, status: "unchanged", fact: existing };
        this.rejected.push({ id: fact.id, reason: "revision_mismatch" });
        return { ok: false, reason: "revision_mismatch", existing, fact };
      }
      if (samePosition && existing.sourceUri === fact.sourceUri) {
        // A doc revision changed but the assertion did not: keep the newer
        // revision so freshness checks update without rebuilding the index.
        existing.revision = fact.revision;
        existing.docRevision = fact.docRevision ?? existing.docRevision;
        existing.fetchedAt = fact.fetchedAt ?? this.now();
        return { ok: true, status: "revision_only", fact: existing };
      }
      const stored = { ...fact };
      this.facts.set(fact.id, stored);
      this.indexSource(stored);
      return { ok: true, status: "updated", previous: existing, fact: stored };
    }
    const stored = { ...fact };
    this.facts.set(fact.id, stored);
    this.indexSource(stored);
    this.trim();
    return { ok: true, status: "inserted", fact: stored };
  }

  indexSource(fact) {
    const uri = normalizeUri(fact.sourceUri ?? "");
    if (!uri) return;
    let set = this.bySource.get(uri);
    if (!set) { set = new Set(); this.bySource.set(uri, set); }
    set.add(fact.id);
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
      rejected: this.rejected.length
    };
  }
}
