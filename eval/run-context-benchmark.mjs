
import fs from "node:fs";
import path from "node:path";
import { ContextKnowledge, contextUnitsFromMessages, contextUnitsFromLog } from "../core/context/awareness.mjs";

const root = process.cwd();
const payload = JSON.parse(fs.readFileSync(path.join(root, "eval/context-benchmark-cases.json"), "utf8"));

function unitsFor(item) {
  const ctx = item.context;
  if (ctx.kind === "visible") return contextUnitsFromMessages(ctx.messages);
  if (ctx.kind === "summary") {
    return contextUnitsFromLog([{ seq: 1, type: "compaction/summary", data: { message: { role: "user", content: [{ type: "text", text: ctx.text }] } } }]);
  }
  return contextUnitsFromLog([{ seq: 1, type: "user/message", data: { id: "m1", role: "user", source: { kind: "user" }, content: [{ type: "text", text: ctx.text }] }, surfaceOp: { op: "replace", startSeq: 1, endSeq: 1 } }]);
}

const rows = [];
for (const item of payload.items) {
  const ctx = new ContextKnowledge({ units: unitsFor(item) });
  const verdict = ctx.classify(item.fact);
  const suppressed = verdict.increment === 0;
  const expectedSuppress = item.expected === "suppress";
  rows.push({
    id: item.id, category: item.category, expectedState: item.state, expected: item.expected,
    state: verdict.state, increment: verdict.increment, reason: verdict.reason,
    suppressed, correctState: verdict.state === item.state,
    correctDecision: expectedSuppress ? suppressed : !suppressed,
    similarity: verdict.similarity ?? null,
  });
}

const byState = {};
for (const r of rows) {
  const b = byState[r.expectedState] ?? { total: 0, stateCorrect: 0, decisionCorrect: 0, suppressed: 0 };
  b.total += 1;
  if (r.correctState) b.stateCorrect += 1;
  if (r.correctDecision) b.decisionCorrect += 1;
  if (r.suppressed) b.suppressed += 1;
  byState[r.expectedState] = b;
}
const suppressRows = rows.filter((r) => r.expected === "suppress");
const novelRows = rows.filter((r) => r.expected === "inject");
const summary = {
  cases: rows.length,
  stateAccuracy: rows.filter((r) => r.correctState).length / rows.length,
  decisionAccuracy: rows.filter((r) => r.correctDecision).length / rows.length,
  knownSuppressionRate: suppressRows.length ? suppressRows.filter((r) => r.suppressed).length / suppressRows.length : null,
  novelKnowledgeRecall: novelRows.length ? novelRows.filter((r) => !r.suppressed).length / novelRows.length : null,
  falseSuppressionRate: novelRows.length ? novelRows.filter((r) => r.suppressed).length / novelRows.length : null,
  byState,
};
const result = {
  schemaVersion: 1,
  kind: "context-awareness-benchmark-result-v1",
  generatedAt: new Date().toISOString(),
  dataset: "eval/context-benchmark-cases.json",
  labelSource: payload.labelSource,
  mode: payload.mode,
  summary,
  rows,
};
const outJson = path.join(root, "eval/results/context-benchmark.json");
const outMd = path.join(root, "eval/results/context-benchmark.md");
fs.mkdirSync(path.dirname(outJson), { recursive: true });
fs.writeFileSync(outJson, JSON.stringify(result, null, 2) + "\n");
const pct = (x) => (x == null ? "n/a" : (x * 100).toFixed(1) + "%");
const lines = [
  "# Context Awareness benchmark (E4)",
  "",
  "- Cases: " + summary.cases + ", state accuracy: " + pct(summary.stateAccuracy) + ", decision accuracy: " + pct(summary.decisionAccuracy),
  "- KnownSuppressionRate: " + pct(summary.knownSuppressionRate) + " (expected suppress)",
  "- NovelKnowledgeRecall: " + pct(summary.novelKnowledgeRecall) + ", FalseSuppressionRate: " + pct(summary.falseSuppressionRate),
  "",
  "| expected state | total | state correct | decision correct | suppressed |",
  "|---|---|---|---|---|",
  ...Object.entries(byState).map(([name, b]) => "| " + name + " | " + b.total + " | " + b.stateCorrect + " | " + b.decisionCorrect + " | " + b.suppressed + " |"),
  "",
  "Synthetic assistant_curated cases in lexical mode; not human review and not a production benchmark.",
];
fs.writeFileSync(outMd, lines.join("\n") + "\n");
console.log(JSON.stringify(summary, null, 2));
for (const r of rows.filter((x) => !x.correctState)) console.log("MISS", r.id, r.category, "expected", r.expectedState, "got", r.state, r.reason, "inc", r.increment);
