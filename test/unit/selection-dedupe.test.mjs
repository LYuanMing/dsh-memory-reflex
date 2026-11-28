import test from "node:test";
import assert from "node:assert/strict";
import { select } from "../../core/select/pipeline.mjs";
import { FactGraph } from "../../core/graph/index.mjs";
import { makeConfig, makeFact, makeNeed } from "../helpers.mjs";

const cfg = makeConfig();
const fact = makeFact({
  id: "F100", revision: "r2", statement: "烧录需要串口 COM15。",
  answersGap: ["condition"], entities: ["COM15"]
});

function run({ knownFactIds = new Set(), knownFactRevisions = new Map(), needs = [makeNeed({ id: "a" }), makeNeed({ id: "b" })] } = {}) {
  const graph = new FactGraph();
  graph.addFact(fact);
  return select({
    needs, candidatesFor: () => [fact], graph,
    runtimeFacts: { knownFactIds, knownFactRevisions, knownNativeIds: new Set() },
    config: cfg
  });
}

test("one visible fact is claimed by only the first need", () => {
  const out = run();
  assert.equal(out.groups.length, 1);
  assert.ok(out.abstained.some((a) => a.need === "b" && a.reason === "already_selected"));
});

test("a changed revision is not already injected", () => {
  const out = run({ knownFactIds: new Set(["F100"]), knownFactRevisions: new Map([["F100", "r1"]]) });
  assert.equal(out.groups.length, 1);
});

test("the same revision is already injected", () => {
  const out = run({ knownFactIds: new Set(["F100"]), knownFactRevisions: new Map([["F100", "r2"]]) });
  assert.equal(out.groups.length, 0);
  assert.ok(out.abstained.every((a) => a.reason === "already_injected"));
});
