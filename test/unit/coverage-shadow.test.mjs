import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { summarizeCoverageComparisons, loadDecisions } from "../../tools/coverage-shadow.mjs";

const row = (over = {}) => ({
  kind: "coverage_comparison", sessionId: "s1", turn: 1, step: 1, disagree: false,
  decisions: { inferred: "inject", strict: "inject" },
  results: [
    { mode: "inferred", status: "ok", decision: "inject", groups: [{ need: "n1", facts: ["Fa"] }], tokens: 40 },
    { mode: "strict", status: "ok", decision: "inject", groups: [{ need: "n1", facts: ["Fa"] }], tokens: 40 },
    { mode: "tier2", status: "unavailable", reason: "tier2_disabled" }
  ],
  ...over
});

test("aggregates modes and keeps disagreement samples", () => {
  const out = summarizeCoverageComparisons([
    row(),
    row({ step: 2, disagree: true, decisions: { inferred: "inject", strict: "abstain" }, results: [
      { mode: "inferred", status: "ok", decision: "inject", groups: [{ need: "n1", facts: ["Fa"] }], tokens: 40 },
      { mode: "strict", status: "ok", decision: "abstain", groups: [], tokens: 0 }
    ] })
  ]);
  assert.equal(out.comparisons, 2);
  assert.equal(out.disagreements, 1);
  assert.equal(out.disagreeRate, 0.5);
  const inferred = out.byMode.find((m) => m.mode === "inferred");
  assert.deepEqual(inferred.decisions, { inject: 2, abstain: 0 });
  assert.equal(inferred.facts, 2);
  assert.equal(out.samples.length, 1);
  assert.equal(out.samples[0].modes.find((m) => m.mode === "strict").decision, "abstain");
});

test("no comparisons means unknown rate, not zero", () => {
  const out = summarizeCoverageComparisons([]);
  assert.equal(out.comparisons, 0);
  assert.equal(out.disagreeRate, null);
});

test("loads rotated decision segments and applies the since cutoff", () => {
  const dir = mkdtempSync(join(tmpdir(), "coverage-shadow-"));
  try {
    writeFileSync(join(dir, "decisions.jsonl.old"), JSON.stringify({ kind: "coverage_comparison", ts: "2026-11-29T10:00:00Z", sessionId: "old" }) + "\n");
    writeFileSync(join(dir, "decisions.jsonl"), JSON.stringify({ kind: "coverage_comparison", ts: "2026-11-29T12:00:00Z", sessionId: "new" }) + "\n");
    writeFileSync(join(dir, "other.jsonl"), JSON.stringify({ kind: "coverage_comparison", ts: "2026-11-29T12:00:00Z", sessionId: "other" }) + "\n");
    assert.equal(loadDecisions(dir).length, 2);
    const recent = loadDecisions(dir, { since: "2026-11-29T11:00:00Z" });
    assert.equal(recent.length, 1);
    assert.equal(recent[0].sessionId, "new");
    assert.throws(() => loadDecisions(dir, { since: "not-a-date" }), /invalid --since/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
