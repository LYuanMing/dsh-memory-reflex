import test from "node:test";
import assert from "node:assert/strict";
import { rate, mean, percentile, summarizeSufficiency } from "../../eval/lib/sufficiency.mjs";

test("rate and mean ignore missing values", () => {
  assert.equal(rate([{ a: true }, { a: false }], "a"), 0.5);
  assert.equal(rate([], "a"), null);
  assert.equal(mean([1, 2, null]), 1.5);
  assert.equal(percentile([1, 2, 3, 4], 50), 2);
});

test("summarizeSufficiency separates set, seed-only and evidence-only", () => {
  const rows = [
    { mode: "hybrid", seedHit: true, evidenceHit: true, setHit: true, seedOnly: false, evidenceOnly: false, evidenceRank: 2, latencyMs: 10 },
    { mode: "hybrid", seedHit: true, evidenceHit: false, setHit: false, seedOnly: true, evidenceOnly: false, evidenceRank: null, latencyMs: 20 },
    { mode: "bm25", seedHit: false, evidenceHit: true, setHit: false, seedOnly: false, evidenceOnly: true, evidenceRank: 5, latencyMs: 30 }
  ];
  const summary = summarizeSufficiency(rows).modes;
  assert.equal(summary.hybrid.cases, 2);
  assert.equal(summary.hybrid.setRecall, 0.5);
  assert.equal(summary.hybrid.seedOnly, 0.5);
  assert.equal(summary.hybrid.mrr, 0.25);
  assert.equal(summary.bm25.evidenceOnly, 1);
});
