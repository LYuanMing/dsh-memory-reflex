
import fs from "node:fs";
import path from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { select } from "../core/select/pipeline.mjs";
import { ContextKnowledge } from "../core/context/awareness.mjs";

const root = process.cwd();
const payload = JSON.parse(fs.readFileSync(path.join(root, "eval/memory-gain-cases.json"), "utf8"));
const scope = payload.scope;
const config = normalizeConfig({
  mode: "active",
  scope: { project: "eval" },
  select: {
    groupGeneration: { enabled: true, maxSeeds: 4, maxSeedFacts: 2, maxGroups: 8 },
    knowledgeWeight: 0.2,
  },
  budgets: { maxTokensPerInjection: 600 },
});
config.scope.scopeUri = scope;

const rows = [];
for (const item of payload.items) {
  const facts = item.facts.map((f) => ({ ...f, scopeUri: scope, sourceUri: f.sourceUri ?? scope + "cases.md" }));
  const graph = new FactGraph();
  for (const f of facts) graph.addFact(f);
  const knownFactIds = new Set(item.knownFactIds ?? []);
  let contextKnowledge = null;
  if (knownFactIds.size) {
    const units = facts.filter((f) => knownFactIds.has(f.id)).map((f, i) => ({
      id: "ctx-" + i, seq: i + 1, sourceKind: "user", kind: "user",
      text: f.statement, visibility: "visible", assertionType: "assertion",
    }));
    contextKnowledge = new ContextKnowledge({ units });
  }
  const needs = item.needs.map((n) => createNeed({
    id: n.id, kind: "constraint", question: n.question, entities: n.entities,
    gap: { type: n.gap, description: n.gap }, blocking: true, step: 1, scopeUri: scope,
    structure: { focus: n.entities[0], requiredAttribute: n.entities[0], conditions: [], goal: n.question },
  }));
  const selection = select({
    needs,
    candidatesFor: () => facts,
    graph,
    runtimeFacts: { platform: process.platform, scopeUri: scope, knownFactIds, contextKnowledge },
    config,
  });
  const selected = [...new Set(selection.groups.flatMap((g) => g.facts.map((f) => f.id)))];
  const expected = item.expected;
  const failures = [];
  if (selection.decision !== expected.decision) failures.push("decision:" + selection.decision + "!=" + expected.decision);
  for (const id of expected.facts ?? []) if (!selected.includes(id)) failures.push("missing:" + id);
  for (const id of expected.forbidden ?? []) if (selected.includes(id)) failures.push("forbidden:" + id);
  if (expected.groups != null && selection.groups.length !== expected.groups) failures.push("groups:" + selection.groups.length + "!=" + expected.groups);
  if (expected.reason) {
    const reason = expected.reason === "over_group_budget" || expected.reason === "non_positive_value"
      ? selection.rejected[0]?.reason
      : selection.abstained[0]?.reason;
    if (reason !== expected.reason) failures.push("reason:" + reason + "!=" + expected.reason);
  }
  if (selection.used > config.budgets.maxTokensPerInjection) failures.push("budget_exceeded");
  // Atomic groups: every selected group has at least one full fact statement.
  for (const g of selection.groups) {
    if (!g.facts.length) failures.push("empty_group");
    for (const f of g.facts) {
      const source = facts.find((x) => x.id === f.id);
      if (!source || source.statement !== f.statement) failures.push("truncated:" + f.id);
    }
  }
  let knownDependencyAudited = null;
  if (item.category === "known_dependency") {
    knownDependencyAudited = selection.groups.some((g) => (g.knownDependencies ?? []).some((f) => knownFactIds.has(f.id)));
    if (!knownDependencyAudited) failures.push("known_dependency_not_audited");
  }
  rows.push({
    id: item.id, category: item.category, decision: selection.decision, selected,
    expected, groups: selection.groups.length, tokens: selection.used,
    reasons: selection.abstained.map((a) => a.reason).concat(selection.rejected.map((r) => r.reason)),
    knownDependencyAudited, failures, pass: failures.length === 0,
  });
}

const categories = {};
for (const r of rows) {
  const b = categories[r.category] ?? { total: 0, pass: 0 };
  b.total += 1;
  if (r.pass) b.pass += 1;
  categories[r.category] = b;
}
const summary = {
  cases: rows.length,
  pass: rows.filter((r) => r.pass).length,
  accuracy: rows.filter((r) => r.pass).length / rows.length,
  inject: rows.filter((r) => r.decision === "inject").length,
  abstain: rows.filter((r) => r.decision === "abstain").length,
  totalTokens: rows.reduce((n, r) => n + r.tokens, 0),
  categories,
};
const result = {
  schemaVersion: 1,
  kind: "memory-gain-benchmark-result-v1",
  generatedAt: new Date().toISOString(),
  dataset: "eval/memory-gain-cases.json",
  labelSource: payload.labelSource,
  summary,
  rows,
};
const outJson = path.join(root, "eval/results/memory-gain-benchmark.json");
const outMd = path.join(root, "eval/results/memory-gain-benchmark.md");
fs.mkdirSync(path.dirname(outJson), { recursive: true });
fs.writeFileSync(outJson, JSON.stringify(result, null, 2) + "\n");
const lines = [
  "# Memory Gain benchmark (E5)",
  "",
  "- Cases: " + summary.cases + ", pass: " + summary.pass + " (" + (summary.accuracy * 100).toFixed(1) + "%)",
  "- Inject: " + summary.inject + ", abstain: " + summary.abstain + ", tokens: " + summary.totalTokens,
  "",
  "| category | total | pass |",
  "|---|---|---|",
  ...Object.entries(categories).map(([name, b]) => "| " + name + " | " + b.total + " | " + b.pass + " |"),
  "",
  "Synthetic assistant_curated cases; not human review and not a production gain estimate.",
];
fs.writeFileSync(outMd, lines.join("\n") + "\n");
console.log(JSON.stringify(summary, null, 2));
for (const r of rows.filter((x) => !x.pass)) console.log("FAIL", r.id, r.category, JSON.stringify(r.failures), "selected", JSON.stringify(r.selected), "reasons", JSON.stringify(r.reasons));
