import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildReviewPackage, buildAnswerTemplate } from "./build-review-package.mjs";
import { renderReviewForm } from "./review-form.mjs";
import { sha256 } from "../core/util/hash.mjs";

const ROOT = resolve(import.meta.dirname, "..");

function readJsonl(path) {
  return readFileSync(path, "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}

/** Deterministic stratified sample: half injections, half abstentions. */
export function selectGateRows(rows, size = 20) {
  const inject = rows.filter((r) => r.decided === "inject");
  const abstain = rows.filter((r) => r.decided !== "inject");
  const half = Math.floor(size / 2);
  const pick = (list, n) => {
    if (n <= 0) return [];
    if (n >= list.length) return list.slice();
    return Array.from({ length: n }, (_, i) => list[Math.floor(((i + 0.5) * list.length) / n)]);
  };
  let chosen = [...pick(inject, Math.min(half, inject.length)), ...pick(abstain, Math.min(size - half, abstain.length))];
  const seen = new Set(chosen.map((r) => r.id));
  for (const row of rows) {
    if (chosen.length >= size) break;
    if (!seen.has(row.id)) { chosen.push(row); seen.add(row.id); }
  }
  return chosen.sort((a, b) => rows.indexOf(a) - rows.indexOf(b)).slice(0, size);
}

export function buildGateReview({ tasks, facts, results, size = 20 }) {
  const { package: pkg } = buildReviewPackage({ tasks, facts, results });
  const rows = selectGateRows(pkg.rows, size);
  return { rows, package: pkg };
}

export function main() {
  const dataset = resolve(ROOT, process.env.GATE_REVIEW_DATASET ?? join("eval", "snapshot-v2"));
  const resultPath = resolve(ROOT, process.env.GATE_REVIEW_RESULT ?? join("eval", "results", "selection-v2-stepguard-20261204.json"));
  const tasks = readJsonl(join(dataset, "tasks.jsonl"));
  const facts = readJsonl(join(dataset, "facts.jsonl"));
  const results = JSON.parse(readFileSync(resultPath, "utf8")).results ?? [];
  const { rows } = buildGateReview({ tasks, facts, results, size: 20 });
  const outDir = resolve(ROOT, "eval/review");
  mkdirSync(outDir, { recursive: true });
  const generatedAt = new Date().toISOString();
  const samplePath = "eval/review/gate20-sample.json";
  const downloadName = "answers.gate20.json";
  writeFileSync(join(outDir, "gate20-sample.json"), JSON.stringify(rows, null, 2) + "\n");
  writeFileSync(join(outDir, "gate20-template.json"), JSON.stringify(buildAnswerTemplate(rows, { priorLabelSource: "human_review" }), null, 2) + "\n");
  writeFileSync(join(outDir, "gate20-form.html"), renderReviewForm(rows, {
    generatedAt,
    downloadName,
    samplePath,
    title: "Memory Reflex 发布门禁人工复核（20 条分层样本）"
  }));
  const text = readFileSync(join(outDir, "gate20-sample.json"));
  console.log(JSON.stringify({
    total: rows.length,
    inject: rows.filter((r) => r.decided === "inject").length,
    abstain: rows.filter((r) => r.decided !== "inject").length,
    sampleSha256: sha256(text),
    form: "eval/review/gate20-form.html",
    result: resultPath.slice(ROOT.length + 1).replaceAll("\\", "/")
  }));
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) main();
