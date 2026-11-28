import test from "node:test";
import assert from "node:assert/strict";
import { compareCoverageModes } from "../../core/select/compare-coverage.mjs";
import { normalizeConfig, DEFAULT_CONFIG } from "../../core/config/schema.mjs";
import { FactGraph } from "../../core/graph/index.mjs";
import { makeConfig, makeFact, makeNeed } from "../helpers.mjs";

test("comparison runs every mode on the same pool and reports divergence", () => {
  const config = makeConfig({ select: { coverageMode: "inferred", grounding: false, minRelevance: 0.25, minGapConfidence: 0.55 } });
  config.select.grounding = false;
  const need = makeNeed({
    gap: { type: "counterexample", description: "反例", resolved: false },
    question: "COM15 的含义是什么",
    entities: ["COM15"]
  });
  // answersGap=failure_cause: inferred accepts it as a related label; strict
  // requires cause-shaped wording (原因/因为/导致/由于/根因), which is absent.
  const fact = makeFact({
    statement: "COM15 的含义是指串口编号。",
    answersGap: ["failure_cause"],
    entities: ["COM15"]
  });
  const graph = new FactGraph();
  graph.addFact(fact);
  const out = compareCoverageModes({
    modes: ["inferred", "strict", "tier2"],
    needs: [need],
    candidatesFor: () => [fact],
    graph,
    runtimeFacts: { platform: "win32", scopeUri: config.scope.scopeUri },
    config
  });
  const byMode = Object.fromEntries(out.results.map((r) => [r.mode, r]));
  assert.equal(byMode.inferred.status, "ok");
  assert.equal(byMode.inferred.decision, "inject");
  assert.equal(byMode.strict.decision, "abstain");
  assert.equal(byMode.tier2.status, "unavailable");
  assert.equal(byMode.tier2.reason, "tier2_disabled");
  assert.equal(out.disagree, true);
});

test("comparison never mutates needs or facts", () => {
  const config = makeConfig({ select: { grounding: false } });
  config.select.grounding = false;
  const need = makeNeed();
  const fact = makeFact();
  const before = JSON.stringify({ need, fact });
  const graph = new FactGraph();
  graph.addFact(fact);
  compareCoverageModes({
    modes: ["inferred", "strict"],
    needs: [need],
    candidatesFor: () => [fact],
    graph,
    runtimeFacts: { platform: "win32", scopeUri: config.scope.scopeUri },
    config
  });
  assert.equal(JSON.stringify({ need, fact }), before);
});

test("coverageComparison is shadow-only and rejects unknown modes", () => {
  assert.throws(() => normalizeConfig({ mode: "active", scope: { project: "p" }, coverageComparison: { enabled: true } }),
    /shadow-only/);
  assert.throws(() => normalizeConfig({ mode: "shadow", scope: { project: "p" }, coverageComparison: { modes: ["paranoid"] } }),
    /inferred\|strict\|tier2/);
  const off = normalizeConfig({ mode: "shadow", scope: { project: "p" } });
  assert.equal(off.coverageComparison.enabled, false);
  assert.deepEqual(off.coverageComparison.modes, DEFAULT_CONFIG.coverageComparison.modes);
});
