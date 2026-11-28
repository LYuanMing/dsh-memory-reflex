import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { renderReviewForm } from "./review-form.mjs";
import { datasetLabelSource } from "./review-labels.mjs";

const ROOT = resolve(import.meta.dirname, "..");

function readJsonl(path) {
  return readFileSync(path, "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}

export function buildReviewPackage({ tasks, facts, results, priorAnswers = null, priorLabelSource = "external_llm_review" }) {
  const byId = new Map(facts.map((f) => [f.id, f]));
  const resultById = new Map(results.map((r) => [r.id, r]));
  const rows = [];
  const auditRows = [];
  tasks.forEach((task, index) => {
    const result = resultById.get(task.id);
    if (!result) throw new Error("missing selection result for " + task.id);
    const selected = (result.selected ?? []).map((id) => ({ id, statement: byId.get(id)?.statement ?? null }));
    const prior = priorAnswers && priorAnswers[task.id]
      ? { labelSource: priorLabelSource, answers: priorAnswers[task.id] }
      : null;
    const id = "R-" + String(index + 1).padStart(3, "0");
    rows.push({
      id, taskId: task.id, question: task.question,
      needKind: task.needKind ?? null, gapType: task.gapType ?? null,
      decided: result.decided, reason: result.reason ?? null,
      tokens: result.tokens ?? 0, selected, prior
    });
    auditRows.push({
      id, taskId: task.id, question: task.question,
      needKind: task.needKind ?? null, gapType: task.gapType ?? null,
      decided: result.decided, reason: result.reason ?? null,
      tokens: result.tokens ?? 0,
      selectedIds: selected.map((f) => f.id),
      expectedDecision: task.expectedDecision,
      expectedFacts: task.expectedFacts ?? [],
      datasetLabelSource: task.labelSource ?? null,
      labelSource: datasetLabelSource(task.labelSource),
      outcome: result.outcome ?? null,
      prior
    });
  });
  const previouslyReviewed = rows.filter((r) => r.prior).length;
  return {
    package: {
      schemaVersion: 2,
      total: rows.length,
      previouslyReviewed,
      remaining: rows.length - previouslyReviewed,
      rows
    },
    audit: {
      schemaVersion: 2,
      total: auditRows.length,
      labelSources: Object.fromEntries(["human_review", "external_llm_review", "assistant_curated", "synthetic_control"].map((s) => [s, auditRows.filter((r) => r.labelSource === s).length])),
      rows: auditRows
    }
  };
}

export function buildAnswerTemplate(rows, { priorLabelSource = "external_llm_review" } = {}) {
  const answers = {};
  for (const row of rows) {
    const prior = row.prior?.answers ?? null;
    answers[row.id] = {
      sampleStatus: "valid",
      questionValid: prior?.questionValid ?? null,
      factCorrect: prior?.factCorrect ?? (row.decided === "inject" ? null : "not_applicable"),
      factNecessary: prior?.factNecessary ?? (row.decided === "inject" ? null : "not_applicable"),
      alreadyKnown: prior?.alreadyKnown ?? (row.decided === "inject" ? null : "not_applicable"),
      dependencyComplete: prior?.dependencyComplete ?? (row.decided === "inject" ? null : "not_applicable"),
      decisionUtility: prior?.decisionUtility ?? null,
      shouldAbstain: prior?.shouldAbstain ?? null,
      confidence: prior?.confidence ?? null,
      notes: prior?.notes ?? ""
    };
  }
  return {
    schemaVersion: 2,
    labelSource: priorLabelSource,
    reviewer: "",
    reviewedAt: "",
    source: "eval/review/sample-v2.json",
    answers
  };
}

export function main() {
  const dataset = resolve(ROOT, process.env.REVIEW_DATASET_DIR ?? join("eval", "snapshot-v2"));
  const resultPath = resolve(ROOT, process.env.REVIEW_RESULT ?? join("eval", "results", "selection-v2-inferred.json"));
  const tasks = readJsonl(join(dataset, "tasks.jsonl"));
  const facts = readJsonl(join(dataset, "facts.jsonl"));
  const results = JSON.parse(readFileSync(resultPath, "utf8")).results ?? [];
  let priorWrap = null;
  try { priorWrap = JSON.parse(readFileSync(resolve(ROOT, "eval/review/answers.external-llm.json"), "utf8")); } catch { priorWrap = null; }
  const priorLabelSource = priorWrap?.labelSource ?? "external_llm_review";
  const { package: pkg, audit } = buildReviewPackage({ tasks, facts, results, priorAnswers: priorWrap?.answers ?? null, priorLabelSource });
  const outDir = resolve(ROOT, "eval/review");
  mkdirSync(outDir, { recursive: true });
  const generatedAt = new Date().toISOString();
  const downloadName = "answers.review.json";
  const meta = { dataset: dataset.slice(ROOT.length + 1).replaceAll("\\", "/"), results: resultPath.slice(ROOT.length + 1).replaceAll("\\", "/"), generatedAt };
  writeFileSync(join(outDir, "package-v2.json"), JSON.stringify({ ...meta, ...pkg }, null, 2) + "\n");
  writeFileSync(join(outDir, "sample-v2.json"), JSON.stringify(pkg.rows, null, 2) + "\n");
  writeFileSync(join(outDir, "audit-v2.json"), JSON.stringify({ ...meta, ...audit }, null, 2) + "\n");
  writeFileSync(join(outDir, "answers.template-v2.json"), JSON.stringify(buildAnswerTemplate(pkg.rows), null, 2) + "\n");
  // Forms deliberately drop "prior" (the earlier external-model judgement) so the
  // reviewer is not anchored by it; the full package keeps it for provenance.
  const formRows = (rows) => rows.map((r) => ({
    id: r.id, taskId: r.taskId, question: r.question, needKind: r.needKind, gapType: r.gapType,
    decided: r.decided, reason: r.reason, tokens: r.tokens, selected: r.selected
  }));
  writeFileSync(join(outDir, "form-v2.html"), renderReviewForm(formRows(pkg.rows), { generatedAt, downloadName, samplePath: "eval/review/sample-v2.json" }));
  const remaining = pkg.rows.filter((r) => !r.prior);
  writeFileSync(join(outDir, "form-v2-remaining.html"), renderReviewForm(formRows(remaining), {
    generatedAt,
    downloadName: "answers.remaining.json",
    samplePath: "eval/review/sample-v2.json",
    title: "Memory Reflex 人工复核（剩余 " + remaining.length + " 条）"
  }));
  console.log(JSON.stringify({ total: pkg.total, previouslyReviewed: pkg.previouslyReviewed, remaining: pkg.remaining, auditSources: audit.labelSources }));
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) main();
