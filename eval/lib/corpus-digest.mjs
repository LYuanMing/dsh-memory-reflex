import { sha1 } from "../../core/util/hash.mjs";

/**
 * Freeze the knowledge snapshot used by a review package. Only topic URI and
 * revision participate, so candidate order and timing cannot change the
 * digest. A missing source URI is not a topic and is ignored.
 */
export function corpusFingerprint(rows) {
  const map = new Map();
  for (const row of rows ?? []) {
    for (const fact of row?._pool ?? row?.review?.candidatePool ?? []) {
      if (!fact?.sourceUri) continue;
      map.set(fact.sourceUri, fact.revision ?? null);
    }
  }
  const entries = [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  return {
    topicCount: entries.length,
    digest: sha1(entries.map(([uri, revision]) => uri + "\0" + (revision ?? "")).join("\n")),
    topics: entries.map(([uri, revision]) => ({ uri, revision }))
  };
}
