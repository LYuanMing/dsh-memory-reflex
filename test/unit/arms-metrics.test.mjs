import test from "node:test";
import assert from "node:assert/strict";
import { retrievalRecall, summarizeArm } from "../../eval/arms-metrics.mjs";

const rows = [
  { expectedDecision: "inject", decided: "inject", selected: ["f1"], expected: ["f1"], hit: 1, decisionOk: true, factOk: true, tokens: 10 },
  { expectedDecision: "inject", decided: "inject", selected: ["f2"], expected: ["f2"], hit: 0, decisionOk: true, factOk: false, tokens: 5 },
  { expectedDecision: "abstain", decided: "inject", selected: ["f3"], expected: [], hit: 0, decisionOk: false, factOk: false, tokens: 7 },
  { expectedDecision: "abstain", decided: "abstain", selected: [], expected: [], hit: 0, decisionOk: true, factOk: true, tokens: 0 }
];

test("arm metrics keep task precision separate from fact precision and ignore negative retrieval rows", () => {
  const s = summarizeArm(rows);
  assert.deepEqual(s, {
    decisionAccuracy: 0.75,
    expectedFactAccuracy: 0.5,
    factPrecision: 0.3333,
    factRecall: 0.5,
    injectionRate: 0.75,
    injectionPrecision: 0.6667,
    falseInjections: 1,
    abstainAccuracy: 0.5,
    injectedFacts: 3,
    injectedTokens: 22
  });

  const tasks = [
    { id: "P1", expectedDecision: "inject" },
    { id: "P2", expectedDecision: "inject" },
    { id: "N1", expectedDecision: "abstain" },
    { id: "N2", expectedDecision: "abstain" }
  ];
  const results = [
    { arm: "E_reflex", id: "P1", expectedInCandidates: true },
    { arm: "E_reflex", id: "P2", expectedInCandidates: false },
    { arm: "E_reflex", id: "N1", expectedInCandidates: true },
    { arm: "E_reflex", id: "N2", expectedInCandidates: true },
    { arm: "other", id: "P2", expectedInCandidates: true }
  ];
  assert.equal(retrievalRecall(tasks, results), 0.5, "negatives and other arms must not enter the numerator");
});
