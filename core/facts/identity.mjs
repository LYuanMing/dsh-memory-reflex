import { shortHash, sha1, normalizeStatement } from "../util/hash.mjs";

export function factIdentity({ nativeId, scopeUri, uri, docRevision, spanStart = 0, spanEnd = 0, statement, extractionVersion = "extract-v1" }) {
  if (nativeId) {
    // F numbers restart per document: identity must include the topic URI,
    // otherwise F001 from two files silently collapses into one fact.
    return {
      id: "F" + shortHash([scopeUri, uri ?? "", nativeId].join("|"), 10),
      nativeId,
      revision: sha1([docRevision, nativeId, normalizeStatement(statement)].join("|")),
      native: true
    };
  }
  const base = [scopeUri, docRevision, spanStart, spanEnd, normalizeStatement(statement)].join("|");
  return {
    id: "X" + shortHash(base, 12),
    revision: sha1([docRevision, extractionVersion, normalizeStatement(statement)].join("|")),
    native: false
  };
}

/**
 * P0: canonical assertion identity for session-level deduplication.
 *
 * A nativeId (F001) is local to a source document, and a factUid can cover
 * several assertions. The key therefore includes the complete canonical
 * source URI, the assertion/native identity, and the normalized statement.
 * Revision is deliberately not part of the coverage key: a registry or
 * document revision that does not change the statement must not force a
 * duplicate injection. The revision remains available separately as version
 * evidence.
 */
export function canonicalSourceUri(fact) {
  return String(fact?.sourceUri ?? fact?.scopeUri ?? "").trim();
}

export function statementHash(statement) {
  return sha1(normalizeStatement(statement)).slice(0, 20);
}

export function canonicalAssertionKey(fact) {
  if (!fact) return null;
  const source = canonicalSourceUri(fact);
  // Without a canonical source URI, F001 from two documents cannot be
  // distinguished. Return null instead of merging unbound knowledge.
  if (!source) return null;
  const statement = statementHash(fact?.statement);
  const assertion = fact.assertionId ?? fact.ksc?.assertionId ?? null;
  if (assertion) return "asrt:" + [source, assertion, statement].join("|");
  if (fact.factUid) return "uid:" + [source, fact.factUid, statement].join("|");
  if (fact.nativeId) return "native:" + [source, fact.nativeId, statement].join("|");
  if (fact.id) return "fact:" + [source, fact.id, statement].join("|");
  return null;
}

export function canonicalFactRecord(fact) {
  return {
    key: canonicalAssertionKey(fact),
    statementHash: statementHash(fact?.statement),
    sourceUri: canonicalSourceUri(fact),
    scopeUri: fact?.scopeUri ?? null,
    nativeId: fact?.nativeId ?? null,
    factUid: fact?.factUid ?? null,
    assertionId: fact?.assertionId ?? fact?.ksc?.assertionId ?? null,
    revision: fact?.revision ?? fact?.ksc?.assertionRevision ?? null
  };
}

/** Candidate-level identity: prefer the canonical assertion key. An unbound
 * fact gets a per-object key so it can never silently merge with another
 * document that reuses the same local id. */
const unboundKeys = new WeakMap();
let unboundSeq = 0;

export function candidateFactKey(fact) {
  const canonical = canonicalAssertionKey(fact);
  if (canonical) return canonical;
  if (fact && typeof fact === "object") {
    let key = unboundKeys.get(fact);
    if (!key) {
      key = "unbound:" + (++unboundSeq);
      unboundKeys.set(fact, key);
    }
    return key;
  }
  return "unbound:" + String(fact?.id ?? "");
}
