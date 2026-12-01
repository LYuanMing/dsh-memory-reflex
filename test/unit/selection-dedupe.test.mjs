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


test("a corrected assertion with the same native id is not already injected", () => {
  const corrected = makeFact({
    id: "asrt-new", nativeId: "F100", factUid: "fact-new", revision: "asrt-new@1",
    statement: "烧录需要串口 COM15。", answersGap: ["condition"], entities: ["COM15"]
  });
  const graph = new FactGraph();
  graph.addFact(corrected);
  const base = {
    knownFactIds: new Set(), knownFactRevisions: new Map(),
    knownNativeIds: new Set(["F100"]), knownFactUids: new Set()
  };
  const first = select({
    needs: [makeNeed({ id: "n" })], candidatesFor: () => [corrected], graph,
    runtimeFacts: base, config: cfg
  });
  assert.equal(first.groups.length, 1, "same native id but a different fact_uid is a new assertion");

  const second = select({
    needs: [makeNeed({ id: "n" })], candidatesFor: () => [corrected], graph,
    runtimeFacts: { ...base, knownFactUids: new Set(["fact-new"]) }, config: cfg
  });
  assert.equal(second.groups.length, 0);
  assert.ok(second.abstained.some((a) => a.reason === "already_injected"));
});


test("a recovered native id is matched by statement, so corrections still inject", () => {
  const oldValue = makeFact({
    id: "asrt-old", nativeId: "F100", factUid: "fact-old", revision: "asrt-old@1",
    statement: "烧录需要串口 COM15。", answersGap: ["condition"], entities: ["COM15"]
  });
  const corrected = makeFact({
    id: "asrt-new", nativeId: "F100", factUid: "fact-new", revision: "asrt-new@1",
    statement: "烧录需要串口 COM15，波特率 115200。", answersGap: ["condition"], entities: ["COM15"]
  });
  const runtime = {
    knownFactIds: new Set(), knownFactRevisions: new Map(),
    knownNativeIds: new Set(["F100"]), knownFactUids: new Set(),
    knownNativeStatements: new Map([["F100", oldValue.statement]])
  };
  const g1 = new FactGraph(); g1.addFact(oldValue);
  const same = select({ needs: [makeNeed({ id: "n" })], candidatesFor: () => [oldValue], graph: g1, runtimeFacts: runtime, config: cfg });
  assert.equal(same.groups.length, 0, "the recovered statement is already visible");

  const g2 = new FactGraph(); g2.addFact(corrected);
  const changed = select({ needs: [makeNeed({ id: "n" })], candidatesFor: () => [corrected], graph: g2, runtimeFacts: runtime, config: cfg });
  assert.equal(changed.groups.length, 1, "a different statement under the same native id must inject");
});
