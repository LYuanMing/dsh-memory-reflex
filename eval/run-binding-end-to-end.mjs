import fs from "node:fs";
import path from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { select } from "../core/select/pipeline.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { FactIndex } from "../core/retrieval/fact-index.mjs";
import { BgeEmbeddingClient } from "../core/retrieval/embedding.mjs";

const root = process.cwd();
const payload = JSON.parse(fs.readFileSync(path.join(root, "eval/binding-cases.json"), "utf8"));
const scope = payload.scope;
const limit = Number(process.env.BINDING_E2E_LIMIT ?? 8);
const outName = process.env.BINDING_E2E_OUT ?? "binding-end-to-end.json";

const config = normalizeConfig({ mode: "active", scope: { project: "eval" }, retrieval: { route: "find", maxTopics: 5 }, select: { coverageMode: "inferred" } });
config.scope.scopeUri = scope;

const all = new Map();
for (const item of payload.items) {
  for (const fact of item.facts) {
    if (!all.has(fact.id)) all.set(fact.id, { ...fact, scopeUri: scope, sourceUri: fact.sourceUri ?? scope + "binding-benchmark.md" });
  }
}
const index = new FactIndex({ scopeUri: scope, embedder: new BgeEmbeddingClient({}) });
index.upsert([...all.values()]);
const vectors = await index.ensureVectors();
const dense = vectors.ok ? "hybrid" : "bm25";
console.log("facts", all.size, "vectors", vectors.embedded, "mode", dense, "denseError", vectors.error ?? null);

const rows = [];
for (const item of payload.items) {
  const need = createNeed({
    id: "n-" + item.id, kind: "knowledge", question: item.question, entities: [item.entity],
    gap: { type: item.gap, description: item.gap }, blocking: true, step: 1, scopeUri: scope,
    structure: {
      focus: item.entity, requiredAttribute: item.attribute ?? item.entity,
      conditions: item.category === "condition_missing" || item.category === "condition_abstain" ? ["VLM enabled"] : [],
      goal: item.question,
    },
  });
  const found = await index.search({ query: buildQuery(need), mode: dense, limit });
  const pool = process.env.BINDING_E2E_POOL === "item" ? new Set(item.facts.map((f) => f.id)) : null;
  const candidates = pool ? found.facts.filter((f) => pool.has(f.id)) : found.facts;
  const graph = new FactGraph();
  for (const fact of candidates) graph.addFact(fact);
  const result = select({
    needs: [need], candidatesFor: () => candidates, graph,
    runtimeFacts: { platform: process.platform, scopeUri: scope, knownFactIds: new Set(), allowedScopes: [scope] }, config,
  });
  const selected = [...new Set(result.groups.flatMap((group) => group.facts.map((fact) => fact.id)))];
  const valueConflicts = result.groups.flatMap((group) => group.valueConflicts ?? []);
  const expectedHit = item.expectedFactIds.every((id) => selected.includes(id));
  const distractorHit = selected.some((id) => !item.expectedFactIds.includes(id));
  const candidatesExpected = item.expectedFactIds.filter((id) => candidates.some((f) => f.id === id));
  const decision = result.decision === "inject" ? "inject" : "abstain";
  const correct = item.expectedDecision === "inject"
    ? decision === "inject" && expectedHit && !distractorHit
    : decision === "abstain";
  rows.push({
    id: item.id, category: item.category, question: item.question, decision, expectedDecision: item.expectedDecision,
    expectedFactIds: item.expectedFactIds, selected, expectedHit, distractorHit, correct,
    candidates: candidates.map((f) => f.id), candidatesExpected,
    valueConflicts, valueConflictAnnotated: valueConflicts.length > 0,
    retrieved: candidatesExpected.length === item.expectedFactIds.length,
    reasons: result.abstained.map((a) => a.reason),
    rejected: result.rejected.map((r) => ({ reason: r.reason, facts: (r.facts ?? []).map((f) => f.id) })),
  });
}
const byCategory = {};
for (const row of rows) {
  byCategory[row.category] ??= { cases: 0, correct: 0, inject: 0, abstain: 0, retrievalMiss: 0, selectionMiss: 0 };
  const c = byCategory[row.category];
  c.cases++;
  if (row.correct) c.correct++;
  if (row.decision === "inject") c.inject++; else c.abstain++;
  if (row.valueConflictAnnotated) c.valueConflictAnnotated = (c.valueConflictAnnotated ?? 0) + 1;
  if (!row.retrieved) c.retrievalMiss++;
  else if (!row.correct && row.expectedDecision === "inject") c.selectionMiss++;
}
const summary = {
  cases: rows.length,
  correct: rows.filter((r) => r.correct).length,
  inject: rows.filter((r) => r.decision === "inject").length,
  abstain: rows.filter((r) => r.decision === "abstain").length,
  expectedHit: rows.filter((r) => r.expectedHit).length,
  distractorHit: rows.filter((r) => r.distractorHit).length,
  retrievedExpected: rows.filter((r) => r.retrieved).length,
  retrievalMiss: rows.filter((r) => !r.retrieved).length,
  selectionMiss: rows.filter((r) => r.retrieved && !r.correct && r.expectedDecision === "inject").length,
  valueConflictAnnotated: rows.filter((r) => r.valueConflictAnnotated).length,
};
const out = { schemaVersion: 1, kind: "binding-end-to-end", scope, labelSource: payload.labelSource ?? "assistant_curated", limit, mode: dense, pool: process.env.BINDING_E2E_POOL === "item" ? "item" : "corpus", facts: all.size, vectors: vectors.embedded, summary, byCategory, rows, generatedAt: new Date().toISOString() };
const jsonPath = path.join(root, "eval/results", outName);
fs.writeFileSync(jsonPath, JSON.stringify(out, null, 2) + "\n");
const md = ["# Binding cases under real retrieval ranking", "", "Top-" + limit + " retrieval over " + all.size + " benchmark facts (" + dense + "), then the production selector.", "", "| metric | value |", "|---|---|"];
for (const [k, v] of Object.entries(summary)) md.push("| " + k + " | " + v + " |");
md.push("", "| category | cases | correct | inject | abstain | retrieval miss | selection miss |", "|---|---|---|---|---|---|---|");
for (const [k, v] of Object.entries(byCategory)) md.push("| " + [k, v.cases, v.correct, v.inject, v.abstain, v.retrievalMiss, v.selectionMiss].join(" | ") + " |");
fs.writeFileSync(jsonPath.replace(/\.json$/, ".md"), md.join("\n") + "\n");
console.log(JSON.stringify(summary, null, 1));
