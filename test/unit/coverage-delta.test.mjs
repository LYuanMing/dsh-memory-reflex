import test from "node:test";
import assert from "node:assert/strict";
import { mergeCoverageAnswers } from "../../eval/merge-coverage-answers.mjs";

function answer(id, decision) {
  return { sampleStatus: "valid", decisionAppropriate: decision, notes: id };
}

test("delta merge replaces changed answers and leaves prior answers untouched", () => {
  const base = {
    kind: "coverage-review-answers", labelSource: "human_review", reviewer: "LYM",
    answers: { A: answer("A", "yes"), B: answer("B", "uncertain"), C: answer("C", "no") }
  };
  const delta = {
    kind: "coverage-review-answers-delta", labelSource: "human_review", reviewer: "LYM",
    answers: { B: answer("B", "yes"), D: answer("D", "yes") }
  };
  const merged = mergeCoverageAnswers(base, delta);
  assert.equal(merged.answers.A.decisionAppropriate, "yes");
  assert.equal(merged.answers.B.decisionAppropriate, "yes");
  assert.equal(merged.answers.C.decisionAppropriate, "no");
  assert.equal(merged.answers.D.decisionAppropriate, "yes");
  assert.deepEqual(merged.replaced, ["B"]);
  assert.deepEqual(merged.added, ["D"]);
  assert.equal(merged.labelSource, "human_review");
});

test("delta merge does not mutate the base answer objects", () => {
  const base = { answers: { A: answer("A", "yes") } };
  const delta = { answers: { A: answer("A", "no") } };
  const merged = mergeCoverageAnswers(base, delta);
  assert.equal(base.answers.A.decisionAppropriate, "yes");
  assert.equal(merged.answers.A.decisionAppropriate, "no");
});
