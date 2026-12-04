#!/usr/bin/env node
/**
 * Score a human review of the coverage comparison and write the gate input.
 *
 * Only labelSource=human_review can flip status to "reviewed". With zero mode
 * disagreements the gate requires at least 30 reviewed samples; with
 * disagreements it requires at least 10 reviewed disagreements.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { normalizeLabelSource } from "./review-labels.mjs";
import { coverageRowDigest } from "./coverage-review-form.mjs";

const MODEL_REVIEWER = /assistant|self|external[-_ ]?llm|model/i;
const DECISIONS = new Set(["yes", "no", "uncertain"]);
const CONFIDENCE = new Set(["high", "medium", "low"]);
const TEMPORAL = new Set(["current", "outdated", "uncertain", "not_applicable"]);
function modeOf(row) { return row?.modes?.inferred ?? row?.inferred ?? {}; }
function hasTemporalCheck(row) { return (row?.checks ?? []).some((check) => check.code === "temporal_validity"); }

function answerComplete(row, answer) {
  if (!answer || typeof answer !== "object") return false;
  if (answer.sampleStatus === "invalid_sample") return false;
  if (!DECISIONS.has(answer.questionValid)) return false;
  if (!DECISIONS.has(answer.contextSufficient)) return false;
  if (!DECISIONS.has(answer.decisionAppropriate)) return false;
  if (!DECISIONS.has(answer.retrievalMiss)) return false;
  if (!DECISIONS.has(answer.selectionMiss)) return false;
  if (!CONFIDENCE.has(answer.confidence)) return false;
  if (hasTemporalCheck(row) && !TEMPORAL.has(answer.temporalValidity)) return false;
  if (modeOf(row).decision === "inject") {
    if (!DECISIONS.has(answer.factCorrect)) return false;
    if (!["yes", "no", "uncertain", "not_applicable"].includes(answer.factsNecessary)) return false;
    if (!["yes", "no", "uncertain", "not_applicable"].includes(answer.factsSufficient)) return false;
  }
  if (row.disagree && !["same", "inferred", "strict", "uncertain"].includes(answer.modeChoice)) return false;
  return true;
}

export function scoreCoverageReview({ raw, sample, answers, reviewer = null, labelSource = null, reviewedAt = null, rawSha256 = null } = {}) {
  const rows = Array.isArray(sample?.rows) ? sample.rows : (raw?.rows ?? []);
  const answered = answers?.answers && typeof answers.answers === "object" ? answers.answers : {};
  const sourceLabel = normalizeLabelSource(labelSource ?? answers?.labelSource);
  const sourceReviewer = String(reviewer ?? answers?.reviewer ?? "").trim();
  let samplesReviewed = 0;
  let invalidSamples = 0;
  let staleAnswers = 0;
  let disagreementsReviewed = 0;
  let yes = 0;
  let no = 0;
  let retrievalMissYes = 0;
  let selectionMissYes = 0;
  for (const row of rows) {
    const answer = answered[row.id];
    if (answer?.sampleStatus === "invalid_sample") { invalidSamples += 1; continue; }
    // An answer id is not a review identity. The raw can be regenerated and the
    // same id can point at a different decision or selected fact; such answers
    // must not count toward the gate. Answers created before this binding have
    // no digest and are stale by definition until a verified backfill adds one.
    if (answer && answer.rowDigest !== coverageRowDigest(row)) { staleAnswers += 1; continue; }
    if (!answerComplete(row, answer)) continue;
    samplesReviewed += 1;
    if (row.disagree) disagreementsReviewed += 1;
    if (answer.decisionAppropriate === "yes") yes += 1;
    else if (answer.decisionAppropriate === "no") no += 1;
    if (answer.retrievalMiss === "yes") retrievalMissYes += 1;
    if (answer.selectionMiss === "yes") selectionMissYes += 1;
  }
  const disagreements = Number(raw?.disagreements ?? 0);
  const samples = Number(raw?.samples ?? raw?.rows?.length ?? 0);
  const human = sourceLabel === "human_review" && sourceReviewer.length > 0 && !MODEL_REVIEWER.test(sourceReviewer);
  const sampleCorpus = sample?.corpusDigest ?? sample?.corpus?.digest ?? null;
  const rawCorpus = raw?.retrieval?.corpus?.digest ?? null;
  const corpusMatches = sampleCorpus && rawCorpus ? sampleCorpus === rawCorpus : null;
  const requiredDisagreements = Math.min(10, disagreements);
  const coverage = disagreements > 0 ? disagreementsReviewed >= requiredDisagreements : samplesReviewed >= 30;
  const reviewed = human && samples >= 30 && corpusMatches !== false && coverage;
  const gate = {
    schemaVersion: 2,
    status: reviewed ? "reviewed" : "pending-review",
    labelSource: sourceLabel,
    reviewer: sourceReviewer || null,
    reviewedAt: reviewed ? (reviewedAt ?? new Date().toISOString()) : null,
    samples,
    samplesReviewed,
    invalidSamples,
    staleAnswers,
    disagreements,
    disagreementsReviewed,
    modes: raw?.modes ?? ["inferred", "strict", "tier2"],
    counts: raw?.counts ?? null,
    rawSha256: rawSha256 ?? null,
    corpusDigest: sampleCorpus ?? rawCorpus,
    corpusMatches,
    notes: reviewed
      ? "Human-reviewed coverage comparison; " + samplesReviewed + " samples reviewed (" + disagreementsReviewed + " disagreements)."
      : corpusMatches === false
        ? "Coverage review is stale: the reviewed corpus digest does not match the current raw corpus."
        : "Coverage comparison not yet certified: " + samplesReviewed + " valid samples reviewed, " + invalidSamples + " invalid, " + staleAnswers + " stale (missing or mismatched row digest); requires human_review with " + (disagreements > 0 ? ">= " + requiredDisagreements + " reviewed disagreements" : ">=30 reviewed samples") + "."
  };
  return {
    gate,
    summary: {
      rows: rows.length,
      samplesReviewed,
      invalidSamples,
      staleAnswers,
      disagreementsReviewed,
      decisionYes: yes,
      decisionNo: no,
      retrievalMissYes,
      selectionMissYes,
      human,
      coverage,
      criteriaMet: reviewed
    }
  };
}

function main() {
  const root = resolve(import.meta.dirname, "..");
  const rawPath = resolve(root, process.env.COVERAGE_RAW ?? "eval/results/coverage-comparison-raw.json");
  const samplePath = resolve(root, process.env.COVERAGE_SAMPLE ?? "eval/review/coverage-sample.json");
  const answersPath = resolve(root, process.env.COVERAGE_ANSWERS ?? (process.argv[2] ?? "eval/review/answers.coverage.json"));
  const outPath = resolve(root, process.env.COVERAGE_OUT ?? "eval/review/coverage-comparison.json");
  if (!existsSync(answersPath)) {
    console.error("answers file not found: " + answersPath);
    process.exit(2);
  }
  const raw = JSON.parse(readFileSync(rawPath, "utf8"));
  const sample = existsSync(samplePath) ? JSON.parse(readFileSync(samplePath, "utf8")) : { rows: raw.rows ?? [] };
  const answers = JSON.parse(readFileSync(answersPath, "utf8"));
  const rawSha256 = createHash("sha256").update(readFileSync(rawPath)).digest("hex");
  const { gate, summary } = scoreCoverageReview({ raw, sample, answers, rawSha256 });
  mkdirSync(resolve(root, "eval/review"), { recursive: true });
  mkdirSync(resolve(root, "eval/results"), { recursive: true });
  writeFileSync(outPath, JSON.stringify(gate, null, 2) + "\n");
  writeFileSync(resolve(root, "eval/results/coverage-review-score.json"), JSON.stringify({ generatedAt: new Date().toISOString(), answers: answersPath.replaceAll("\\", "/").split("/eval/").pop(), gate, summary }, null, 2) + "\n");
  console.log(JSON.stringify({ status: gate.status, samplesReviewed: gate.samplesReviewed, disagreementsReviewed: gate.disagreementsReviewed, labelSource: gate.labelSource, reviewer: gate.reviewer }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
