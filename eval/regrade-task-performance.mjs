import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { gradeOutcome, GRADER_ID } from "./lib/answer-match.mjs";

const root = resolve(import.meta.dirname, "..");
const cases = JSON.parse(readFileSync(resolve(root, "eval", "task-performance-cases.json"), "utf8")).cases;
const statusOf = new Map(cases.map((c) => [c.id, c.status]));
const inputs = process.argv.slice(2);
if (!inputs.length) {
  console.error("usage: node eval/regrade-task-performance.mjs <run.json> [...]");
  process.exit(2);
}
for (const input of inputs) {
  const path = resolve(root, input);
  const data = JSON.parse(readFileSync(path, "utf8"));
  const changes = [];
  const results = (data.results ?? []).map((row) => {
    const graded = gradeOutcome(statusOf.get(row.task), row.answer, row.expected);
    if (graded.outcome !== row.outcome) changes.push({ task: row.task, arm: row.arm, from: row.outcome, to: graded.outcome, answer: row.answer, rule: graded.rule });
    return { ...row, previousOutcome: row.previousOutcome ?? row.outcome, outcome: graded.outcome, matchRule: graded.rule };
  });
  if (data.grader === GRADER_ID && changes.length === 0) {
    console.log(JSON.stringify({ path: input.replace(/\\/g, "/"), rows: results.length, changes: 0, skipped: "already graded" }, null, 2));
    continue;
  }
  const out = { ...data, schemaVersion: 2, grader: GRADER_ID, regradedFrom: input.replace(/\\/g, "/"), regradedAt: new Date().toISOString(), results, regrade: { changes: changes.length, rows: results.length } };
  const outPath = path.replace(/\.json$/, "-regraded.json");
  writeFileSync(outPath, JSON.stringify(out, null, 2));
  console.log(JSON.stringify({ outPath, rows: results.length, changes }, null, 2));
}
