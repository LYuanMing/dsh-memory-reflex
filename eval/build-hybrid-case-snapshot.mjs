import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { OpenVikingClient } from "../core/retrieval/client.mjs";
import { FactIndex } from "../core/retrieval/fact-index.mjs";
import { BgeEmbeddingClient } from "../core/retrieval/embedding.mjs";
import { parseTopicsDocument, extractEntities } from "../core/facts/parser.mjs";
import { isWithinScope } from "../core/security/scope.mjs";
import { sha1, sha256 } from "../core/util/hash.mjs";
import { filterEvalTopics } from "./lib/corpus-filter.mjs";

const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, process.env.EVAL_DATASET_DIR ?? join("eval", "snapshot-v2"));
const outName = process.env.EVAL_RESULT_NAME ?? "hybrid-cases-20261130";
const caseIds = (process.env.EVAL_CASE_IDS ?? "V2-P022,V2-P025,V2-P029,V2-P037,V2-P040,V2-P042,V2-P045,V2-P052,V2-P055,V2-P057").split(",").map((s) => s.trim()).filter(Boolean);
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const allTasks = lines(join(dataset, "tasks.jsonl"));
const tasks = caseIds.includes("all") ? allTasks : allTasks.filter((t) => caseIds.includes(t.id));
const manifest = JSON.parse(readFileSync(join(dataset, "manifest.json"), "utf8"));
const scope = manifest.scopeUri;
function credential() {
  if (process.env.OPENVIKING_API_KEY) return process.env.OPENVIKING_API_KEY;
  try { return JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8")).api_key || ""; } catch { return ""; }
}
const config = normalizeConfig({ mode: "active", scope: { project: "eval" }, retrieval: { route: "find", maxTopics: 5 }, select: { coverageMode: "inferred" }, openviking: { apiKey: credential(), timeoutMs: 15000 }, audit: { dir: "state/eval-cases" } });
config.scope.scopeUri = scope;
const client = new OpenVikingClient(config, { redactor: null });
const embedder = new BgeEmbeddingClient({ provider: "ollama", baseUrl: process.env.OLLAMA_BASE_URL ?? "http://127.0.0.1:11434", model: process.env.EVAL_EMBED_MODEL ?? "bge-m3:latest", dimension: 1024, timeoutMs: 30000, batchSize: 16 });
const idx = new FactIndex({ scopeUri: scope, embedder });
idx.load(resolve(root, process.env.EVAL_INDEX_PATH ?? join("eval", "index", "fact-index.json")));
const listItems = (payload) => { const raw = payload?.result?.memories ?? payload?.result?.items ?? payload?.data?.item ?? payload?.items ?? []; return Array.isArray(raw) ? raw : []; };
const factView = (f) => ({ id: f.id, nativeId: f.nativeId ?? null, statement: f.statement, sourceUri: f.sourceUri ?? f.uri ?? null, docRevision: f.docRevision ?? null, revision: f.revision ?? null, evidenceLevel: f.evidenceLevel ?? null, conditions: f.conditions ?? [], tags: f.tags ?? [] });
const rows = [];
for (const [i, task] of tasks.entries()) {
  const entities = Array.isArray(task.entities) && task.entities.length ? task.entities : extractEntities(task.question).slice(0, 8);
  const need = createNeed({ id: "n-" + task.id, kind: task.needKind, question: task.question, entities, gap: { type: task.gapType, description: task.gapType }, blocking: true, step: 1, scopeUri: scope });
  const query = buildQuery(need);
  const started = Date.now();
  let topicError = null; let topicItems = []; let topicFacts = []; let excluded = []; let fetchedTopicCount = 0;
  try {
    const payload = await client.find(query, { targetUri: scope, limit: 13, readContent: true, timeoutMs: 15000 });
    const inScope = listItems(payload).filter((it) => isWithinScope(String(it?.uri ?? ""), scope));
    fetchedTopicCount = inScope.length;
    const filtered = filterEvalTopics(inScope);
    excluded = filtered.excluded;
    topicItems = filtered.items.slice(0, 5).map((it) => ({ uri: String(it.uri), score: it.score ?? null, abstractChars: String(it.abstract ?? "").length, contentChars: String(it.content ?? "").length }));
    const seen = new Set();
    for (const item of filtered.items.slice(0, 5)) {
      const text = String(item?.content ?? item?.abstract ?? "");
      const doc = parseTopicsDocument(text, { uri: String(item.uri), docRevision: sha1(text), scopeUri: scope });
      for (const f of doc.facts ?? []) if (!seen.has(f.id)) { seen.add(f.id); topicFacts.push(f); }
    }
  } catch (error) { topicError = String(error?.message ?? error); }
  const topicMs = Date.now() - started;
  const factStarted = Date.now();
  let factError = null; let factRows = []; let factFacts = [];
  try {
    const hit = await idx.search({ query, mode: "hybrid", limit: 64 });
    factRows = hit.rows.map((r) => ({ id: r.id, score: r.score, rank: r.rank, branch: r.branch ?? null }));
    factFacts = hit.facts;
  } catch (error) { factError = String(error?.message ?? error); }
  const factMs = Date.now() - factStarted;
  rows.push({
    id: task.id, question: task.question, needKind: task.needKind, gapType: task.gapType, entities,
    expectedDecision: task.expectedDecision, expectedFacts: task.expectedFacts, acceptableFactIds: task.acceptableFactIds ?? [],
    answer: task.answer, labelSource: task.labelSource, taskContext: task.context ?? null,
    query, topic: { topics: topicItems, fetchedTopicCount, excludedTopicUris: excluded, facts: topicFacts.map(factView), error: topicError, ms: topicMs },
    fact: { rows: factRows.slice(0, 64), facts: factFacts.map(factView), error: factError, ms: factMs, indexFacts: idx.size }
  });
  console.error("progress", i + 1, "/", tasks.length, task.id);
}
const outDir = resolve(root, "eval", "frozen"); mkdirSync(outDir, { recursive: true });
const payload = {
  schemaVersion: 1, kind: "hybrid-case-snapshot-v1", generatedAt: new Date().toISOString(),
  dataset: join(dataset, "tasks.jsonl").replaceAll("\\", "/").split("/eval/").pop(),
  // tasksSha256 in this frozen-case format has always been the exact file
  // hash.  Keep it for old readers and expose both identities explicitly.
  tasksSha256: sha256(readFileSync(join(dataset, "tasks.jsonl"), "utf8")),
  tasksFileSha256: sha256(readFileSync(join(dataset, "tasks.jsonl"), "utf8")),
  factsSha256: manifest.factsSha256,
  factsFileSha256: manifest.factsFileSha256 ?? null, scopeUri: scope,
  factIndex: { path: "eval/index/fact-index.json", facts: idx.size, mode: "hybrid", limit: 64 },
  topic: { route: "find", maxTopics: 5, fetchLimit: 13, excludeEvalTopics: true },
  rows
};
writeFileSync(join(outDir, outName + ".json"), JSON.stringify(payload, null, 2) + "\n");
const digest = sha256(readFileSync(join(outDir, outName + ".json")));
console.log(JSON.stringify({ out: join(outDir, outName + ".json"), tasks: rows.length, digest, topicFacts: rows.map((r) => r.topic.facts.length), factFacts: rows.map((r) => r.fact.facts.length) }));
