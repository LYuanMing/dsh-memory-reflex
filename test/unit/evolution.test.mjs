import test from "node:test";
import assert from "node:assert/strict";
import { summarizeEvolution, unchangedTexts } from "../../eval/lib/evolution.mjs";

test("summarizeEvolution counts only exact matches", () => {
  const summary = summarizeEvolution({
    steps: [{ action: "published" }, { action: "unchanged" }, { action: "published", error: "boom" }],
    checkpoints: [1, 2],
    digests: [{ match: true }, { match: false }],
    factChecks: [{ expected: 3, actual: 3 }, { expected: 4, actual: 5 }],
    identity: [{ total: 2, stable: 2 }, { total: 1, stable: 0 }],
    conflicts: [{ total: 2, hit: 2 }, { total: 1, hit: 0 }],
    deletions: [{ ok: true }, { ok: false }]
  });
  assert.equal(summary.errors, 1);
  assert.equal(summary.publications, 2);
  assert.equal(summary.digests.rate, 0.5);
  assert.equal(summary.factCounts.rate, 0.5);
  assert.equal(summary.identity.rate, 2 / 3);
  assert.equal(summary.conflicts.rate, 2 / 3);
  assert.equal(summary.deletions.rate, 0.5);
});

test("unchangedTexts returns texts present in both checkpoints", () => {
  assert.deepEqual(unchangedTexts({ a: "1", b: "2" }, { b: "3", c: "4" }), ["b"]);
});
