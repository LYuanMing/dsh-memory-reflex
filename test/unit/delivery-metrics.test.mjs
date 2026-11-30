import test from "node:test";
import assert from "node:assert/strict";
import { median, p95, summarizeEpisodes } from "../../eval/lib/delivery-metrics.mjs";

test("median and p95 handle empty and even samples", () => {
  assert.equal(median([]), null);
  assert.equal(p95([]), null);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 3);
  assert.equal(p95([1, 2, 3, 4, 5]), 5);
});

test("summarizeEpisodes separates on-time, late and never candidates", () => {
  const s = summarizeEpisodes([
    { onTime: true, kind: "recovery", blocking: true, injectDecisionTs: "t1", injectionTs: "t2", injectionOnTime: true, msToCandidate: 10, injectionMs: 4 },
    { late: true, kind: "knowledge", blocking: false, msToCandidate: 500 },
    { never: true, kind: "knowledge", blocking: false }
  ]);
  assert.equal(s.admitted, 3);
  assert.equal(s.onTime, 1);
  assert.equal(s.late, 1);
  assert.equal(s.never, 1);
  assert.equal(s.candidateOTR, 0.3333);
  assert.equal(s.candidateEventuallyOTR, 0.6667);
  assert.equal(s.injectionDecisions, 1);
  assert.equal(s.injectionOTR, 1);
  assert.equal(s.candidateLatencyMs.p50, 255);
  assert.equal(s.byBlocking.blocking.admitted, 1);
  assert.equal(s.byBlocking.nonBlocking.admitted, 2);
});

test("summarizeEpisodes counts a missing injection against injection OTR", () => {
  const s = summarizeEpisodes([
    { onTime: true, kind: "knowledge", blocking: false, injectDecisionTs: "t1" },
    { onTime: true, kind: "knowledge", blocking: false, injectDecisionTs: "t2", injectionTs: "t3", injectionOnTime: false }
  ]);
  assert.equal(s.injectionDecisions, 2);
  assert.equal(s.injections, 1);
  assert.equal(s.missingInjections, 1);
  assert.equal(s.injectionOTR, 0);
});
