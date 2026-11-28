export function summarizeArm(rows) {
  const positives = rows.filter((r) => r.expectedDecision === "inject");
  const negatives = rows.filter((r) => r.expectedDecision === "abstain");
  const injected = rows.filter((r) => r.decided === "inject");
  const selectedFacts = rows.reduce((n, r) => n + r.selected.length, 0);
  const hitFacts = rows.reduce((n, r) => n + r.hit, 0);
  const expectedFacts = positives.reduce((n, r) => n + r.expected.length, 0);
  return {
    decisionAccuracy: +(rows.filter((r) => r.decisionOk).length / rows.length).toFixed(4),
    expectedFactAccuracy: +(rows.filter((r) => r.factOk).length / rows.length).toFixed(4),
    factPrecision: selectedFacts ? +(hitFacts / selectedFacts).toFixed(4) : null,
    factRecall: expectedFacts ? +(hitFacts / expectedFacts).toFixed(4) : 0,
    injectionRate: +(injected.length / rows.length).toFixed(4),
    injectionPrecision: injected.length ? +(injected.filter((r) => r.expectedDecision === "inject").length / injected.length).toFixed(4) : null,
    falseInjections: negatives.filter((r) => r.decided === "inject").length,
    abstainAccuracy: negatives.length ? +(negatives.filter((r) => r.decided === "abstain").length / negatives.length).toFixed(4) : null,
    injectedFacts: selectedFacts,
    injectedTokens: rows.reduce((n, r) => n + r.tokens, 0)
  };
}

export function retrievalRecall(tasks, results, arm = "E_reflex") {
  const positives = tasks.filter((t) => t.expectedDecision === "inject");
  if (!positives.length) return 0;
  const hit = positives.filter((t) => results.some((r) => r.arm === arm && r.id === t.id && r.expectedInCandidates)).length;
  return +(hit / positives.length).toFixed(4);
}
