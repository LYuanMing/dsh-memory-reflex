import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { select } from "../core/select/pipeline.mjs";
import { FactIndex } from "../core/retrieval/fact-index.mjs";
import { BgeEmbeddingClient } from "../core/retrieval/embedding.mjs";
import { OpenVikingClient } from "../core/retrieval/client.mjs";
import { parseTopicsDocument, extractEntities } from "../core/facts/parser.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { isWithinScope } from "../core/security/scope.mjs";
import { sha1, sha256 } from "../core/util/hash.mjs";
import { evidenceScore } from "../core/select/conflict.mjs";

const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, process.env.EVAL_DATASET_DIR ?? join("eval", "snapshot-v2"));
const indexPath = resolve(root, process.env.EVAL_INDEX_PATH ?? join("eval", "index", "fact-index.json"));
const resultName = process.env.EVAL_RESULT_NAME ?? "fact-retrieval-v1";
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const facts = lines(join(dataset, "facts.jsonl"));
const tasks = lines(join(dataset, "tasks.jsonl"));
const manifest = JSON.parse(readFileSync(join(dataset, "manifest.json"), "utf8"));
const scope = manifest.scopeUri;
const byId = new Map(facts.map((f) => [f.id, f]));
const indexManifest = JSON.parse(readFileSync(join(root, "eval", "index", "manifest.json"), "utf8"));

function credential() {
  if (process.env.OPENVIKING_API_KEY) return process.env.OPENVIKING_API_KEY;
  try { return JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8")).api_key || ""; } catch { return ""; }
}

const config = normalizeConfig({
  mode: "active",
  scope: { project: "eval" },
  retrieval: { route: "find", maxTopics: 5 },
  select: { coverageMode: process.env.EVAL_COVERAGE_MODE ?? "inferred" },
  openviking: { apiKey: credential(), timeoutMs: 15000 },
  audit: { dir: "state/eval-audit" }
});
config.scope.scopeUri = scope;
const embedder = new BgeEmbeddingClient({ provider: "ollama", baseUrl: process.env.OLLAMA_BASE_URL ?? "http://127.0.0.1:11434", model: process.env.EVAL_EMBED_MODEL ?? "bge-m3:latest", dimension: 1024, timeoutMs: 30000, batchSize: 16 });
const idx = new FactIndex({ scopeUri: scope, embedder });
idx.load(indexPath);
const client = new OpenVikingClient(config, { redactor: null });

function listItems(payload) {
  const raw = payload?.result?.memories ?? payload?.result?.items ?? payload?.data?.item ?? payload?.items ?? [];
  return Array.isArray(raw) ? raw : [];
}

async function topicCandidates(need, query) {
  const started = Date.now();
  try {
    const payload = await client.find(query, { targetUri: scope, limit: 5, readContent: true, timeoutMs: 15000 });
    const items = listItems(payload).filter((it) => isWithinScope(String(it?.uri ?? ""), scope));
    const out = [];
    const seen = new Set();
    for (const item of items) {
      const text = String(item?.content ?? item?.abstract ?? "");
      const doc = parseTopicsDocument(text, { uri: String(item.uri), docRevision: sha1(text), scopeUri: scope });
      for (const fact of doc.facts ?? []) { if (!seen.has(fact.id)) { seen.add(fact.id); out.push(fact); } }
    }
    return { facts: out, topics: items.length, error: null, ms: Date.now() - started };
  } catch (error) {
    return { facts: [], topics: 0, error: String(error?.message ?? error), ms: Date.now() - started };
  }
}

function normalizeAnswer(value) {
  return String(value ?? "").toLowerCase().replace(/[\s，,。；;：:（）()]/g, "");
}

function summarize(mode, rows) {
  const positives = rows.filter((r) => r.expectedDecision === "inject");
  const negatives = rows.filter((r) => r.expectedDecision === "abstain");
  const injected = rows.filter((r) => r.decided === "inject");
  const hit = (r, k) => r.expectedFacts.length > 0 && r.expectedFacts.every((id) => (r.retrieved[k] ?? []).includes(id));
  const mrr = (r) => {
    const positions = r.expectedFacts.map((id) => (r.ranked ?? []).indexOf(id) + 1).filter((n) => n > 0);
    return positions.length ? 1 / Math.min(...positions) : 0;
  };
  const percentile = (values, p) => {
    if (!values.length) return null;
    const s = [...values].sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];
  };
  return {
    mode, tasks: rows.length, positives: positives.length, negatives: negatives.length,
    retrievalRecallAt5: mode === "topic5" ? null : (positives.length ? +(positives.filter((r) => hit(r, 5)).length / positives.length).toFixed(4) : null),
    retrievalRecallAt64: mode === "topic5" ? null : (positives.length ? +(positives.filter((r) => hit(r, 64)).length / positives.length).toFixed(4) : null),
    topicRecallAt5: mode === "topic5" ? (positives.length ? +(positives.filter((r) => r.expectedInCandidates).length / positives.length).toFixed(4) : null) : null,
    mrr: positives.length ? +(positives.reduce((n, r) => n + mrr(r), 0) / positives.length).toFixed(4) : null,
    decisionAccuracy: +(rows.filter((r) => r.decided === r.expectedDecision).length / rows.length).toFixed(4),
    expectedFactAccuracy: +(rows.filter((r) => r.factOk).length / rows.length).toFixed(4),
    injectionPrecision: injected.length ? +(injected.filter((r) => r.expectedDecision === "inject").length / injected.length).toFixed(4) : null,
    abstainAccuracy: negatives.length ? +(negatives.filter((r) => r.decided === "abstain").length / negatives.length).toFixed(4) : null,
    injectedTasks: injected.length, injectedTokens: rows.reduce((n, r) => n + (r.tokens ?? 0), 0),
    avgCandidates: +(rows.reduce((n, r) => n + r.candidates, 0) / rows.length).toFixed(2),
    p50SearchMs: percentile(rows.map((r) => r.searchMs), 50),
    p95SearchMs: percentile(rows.map((r) => r.searchMs), 95),
    answerCorrectRate: (() => {
      const answerable = rows.filter((r) => r.expectedDecision === "inject" && r.answer != null);
      return answerable.length ? +(answerable.filter((r) => r.answerPresent).length / answerable.length).toFixed(4) : null;
    })(),
    answerableTasks: rows.filter((r) => r.expectedDecision === "inject" && r.answer != null).length,
    acceptableSelectionRate: (() => {
      const injected = rows.filter((r) => r.decided === "inject" && r.selected.length);
      if (!injected.length) return null;
      return +(injected.filter((r) => r.acceptableSelected).length / injected.length).toFixed(4);
    })(),
    evidenceQualitySelected: (() => {
      const values = rows.flatMap((r) => r.selectedEvidence ?? []);
      return values.length ? +(values.reduce((a, b) => a + b, 0) / values.length).toFixed(4) : null;
    })(),
    p50SelectMs: percentile(rows.map((r) => r.selectMs), 50),
    p95SelectMs: percentile(rows.map((r) => r.selectMs), 95),
    errors: rows.filter((r) => r.error).length
  };
}

const modes = ["topic5", "dense5", "dense64", "bm25_5", "bm25_64", "hybrid5", "hybrid64", "topic5+hybrid64"];
const resultRows = Object.fromEntries(modes.map((m) => [m, []]));
for (const [i, task] of tasks.entries()) {
  const entities = Array.isArray(task.entities) && task.entities.length ? task.entities : extractEntities(task.question).slice(0, 8);
  const need = createNeed({ id: "n-" + task.id, kind: task.needKind, question: task.question, entities, gap: { type: task.gapType, description: task.gapType }, blocking: true, step: 1, scopeUri: scope });
  const query = buildQuery(need);
  const qv = await embedder.embedOne(query).catch(() => null);
  const topic = await topicCandidates(need, query);
  for (const mode of modes) {
    let candidates = [];
    let searchMs = 0;
    let error = null;
    let ranked = [];
    let retrieved5 = [];
    let retrieved64 = [];
    let expectedInCandidates = false;
    if (mode === "topic5") { candidates = topic.facts; searchMs = topic.ms; error = topic.error; ranked = candidates.map((f) => f.id); expectedInCandidates = task.expectedFacts.every((id) => candidates.some((f) => f.id === id)); }
    else if (mode.startsWith("dense") || mode.startsWith("bm25") || mode.startsWith("hybrid")) {
      const base = mode.startsWith("dense") ? "dense" : mode.startsWith("bm25") ? "bm25" : "hybrid";
      const limit = mode.endsWith("5") ? 5 : 64;
      const started = Date.now();
      const hit = await idx.search({ query, mode: base, limit, queryVector: qv });
      searchMs = Date.now() - started;
      candidates = hit.facts;
      ranked = hit.rows.map((r) => r.id);
      retrieved5 = hit.facts.slice(0, 5).map((f) => f.id);
      retrieved64 = hit.facts.slice(0, 64).map((f) => f.id);
      expectedInCandidates = task.expectedFacts.every((id) => candidates.some((f) => f.id === id));
      error = hit.denseUnavailable && base === "dense" ? hit.denseUnavailable : null;
    } else {
      const started = Date.now();
      const hit = await idx.search({ query, mode: "hybrid", limit: 64, queryVector: qv });
      const seen = new Set(topic.facts.map((f) => f.id));
      candidates = [...topic.facts, ...hit.facts.filter((f) => !seen.has(f.id))];
      ranked = hit.rows.map((r) => r.id);
      retrieved5 = hit.facts.slice(0, 5).map((f) => f.id);
      retrieved64 = hit.facts.slice(0, 64).map((f) => f.id);
      expectedInCandidates = task.expectedFacts.every((id) => candidates.some((f) => f.id === id));
      searchMs = Date.now() - started + topic.ms;
      error = topic.error;
    }
    const graph = new FactGraph();
    for (const f of candidates) graph.addFact(f);
    const selectStarted = Date.now();
    const selection = select({ needs: [need], candidatesFor: () => candidates, graph, runtimeFacts: { platform: process.platform, scopeUri: scope, knownFactIds: new Set() }, config });
    const selectMs = Date.now() - selectStarted;
    const selected = [...new Set(selection.groups.flatMap((g) => g.facts.map((f) => f.id)))];
    const expected = Array.isArray(task.expectedFacts) ? task.expectedFacts : [];
    const decided = selection.decision === "inject" ? "inject" : "abstain";
    const factOk = task.expectedDecision === "abstain" ? selected.length === 0 : expected.every((id) => selected.includes(id));
    const answer = task.answer ?? null;
    const statements = selected.map((id) => byId.get(id)?.statement ?? "").filter(Boolean);
    const answerPresent = answer == null ? null : statements.some((text) => normalizeAnswer(text).includes(normalizeAnswer(answer)));
    const acceptable = Array.isArray(task.acceptableFactIds) && task.acceptableFactIds.length ? task.acceptableFactIds : expected;
    const acceptableSelected = selected.length > 0 && selected.every((id) => acceptable.includes(id));
    const selectedEvidence = selected.map((id) => evidenceScore(byId.get(id)?.evidenceLevel)).filter((n) => Number.isFinite(n));
    resultRows[mode].push({
      id: task.id, expectedDecision: task.expectedDecision, expectedFacts: expected,
      decided, selected, factOk, answer, answerPresent, acceptableSelected, selectedEvidence,
      expectedInCandidates, candidates: candidates.length, retrieved: { 5: retrieved5, 64: retrieved64 },
      ranked, tokens: selection.groups.reduce((n, g) => n + (g.score?.tokens ?? 0), 0),
      reason: selection.abstained?.[0]?.reason ?? selection.rejected?.[0]?.reason ?? null,
      searchMs, selectMs, error
    });
  }
  if ((i + 1) % 10 === 0) console.error("progress", i + 1, "/", tasks.length);
}

const summary = {
  schemaVersion: 1,
  kind: "fact-retrieval-comparison-v1",
  dataset: { tasks: "eval/snapshot-v2/tasks.jsonl", factsSha256: indexManifest.factsSha256, tasksSha256: sha256(readFileSync(join(dataset, "tasks.jsonl"), "utf8")) },
  scopeUri: scope,
  index: { path: "eval/index/fact-index.json", facts: indexManifest.index.facts, model: indexManifest.model, buildMs: indexManifest.buildMs, vectorBytes: indexManifest.index.vectorBytes, bytes: indexManifest.saved.bytes, sha256: indexManifest.saved.sha256 },
  modes: modes.map((m) => ({ ...summarize(m, resultRows[m]), samples: undefined })),
  rows: Object.fromEntries(modes.map((m) => [m, resultRows[m]])),
  generatedAt: new Date().toISOString()
};
mkdirSync(join(root, "eval", "results"), { recursive: true });
const out = join(root, "eval", "results", resultName + ".json");
writeFileSync(out, JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ ...summary, rows: undefined }, null, 2));
