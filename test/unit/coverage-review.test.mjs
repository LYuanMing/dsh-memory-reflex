import test from "node:test";
import assert from "node:assert/strict";
import { buildCoverageReviewRows, selectCoverageReviewRows, renderCoverageReviewForm } from "../../eval/coverage-review-form.mjs";
import { scoreCoverageReview } from "../../eval/score-coverage-review.mjs";

function row(id, decision = "abstain", extra = {}) {
  return {
    id,
    candidates: 3,
    candidateSample: [{ id: "F" + id, statement: "样本事实 " + id }],
    inferred: { decision, selected: decision === "inject" ? ["F" + id] : [], tokens: decision === "inject" ? 40 : 0 },
    strict: { decision, selected: decision === "inject" ? ["F" + id] : [], tokens: decision === "inject" ? 40 : 0 },
    tier2: { decision: "unavailable", selected: [], tokens: 0, reason: "disabled" },
    disagree: false,
    ...extra
  };
}

function completeAnswers(rows, count, overrides = {}) {
  const answers = {};
  for (const item of rows.slice(0, count)) {
    answers[item.id] = {
      sampleStatus: "valid",
      decisionAppropriate: "yes",
      factsNecessary: item.inferred.decision === "inject" ? "yes" : "not_applicable",
      factsSufficient: item.inferred.decision === "inject" ? "yes" : "not_applicable",
      modeChoice: item.disagree ? "strict" : "same",
      confidence: "high",
      notes: ""
    };
  }
  return { labelSource: "human_review", reviewer: "human-reviewer", answers: { ...answers, ...overrides } };
}

test("coverage review selection keeps disagreements, injections and a fixed abstain sample", () => {
  const rows = [];
  for (let i = 0; i < 30; i++) rows.push(row("A" + i));
  for (let i = 0; i < 6; i++) rows.push(row("I" + i, "inject"));
  rows.push(row("D1", "inject", { disagree: true, strict: { decision: "abstain", selected: [], tokens: 0 } }));
  const selected = selectCoverageReviewRows(rows, { target: 15 });
  assert.equal(selected.length, 15);
  assert.ok(selected.some((item) => item.id === "D1"));
  for (let i = 0; i < 6; i++) assert.ok(selected.some((item) => item.id === "I" + i));
  assert.equal(new Set(selected.map((item) => item.id)).size, selected.length);
});

test("coverage review rows join task text and the form hides machine expectations", () => {
  const raw = { samples: 2, rows: [row("A1"), row("I1", "inject", { disagree: true })] };
  const tasks = [{ id: "A1", question: "问题 A1", needKind: "knowledge", gapType: "definition" }, { id: "I1", question: "问题 I1", needKind: "constraint", gapType: "parameter" }];
  const built = buildCoverageReviewRows(raw, tasks, { target: 2 });
  assert.equal(built.total, 2);
  assert.equal(built.rows.find((row) => row.id === "A1").question, "问题 A1");
  const html = renderCoverageReviewForm(built.rows, { total: 2 });
  assert.ok(html.includes("问题 A1"));
  assert.ok(!html.includes("expectedDecision"));
  assert.ok(!html.includes("expectedFacts"));
  assert.ok(html.includes("__COVERAGE_ROWS__"));
});

test("zero disagreements require thirty reviewed samples and a human reviewer", () => {
  const rows = [];
  for (let i = 0; i < 35; i++) rows.push(row("A" + i));
  const raw = { samples: 100, disagreements: 0, rows };
  const sample = { rows };
  const thirty = completeAnswers(rows, 30);
  assert.equal(scoreCoverageReview({ raw, sample, answers: thirty }).gate.status, "reviewed");
  assert.equal(scoreCoverageReview({ raw, sample, answers: thirty }).gate.samples, 100);
  assert.equal(scoreCoverageReview({ raw, sample, answers: completeAnswers(rows, 29) }).gate.status, "pending-review");
  assert.equal(scoreCoverageReview({ raw, sample, answers: { ...thirty, labelSource: "external_llm_review" } }).gate.status, "pending-review");
  assert.equal(scoreCoverageReview({ raw, sample, answers: { ...thirty, reviewer: "assistant-self" } }).gate.status, "pending-review");
  const invalid = completeAnswers(rows, 31, { [rows[0].id]: { sampleStatus: "invalid_sample" } });
  assert.equal(scoreCoverageReview({ raw, sample, answers: invalid }).gate.samplesReviewed, 30);
  assert.equal(scoreCoverageReview({ raw, sample, answers: invalid }).gate.invalidSamples, 1);
});

test("disagreements require ten reviewed disagreements even when thirty samples exist", () => {
  const rows = [];
  for (let i = 0; i < 12; i++) rows.push(row("D" + i, "inject", { disagree: true, strict: { decision: "abstain", selected: [], tokens: 0 } }));
  for (let i = 0; i < 45; i++) rows.push(row("A" + i));
  const raw = { samples: 100, disagreements: 12, rows };
  const sample = { rows };
  const ten = completeAnswers(rows, 10);
  assert.equal(scoreCoverageReview({ raw, sample, answers: ten }).gate.disagreementsReviewed, 10);
  assert.equal(scoreCoverageReview({ raw, sample, answers: ten }).gate.status, "reviewed");
  const thirtyOnly = completeAnswers(rows.slice(12), 30);
  assert.equal(scoreCoverageReview({ raw, sample, answers: thirtyOnly }).gate.status, "pending-review");
});
