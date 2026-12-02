import { readFileSync, writeFileSync } from "node:fs";
import { resolve, basename } from "node:path";
import { compareTaskRuns, renderCompareTaskRuns } from "./lib/compare-task-runs.mjs";

const argv = process.argv.slice(2);
if (argv.length < 2) {
  console.error("usage: node eval/compare-task-performance-runs.mjs <before.json> <after.json> [outPrefix]");
  process.exit(2);
}
const beforePath = resolve(argv[0]);
const afterPath = resolve(argv[1]);
const outPrefix = argv[2] ? resolve(argv[2]) : null;
const before = JSON.parse(readFileSync(beforePath, "utf8"));
const after = JSON.parse(readFileSync(afterPath, "utf8"));
const report = compareTaskRuns(before, after);
const meta = {
  before: basename(beforePath) + " (" + (before.generatedAt ?? "?") + ")",
  after: basename(afterPath) + " (" + (after.generatedAt ?? "?") + ")",
  beforeArms: before.arms ?? null,
  afterArms: after.arms ?? null
};
const out = { schemaVersion: 1, kind: "task-performance-run-comparison-v1", meta, report, generatedAt: new Date().toISOString() };
if (outPrefix) {
  writeFileSync(outPrefix + ".json", JSON.stringify(out, null, 2));
  writeFileSync(outPrefix + ".md", renderCompareTaskRuns(report, meta));
}
console.log(JSON.stringify({ compared: report.compared, outcomeAgreement: report.outcomeAgreement, answerAgreement: report.answerAgreement, flips: report.flips, outPrefix }, null, 2));
