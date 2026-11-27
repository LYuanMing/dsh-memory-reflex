import test from "node:test";
import assert from "node:assert/strict";
import { buildReviewSample, evenlyPick, buildAnswerTemplate } from "../../eval/review-sample.mjs";
import { scoreReview } from "../../eval/review-score.mjs";

const facts = [
  { id: "F1", statement: "alpha" },
  { id: "F2", statement: "beta" }
];
const tasks = [
  { id: "T1", question: "q1", needKind: "knowledge", gapType: "definition" },
  { id: "T2", question: "q2" },
  { id: "T3", question: "q3" }
];
const results = [
  { id: "T1", expectedDecision: "inject", decided: "inject", selected: ["F1"], expectedFacts: ["F1"], tokens: 10 },
  { id: "T2", expectedDecision: "abstain", decided: "abstain", selected: [], expectedFacts: [], tokens: 0 },
  { id: "T3", expectedDecision: "abstain", decided: "abstain", selected: [], expectedFacts: [] }
];

test("evenlyPick keeps order and respects count", () => {
  assert.deepEqual(evenlyPick([1, 2, 3, 4, 5], 2), [1, 3]);
  assert.deepEqual(evenlyPick([1], 3), [1]);
});

test("review sample carries statements and a complete answer template", () => {
  const rows = buildReviewSample({ tasks, facts, results });
  assert.equal(rows.length, 3);
  assert.equal(rows[0].selected[0].statement, "alpha");
  const template = buildAnswerTemplate(rows);
  assert.equal(Object.keys(template.answers).length, 3);
  assert.equal(template.answers["REV-001"].shouldAbstain, "unsure");
});

test("scoreReview separates necessary, wrong and correct abstain decisions", () => {
  const rows = buildReviewSample({ tasks, facts, results });
  const answers = {
    reviewer: "reviewer-a",
    reviewedAt: "2026-11-28T00:00:00Z",
    answers: {
      "REV-001": { necessary: "yes", dependencyComplete: "no", shouldAbstain: "no", notes: "" },
      "REV-002": { necessary: "unsure", dependencyComplete: "unsure", shouldAbstain: "yes", notes: "" },
      "REV-003": { necessary: "unsure", dependencyComplete: "unsure", shouldAbstain: "yes", notes: "" }
    }
  };
  const score = scoreReview(rows, answers);
  assert.equal(score.reviewed, 3);
  assert.equal(score.injected.necessaryRate, 1);
  assert.equal(score.injected.dependencyCompleteRate, 0);
  assert.equal(score.injected.wrongInjectionRate, 0);
  assert.equal(score.abstain.correctRate, 1);
  assert.equal(score.agreement, 1);
});

test("scoreReview reports missing and invalid answers without counting them", () => {
  const rows = buildReviewSample({ tasks, facts, results });
  const score = scoreReview(rows, { answers: {
    "REV-001": { necessary: "yes", dependencyComplete: "unsure", shouldAbstain: "no", notes: "" },
    "REV-002": { necessary: "maybe", dependencyComplete: "unsure", shouldAbstain: "yes", notes: "" }
  } });
  assert.deepEqual(score.missing, ["REV-003"]);
  assert.deepEqual(score.invalid, ["REV-002"]);
  assert.equal(score.reviewed, 1);
});
