import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { parseTopicsDocument } from "../core/facts/parser.mjs";

const ROOT = "D:/OpenVikingData/dsh-memory-reflex";
const STAGE = "D:/OpenVikingData/_work/reflex2-real-task/staged";
const OUT = "D:/OpenVikingData/_work/reflex2-real-task/reflex2-real-fact-index.json";
const SCOPE = "viking://user/admin/memories/topics/sparklink-eval/";
const FILES = [
  "hi2821-rf-engine.md",
  "hi2821-experiment-evidence.md",
  "eeq-programming-and-scheduler-rebuild.md",
  "tx-execution-timing-and-eeq.md",
  "r4037a-rf-engine-evidence-ledger.md"
];
const sha = (value) => crypto.createHash("sha256").update(value).digest("hex");
const facts = [];
const docs = [];
for (const name of FILES) {
  const bytes = fs.readFileSync(path.join(STAGE, name));
  const uri = SCOPE + name;
  const parsed = parseTopicsDocument(bytes.toString("utf8"), {
    uri, docRevision: sha(bytes), scopeUri: SCOPE, extractionVersion: "extract-v1"
  });
  const withMeta = parsed.facts.map((fact) => ({
    ...fact,
    sourceKind: "frozen_history",
    evidenceStatus: fact.evidenceStatus ?? fact.evidenceLevel,
    scopeUri: SCOPE,
    sourceUri: uri,
    docRevision: sha(bytes)
  }));
  facts.push(...withMeta);
  docs.push({ name, uri, bytes: bytes.length, sha256: sha(bytes), title: parsed.title, facts: withMeta.length, degraded: parsed.degraded });
}
const ids = new Set(facts.map((fact) => fact.id));
const nativeIds = new Set(facts.map((fact) => fact.nativeId));
const payload = {
  version: 1,
  scopeUri: SCOPE,
  updatedAt: Date.now(),
  facts,
  vectors: []
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(payload) + "\n");
const manifest = {
  schema: "reflex2.real-fact-index.v1",
  generatedAt: new Date().toISOString(),
  scopeUri: SCOPE,
  path: OUT,
  sha256: sha(fs.readFileSync(OUT)),
  facts: facts.length,
  uniqueIds: ids.size,
  uniqueNativeIds: nativeIds.size,
  duplicates: facts.length - ids.size,
  docs,
  generator: "eval/reflex2-real-fact-index.mjs",
  limitations: [
    "facts are parsed from frozen historical notes, not verified live OpenViking content",
    "bm25 only; no dense vectors and no embedding calls",
    "nativeId collisions across documents remain distinct fact identities by source URI and statement hash"
  ]
};
fs.writeFileSync("D:/OpenVikingData/_work/reflex2-real-task/REFLEX2_REAL_FACT_INDEX_MANIFEST.json", JSON.stringify(manifest, null, 2) + "\n");
console.log(JSON.stringify(manifest, null, 2));
