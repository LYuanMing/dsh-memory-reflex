import { sha1, normalizeStatement } from "../util/hash.mjs";
import { normalizeSpace } from "../util/text.mjs";
import { classifyAssertion } from "./assertion.mjs";
import { factSemantics } from "./semantics.mjs";

/**
 * P0 semantic coverage projection.
 *
 * The canonical assertion key deliberately excludes revision so that a format
 * only edit does not force a duplicate injection. That key is not enough by
 * itself: the same statement can carry different conditions, exceptions,
 * evidence strength or lifecycle status. This module turns the non-statement
 * fields into a stable signature. It never becomes an authority field on the
 * Fact schema; it is derived at selection time.
 */

function listOf(value) {
  if (value == null) return [];
  if (Array.isArray(value)) return value.map((v) => normalizeSpace(String(v ?? ""))).filter(Boolean);
  const text = normalizeSpace(String(value));
  return text ? [text] : [];
}

function uniqueSorted(values) {
  return [...new Set(values.map((v) => normalizeSpace(String(v ?? ""))).filter(Boolean))].sort();
}

/**
 * Derive the observable semantic fields that a duplicate suppression must
 * cover. Unknown/absent fields stay empty; this function never guesses a
 * condition or an evidence level that the fact does not state.
 */
export function coverageSignature(fact) {
  const statement = normalizeStatement(fact?.statement);
  const semantics = factSemantics(fact ?? {});
  const assertionType = fact?.assertionType ?? classifyAssertion(fact?.statement ?? "", { tags: fact?.tags ?? [] });
  return {
    statement,
    assertionType,
    conditions: uniqueSorted(listOf(fact?.conditions)),
    exceptions: uniqueSorted(listOf(fact?.exceptions)),
    evidenceLevel: normalizeSpace(String(fact?.evidenceLevel ?? fact?.evidence_level ?? "")),
    evidenceStatus: normalizeSpace(String(fact?.evidenceStatus ?? "")),
    lifecycleStatus: normalizeSpace(String(fact?.lifecycleStatus ?? fact?.lifecycle_status ?? "")),
    modality: semantics.modality ?? "unknown",
    owner: semantics.owner ?? null,
    attribute: semantics.attribute ?? null,
    entities: uniqueSorted(listOf(fact?.entities)),
    validFrom: Number.isFinite(fact?.validFrom) ? fact.validFrom : null,
    validTo: Number.isFinite(fact?.validTo) ? fact.validTo : null
  };
}

export function coverageHash(signature) {
  return sha1(JSON.stringify(signature ?? {})).slice(0, 20);
}

function diffList(previous, next, name) {
  const before = new Set(previous ?? []);
  const after = new Set(next ?? []);
  const added = [...after].filter((v) => !before.has(v));
  const removed = [...before].filter((v) => !after.has(v));
  return added.length || removed.length ? [{ field: name, added, removed }] : [];
}

/**
 * Compare the coverage the session has already injected with the candidate
 * now being considered. Only equal signatures may suppress the candidate.
 */
export function compareCoverage(previous, next) {
  if (!previous || !next) return { changed: true, changes: [{ field: "signature", added: [], removed: [] }], substantive: true };
  const changes = [];
  if (previous.statement !== next.statement) changes.push({ field: "statement", added: [next.statement], removed: [previous.statement] });
  if (previous.assertionType !== next.assertionType) changes.push({ field: "assertionType", added: [next.assertionType], removed: [previous.assertionType] });
  changes.push(...diffList(previous.conditions, next.conditions, "conditions"));
  changes.push(...diffList(previous.exceptions, next.exceptions, "exceptions"));
  changes.push(...diffList(previous.entities, next.entities, "entities"));
  for (const field of ["evidenceLevel", "evidenceStatus", "lifecycleStatus", "modality", "owner", "attribute"]) {
    if (previous[field] !== next[field]) changes.push({ field, added: [next[field]], removed: [previous[field]] });
  }
  if (previous.validFrom !== next.validFrom) changes.push({ field: "validFrom", added: [next.validFrom], removed: [previous.validFrom] });
  if (previous.validTo !== next.validTo) changes.push({ field: "validTo", added: [next.validTo], removed: [previous.validTo] });
  const substantive = changes.some((c) => c.field !== "statement");
  return { changed: changes.length > 0, substantive, changes };
}

/**
 * Map a substantive semantic delta to a non-fully-known coverage state.
 * The order is deliberate: lifecycle supersession outranks a condition delta,
 * and a conflicting assertion type outranks a mere evidence upgrade.
 */
export function coverageStateFor(changes = []) {
  const fields = new Set(changes.map((c) => c.field));
  if (fields.has("lifecycleStatus")) {
    const change = changes.find((c) => c.field === "lifecycleStatus");
    const next = String(change?.added?.[0] ?? "").toLowerCase();
    if (/(supersed|invalid|retract|deprecated|obsolete|outdated)/.test(next)) {
      return { coverage: "outdated", reason: "lifecycle_superseded" };
    }
    return { coverage: "partially_known", reason: "lifecycle_changed" };
  }
  if (fields.has("conditions")) return { coverage: "condition_missing", reason: "conditions_changed" };
  if (fields.has("exceptions")) return { coverage: "partially_known", reason: "exceptions_changed" };
  if (fields.has("assertionType")) return { coverage: "partially_known", reason: "assertion_type_changed" };
  if (fields.has("evidenceLevel") || fields.has("evidenceStatus")) {
    return { coverage: "evidence_insufficient", reason: "evidence_changed" };
  }
  if (fields.has("modality") || fields.has("owner") || fields.has("attribute") || fields.has("entities")) {
    return { coverage: "partially_known", reason: "applicability_changed" };
  }
  if (fields.has("validFrom") || fields.has("validTo")) return { coverage: "outdated", reason: "validity_window_changed" };
  return { coverage: "partially_known", reason: "semantic_coverage_changed" };
}
