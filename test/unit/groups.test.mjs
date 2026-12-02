import test from "node:test";
import assert from "node:assert/strict";
import { generateGroupCandidates } from "../../core/select/groups.mjs";
import { select } from "../../core/select/pipeline.mjs";
import { FactGraph } from "../../core/graph/index.mjs";
import { makeConfig, makeFact, makeNeed } from "../helpers.mjs";
import { ContextKnowledge } from "../../core/context/awareness.mjs";

const cfg = makeConfig();
const f1 = makeFact({ id: "F201", statement: "烧录需要串口 COM15。", answersGap: ["condition"], entities: ["COM15"] });
const f2 = makeFact({ id: "F202", statement: "烧录还需要将波特率设为 115200。", answersGap: ["condition"], entities: ["115200"] });
const need = makeNeed({ id: "need-g", question: "烧录需要什么串口和波特率", entities: ["COM15", "115200"], gap: { type: "condition", description: "串口和波特率" } });
const covered = [{ fact: f1, confidence: 0.9, method: "grounded:condition" }, { fact: f2, confidence: 0.8, method: "grounded:condition" }];

function graph() {
  const g = new FactGraph();
  g.addFacts([f1, f2]);
  return g;
}

test("group generation no longer sees only the first seed", () => {
  const out = generateGroupCandidates({
    need, covered, graph: graph(),
    runtimeFacts: { platform: process.platform, scopeUri: cfg.scope.scopeUri },
    config: cfg, claimed: new Set(), gapCoverage: 0.9
  });
  assert.ok(out.seedCount > 1);
  assert.ok(out.groups.some((g) => g.facts.length === 2));
  assert.ok(out.groups.every((g, i, a) => i === 0 || a[i - 1].score.rank >= g.score.rank));
});

test("a group whose facts are all already visible is rejected, not injected", () => {
  const out = generateGroupCandidates({
    need, covered, graph: graph(),
    runtimeFacts: { platform: process.platform, scopeUri: cfg.scope.scopeUri, contextKnowledge: { classify: () => ({ state: "fully_known", increment: 0 }) } },
    config: cfg, claimed: new Set(), gapCoverage: 0.9
  });
  assert.equal(out.groups.length, 0);
  assert.ok(out.rejected.some((r) => r.reason === "fully_known_context"));
});

test("pipeline abstains with fully_known_context instead of injecting a known fact", () => {
  const out = select({
    needs: [need], candidatesFor: () => [f1, f2], graph: graph(),
    runtimeFacts: {
      platform: process.platform, scopeUri: cfg.scope.scopeUri,
      contextKnowledge: { classify: () => ({ state: "fully_known", increment: 0 }) }
    },
    config: cfg
  });
  assert.equal(out.decision, "abstain");
  assert.ok(out.abstained.some((a) => a.reason === "fully_known_context"));
});

test("pipeline still injects when at least one fact is novel", () => {
  const out = select({
    needs: [need], candidatesFor: () => [f1, f2], graph: graph(),
    runtimeFacts: { platform: process.platform, scopeUri: cfg.scope.scopeUri },
    config: cfg
  });
  assert.equal(out.decision, "inject");
  assert.ok(out.groups.length >= 1);
});

test("two needs cannot claim the same novel fact", () => {
  const needB = { ...need, id: "need-g2" };
  const out = select({
    needs: [need, needB], candidatesFor: () => [f1], graph: graph(),
    runtimeFacts: { platform: process.platform, scopeUri: cfg.scope.scopeUri },
    config: cfg
  });
  assert.equal(out.groups.length, 1);
  assert.ok(out.abstained.some((a) => a.need === "need-g2" && (a.reason === "already_selected" || a.reason === "already_injected")));
});

test("an outdated value is not injected when the current value is already visible", () => {
  const oldFact = makeFact({ id: "F-old", statement: "v4.0 timeout 默认值是 600。", answersGap: ["parameter"], entities: ["timeout"], validFrom: 100, sourceOrder: 1 });
  const newFact = makeFact({ id: "F-new", statement: "v4.1 timeout 默认值是 900。", answersGap: ["parameter"], entities: ["timeout"], validFrom: 200, sourceOrder: 2 });
  const g = new FactGraph(); g.addFact(oldFact); g.addFact(newFact);
  const contextKnowledge = new ContextKnowledge({ units: [{ seq: 1, text: "v4.1 timeout 默认值是 900", sourceKind: "assistant" }] });
  for (const candidates of [[oldFact], [newFact], [oldFact, newFact]]) {
    const out = select({ needs: [need], candidatesFor: () => candidates, graph: g, runtimeFacts: { platform: process.platform, scopeUri: cfg.scope.scopeUri, contextKnowledge }, config: cfg });
    assert.equal(out.decision, "abstain", "candidates=" + candidates.map((f) => f.id));
    assert.equal(out.groups.length, 0);
  }
});

test("a tight injection budget rejects the group instead of truncating it", () => {
  const tight = makeConfig({ budgets: { maxTokensPerInjection: 400 } });
  const longFact = makeFact({ id: "F-long", statement: "烧录需要串口 COM15。" + "补充说明".repeat(300), answersGap: ["condition"], entities: ["COM15"] });
  const out = select({
    needs: [need], candidatesFor: () => [longFact], graph: (() => { const g = new FactGraph(); g.addFact(longFact); return g; })(),
    runtimeFacts: { platform: process.platform, scopeUri: cfg.scope.scopeUri },
    config: tight
  });
  assert.equal(out.decision, "abstain");
  assert.ok(out.rejected.length > 0);
});

test("a partially known group injects only the missing fact", () => {
  const ctx = { classify: (fact) => fact.id === f1.id ? { state: "fully_known", increment: 0 } : { state: "unknown", increment: 1 } };
  const out = select({
    needs: [need], candidatesFor: () => [f1, f2], graph: graph(),
    runtimeFacts: { platform: process.platform, scopeUri: cfg.scope.scopeUri, contextKnowledge: ctx },
    config: cfg
  });
  assert.equal(out.decision, "inject");
  const ids = out.groups.flatMap((g) => g.facts.map((f) => f.id));
  assert.ok(!ids.includes(f1.id));
  assert.ok(ids.includes(f2.id));
});

test("a known dependency is not injected again but stays in the closure record", () => {
  const seed = makeFact({ id: "F301", statement: "烧录需要串口 COM15，依赖 F302。", answersGap: ["condition"], entities: ["COM15"], requires: [{ id: "F302", kind: "required_condition" }] });
  const dep = makeFact({ id: "F302", statement: "串口配置为 COM15。", answersGap: ["condition"], entities: ["COM15"] });
  const g = new FactGraph(); g.addFacts([seed, dep]);
  const out = select({
    needs: [need], candidatesFor: () => [seed], graph: g,
    runtimeFacts: { platform: process.platform, scopeUri: cfg.scope.scopeUri, knownFactIds: new Set(["F302"]), knownFactRevisions: new Map() },
    config: cfg
  });
  assert.equal(out.decision, "inject");
  assert.deepEqual(out.groups[0].facts.map((f) => f.id), ["F301"]);
  assert.ok(out.groups[0].knownDependencies.some((f) => f.id === "F302"));
});

test("packing honours rank when two groups have different knowledge gain", async () => {
  const { packGroups } = await import("../../core/select/pack.mjs");
  const out = packGroups({
    groups: [
      { need: { id: "n1" }, facts: [f1], score: { v: 0.9, rank: 0.9, tokens: 100 } },
      { need: { id: "n2" }, facts: [f2], score: { v: 0.5, rank: 1.2, tokens: 100 } }
    ],
    config: cfg
  });
  assert.deepEqual(out.chosen.map((g) => g.need.id), ["n2", "n1"]);
});

test("a newer update outranks an older readback for the same attribute", () => {
  const oldFact = makeFact({
    id: "F-old-timeout",
    statement: "配置回读（服务同一加载路径）：max_concurrent=2 / timeout=900 / file_chars=12000 / batch=25 全部命中。",
    answersGap: ["parameter"], entities: ["配置回读"], sourceOrder: 15
  });
  const newFact = makeFact({
    id: "F-new-timeout",
    statement: "timeout 900 → 300，重试 1 → 2。",
    answersGap: ["parameter"], entities: ["timeout"], sourceOrder: 67
  });
  const timeoutNeed = makeNeed({
    id: "need-timeout",
    question: "配置回读 timeout 的值是多少？",
    entities: ["配置回读"],
    gap: { type: "parameter", description: "timeout" },
    structure: { focus: "timeout", requiredAttribute: "parameter" }
  });
  const g = new FactGraph();
  g.addFacts([oldFact, newFact]);
  const out = generateGroupCandidates({
    need: timeoutNeed,
    covered: [
      { fact: oldFact, confidence: 0.9, method: "grounded:parameter" },
      { fact: newFact, confidence: 0.9, method: "grounded:parameter" }
    ],
    graph: g,
    runtimeFacts: { platform: process.platform, scopeUri: cfg.scope.scopeUri },
    config: cfg, claimed: new Set(), gapCoverage: 0.9
  });
  assert.ok(out.groups.length > 0);
  assert.deepEqual(out.groups[0].facts.map((f) => f.id), ["F-new-timeout"]);
});

test("a group whose facts are all outdated is rejected as outdated_context", () => {
  const out = generateGroupCandidates({
    need, covered, graph: graph(),
    runtimeFacts: {
      platform: process.platform, scopeUri: cfg.scope.scopeUri,
      contextKnowledge: { classify: () => ({ state: "outdated", increment: 0, factOlder: true }) }
    },
    config: cfg, claimed: new Set(), gapCoverage: 0.9
  });
  assert.equal(out.groups.length, 0);
  assert.ok(out.rejected.some((r) => r.reason === "outdated_context"), JSON.stringify(out.rejected));
});

test("a fact whose condition the task negates is not injected", () => {
  const fact = makeFact({
    id: "F203",
    statement: "OpenViking 的 max_concurrent：2（默认值）。",
    conditions: ["启用 VLM"],
    answersGap: ["parameter"],
    entities: ["OpenViking", "max_concurrent"]
  });
  const vlmNeed = makeNeed({
    id: "need-vlm", question: "我们当前没有启用 VLM，OpenViking 的 max_concurrent 默认值是多少？",
    entities: ["OpenViking", "max_concurrent"], gap: { type: "parameter", description: "max_concurrent" }
  });
  const g = new FactGraph();
  g.addFact(fact);
  const out = generateGroupCandidates({
    need: vlmNeed,
    covered: [{ fact, confidence: 0.9, method: "grounded:parameter" }],
    graph: g,
    runtimeFacts: { platform: process.platform, scopeUri: cfg.scope.scopeUri, taskText: vlmNeed.question },
    config: cfg, claimed: new Set(), gapCoverage: 0.9
  });
  assert.equal(out.groups.length, 0);
  const rejected = out.rejected.find((r) => r.reason === "not_applicable");
  assert.ok(rejected);
  assert.ok(rejected.details.some((d) => d.reason === "condition_negated"), JSON.stringify(rejected));
});
