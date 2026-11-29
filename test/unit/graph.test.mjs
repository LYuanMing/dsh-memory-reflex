import test from "node:test";
import assert from "node:assert/strict";
import { FactGraph, parseRelations } from "../../core/graph/index.mjs";
import { makeFact } from "../helpers.mjs";

test("parseRelations understands dependency markers", () => {
  const r = parseRelations("条件：依赖 F002、F003。例外：F004。见 F005。supersedes F006。");
  assert.ok(r.requires.some((x) => x.id === "F002"));
  assert.ok(r.requires.some((x) => x.id === "F004" && x.kind === "required_exception"));
  assert.ok(r.requires.some((x) => x.id === "F005" && x.kind === "supporting_evidence"));
  assert.ok(r.relations.some((x) => x.id === "F006" && x.type === "supersedes"));
});

test("expand respects depth and node caps", () => {
  const g = new FactGraph();
  for (let i = 0; i < 10; i++) g.addFact(makeFact({ id: "F0" + String(i).padStart(2, "0") }));
  g.addEdge("F000", "F001", "related"); g.addEdge("F001", "F002", "related"); g.addEdge("F002", "F003", "related");
  const r = g.expand("F000", { depth: 1, maxNodes: 5, maxEdges: 10 });
  assert.ok(r.facts.length <= 5);
  assert.ok(!r.facts.some((f) => f.id === "F003"));
});


test("removeFact drops the node, its edges and its native index entry", () => {
  const g = new FactGraph();
  const a = { id: "FA", nativeId: "F001", statement: "依赖 F002", sourceUri: "u" };
  const b = { id: "FB", nativeId: "F002", statement: "F002 内容", sourceUri: "u" };
  g.addFact(a); g.addFact(b);
  assert.equal(g.requirements("FA").some((r) => r.id === "FB"), true);
  assert.equal(g.resolveRef(a, "F002"), "FB");
  assert.equal(g.removeFact("FB"), true);
  assert.equal(g.resolveRef(a, "F002"), "F002");
  assert.equal(g.get("FB"), null);
  assert.equal(g.removeFact("FB"), false);
});
