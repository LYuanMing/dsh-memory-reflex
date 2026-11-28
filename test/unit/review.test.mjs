import test from "node:test";
import assert from "node:assert/strict";
// Legacy v1 sampler (20 rows, 3 dimensions). The v1 scorer was replaced by the
// 8-dimension schema v2 pipeline (eval/build-review-package.mjs + eval/review-score.mjs),
// whose coverage lives in test/unit/review-score.test.mjs. Only the sampler helpers stay.
import { buildReviewSample, evenlyPick, buildAnswerTemplate } from "../../eval/review-sample.mjs";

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
