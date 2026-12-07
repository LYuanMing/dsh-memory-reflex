
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { NeedDetector } from "../core/need/detector.mjs";
import { select } from "../core/select/pipeline.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { extractEntities, inferGapKinds } from "../core/facts/parser.mjs";
import { necessityGate } from "../core/select/necessity.mjs";
import { assessGrounding } from "../core/select/grounding.mjs";
import { assessP3Uncertainty } from "../core/select/p3-uncertainty.mjs";

const root = resolve(import.meta.dirname, "..");
const cases = JSON.parse(readFileSync(resolve(root, "docs/P4_NEXT_SEMANTIC_CASES.json"), "utf8")).cases;
const cfg = normalizeConfig({ mode: "shadow", scope: { scopeUri: "viking://user/admin/memories/topics/test-project/" }, decision: { enabled: false } });
function fact(c) {
  return {
    ...c,
    revision: c.revision ?? "next-r1",
    native: true,
    conditions: c.conditions ?? [],
    exceptions: c.exceptions ?? [],
    answersGap: inferGapKinds(c.statement, c.tags ?? []),
    answersGapSource: "inferred",
    entities: extractEntities(c.statement),
    relations: [], requires: [],
    scopeUri: "viking://user/admin/memories/topics/test-project/",
    docRevision: "next-doc-1", fetchedAt: 0
  };
}
for (const c of cases) {
  const state = {
    needs: new Map(), facts: new Map(), injections: new Map(), step: 1, epoch: 0,
    turnNewNeeds: 0, nextId: (p) => p + "-1", decisionFrame: null,
    taskSummary: c.taskContext, entities: new Set()
  };
  const detector = new NeedDetector({ config: cfg, logger: () => {} });
  const admitted = detector.detectAndAdmit({ type: "user-message", text: c.taskContext, entities: extractEntities(c.taskContext), question: c.taskContext, confidence: 0.8 }, state);
  const facts = (c.candidates ?? []).map(fact);
  for (const f of facts) state.facts.set(f.id, f);
  const graph = new FactGraph({});
  for (const f of facts) graph.addFact(f);
  const candidates = new Map(admitted.map((n) => [n.id, facts]));
  const decision = select({ needs: admitted, candidatesFor: (id) => candidates.get(id) ?? [], graph, runtimeFacts: { now: Date.now(), taskText: c.taskContext, scopeUri: "viking://user/admin/memories/topics/test-project/", platform: process.platform }, config: cfg });
  console.log("===", c.id, c.sourceKind);
  console.log("needs", admitted.length, admitted.map((n) => n.gap.type + ":" + (n.structure?.focus ?? "") + "/" + (n.structure?.requiredAttribute ?? "")).join(" | "));
  const unc = assessP3Uncertainty({ decision, needs: admitted, candidatesFor: () => facts, config: cfg, runtimeFacts: { now: Date.now(), taskText: c.taskContext, scopeUri: "viking://user/admin/memories/topics/test-project/", platform: process.platform } });
  console.log("uncertainty", unc.trigger, JSON.stringify(unc.cases));
  console.log("decision", decision.decision, "groups", JSON.stringify(decision.groups.map(g=>({need:g.need?.id,facts:g.facts.map(f=>f.id),validity:g.facts.map(f=>f.knowledgeValidity?.status)}))), "abstained", JSON.stringify(decision.abstained));
  for (const n of admitted) {
    const gate = necessityGate({ need: n, facts, config: cfg });
    console.log(" gate", gate.ok, gate.reason, "covered", gate.covered.map((x) => x.fact.id + ":" + x.method + ":" + x.confidence.toFixed(2)).join(","));
    console.log(" rejected", gate.rejected.map((x) => x.fact.id + ":" + x.reason + (x.grounding?.reason ? "/" + x.grounding.reason : "") + ":rel" + (x.relevance ?? "")).join(" | "));
    for (const f of facts) {
      const g = assessGrounding({ need: n, fact: f });
      console.log("  ground", f.id, g.ok, g.reason ?? g.method, "ans", JSON.stringify(f.answersGap));
    }
  }
}