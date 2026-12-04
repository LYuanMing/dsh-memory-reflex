#!/usr/bin/env node
/**
 * Build the coverage-comparison review package:
 *   eval/review/coverage-sample.json
 *   eval/review/coverage-answers.template.json
 *   eval/review/coverage-form.html
 *
 * Reads the raw comparison plus the frozen task text. Machine expectations are
 * never copied into the sample or the form.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildCoverageReviewRows, renderCoverageReviewForm, COVERAGE_REVIEW_DIMENSIONS } from "./coverage-review-form.mjs";

const root = resolve(import.meta.dirname, "..");
const rawPath = resolve(root, process.env.COVERAGE_RAW ?? "eval/results/coverage-comparison-raw.json");
const dataset = resolve(root, process.env.EVAL_DATASET_DIR ?? "eval/snapshot-v2");
const target = Number(process.env.COVERAGE_REVIEW_TARGET ?? 40);

const lines = (path) => readFileSync(path, "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
const raw = JSON.parse(readFileSync(rawPath, "utf8"));
const tasksPath = join(dataset, "tasks.jsonl");
const tasks = existsSync(tasksPath) ? lines(tasksPath) : [];

const built = buildCoverageReviewRows(raw, tasks, { target });
const generatedAt = new Date().toISOString();
const sample = {
  schemaVersion: 2,
  kind: "coverage-review-sample",
  generatedAt,
  source: "eval/results/coverage-comparison-raw.json",
  total: built.total,
  samples: built.rows.length,
  corpus: raw.retrieval?.corpus ?? null,
  corpusDigest: raw.retrieval?.corpus?.digest ?? null,
  dimensions: COVERAGE_REVIEW_DIMENSIONS.map(({ key, label, help, options, required, injectOnly, disagreeOnly, checkOnly }) => ({ key, label, help, options, required, injectOnly: Boolean(injectOnly), disagreeOnly: Boolean(disagreeOnly), checkOnly: Boolean(checkOnly) })),
  rows: built.rows
};
const answers = {
  schemaVersion: 2,
  kind: "coverage-review-answers",
  labelSource: null,
  reviewer: null,
  reviewedAt: null,
  source: "eval/results/coverage-comparison-raw.json",
  corpusDigest: raw.retrieval?.corpus?.digest ?? null,
  answers: Object.fromEntries(built.rows.map((row) => [row.id, { rowDigest: row.rowDigest, sampleStatus: "valid", invalidReason: "", questionValid: null, contextSufficient: null, decisionAppropriate: null, factCorrect: row.modes.inferred.decision === "inject" ? null : "not_applicable", factsNecessary: row.modes.inferred.decision === "inject" ? null : "not_applicable", factsSufficient: row.modes.inferred.decision === "inject" ? null : "not_applicable", retrievalMiss: null, selectionMiss: null, temporalValidity: null, modeChoice: row.disagree ? null : "same", confidence: null, notes: "" }]))
};
const form = renderCoverageReviewForm(built.rows, { generatedAt, total: built.total, rawPath: "eval/results/coverage-comparison-raw.json" });

mkdirSync(resolve(root, "eval/review"), { recursive: true });
writeFileSync(resolve(root, "eval/review/coverage-sample.json"), JSON.stringify(sample, null, 2) + "\n");
writeFileSync(resolve(root, "eval/review/coverage-answers.template.json"), JSON.stringify(answers, null, 2) + "\n");
writeFileSync(resolve(root, "eval/review/coverage-form.html"), form);
console.log(JSON.stringify({ total: built.total, samples: built.rows.length, inject: built.rows.filter((r) => r.modes.inferred.decision === "inject").length, disagreements: built.rows.filter((r) => r.disagree).length, form: "eval/review/coverage-form.html" }));
