import test from "node:test";
import assert from "node:assert/strict";
import { closeDependencies } from "../../core/select/dependency.mjs";
import { FactGraph } from "../../core/graph/index.mjs";
import { makeFact } from "../helpers.mjs";

test("closure pulls required facts transitively", () => {
  const f1 = makeFact({ id: "F001", requires: [{ id: "F002", kind: "required_condition" }] });
  const f2 = makeFact({ id: "F002", requires: [{ id: "F003", kind: "required_version" }] });
  const f3 = makeFact({ id: "F003" });
  const g = new FactGraph().addFacts([f1, f2, f3]);
  const r = closeDependencies({ seeds: [f1], graph: g });
  assert.equal(r.ok, true);
  assert.deepEqual(r.facts.map((f) => f.id).sort(), ["F001", "F002", "F003"]);
});

test("missing required dependency rejects the whole group regardless of blocking", () => {
  const f1 = makeFact({ id: "F001", requires: [{ id: "F999", kind: "required_condition" }] });
  const r = closeDependencies({ seeds: [f1], graph: new FactGraph().addFact(f1) });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "missing_required_dependency");
});

test("missing supporting evidence is allowed but not complete", () => {
  const f1 = makeFact({ id: "F001", requires: [{ id: "F999", kind: "supporting_evidence" }] });
  const r = closeDependencies({ seeds: [f1], graph: new FactGraph().addFact(f1) });
  assert.equal(r.ok, true);
  assert.equal(r.complete, false);
  assert.deepEqual(r.missingOptional, ["F999"]);
});

test("closure over budget is rejected, not truncated", () => {
  const f1 = makeFact({ id: "F001", requires: Array.from({ length: 10 }, (_, i) => ({ id: "F00" + (i + 2), kind: "required_condition" })) });
  const g = new FactGraph();
  g.addFact(f1);
  for (let i = 2; i <= 11; i++) g.addFact(makeFact({ id: "F0" + String(i).padStart(2, "0") }));
  const r = closeDependencies({ seeds: [f1], graph: g, maxFacts: 3 });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "closure_over_budget");
});
