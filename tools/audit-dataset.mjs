
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { assessGrounding, containsEntity } from "../core/select/grounding.mjs";
import { createNeed } from "../core/need/model.mjs";

const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, process.env.EVAL_DATASET_DIR ?? join("eval", "snapshot-v2"));
const lines = (p) => readFileSync(p, "utf8").trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const facts = lines(join(dataset, "facts.jsonl"));
const tasks = lines(join(dataset, "tasks.jsonl"));
const byId = new Map(facts.map((f) => [f.id, f]));
const scopeUri = JSON.parse(readFileSync(join(dataset, "manifest.json"), "utf8")).scopeUri;
const failures = [];
const stats = { tasks: tasks.length, positives: 0, negatives: 0, human: 0, curated: 0, hardNegatives: 0, unknown: 0, entityBound: 0, answerBound: 0, scenarioBound: 0, genericTemplateQuestions: 0, realTraceTasks: 0, traceSources: {} };
const GENERIC_QUESTION = /^配置项 .+ 的(?:取值或限制|版本|操作步骤)是什么？$/;
const fail = (id, rule, detail) => failures.push({ id, rule, detail });
const ids = new Set();
for (const t of tasks) {
  if (!t.id || ids.has(t.id)) fail(t.id, "unique_id", "duplicate or empty id");
  ids.add(t.id);
  if (!["inject", "abstain"].includes(t.expectedDecision)) fail(t.id, "decision", t.expectedDecision);
  if (!Array.isArray(t.entities) || !t.entities.length) fail(t.id, "entities", "missing");
  if (t.expectedDecision === "inject") stats.positives++; else stats.negatives++;
  if (t.labelSource === "human-review-2026-11-28") stats.human++;
  if (t.labelSource === "assistant-curated-anchored-2026-11-28" && t.expectedDecision === "inject") stats.curated++;
  if (t.labelSource === "assistant-curated-anchored-2026-11-28" && t.expectedDecision === "abstain") stats.hardNegatives++;
  if (t.labelSource === "negative-control-2026-11-28") stats.unknown++;
  const traceSource = t.traceSource ?? "none";
  stats.traceSources[traceSource] = (stats.traceSources[traceSource] ?? 0) + 1;
  if (/real/i.test(traceSource)) stats.realTraceTasks++;
  for (const id of [...(t.candidateIds ?? []), ...(t.expectedFacts ?? []), ...(t.notNecessaryFactIds ?? [])]) {
    if (!byId.has(id)) fail(t.id, "fact_reference", id);
  }
  const q = String(t.question ?? "");
  const qEntity = (t.entities ?? []).some((e) => q.toLowerCase().includes(String(e).toLowerCase()));
  if (!qEntity) fail(t.id, "question_entity", "question does not name any task entity");
  else stats.entityBound++;
  if (GENERIC_QUESTION.test(q) && t.expectedDecision === "inject") {
    stats.genericTemplateQuestions++;
    fail(t.id, "generic_question_template", q);
  }
  if (t.expectedDecision === "inject") {
    if (!t.expectedFacts?.length) fail(t.id, "positive_expected", "empty");
    for (const id of t.expectedFacts ?? []) {
      const f = byId.get(id);
      if (!f) continue;
      if (!t.candidateIds?.includes(id)) fail(t.id, "positive_candidate", id);
      if ((t.entities ?? []).every((e) => !containsEntity(f.statement, e))) fail(t.id, "positive_entity", id);
      if (t.answer && !f.statement.includes(t.answer)) fail(t.id, "positive_answer_span", id);
      if (t.answer) stats.answerBound++;
    }
    if (!t.context?.taskSummary || !t.context?.nextDecision) fail(t.id, "context", "missing taskSummary/nextDecision");
    if (t.labelSource === "assistant-curated-anchored-2026-11-28") {
      if (t.context.taskSummary === t.question) fail(t.id, "scenario_context", "curated question has no separate scenario summary");
      else stats.scenarioBound++;
    }
  } else {
    if (t.expectedFacts?.length) fail(t.id, "negative_expected", "expectedFacts must be empty");
    if (!t.expectedAbstainReason) fail(t.id, "negative_reason", "missing");
    for (const id of t.notNecessaryFactIds ?? []) {
      const f = byId.get(id);
      if (!f) continue;
      if (!t.candidateIds?.includes(id)) fail(t.id, "near_miss_candidate", id);
      const need = createNeed({ id: "audit-" + t.id, kind: t.needKind, question: t.question, entities: t.entities, gap: { type: t.gapType, description: t.gapType }, blocking: true, step: 1, scopeUri });
      const g = assessGrounding({ need, fact: f });
      if (t.expectedAbstainReason === "entity_mismatch" && g.ok) fail(t.id, "near_miss_entity", id);
      if (t.expectedAbstainReason === "attribute_gap_mismatch" && g.ok) fail(t.id, "near_miss_attribute", id);
    }
  }
}
const summary = {
  schemaVersion: 1,
  dataset: dataset.replace(root + "\\", ""),
  checkedAt: new Date().toISOString(),
  stats,
  failures,
  pass: failures.length === 0,
  disclaimer: "Machine-checkable structure and anchoring only. A pass does not prove that every question is semantically necessary or that the positive labels are correct. Human review covers only the 20 REV rows; the other 80 rows are assistant-curated or controls. No task contains a real Agent tool-execution trace."
};
mkdirSync(join(root, "eval", "results"), { recursive: true });
writeFileSync(join(root, "eval", "results", "dataset-audit-v2.json"), JSON.stringify(summary, null, 2) + "\n");
const md = ["# Dataset audit (v2)", "", "> " + summary.disclaimer, "", "| check | result |", "|---|---|", "| tasks | " + stats.tasks + " |", "| positives / negatives | " + stats.positives + " / " + stats.negatives + " |", "| human / curated / hard-neg / unknown | " + stats.human + " / " + stats.curated + " / " + stats.hardNegatives + " / " + stats.unknown + " |", "| question names entity | " + stats.entityBound + "/" + stats.tasks + " |", "| positive answer span checked | " + stats.answerBound + " |", "| curated scenario context | " + stats.scenarioBound + " |", "| generic positive templates | " + stats.genericTemplateQuestions + " |", "| tasks with real tool trace | " + stats.realTraceTasks + " |", "| failures | " + failures.length + " |", ""];
if (failures.length) md.push("## Failures", "", "| id | rule | detail |", "|---|---|---|", ...failures.map((f) => "| " + f.id + " | " + f.rule + " | " + f.detail + " |"), "");
writeFileSync(join(root, "eval", "results", "dataset-audit-v2.md"), md.join("\n"));
console.log(JSON.stringify(summary, null, 2));
