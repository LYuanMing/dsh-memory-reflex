import { normalizeStatement, sha1 } from "../util/hash.mjs";

/**
 * Reviewed Topic-migration aliases.
 *
 * A Topic split may legally renumber local F ids and move facts to a new URI.
 * Semantic content is unchanged, but canonical identity (scope + URI + native
 * id) would look new. This module applies an *explicit, reviewed* mapping to
 * both sides; it never infers continuity from a matching local id or from text
 * similarity alone. The alias is used by canonicalAssertionKey, so session
 * dedup treats the old and new records as the same knowledge while keeping both
 * provenance records available for audit.
 */
export function migrationAlias({ scopeUri, oldTopicUri, oldNativeId, newTopicUri, newNativeId, statement }) {
  const hash = sha1(normalizeStatement(statement)).slice(0, 16);
  return ["migration", scopeUri, oldTopicUri, oldNativeId, newTopicUri, newNativeId, hash].join("|");
}

export function applyTopicMigrationAliases({
  oldFacts = [], newFacts = [], oldTopicUri, newTopicUri, scopeUri, mapping = [], requireExact = true
} = {}) {
  if (!oldTopicUri || !newTopicUri || !scopeUri) throw new Error("topic migration requires oldTopicUri, newTopicUri and scopeUri");
  const oldById = new Map(oldFacts.filter((f) => f?.nativeId).map((f) => [String(f.nativeId), f]));
  const newById = new Map(newFacts.filter((f) => f?.nativeId).map((f) => [String(f.nativeId), f]));
  const aliases = [];
  const unresolved = [];
  for (const row of mapping) {
    const oldId = String(row.old_id ?? row.oldId ?? "");
    const newId = String(row.new_topic_id ?? row.newId ?? "");
    const oldFact = oldById.get(oldId);
    const newFact = newById.get(newId);
    if (!oldFact || !newFact) {
      unresolved.push({ oldId, newId, reason: !oldFact ? "old_fact_missing" : "new_fact_missing" });
      continue;
    }
    if (requireExact && normalizeStatement(oldFact.statement) !== normalizeStatement(newFact.statement)) {
      unresolved.push({ oldId, newId, reason: "statement_not_exact" });
      continue;
    }
    const alias = migrationAlias({
      scopeUri, oldTopicUri, oldNativeId: oldId,
      newTopicUri, newNativeId: newId, statement: oldFact.statement
    });
    for (const fact of [oldFact, newFact]) {
      Object.defineProperty(fact, "identityAlias", { value: alias, enumerable: false, configurable: true, writable: true });
    }
    aliases.push({ oldId, newId, alias, statementHash: sha1(normalizeStatement(oldFact.statement)).slice(0, 16) });
  }
  return { ok: unresolved.length === 0, aliases, unresolved, mappingCount: mapping.length };
}

export function sameMigratedKnowledge(left, right) {
  if (!left?.identityAlias || !right?.identityAlias) return false;
  return left.identityAlias === right.identityAlias
    && normalizeStatement(left.statement) === normalizeStatement(right.statement);
}
