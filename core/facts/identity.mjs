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
