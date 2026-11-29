import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { createNeed } from "../core/need/model.mjs";
import { select } from "../core/select/pipeline.mjs";
import { ContextKnowledge } from "../core/context/awareness.mjs";
import { generateGroupCandidates } from "../core/select/groups.mjs";

const root = resolve(import.meta.dirname, "..");
const scopeUri = "viking://user/admin/memories/topics/memory-gain/";
const config = normalizeConfig({ mode: "active", scope: { project: "eval" }, select: { groupGeneration: { enabled: true, maxSeeds: 4, maxSeedFacts: 2, maxGroups: 8 }, knowledgeWeight: 0.2 }, budgets: { maxTokensPerInjection: 600 } });
config.scope.scopeUri = scopeUri;
const base = (id, statement, extra = {}) => ({
  id, nativeId: id, uri: scopeUri + "scenario.md", scopeUri, sourceUri: scopeUri + "scenario.md", docRevision: "r1",
  statement, revision: "r1", evidenceLevel: "verified", evidenceTags: ["已验证"], answersGap: ["parameter"],
  entities: ["topK"], confidence: 0.9, sourceOrder: 1, assertionType: "assertion", status: "active", ...extra
});
const need = (id, question, entities, gap = "parameter") => createNeed({ id, kind: "constraint", question, entities, gap: { type: gap, description: gap }, blocking: true, step: 1, scopeUri });
const graphOf = (...facts) => { const g = new FactGraph(); for (const f of facts) g.addFact(f); return g; };
const rows = [];
const run = (id, description, { needs, facts, candidates = null, contextKnowledge = null, cfg = config }) => {
  const graph = graphOf(...facts);
  const selection = select({ needs, candidatesFor: (needId) => candidates?.[needId] ?? facts, graph, runtimeFacts: { platform: process.platform, scopeUri, contextKnowledge }, config: cfg });
  const selected = [...new Set(selection.groups.flatMap((g) => g.facts.map((f) => f.id)))];
  rows.push({ id, description, decision: selection.decision, selected, abstained: selection.abstained.map((a) => ({ need: a.need, reason: a.reason })), groups: selection.groups.length, tokens: selection.groups.reduce((n, g) => n + (g.score?.tokens ?? 0), 0) });
};

const fTopK = base("F-topk", "配置 topK 默认值是 5。", { entities: ["topK"] });
const fTimeout = base("F-timeout", "配置 timeoutMs 默认值是 3000。", { entities: ["timeoutMs"] });
run("MG1-multi-need", "two needs compete for the same fact; it must be claimed once", { needs: [need("n1", "topK 应设为多少？", ["topK"]), need("n2", "topK 配置是多少？", ["topK"])], facts: [fTopK] });

const fLong = base("F-long", "配置 topK 默认值是 5。" + "补充说明".repeat(300), { entities: ["topK"] });
run("MG2-tight-budget", "a group over the injection budget is rejected instead of truncated", { needs: [need("n3", "topK 应设为多少？", ["topK"])], facts: [fLong] });

const fTopKMax = base("F-topk-max", "配置 topK 上限是 20。", { entities: ["topK"] });
const ctx = new ContextKnowledge({ units: [{ id: "u1", seq: 1, sourceKind: "user", kind: "user", text: "配置 topK 默认值是 5。", visibility: "visible", assertionType: "assertion" }] });
const knownGroup = generateGroupCandidates({
  need: need("n4", "topK 的默认值和上限分别是多少？", ["topK"]),
  covered: [{ fact: fTopK, confidence: 0.9, method: "grounded:parameter" }, { fact: fTopKMax, confidence: 0.8, method: "grounded:parameter" }],
  graph: graphOf(fTopK, fTopKMax), runtimeFacts: { platform: process.platform, scopeUri, contextKnowledge: ctx }, config, claimed: new Set()
});
rows.push({ id: "MG3-known-overlap", description: "in a candidate group, a fully known fact is removed while a novel sibling remains", groups: knownGroup.groups.length, selected: [...new Set(knownGroup.groups.flatMap((g) => g.facts.map((f) => f.id)))], knownFacts: knownGroup.groups.flatMap((g) => g.knownFacts.map((f) => f.id)), rejected: knownGroup.rejected.map((r) => r.reason) });

const fDep = base("F-dep", "调整 topK 依赖 F002。", { entities: ["topK"], nativeId: "F001" });
const fBase = base("F-base", "串口配置使用 COM15。", { entities: ["COM15"], answersGap: ["condition"], nativeId: "F002" });
const depGraph = graphOf(fDep, fBase);
const depGroup = generateGroupCandidates({
  need: need("n5", "调整 topK 前需要先读取什么配置？", ["topK"]),
  covered: [{ fact: fDep, confidence: 0.9, method: "grounded:parameter" }],
  graph: depGraph, runtimeFacts: { platform: process.platform, scopeUri }, config, claimed: new Set()
});
rows.push({ id: "MG4-dependency-closure", description: "a required dependency is closed into the group before scoring", groups: depGroup.groups.length, selected: [...new Set(depGroup.groups.flatMap((g) => g.facts.map((f) => f.id)))], closureFacts: depGroup.groups.flatMap((g) => g.closureFacts.map((f) => f.id)), rejected: depGroup.rejected.map((r) => r.reason) });

const seedGraph = graphOf(fTopK, fTimeout);
const gen = generateGroupCandidates({ need: need("n6", "topK 和 timeoutMs 的默认值是什么？", ["topK", "timeoutMs"]), covered: [{ fact: fTopK, confidence: 0.9, method: "grounded:parameter" }, { fact: fTimeout, confidence: 0.8, method: "grounded:parameter" }], graph: seedGraph, runtimeFacts: { platform: process.platform, scopeUri }, config, claimed: new Set() });
rows.push({ id: "MG5-group-enumeration", description: "selector enumerates groups beyond the single first seed", decision: "enumerated", groups: gen.groups.length, groupSizes: gen.groups.map((g) => g.facts.length), seedCount: gen.seedCount, topScore: gen.groups[0]?.score ?? null });

const legacy = structuredClone(config); legacy.select.groupGeneration = { enabled: false, maxSeeds: 1, maxSeedFacts: 1, maxGroups: 1 }; legacy.select.seedCap = 1;
const legacySel = select({ needs: [need("n7", "topK 和 timeoutMs 的默认值是什么？", ["topK", "timeoutMs"])], candidatesFor: () => [fTopK, fTimeout], graph: graphOf(fTopK, fTimeout), runtimeFacts: { platform: process.platform, scopeUri }, config: legacy });
const groupedSel = select({ needs: [need("n8", "topK 和 timeoutMs 的默认值是什么？", ["topK", "timeoutMs"])], candidatesFor: () => [fTopK, fTimeout], graph: graphOf(fTopK, fTimeout), runtimeFacts: { platform: process.platform, scopeUri }, config });
rows.push({ id: "MG6-seed-cap", description: "group generation changes the candidate comparison path", legacySelected: legacySel.groups.flatMap((g) => g.facts.map((f) => f.id)), groupedSelected: groupedSel.groups.flatMap((g) => g.facts.map((f) => f.id)) });

const empty = select({ needs: [need("n9", "topK 应设为多少？", ["topK"])], candidatesFor: () => [], graph: new FactGraph(), runtimeFacts: { platform: process.platform, scopeUri }, config });
rows.push({ id: "MG7-empty-set", description: "an empty candidate set abstains rather than inventing facts", decision: empty.decision, reason: empty.abstained[0]?.reason ?? null, selected: [] });

const report = { schemaVersion: 1, kind: "memory-gain-scenarios-v1", generatedAt: new Date().toISOString(), scopeUri, config: { groupGeneration: config.select.groupGeneration, knowledgeWeight: config.select.knowledgeWeight }, rows, limitations: ["Synthetic control scenarios, not a human-labelled benchmark.", "The selector is deterministic; scenario results show mechanism behaviour, not task success."] };
mkdirSync(resolve(root, "eval", "results"), { recursive: true });
const out = resolve(root, "eval", "results", "memory-gain-scenarios-v1.json");
writeFileSync(out, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
