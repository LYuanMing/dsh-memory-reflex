import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { select } from "../core/select/pipeline.mjs";
import { OpenVikingClient } from "../core/retrieval/client.mjs";
import { parseTopicsDocument } from "../core/facts/parser.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { mergeRanked } from "../core/retrieval/rank.mjs";
import { isWithinScope } from "../core/security/scope.mjs";
import { sha1 } from "../core/util/hash.mjs";

const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, process.env.EVAL_DATASET_DIR ?? join("eval", "snapshot-v2"));
const maxTopics = Number(process.env.EVAL_MAX_TOPICS ?? 5);
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const tasks = lines(join(dataset, "tasks.jsonl"));
const manifest = JSON.parse(readFileSync(join(dataset, "manifest.json"), "utf8"));
const scope = manifest.scopeUri;
function credential() {
  if (process.env.OPENVIKING_API_KEY) return process.env.OPENVIKING_API_KEY;
  try { return JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8")).api_key || ""; } catch { return ""; }
}
const config = normalizeConfig({
  mode: "active", scope: { project: "eval" }, retrieval: { route: "find", maxTopics },
  openviking: { apiKey: credential(), timeoutMs: 15000 }, audit: { dir: "state/eval-audit" }
});
config.scope.scopeUri = scope;
const client = new OpenVikingClient(config, { redactor: null });
const listItems = (p) => {
  const raw = p?.result?.memories ?? p?.result?.items ?? p?.data?.item ?? p?.items ?? [];
  return Array.isArray(raw) ? raw : [];
};
function selectedIds(selection) {
  return [...new Set(selection.groups.flatMap((g) => g.facts.map((f) => f.id)))];
}
function dependencyComplete(selection) {
  const groups = selection.groups ?? [];
  if (!groups.length) return null;
  return groups.every((g) => g.complete !== false && !(g.missing?.length));
}
function runSelect(need, candidates) {
  const graph = new FactGraph();
  for (const fact of candidates) graph.addFact(fact);
  return select({ needs: [need], candidatesFor: () => candidates, graph,
    runtimeFacts: { platform: process.platform, scopeUri: scope, knownFactIds: new Set() }, config });
}

const rows = [];
for (const [index, task] of tasks.entries()) {
  const need = createNeed({
    id: "n-" + task.id, kind: task.needKind, question: task.question, entities: task.entities ?? [],
    gap: { type: task.gapType, description: task.gapType }, blocking: true, step: 1, scopeUri: scope
  });
  let payload = null, error = null;
  try {
    payload = await client.find(buildQuery(need), { targetUri: scope, limit: maxTopics, readContent: true, timeoutMs: 15000 });
  } catch (e) { error = String(e?.message ?? e); }
  const items = error ? [] : listItems(payload).filter((it) => isWithinScope(String(it?.uri ?? ""), scope));
  const all = [];
  const seen = new Set();
  for (const item of items) {
    const text = String(item?.content ?? item?.abstract ?? "");
    const doc = parseTopicsDocument(text, { uri: String(item.uri), docRevision: sha1(text), scopeUri: scope });
    for (const fact of doc.facts ?? []) {
      if (seen.has(fact.id)) continue;
      seen.add(fact.id);
      all.push(fact);
    }
  }
  const ranked64 = mergeRanked([], all, { max: 64, need, config });
  const arrival64 = all.slice(0, 64);
  let allSel = { decision: "abstain", groups: [] }, rankSel = allSel, arrivalSel = allSel;
  try {
    allSel = runSelect(need, all);
    rankSel = runSelect(need, ranked64);
    arrivalSel = runSelect(need, arrival64);
  } catch (e) { error = error ?? String(e?.message ?? e); }
  const expected = task.expectedDecision === "inject" ? (task.expectedFacts ?? []) : [];
  const expectedPresent = expected.length > 0 && expected.every((id) => seen.has(id));
  const expectedRanked = expected.length > 0 && expected.every((id) => ranked64.some((f) => f.id === id));
  const selectedAll = selectedIds(allSel), selectedRank = selectedIds(rankSel), selectedArrival = selectedIds(arrivalSel);
  const expectedSelectedAll = expected.length > 0 && expected.every((id) => selectedAll.includes(id));
  const expectedSelectedRank = expected.length > 0 && expected.every((id) => selectedRank.includes(id));
  rows.push({
    id: task.id, expectedDecision: task.expectedDecision, expectedFacts: expected,
    topics: items.length, parsedFacts: all.length,
    expectedPresent, expectedRanked,
    decisionAll: allSel.decision, decisionRanked: rankSel.decision, decisionArrival: arrivalSel.decision,
    expectedSelectedAll, expectedSelectedRank,
    selectedAll: selectedAll.length, selectedRanked: selectedRank.length, selectedArrival: selectedArrival.length,
    dependencyComplete: dependencyComplete(rankSel),
    falseInjectionRanked: task.expectedDecision === "abstain" && rankSel.decision === "inject",
    error
  });
  if ((index + 1) % 20 === 0) console.error("progress", index + 1, "/", tasks.length);
}

const positives = rows.filter((r) => r.expectedDecision === "inject");
const negatives = rows.filter((r) => r.expectedDecision === "abstain");
const ratio = (n, d) => d ? +(n / d).toFixed(4) : null;
const summary = {
  schemaVersion: 1,
  kind: "recall-layer-diagnosis",
  generatedAt: new Date().toISOString(),
  dataset: "eval/snapshot-v2",
  tasks: rows.length,
  positives: positives.length,
  negatives: negatives.length,
  layers: {
    topicRecall: ratio(positives.filter((r) => r.expectedPresent).length, positives.length),
    factRecallAt64: ratio(positives.filter((r) => r.expectedRanked).length, positives.length),
    selectionRecall: ratio(positives.filter((r) => r.expectedSelectedAll).length, positives.length),
    endToEndRecall: ratio(positives.filter((r) => r.expectedSelectedRank).length, positives.length),
    dependencyCoverage: ratio(rows.filter((r) => r.dependencyComplete === true).length, rows.filter((r) => r.dependencyComplete !== null).length)
  },
  decisions: {
    all: { inject: rows.filter((r) => r.decisionAll === "inject").length },
    ranked64: { inject: rows.filter((r) => r.decisionRanked === "inject").length },
    arrival64: { inject: rows.filter((r) => r.decisionArrival === "inject").length }
  },
  falseInjections: {
    ranked64: negatives.filter((r) => r.falseInjectionRanked).length
  },
  failures: rows.filter((r) => r.expectedDecision === "inject" && !r.expectedSelectedRank)
    .map((r) => ({ id: r.id, present: r.expectedPresent, ranked: r.expectedRanked, decision: r.decisionRanked, parsedFacts: r.parsedFacts })),
  rows
};
const name = process.env.EVAL_RESULT_NAME ?? "recall-layers";
writeFileSync(join(root, "eval", "results", name + ".json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ layers: summary.layers, decisions: summary.decisions, falseInjections: summary.falseInjections, failures: summary.failures.length }, null, 1));
