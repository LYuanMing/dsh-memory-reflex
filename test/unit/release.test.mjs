import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evaluateRelease, parseTestSummary, readHumanReview } from "../../tools/release-check.mjs";

function manifest(overrides = {}) {
  return {
    documents: { d: { path: "d.md", sha256: "abc", bytes: 3 } },
    acceptance: {
      gates: Object.fromEntries(Array.from({ length: 10 }, (_, i) => ["G" + String(i + 1).padStart(2, "0"), "pass"])),
      capabilities: Array.from({ length: 19 }, (_, i) => ({ id: i + 1, name: "c" + (i + 1), status: "full" })),
      ...overrides
    }
  };
}

const good = {
  manifest: manifest(),
  documentHashes: { d: { sha256: "abc", bytes: 3 } },
  testSummary: { tests: 10, pass: 10, fail: 0, skipped: 0 },
  humanReview: { labelSource: "human_review", reviewer: "evan", reviewed: 20, missing: [], malformed: [] },
  shadow: { observationDays: 14, decisions: 12, runtimeFingerprint: "sha256:current" },
  currentRuntimeFingerprint: "sha256:current",
  coverageRawSha256: "abc",
  coverageComparison: { status: "reviewed", labelSource: "human_review", reviewer: "evan", samples: 40, disagreements: 12, disagreementsReviewed: 12, rawSha256: "abc" }
};

test("release passes only when every gate has evidence", () => {
  const r = evaluateRelease(good);
  assert.equal(r.ok, true);
  assert.deepEqual(r.checks.filter((c) => !c.ok), []);
});

test("a 14-day window from another runtime build is blocked", () => {
  const stale = evaluateRelease({
    ...good,
    shadow: { observationDays: 14, decisions: 12, runtimeFingerprint: "sha256:old" }
  });
  assert.equal(stale.ok, false);
  const check = stale.checks.find((c) => c.id === "shadow-window");
  assert.equal(check.ok, false);
  assert.ok(check.detail.includes("sha256:old"));
  assert.ok(check.detail.includes("sha256:current"));
});

test("a 14-day window without a runtime fingerprint is blocked", () => {
  const missing = evaluateRelease({
    ...good,
    shadow: { observationDays: 14, decisions: 12 }
  });
  assert.equal(missing.ok, false);
  assert.ok(missing.checks.find((c) => c.id === "shadow-window").detail.includes("fingerprint=missing"));
});

test("external model review, short shadow window and unverified coverage quality block release", () => {
  const r = evaluateRelease({
    ...good,
    humanReview: { labelSource: "external_llm_review", reviewer: "external-llm-reviewer", reviewed: 20, missing: [], malformed: [] },
    shadow: { observationDays: 3, decisions: 4 },
    coverageComparison: null
  });
  assert.equal(r.ok, false);
  const blocked = r.checks.filter((c) => !c.ok).map((c) => c.id);
  assert.deepEqual(blocked, ["shadow-window", "human-review", "coverage-quality"]);
});

test("coverage quality needs reviewed human assessment of mode disagreements", () => {
  const thin = evaluateRelease({
    ...good,
    coverageComparison: { status: "pending", labelSource: "human_review", reviewer: "evan", samples: 40, disagreements: 12, disagreementsReviewed: 2, rawSha256: "abc" }
  });
  assert.equal(thin.ok, false);
  assert.ok(thin.checks.find((c) => c.id === "coverage-quality").detail.includes("disagreementsReviewed=2"));

  const modelReviewed = evaluateRelease({
    ...good,
    coverageComparison: { ...good.coverageComparison, labelSource: "external_llm_review" }
  });
  assert.equal(modelReviewed.ok, false);
});

test("coverage quality accepts a reviewed comparison that found no disagreements", () => {
  const none = evaluateRelease({
    ...good,
    coverageComparison: { status: "reviewed", labelSource: "human_review", reviewer: "evan", samples: 100, disagreements: 0, samplesReviewed: 40, rawSha256: "abc" }
  });
  assert.equal(none.ok, true);
  const detail = none.checks.find((c) => c.id === "coverage-quality").detail;
  assert.ok(detail.includes("disagreements=0"));
  assert.ok(detail.includes("samplesReviewed=40"));

  const underReviewed = evaluateRelease({
    ...good,
    coverageComparison: { status: "reviewed", labelSource: "human_review", reviewer: "evan", samples: 100, disagreements: 0, samplesReviewed: 12, rawSha256: "abc" }
  });
  assert.equal(underReviewed.ok, false);
});

test("coverage quality is bound to the exact raw comparison it reviewed", () => {
  const stale = evaluateRelease({ ...good, coverageRawSha256: "def" });
  assert.equal(stale.ok, false);
  const detail = stale.checks.find((c) => c.id === "coverage-quality").detail;
  assert.ok(detail.includes("rawSha256=abc"));
});

test("failed or skipped tests and incomplete capabilities block release", () => {
  const r = evaluateRelease({
    ...good,
    testSummary: { tests: 10, pass: 8, fail: 1, skipped: 1 },
    manifest: manifest({ capabilities: [{ id: 1, name: "x", status: "partial" }] })
  });
  assert.equal(r.ok, false);
  assert.ok(r.checks.find((c) => c.id === "tests").detail.includes("skipped"));
  assert.ok(r.checks.find((c) => c.id === "capabilities").detail.includes("1:partial"));
});

test("human review reader ignores external model scores", () => {
  const root = mkdtempSync(join(tmpdir(), "reflex-release-"));
  try {
    mkdirSync(join(root, "eval/results"), { recursive: true });
    writeFileSync(join(root, "eval/results/review-answers.external-llm.json"), JSON.stringify({ labelSource: "external_llm_review", reviewer: "external-llm-reviewer", reviewed: 20 }));
    assert.equal(readHumanReview(root), null, "external model review must not satisfy the human gate");
    writeFileSync(join(root, "eval/results/review-answers.review.json"), JSON.stringify({ labelSource: "human_review", reviewer: "evan", reviewed: 20 }));
    assert.equal(readHumanReview(root)?.reviewer, "evan");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("test summary parser reads node:test counters", () => {
  assert.deepEqual(parseTestSummary("ℹ tests 120\nℹ pass 120\nℹ fail 0\nℹ skipped 0\n"), { tests: 120, pass: 120, fail: 0, skipped: 0 });
});
