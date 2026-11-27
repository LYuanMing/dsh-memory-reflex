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
  humanReview: { reviewer: "evan", reviewed: 20, missing: [], invalid: [] },
  shadow: { observationDays: 14, decisions: 12 },
  activeConfig: { coverageMode: "strict", tier2: false }
};

test("release passes only when every gate has evidence", () => {
  const r = evaluateRelease(good);
  assert.equal(r.ok, true);
  assert.deepEqual(r.checks.filter((c) => !c.ok), []);
});

test("assistant self-review, short shadow window and inferred coverage block release", () => {
  const r = evaluateRelease({
    ...good,
    humanReview: { reviewer: "assistant-self-review", reviewed: 20, missing: [], invalid: [] },
    shadow: { observationDays: 3, decisions: 4 },
    activeConfig: { coverageMode: "inferred", tier2: false }
  });
  assert.equal(r.ok, false);
  const blocked = r.checks.filter((c) => !c.ok).map((c) => c.id);
  assert.deepEqual(blocked, ["shadow-window", "human-review", "coverage-mode"]);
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

test("human review summary is read from the score output", () => {
  const root = mkdtempSync(join(tmpdir(), "reflex-release-"));
  try {
    mkdirSync(join(root, "eval/results"), { recursive: true });
    writeFileSync(join(root, "eval/results/review-answers.human.json"), JSON.stringify({ reviewer: "evan", reviewed: 20, missing: [], invalid: [] }));
    assert.equal(readHumanReview(root)?.reviewer, "evan");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("test summary parser reads node:test counters", () => {
  assert.deepEqual(parseTestSummary("ℹ tests 120\nℹ pass 120\nℹ fail 0\nℹ skipped 0\n"), { tests: 120, pass: 120, fail: 0, skipped: 0 });
});
