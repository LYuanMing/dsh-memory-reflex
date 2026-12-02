import test from "node:test";
import assert from "node:assert/strict";
import { matchAnswer, gradeOutcome, numbersIn } from "../../eval/lib/answer-match.mjs";

test("text containment matches labels", () => {
  assert.equal(matchAnswer("6000 tokens", "6000").match, true);
  assert.equal(matchAnswer("无法找到", "8080").match, false);
});

test("numeric equivalence treats 0 and 0.0 as the same value", () => {
  assert.deepEqual(matchAnswer("0", "0.0"), { match: true, rule: "number" });
  assert.equal(matchAnswer("0.0", "0").match, true);
});

test("thousands separators do not change the value", () => {
  assert.equal(matchAnswer("3,000 ms", "3000").match, true);
  assert.deepEqual(numbersIn("3000 ms, 2 retries"), [3000, 2]);
});

test("a different number is not a match", () => {
  assert.equal(matchAnswer("1000", "300").match, false);
});

test("grading keeps ambiguous and grounding labels", () => {
  assert.equal(gradeOutcome("ambiguous", "30", "30").outcome, "ambiguous");
  assert.equal(gradeOutcome("failure_grounding", "8080", "1933").outcome, "failure_grounding");
  assert.equal(gradeOutcome("failure_grounding", "1933", "1933").outcome, "unexpected_success");
  assert.equal(gradeOutcome(undefined, "", "6000").outcome, "empty");
  assert.equal(gradeOutcome(undefined, "6000", "6000").outcome, "success");
});
