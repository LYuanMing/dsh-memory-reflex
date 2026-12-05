import test from "node:test";
import assert from "node:assert/strict";
import { scoreReview, renderScoreMarkdown } from "../../eval/review-score.mjs";

const rows = [
  { id: "R-001", decided: "inject" },
  { id: "R-002", decided: "inject" },
  { id: "R-003", decided: "abstain" },
  { id: "R-004", decided: "abstain" }
];

const inject = (over = {}) => ({
  sampleStatus: "valid", questionValid: "yes", factCorrect: "yes", factNecessary: "yes",
  alreadyKnown: "no", dependencyComplete: "yes", decisionUtility: "yes", shouldAbstain: "no",
  confidence: "high", notes: "", ...over
});
const abstain = (over = {}) => ({
  sampleStatus: "valid", questionValid: "yes", factCorrect: "not_applicable", factNecessary: "not_applicable",
  alreadyKnown: "not_applicable", dependencyComplete: "not_applicable", decisionUtility: "uncertain",
  shouldAbstain: "yes", confidence: "medium", notes: "", ...over
});

test("review score separates label source and excludes invalid samples", () => {
  const score = scoreReview(rows, {
    labelSource: "external_llm_review", reviewer: "external-llm-reviewer", reviewedAt: "2026-01-01T00:00:00Z",
    reviewMode: "ai_assisted_confirmation", assistance: "ai_prefill", independent: false, assistedBy: "ChatGPT",
    reviewProvenance: { confirmedBy: "reviewer", note: "prefilled" },
    answers: {
      "R-001": inject(),
      "R-002": inject({ sampleStatus: "invalid_sample" }),
      "R-003": abstain(),
      "R-004": abstain({ shouldAbstain: "no" })
    }
  });
  assert.equal(score.labelSource, "external_llm_review");
  assert.equal(score.reviewed, 3);
  assert.deepEqual(score.invalidSamples, ["R-002"]);
  assert.equal(score.injected.necessaryRate, 1);
  assert.equal(score.injected.alreadyKnownRate, 0);
  assert.equal(score.injected.wrongInjectionRate, 0);
  assert.equal(score.abstain.correctRate, 0.5, "one abstention judged wrong");
  assert.equal(score.agreement, 2 / 3);
  assert.equal(score.lowConfidenceShare, 0);
  assert.equal(score.reviewMode, "ai_assisted_confirmation");
  assert.equal(score.independent, false);
  assert.equal(score.assistedBy, "ChatGPT");
  assert.equal(score.reviewProvenance.confirmedBy, "reviewer");
  const markdown = renderScoreMarkdown(score, { sample: "sample.json" });
  assert.match(markdown, /AI 辅助确认/);
  assert.match(markdown, /不是独立盲审/);
});

test("review score reports missing and malformed answers instead of silently scoring them", () => {
  const score = scoreReview(rows, {
    labelSource: "human_review", reviewer: "evan",
    answers: {
      "R-001": inject({ factNecessary: null }),
      "R-002": inject({ confidence: "maybe" }),
      "R-003": abstain()
    }
  });
  assert.equal(score.reviewed, 1);
  assert.deepEqual(score.missing, ["R-001:factNecessary", "R-004"]);
  assert.deepEqual(score.malformed, ["R-002:confidence"]);
});
