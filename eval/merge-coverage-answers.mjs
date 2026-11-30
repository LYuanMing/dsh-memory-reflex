#!/usr/bin/env node
/**
 * Merge a delta review into the prior human review without rewriting prior
 * answers. Only the changed sample ids may be replaced; every other answer
 * stays byte-for-byte from the prior file.
 *
 *   node eval/merge-coverage-answers.mjs [base] [delta] [out]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function mergeCoverageAnswers(base, delta) {
  const baseAnswers = base?.answers && typeof base.answers === "object" ? base.answers : {};
  const deltaAnswers = delta?.answers && typeof delta.answers === "object" ? delta.answers : {};
  const merged = { ...baseAnswers };
  const replaced = [];
  const added = [];
  for (const [id, answer] of Object.entries(deltaAnswers)) {
    if (id in baseAnswers) replaced.push(id);
    else added.push(id);
    merged[id] = answer;
  }
  return {
    schemaVersion: 2,
    kind: "coverage-review-answers",
    labelSource: delta?.labelSource ?? base?.labelSource ?? null,
    reviewer: delta?.reviewer ?? base?.reviewer ?? null,
    reviewedAt: delta?.reviewedAt ?? base?.reviewedAt ?? null,
    source: "eval/results/coverage-comparison-raw.json",
    mergedFrom: { base: base?.kind ?? null, delta: delta?.kind ?? null },
    answers: merged,
    replaced,
    added
  };
}

function main() {
  const root = resolve(import.meta.dirname, "..");
  const basePath = resolve(root, process.argv[2] ?? "eval/review/coverage-answers.human.json");
  const deltaPath = resolve(root, process.argv[3] ?? "eval/review/answers.coverage.delta.json");
  const outPath = resolve(root, process.argv[4] ?? "eval/review/coverage-answers.merged.json");
  const base = JSON.parse(readFileSync(basePath, "utf8"));
  const delta = JSON.parse(readFileSync(deltaPath, "utf8"));
  const merged = mergeCoverageAnswers(base, delta);
  writeFileSync(outPath, JSON.stringify(merged, null, 2) + "\n");
  console.log(JSON.stringify({ base: basePath.split(/[\\/]/).pop(), delta: deltaPath.split(/[\\/]/).pop(), replaced: merged.replaced, added: merged.added, total: Object.keys(merged.answers).length }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
