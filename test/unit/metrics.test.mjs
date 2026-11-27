import test from "node:test";
import assert from "node:assert/strict";
import { computeMetrics, renderMetricsMarkdown } from "../../core/observability/metrics.mjs";

test("metrics compute OTR, abstain rate and feedback", () => {
  const decisions = [
    { kind: "need_admitted", id: "n1", needKind: "constraint", step: 1 },
    { kind: "need_admitted", id: "n2", needKind: "knowledge", step: 2 },
    { kind: "pre_step_decision", step: 2, decision: "inject", groups: [{ need: "n1", facts: ["F1"], tokens: 10 }] },
    { kind: "pre_step_decision", step: 5, decision: "abstain", groups: [] }
  ];
  const ledger = [{ kind: "injection_committed", tokens: 10, facts: [{ id: "F1" }] }];
  const feedback = [{ kind: "feedback", signal: "direct", weight: 1 }];
  const m = computeMetrics({ decisions, ledger, feedback });
  assert.equal(m.needsAdmitted, 2);
  assert.equal(m.onTimeRecallRate, 0.5);
  assert.equal(m.abstainRate, 0.5);
  assert.equal(m.committedTokens, 10);
  assert.equal(m.feedbackPositiveRate, 1);
  assert.match(renderMetricsMarkdown(m), /on-time recall rate/);
});
