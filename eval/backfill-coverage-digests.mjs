#!/usr/bin/env node
/**
 * Backfill row digests onto legacy coverage answers only where the row the
 * reviewer saw is byte-equivalent (under the review projection) to the current
 * row. Changed rows are left without a digest and therefore do not count.
 *
 *   node eval/backfill-coverage-digests.mjs \
 *     --prior eval/review/coverage-sample-20261130.json \
 *     --current eval/review/coverage-sample.json \
 *     --answers eval/review/coverage-answers.human.json \
 *     --out eval/review/coverage-answers.human.v2.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { coverageRowDigest } from "./coverage-review-form.mjs";

export function backfillDigests(prior, current, answers, { now = new Date().toISOString() } = {}) {
  const priorRows = new Map((prior?.rows ?? []).map((row) => [row.id, row]));
  const currentRows = new Map((current?.rows ?? []).map((row) => [row.id, row]));
  const source = answers?.answers && typeof answers.answers === "object" ? answers.answers : {};
  const out = {};
  let matched = 0;
  const stale = [];
  const missing = [];
  for (const [id, answer] of Object.entries(source)) {
    const before = priorRows.get(id);
    const after = currentRows.get(id);
    if (!before || !after) {
      missing.push(id);
      const { rowDigest: _ignored, ...rest } = answer;
      out[id] = rest;
      continue;
    }
    if (coverageRowDigest(before) !== coverageRowDigest(after)) {
      stale.push(id);
      const { rowDigest: _ignored, ...rest } = answer;
      out[id] = rest;
      continue;
    }
    out[id] = { ...answer, rowDigest: coverageRowDigest(after) };
    matched += 1;
  }
  return {
    schemaVersion: 2,
    kind: answers?.kind ?? "coverage-review-answers",
    labelSource: answers?.labelSource ?? null,
    reviewer: answers?.reviewer ?? null,
    reviewedAt: answers?.reviewedAt ?? null,
    source: answers?.source ?? "eval/results/coverage-comparison-raw.json",
    digestBackfill: { matched, stale: stale.length, missing: missing.length, staleIds: stale, missingIds: missing, at: now },
    answers: out
  };
}

function arg(name, fallback) {
  const index = process.argv.indexOf("--" + name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function main() {
  const root = resolve(import.meta.dirname, "..");
  const priorPath = resolve(root, arg("prior", "eval/review/coverage-sample-20261130.json"));
  const currentPath = resolve(root, arg("current", "eval/review/coverage-sample.json"));
  const answersPath = resolve(root, arg("answers", "eval/review/coverage-answers.human.json"));
  const outPath = resolve(root, arg("out", "eval/review/coverage-answers.human.v2.json"));
  const prior = JSON.parse(readFileSync(priorPath, "utf8"));
  const current = JSON.parse(readFileSync(currentPath, "utf8"));
  const answers = JSON.parse(readFileSync(answersPath, "utf8"));
  const merged = backfillDigests(prior, current, answers);
  writeFileSync(outPath, JSON.stringify(merged, null, 2) + "\n");
  console.log(JSON.stringify({ out: outPath, matched: merged.digestBackfill.matched, stale: merged.digestBackfill.stale, missing: merged.digestBackfill.missing, staleIds: merged.digestBackfill.staleIds }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
