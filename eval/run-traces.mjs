import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { select } from "../core/select/pipeline.mjs";

const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, process.env.EVAL_DATASET_DIR ?? join("eval", "snapshot-traces"));
const resultName = process.env.EVAL_RESULT_NAME ?? "selection-real-traces";
const lines = (path) => readFileSync(path, "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
const facts = lines(join(dataset, "facts.jsonl"));
const tasks = lines(join(dataset, "tasks.jsonl"));
const manifest = JSON.parse(readFileSync(join(dataset, "manifest.json"), "utf8"));
const byId = new Map(facts.map((fact) => [fact.id, fact]));
const scope = manifest.scopeUri ?? "viking://user/admin/memories/topics/openviking/";
const config = normalizeConfig({
  mode: "active",
  scope: { project: "openviking" },
  retrieval: { route: "find" },
  audit: { dir: join(root, "_work", "trace-audit") }
});
config.scope.scopeUri = scope;

const results = [];
for (const task of tasks) {
  const candidates = (task.candidateIds ?? []).map((id) => byId.get(id)).filter(Boolean);
  const graph = new FactGraph();
  for (const fact of candidates) graph.addFact(fact);
  const need = createNeed({
    id: "n-" + task.id,
    kind: task.needKind,
    question: task.question,
    entities: task.entities,
    gap: { type: task.gapType, description: task.gapType },
    blocking: true,
    step: task.observed?.step ?? 1,
    scopeUri: scope
  });
  const selection = select({
    needs: [need],
    candidatesFor: () => candidates,
    graph,
    runtimeFacts: {
      platform: process.platform,
      scopeUri: scope,
      knownFactIds: new Set(task.context?.knownFactIds ?? [])
    },
    config
  });
  const selected = [...new Set(selection.groups.flatMap((group) => group.facts.map((fact) => fact.id)))];
  const current = selection.decision === "inject" ? "inject" : "abstain";
  const observed = task.observed?.decision;
  const observedFacts = task.observed?.facts ?? [];
  const decisionMatchesObserved = current === observed;
  const factsMatchObserved = current === "inject"
    ? observedFacts.length > 0 && observedFacts.every((id) => selected.includes(id))
    : observedFacts.length === 0 && selected.length === 0;
  results.push({
    id: task.id,
    sessionId: task.sessionId,
    sourceEvidence: task.sourceEvidence,
    labelStatus: task.labelStatus,
    question: task.question,
    observed,
    observedFacts,
    current,
    selected,
    decisionMatchesObserved,
    factsMatchObserved,
    reason: selection.abstained?.[0]?.reason ?? selection.rejected?.[0]?.reason ?? null,
    observedReason: task.observed?.reason ?? null,
    tokens: selection.groups.reduce((sum, group) => sum + (group.score?.tokens ?? 0), 0),
    candidates: candidates.length,
    candidateCountObserved: task.context?.candidateCount ?? null
  });
}

const mismatches = results.filter((item) => !item.decisionMatchesObserved || !item.factsMatchObserved);
const summary = {
  schemaVersion: 1,
  dataset: dataset.slice(root.length + 1).replaceAll("\\", "/"),
  datasetKind: manifest.kind,
  limitation: manifest.limitation,
  tasks: results.length,
  sessions: new Set(results.map((item) => item.sessionId)).size,
  observedInjections: results.filter((item) => item.observed === "inject").length,
  observedAbstentions: results.filter((item) => item.observed === "abstain").length,
  decisionAgreement: +(results.filter((item) => item.decisionMatchesObserved).length / results.length).toFixed(4),
  factAgreement: +(results.filter((item) => item.factsMatchObserved).length / results.length).toFixed(4),
  mismatches: mismatches.map((item) => ({
    id: item.id,
    observed: item.observed,
    current: item.current,
    observedFacts: item.observedFacts,
    selected: item.selected,
    reason: item.reason
  })),
  disclaimers: [
    "Observed decisions are runtime recordings, not independent correctness labels.",
    "TRACE-002 has no dsh-memory-reflex decision; its observed abstention is a negative control, not a recorded plugin outcome.",
    "TRACE-003 is a real active abstention, but its audit log did not record candidate fact ids; the offline run therefore replays only the decision shape, not the 64-fact pool.",
    "TRACE-004 carries the exact 64 candidate ids and reproduces the observed gap_not_covered abstention offline.",
    "Agreement measures behavioral drift, not task success."
  ],
  results
};
const outDir = resolve(root, process.env.EVAL_OUT_DIR ?? join(root, "eval", "results"));
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, resultName + ".json"), JSON.stringify(summary, null, 2) + "\n");
const md = [
  "# Real Runtime Trace Selection (" + summary.datasetKind + ")",
  "",
  "> " + summary.limitation,
  "",
  "| 指标 | 值 |",
  "|---|---|",
  "| tasks | " + summary.tasks + " |",
  "| sessions | " + summary.sessions + " |",
  "| observed inject / abstain | " + summary.observedInjections + " / " + summary.observedAbstentions + " |",
  "| decision agreement | " + summary.decisionAgreement + " |",
  "| fact agreement | " + summary.factAgreement + " |",
  "| mismatches | " + summary.mismatches.length + " |",
  "",
  "> 这是与运行时记录的漂移比较，不是准确率或 Task Success。",
  ""
].join("\n");
writeFileSync(join(outDir, resultName + ".md"), md);
console.log(JSON.stringify(summary, null, 2));
