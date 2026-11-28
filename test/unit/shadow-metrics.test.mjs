import test from "node:test";
import assert from "node:assert/strict";
import { computeShadowMetrics, renderShadowMetricsMarkdown } from "../../core/observability/shadow.mjs";

const decisions = [
  { kind: "agent_created", ts: "2026-11-28T10:00:00.000Z", sessionId: "s1" },
  { kind: "need_admitted", id: "n1", needKind: "recovery", gap: "failure_cause", stimulus: "tool-result", step: 1, ts: "2026-11-28T10:00:01.000Z" },
  { kind: "need_admitted", id: "n2", needKind: "constraint", gap: "condition", stimulus: "user-message", step: 1, ts: "2026-11-28T10:00:02.000Z" },
  { kind: "recall_ready", need: "n1", durationMs: 100, ts: "2026-11-28T10:00:02.100Z" },
  { kind: "recall_result", needId: "n2", sync: true, durationMs: 300, ts: "2026-11-28T10:00:02.400Z" },
  {
    kind: "pre_step_decision", sessionId: "s1", turn: 1, step: 2, ts: "2026-11-28T10:00:03.000Z",
    candidates: [{ need: "n1", candidateIds: ["f1"] }],
    groups: [], abstained: [{ need: "n1", reason: "gap_not_covered" }]
  },
  {
    kind: "pre_step_decision", sessionId: "s1", turn: 2, step: 3, ts: "2026-11-28T10:00:09.000Z",
    candidates: [],
    groups: [{ need: "n2", facts: ["f2"], tokens: 120 }], abstained: []
  }
];
const ledger = [{ kind: "injection_committed", tokens: 120, facts: [{ id: "f2" }] }];

test("shadow metrics separate stimuli, on-time recall and availability", () => {
  const m = computeShadowMetrics({ decisions, ledger });
  assert.equal(m.window.sessions, 1);
  assert.equal(m.needs.admitted, 2);
  assert.equal(m.needs.byStimulus["tool-result"].admitted, 1);
  assert.equal(m.needs.byStimulus["user-message"].admitted, 1);
  assert.equal(m.needs.longMessage.userMessages, 1);
  assert.equal(m.needs.longMessage.admitted, 0, "older rows without longMessage are not counted as long");
  assert.equal(m.needs.toolTriggered.admitted, 1);
  assert.equal(m.needs.toolTriggered.injected, 0);
  assert.equal(m.needs.toolTriggered.neverAvailable, 0, "n1 had candidates at step 2");
  assert.equal(m.onTime.injected, 1);
  assert.equal(m.onTime.rate, 0.5, "n1 never injected; n2 injected two steps after admission");
  assert.equal(m.onTime.answered, 2, "injection and coverage-backed abstain both answer a need");
  assert.equal(m.onTime.candidateAvailable, 1, "n1's candidates reached step 2 even though injection abstained");
  assert.equal(m.onTime.candidateRate, 0.5);
  assert.equal(m.decisions.injected, 1);
  assert.equal(m.decisions.abstainReasons.gap_not_covered, 1);
  assert.equal(m.latency.samples, 2);
  assert.equal(m.latency.sync.p50, 300);
  assert.equal(m.latency.async.p50, 100);
  assert.equal(m.rent.committedTokens, 120);
  assert.equal(m.rent.estimatedRentUnits, 0.24);
  assert.equal(m.phases.first_turn.decisions, 1);
  assert.equal(m.phases.later_turn.decisions, 1);
});

test("shadow metrics count long-message admissions and question lengths", () => {
  const m = computeShadowMetrics({
    decisions: [
      { kind: "need_admitted", id: "n1", needKind: "constraint", gap: "condition", stimulus: "user-message", questionChars: 160, longMessage: true, step: 1, ts: "2026-11-28T10:00:01.000Z" },
      { kind: "need_admitted", id: "n2", needKind: "knowledge", gap: "definition", stimulus: "user-message", questionChars: 42, longMessage: false, step: 2, ts: "2026-11-28T10:00:02.000Z" }
    ]
  });
  assert.equal(m.needs.longMessage.admitted, 1);
  assert.equal(m.needs.longMessage.userMessages, 2);
  assert.equal(m.needs.longMessage.share, 0.5);
  assert.equal(m.needs.longMessage.questionChars.p50, 101, "linear interpolation between 42 and 160");
  assert.equal(m.needs.longMessage.questionChars.p95, 154.1);
  assert.match(renderShadowMetricsMarkdown(m), /long user messages \(>800 chars\) among admissions: 1\/2/);
});

test("shadow metrics mark needs whose candidates never reached a decision", () => {
  const m = computeShadowMetrics({
    decisions: [
      { kind: "need_admitted", id: "n1", needKind: "recovery", gap: "failure_cause", stimulus: "tool-result", step: 1, ts: "2026-11-28T10:00:01.000Z" },
      { kind: "pre_step_decision", sessionId: "s1", turn: 1, step: 2, ts: "2026-11-28T10:00:03.000Z", candidates: [], groups: [], abstained: [{ need: "n1", reason: "no_candidates" }] }
    ]
  });
  assert.equal(m.needs.toolTriggered.neverAvailable, 1);
  assert.equal(m.onTime.rate, 0);
  assert.equal(m.onTime.answered, 0, "no_candidates is a recall miss, not an answer");
  assert.equal(m.onTime.neverAvailable, 1);
  assert.match(renderShadowMetricsMarkdown(m), /never-available 1/);
});

test("shadow metrics report candidate availability as unknown when older logs lack it", () => {
  const m = computeShadowMetrics({
    decisions: [
      { kind: "need_admitted", id: "n1", needKind: "recovery", gap: "failure_cause", stimulus: "unknown", step: 1, ts: "2026-11-27T15:00:00.000Z" },
      { kind: "pre_step_decision", sessionId: "s1", turn: 1, step: 2, ts: "2026-11-27T15:00:02.000Z", groups: [], abstained: [] }
    ]
  });
  assert.equal(m.onTime.candidateAvailable, null, "no candidates field anywhere in the window");
  assert.equal(m.onTime.candidateRate, null);
  assert.equal(m.onTime.neverAvailable, null);
  assert.match(renderShadowMetricsMarkdown(m), /candidates were not logged/);
});

test("shadow metrics tolerate empty input", () => {
  const m = computeShadowMetrics({});
  assert.equal(m.needs.admitted, 0);
  assert.equal(m.onTime.rate, null);
  assert.equal(m.latency.p50, null);
  assert.equal(m.window.days, 0);
});
