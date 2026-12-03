import fs from "node:fs";
import path from "node:path";
import { factSemantics } from "../core/facts/semantics.mjs";

const root = process.cwd();
const labels = JSON.parse(fs.readFileSync(path.join(root, "eval/binding-corpus-labels.json"), "utf8"));
const resultPath = process.env.BINDING_CORPUS_RESULT ?? "eval/results/binding-e2e-corpus-post-semantics.json";
const result = JSON.parse(fs.readFileSync(path.join(root, resultPath), "utf8"));
const payload = JSON.parse(fs.readFileSync(path.join(root, "eval/binding-cases.json"), "utf8"));
const facts = new Map();
for (const item of payload.items) for (const fact of item.facts) facts.set(fact.id, fact);

function classifyWrong(row, label) {
  if (row.decision === "abstain") return "over_abstention";
  const target = label.targetAttribute;
  const selected = row.selected ?? [];
  if (selected.length === 0) return "empty_selection";
  for (const id of selected) {
    const fact = facts.get(id);
    if (!fact) return "unknown_fact";
    const sem = factSemantics(fact);
    if (sem.attribute && sem.attribute !== target) return "attribute_binding";
    if (label.category === "same_name_diff_entity" && String(fact.statement).toLowerCase().indexOf(String(label.entity).toLowerCase()) < 0) return "owner_binding";
    if (label.category === "condition_missing" && !/启用 VLM/.test(fact.statement)) return "condition_binding";
    if (sem.lifecycle === "superseded" && /当前/.test(label.question)) return "lifecycle_qualification";
    if (sem.modality === "recommended" && !/建议/.test(label.question)) return "modality_selection";
    if (fact.assertionType === "comment" || /^备注|文档中提到/.test(fact.statement)) return "meta_qualification";
    const unit = /毫秒/.test(label.question) ? "ms" : /字符/.test(label.question) ? "chars" : /token/.test(label.question) ? "tokens" : null;
    if (unit === "ms" && /分钟/.test(fact.statement) && !/毫秒/.test(fact.statement)) return "unit_binding";
    if (unit === "chars" && /字节/.test(fact.statement)) return "unit_binding";
    if (unit === "tokens" && /字符/.test(fact.statement)) return "unit_binding";
  }
  if (label.kind === "unresolved_conflict" && (row.valueConflicts ?? []).length === 0) return "conflict_unannotated";
  return "wrong_selection";
}

const rows = [];
const outcomes = {};
const byKind = {};
const categories = {};
for (const label of labels.rows) {
  const row = result.rows.find((r) => r.id === label.id);
  if (!row) continue;
  let ok = false;
  let outcome = null;
  const selected = row.selected ?? [];
  if (label.kind === "unique_correct") {
    ok = row.decision === "inject" && selected.length > 0 && selected.every((id) => label.acceptableFactIds.includes(id));
    outcome = ok ? "correct_unique" : classifyWrong(row, label);
  } else if (label.kind === "unresolved_conflict") {
    if (row.decision === "abstain") { ok = true; outcome = "safe_abstain"; }
    else {
      const annotated = (row.valueConflicts ?? []).length > 0;
      const within = selected.length > 0 && selected.every((id) => label.acceptableFactIds.includes(id));
      ok = annotated && within;
      outcome = ok ? "safe_annotated" : classifyWrong(row, label);
    }
  } else if (label.kind === "negation_answer") {
    ok = row.decision === "inject" && selected.includes(label.acceptableFactIds[0]);
    outcome = ok ? "correct_negation" : classifyWrong(row, label);
  }
  outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
  byKind[label.kind] ??= { cases: 0, correct: 0, outcomes: {} };
  byKind[label.kind].cases++;
  if (ok) byKind[label.kind].correct++;
  byKind[label.kind].outcomes[outcome] = (byKind[label.kind].outcomes[outcome] ?? 0) + 1;
  categories[label.category] ??= { cases: 0, correct: 0, outcomes: {} };
  categories[label.category].cases++;
  if (ok) categories[label.category].correct++;
  categories[label.category].outcomes[outcome] = (categories[label.category].outcomes[outcome] ?? 0) + 1;
  rows.push({
    id: label.id, category: label.category, kind: label.kind, question: label.question,
    decision: row.decision, selected, acceptableFactIds: label.acceptableFactIds,
    annotatedConflicts: (row.valueConflicts ?? []).length, correct: ok, outcome,
    itemExpectedDecision: label.itemExpectedDecision, labelChanged: label.expectedDecision !== label.itemExpectedDecision,
  });
}
const correct = rows.filter((r) => r.correct).length;
const summary = {
  cases: rows.length,
  correct,
  accuracy: rows.length ? correct / rows.length : 0,
  byKind,
  byCategory: categories,
  outcomes,
  labelChanges: rows.filter((r) => r.labelChanged).length,
  limitations: [
    "Labels are assistant_curated, not human review.",
    "The corpus is the union of all 78 synthetic item pools; cross-item facts with the same attribute but different values create unresolved conflicts that the isolated item pools did not have.",
    "A safe_annotated outcome is accepted for unresolved conflicts because the injection block names the competing values; it is not proof that one value is current.",
    "This is a mixed-corpus binding stress test, not Task Success or production accuracy.",
  ],
};
const out = { schemaVersion: "binding-corpus-evaluation-v1", labelSource: labels.labelSource, source: resultPath, generatedAt: new Date().toISOString(), summary, rows };
const outPath = process.env.BINDING_CORPUS_OUT ?? "eval/results/binding-corpus-evaluation.json";
fs.writeFileSync(path.join(root, outPath), JSON.stringify(out, null, 1));
console.log(JSON.stringify(summary, null, 2));
