import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { select } from "../core/select/pipeline.mjs";
import { OpenVikingClient } from "../core/retrieval/client.mjs";
import { parseTopicsDocument } from "../core/facts/parser.mjs";
import { extractEntities } from "../core/facts/parser.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { isWithinScope } from "../core/security/scope.mjs";
import { sha1 } from "../core/util/hash.mjs";

const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, process.env.EVAL_DATASET_DIR ?? join("eval", "snapshot-v2"));
const resultName = process.env.EVAL_RESULT_NAME ?? "selection-v2-retrieval";
const maxTopics = Number(process.env.EVAL_MAX_TOPICS ?? 5);
const queryMode = process.env.EVAL_QUERY_MODE === "raw" ? "raw" : "build";
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const facts = lines(join(dataset, "facts.jsonl"));
const tasks = lines(join(dataset, "tasks.jsonl"));
let manifest = null;
try { manifest = JSON.parse(readFileSync(join(dataset, "manifest.json"), "utf8")); } catch { /* optional */ }
const scope = manifest?.scopeUri ?? "viking://user/admin/memories/topics/openviking/";
const byId = new Map(facts.map((f) => [f.id, f]));

function credential() {
  if (process.env.OPENVIKING_API_KEY) return process.env.OPENVIKING_API_KEY;
  try {
    const conf = JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8"));
    return conf.api_key || "";
  } catch { return ""; }
}

const config = normalizeConfig({
  mode: "active",
  scope: { project: "eval" },
  retrieval: { route: "find", maxTopics },
  select: { coverageMode: process.env.EVAL_COVERAGE_MODE ?? "inferred" },
  openviking: { apiKey: credential(), timeoutMs: 15000 },
  audit: { dir: "state/eval-audit" }
});
config.scope.scopeUri = scope;
const client = new OpenVikingClient(config, { redactor: null });

function listItems(payload) {
  const raw = payload?.result?.memories ?? payload?.result?.items ?? payload?.data?.item ?? payload?.items ?? [];
  return Array.isArray(raw) ? raw : [];
}

const results = [];
for (const [index, task] of tasks.entries()) {
  const started = Date.now();
  const entities = Array.isArray(task.entities) && task.entities.length
    ? task.entities
    : extractEntities(task.question).slice(0, 8);
  const need = createNeed({
    id: "n-" + task.id, kind: task.needKind,
    question: task.question, entities,
    gap: { type: task.gapType, description: task.gapType },
    blocking: true, step: 1, scopeUri: scope
  });
  const query = queryMode === "raw" ? task.question : buildQuery(need);
  let payload = null;
  let error = null;
  try {
    payload = await client.find(query, {
      targetUri: scope,
      limit: maxTopics,
      readContent: true,
      timeoutMs: 15000
    });
  } catch (e) {
    error = String(e?.message ?? e);
  }
  const items = error ? [] : listItems(payload).filter((it) => isWithinScope(String(it?.uri ?? ""), scope));
  const candidates = [];
  const seen = new Set();
  const topics = [];
  for (const item of items) {
    const text = String(item?.content ?? item?.abstract ?? "");
    const doc = parseTopicsDocument(text, {
      uri: String(item.uri),
      docRevision: sha1(text),
      scopeUri: scope
    });
    topics.push({ uri: item.uri, score: Number(item.score) || 0, facts: doc.facts?.length ?? 0, degraded: Boolean(doc.degraded) });
    for (const fact of doc.facts ?? []) {
      if (seen.has(fact.id)) continue;
      seen.add(fact.id);
      candidates.push(fact);
    }
  }
  const graph = new FactGraph();
  for (const fact of candidates) graph.addFact(fact);
  const selection = select({
    needs: [need], candidatesFor: () => candidates, graph,
    runtimeFacts: { platform: process.platform, scopeUri: scope, knownFactIds: new Set() },
    config
  });
  const selected = [...new Set(selection.groups.flatMap((g) => g.facts.map((f) => f.id)))];
  const expected = Array.isArray(task.expectedFacts) ? task.expectedFacts : [];
  const expectedInCandidates = expected.every((id) => seen.has(id));
  const decided = selection.decision === "inject" ? "inject" : "abstain";
  const decisionOk = decided === task.expectedDecision;
  const factOk = task.expectedDecision === "abstain"
    ? selected.length === 0
    : expected.every((id) => selected.includes(id));
  let failureKind = null;
  let outcome = null;
  if (decisionOk && factOk) {
    outcome = decided === "inject" ? "correct_injection" : "correct_abstention";
  } else if (task.expectedDecision === "inject" && !expectedInCandidates) {
    failureKind = "retrieval_miss";
    outcome = "retrieval_miss";
  } else if (task.expectedDecision === "inject" && decided === "abstain") {
    failureKind = "selection_miss";
    outcome = "selection_miss";
  } else if (task.expectedDecision === "abstain") {
    failureKind = "false_injection";
    outcome = "false_injection";
  } else {
    failureKind = "partial_selection";
    outcome = "partial_selection";
  }
  results.push({
    id: task.id, labelSource: task.labelSource ?? "unknown",
    expectedDecision: task.expectedDecision, expectedFacts: expected,
    decided, selected, decisionOk, factOk, expectedInCandidates,
    failureKind, outcome,
    topics: topics.length,
    topicUris: topics.map((t) => t.uri),
    topicFacts: topics.reduce((n, t) => n + t.facts, 0),
    candidates: candidates.length,
    tokens: selection.groups.reduce((n, g) => n + (g.score?.tokens ?? 0), 0),
    reason: selection.abstained?.[0]?.reason ?? selection.rejected?.[0]?.reason ?? null,
    error,
    elapsedMs: Date.now() - started
  });
  if ((index + 1) % 10 === 0) console.error("progress", index + 1, "/", tasks.length);
}

const positives = results.filter((r) => r.expectedDecision === "inject");
const negatives = results.filter((r) => r.expectedDecision === "abstain");
const injected = results.filter((r) => r.decided === "inject");
const retrievalHits = positives.filter((r) => r.expectedInCandidates);
const summary = {
  schemaVersion: 1,
  kind: "real-retrieval-plus-selection-v1",
  dataset: relative(root, join(dataset, "tasks.jsonl")),
  retrieval: {
    route: "find",
    scope,
    maxTopics,
    readContent: true,
    queryMode,
    avgTopics: +(results.reduce((n, r) => n + r.topics, 0) / results.length).toFixed(2),
    avgCandidates: +(results.reduce((n, r) => n + r.candidates, 0) / results.length).toFixed(2),
    emptyRetrievals: results.filter((r) => r.topics === 0).length,
    errors: results.filter((r) => r.error).length
  },
  retrievalRecall: positives.length ? +(retrievalHits.length / positives.length).toFixed(4) : null,
  tasks: results.length,
  positives: positives.length,
  negatives: negatives.length,
  decisionAccuracy: +(results.filter((r) => r.decisionOk).length / results.length).toFixed(4),
  expectedFactAccuracy: +(results.filter((r) => r.factOk).length / results.length).toFixed(4),
  injectionPrecision: injected.length ? +(injected.filter((r) => r.expectedDecision === "inject").length / injected.length).toFixed(4) : null,
  abstainAccuracy: negatives.length ? +(negatives.filter((r) => r.decided === "abstain").length / negatives.length).toFixed(4) : null,
  injectedTokens: results.reduce((n, r) => n + r.tokens, 0),
  failureKinds: results.filter((r) => r.failureKind).reduce((acc, r) => { acc[r.failureKind] = (acc[r.failureKind] ?? 0) + 1; return acc; }, {}),
  outcomes: results.reduce((acc, r) => { acc[r.outcome] = (acc[r.outcome] ?? 0) + 1; return acc; }, {}),
  failures: results.filter((r) => !r.decisionOk || !r.factOk)
};
mkdirSync(join(root, "eval", "results"), { recursive: true });
writeFileSync(join(root, "eval", "results", resultName + ".json"), JSON.stringify({ summary, results }, null, 2) + "\n");
const md = [
  "# Real Retrieval + Selection Evaluation",
  "",
  "> Real OpenViking 0.5.3 read-only find with inline content; candidate pool is what retrieval returned, not expected facts. Labels come from the v2 dataset; not Task Success.",
  "",
  "| metric | value |",
  "|---|---|",
  "| tasks | " + summary.tasks + " (" + summary.positives + " positive / " + summary.negatives + " negative) |",
  "| retrieval recall (expected fact in returned topics) | " + summary.retrievalRecall + " |",
  "| decision accuracy | " + summary.decisionAccuracy + " |",
  "| expected-fact accuracy | " + summary.expectedFactAccuracy + " |",
  "| injection precision | " + summary.injectionPrecision + " |",
  "| abstain accuracy | " + summary.abstainAccuracy + " |",
  "| query mode | " + summary.retrieval.queryMode + " |",
  "| avg topics / candidates | " + summary.retrieval.avgTopics + " / " + summary.retrieval.avgCandidates + " |",
  "| empty retrievals / errors | " + summary.retrieval.emptyRetrievals + " / " + summary.retrieval.errors + " |",
  "| injected tokens | " + summary.injectedTokens + " |",
  "| outcomes | " + JSON.stringify(summary.outcomes) + " |",
  "| failure kinds | " + JSON.stringify(summary.failureKinds) + " |",
  ""
].join("\n");
writeFileSync(join(root, "eval", "results", resultName + ".md"), md);
console.log(JSON.stringify(summary, null, 2));