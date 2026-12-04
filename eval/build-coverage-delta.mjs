#!/usr/bin/env node
/**
 * Build a delta review page for coverage samples whose decision or selected
 * fact changed after the prior human review. Pass the changed ids explicitly;
 * this script never guesses which samples a reviewer already covered.
 *
 *   node eval/build-coverage-delta.mjs --ids V2-P035,V2-P036,V2-P047,V2-P055
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { buildCoverageReviewRows, renderCoverageReviewForm } from "./coverage-review-form.mjs";

const root = resolve(import.meta.dirname, "..");
const rawPath = resolve(root, process.env.COVERAGE_RAW ?? "eval/results/coverage-comparison-raw.json");
const idsArg = process.argv.slice(2).find((arg) => arg.startsWith("--ids="))?.slice(6)
  ?? (process.argv.includes("--ids") ? process.argv[process.argv.indexOf("--ids") + 1] : null)
  ?? process.env.COVERAGE_DELTA_IDS
  ?? "";
const ids = String(idsArg).split(",").map((s) => s.trim()).filter(Boolean);
if (!ids.length) {
  console.error("missing --ids (comma separated coverage sample ids)");
  process.exit(2);
}
const raw = JSON.parse(readFileSync(rawPath, "utf8"));
const byId = new Map((raw.rows ?? []).map((row) => [row.id, row]));
const missing = ids.filter((id) => !byId.has(id));
if (missing.length) {
  console.error("unknown ids: " + missing.join(","));
  process.exit(2);
}
const scoped = { ...raw, review: { ...(raw.review ?? {}), ids } };
const built = buildCoverageReviewRows(scoped, [], { target: ids.length });
const generatedAt = new Date().toISOString();
const rows = built.rows;
const sample = {
  schemaVersion: 2,
  kind: "coverage-review-delta-sample",
  generatedAt,
  source: "eval/results/coverage-comparison-raw.json",
  total: built.total,
  samples: rows.length,
  ids,
  rows
};
const answers = {
  schemaVersion: 2,
  kind: "coverage-review-answers-delta",
  labelSource: null,
  reviewer: null,
  reviewedAt: null,
  source: "eval/results/coverage-comparison-raw.json",
  answers: Object.fromEntries(rows.map((row) => [row.id, {
    rowDigest: row.rowDigest,
    sampleStatus: "valid", invalidReason: "",
    questionValid: null, contextSufficient: null, decisionAppropriate: null,
    factCorrect: row.modes.inferred.decision === "inject" ? null : "not_applicable",
    factsNecessary: row.modes.inferred.decision === "inject" ? null : "not_applicable",
    factsSufficient: row.modes.inferred.decision === "inject" ? null : "not_applicable",
    retrievalMiss: null, selectionMiss: null, temporalValidity: null,
    modeChoice: row.disagree ? null : "same", confidence: null, notes: ""
  }]))
};
const form = renderCoverageReviewForm(rows, {
  generatedAt,
  total: built.total,
  title: "Coverage 变更样本增量复核（" + rows.length + " 条）",
  downloadName: "answers.coverage.delta.json",
  rawPath: "eval/results/coverage-comparison-raw.json"
});
mkdirSync(resolve(root, "eval/review"), { recursive: true });
writeFileSync(resolve(root, "eval/review/coverage-delta-sample.json"), JSON.stringify(sample, null, 2) + "\n");
writeFileSync(resolve(root, "eval/review/coverage-answers.delta.template.json"), JSON.stringify(answers, null, 2) + "\n");
writeFileSync(resolve(root, "eval/review/coverage-delta-form.html"), form);
console.log(JSON.stringify({ ids, samples: rows.length, form: "eval/review/coverage-delta-form.html" }));
