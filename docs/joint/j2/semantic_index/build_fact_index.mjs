import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { FactIndex } from "file:///D:/OpenVikingData/dsh-memory-reflex/core/retrieval/fact-index.mjs";
import { inferGapKinds, extractEntities } from "file:///D:/OpenVikingData/dsh-memory-reflex/core/facts/parser.mjs";
import { classifyAssertion } from "file:///D:/OpenVikingData/dsh-memory-reflex/core/facts/assertion.mjs";
const root = "D:/OpenVikingData/dsh-memory-reflex/docs/joint/j2";
const si = root + "/semantic_index";
const corpus = JSON.parse(readFileSync(root + "/frozen_corpus/corpus.json", "utf8"));
const vectors = JSON.parse(readFileSync(si + "/vectors.json", "utf8"));
const byId = new Map(vectors.vectors.map((v) => [v.id, v.vector]));
const scopeUri = "viking://user/joint/memories/topics/j2/";
const sourceUri = "viking://user/joint/memories/topics/j2/rfc6550-dao.md";
const facts = corpus.facts.map((f, i) => {
  const tags = ["rfc6550", "dao", "dao-ack", "j2"];
  return {
    id: f.id,
    statement: f.statement,
    scopeUri,
    sourceUri,
    sourceKind: "rfc",
    nativeId: f.id,
    revision: 1,
    sourceOrder: i + 1,
    tags,
    lifecycleStatus: f.lifecycleStatus,
    conditions: f.conditions,
    exceptions: f.exceptions,
    evidenceLevel: f.epistemicStatus,
    assertionType: classifyAssertion(f.statement, { sourceKind: "rfc", tags }),
    entities: extractEntities(f.statement),
    answersGap: inferGapKinds(f.statement, tags),
    answersGapSource: "inferred",
    fetchedAt: Date.parse(corpus.frozenAt)
  };
});
const idx = new FactIndex({ scopeUri, now: () => Date.parse("2026-12-07T14:00:00Z") });
const r = idx.upsert(facts);
if (r.rejected) throw new Error("rejected " + r.rejected);
for (const f of facts) {
  const v = byId.get(f.id);
  if (!v) throw new Error("missing vector " + f.id);
  idx.vectors.set(f.id, { revision: f.revision, vector: v });
}
const saved = idx.save(si + "/fact-index.json");
const payload = JSON.parse(readFileSync(si + "/fact-index.json", "utf8"));
const manifest = {
  schema: "j2-semantic-index-manifest-v1",
  corpusId: corpus.corpusId,
  knowledgeCutoff: corpus.knowledgeCutoff,
  scopeUri,
  embeddingModel: vectors.model,
  dimension: vectors.dimension,
  indexMode: "hybrid",
  facts: facts.length,
  vectors: payload.vectors.length,
  factIndexSha256: createHash("sha256").update(readFileSync(si + "/fact-index.json")).digest("hex"),
  vectorsSha256: createHash("sha256").update(readFileSync(si + "/vectors.json")).digest("hex"),
  ledgerSha256: createHash("sha256").update(readFileSync(si + "/embedding_ledger.json")).digest("hex"),
  createdAt: new Date().toISOString()
};
writeFileSync(si + "/manifest.json", JSON.stringify(manifest, null, 2) + "\n");
console.log(JSON.stringify({ saved, manifest }, null, 2));