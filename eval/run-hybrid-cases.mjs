import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { select } from "../core/select/pipeline.mjs";
import { mergeRanked } from "../core/retrieval/rank.mjs";
import { sha256 } from "../core/util/hash.mjs";

const root = resolve(import.meta.dirname, "..");
const snapshotPath = resolve(root, process.env.EVAL_CASE_SNAPSHOT ?? join("eval", "frozen", "hybrid-cases-20261130.json"));
const outName = process.env.EVAL_RESULT_NAME ?? "hybrid-cases-arbitration";
const snapshot = JSON.parse(readFileSync(snapshotPath, "utf8"));
const baseConfig = normalizeConfig({ mode: "active", scope: { project: "eval" }, retrieval: { route: "find", maxTopics: 5 }, select: { coverageMode: "inferred" }, openviking: { apiKey: "eval" }, audit: { dir: "state/eval" } });
baseConfig.scope.scopeUri = snapshot.scopeUri;
const factById = new Map();
function graphFor(facts) {
  const g = new FactGraph();
  for (const f of facts) { g.addFact(f); if (!factById.has(f.id)) factById.set(f.id, f); }
  return g;
}
function judge(task, facts) {
  const need = createNeed({ id: "n-" + task.id, kind: task.needKind, question: task.question, entities: task.entities, gap: { type: task.gapType, description: task.gapType }, blocking: true, step: 1, scopeUri: snapshot.scopeUri });
  const graph = graphFor(facts);
  const s = select({ needs: [need], candidatesFor: () => facts, graph, runtimeFacts: { platform: process.platform, scopeUri: snapshot.scopeUri, knownFactIds: new Set() }, config: baseConfig });
  const selected = [...new Set((s.groups ?? []).flatMap((g) => (g.facts ?? []).map((f) => f.id)))];
  const expectedHit = selected.some((id) => task.expectedFacts.includes(id));
  const acceptableHit = selected.some((id) => (task.acceptableFactIds?.length ? task.acceptableFactIds : task.expectedFacts).includes(id));
  const answer = String(task.answer ?? "").trim();
  const answerHit = Boolean(answer) && selected.some((id) => String(factById.get(id)?.statement ?? "").includes(answer));
  const group = s.groups?.[0] ?? null;
  return {
    decision: s.decision === "inject" ? "inject" : "abstain", selected, expectedHit, acceptableHit, answerHit,
    tokens: (s.groups ?? []).reduce((n, g) => n + Number(g.score?.tokens ?? 0), 0),
    facts: selected.map((id) => { const f = factById.get(id); return { id, statement: f?.statement ?? "", sourceUri: f?.sourceUri ?? null, nativeId: f?.nativeId ?? null }; }),
    reason: s.decision === "inject" ? "selected_group" : (s.abstained?.[0]?.reason ?? "no_feasible_group"),
    group: group ? { score: group.score, semantics: group.semantics, seedIds: group.seedIds, contextStates: group.contextStates } : null,
    rejectedGroups: (s.rejected ?? []).slice(0, 5).map((g) => ({ reason: g.reason ?? null, factIds: (g.facts ?? []).map((f) => f.id) })),
    candidates: facts.length
  };
}
function dedupe(facts) { const seen = new Set(); return facts.filter((f) => f && !seen.has(f.id) && seen.add(f.id)); }
const rows = [];
for (const task of snapshot.rows) {
  const topicFacts = dedupe(task.topic.facts);
  const factFacts = dedupe(task.fact.facts);
  const merged = mergeRanked(topicFacts, factFacts, { max: 200, need: { question: task.question, entities: task.entities, structure: { focus: task.entities?.[0] ?? null } }, decisionFrame: null, config: baseConfig });
  const arms = {
    topic5: judge(task, topicFacts),
    fact64: judge(task, factFacts),
    topic5_fact64: judge(task, merged)
  };
  rows.push({
    id: task.id, question: task.question, expectedDecision: task.expectedDecision, expectedFacts: task.expectedFacts,
    acceptableFactIds: task.acceptableFactIds, answer: task.answer,
    topic: { topics: task.topic.topics, excludedTopicUris: task.topic.excludedTopicUris, facts: topicFacts.length, error: task.topic.error, ms: task.topic.ms },
    fact: { facts: factFacts.length, error: task.fact.error, ms: task.fact.ms, expectedRanks: task.expectedFacts.map((id) => ({ id, rank: task.fact.rows.findIndex((r) => r.id === id) + 1 })) },
    arms
  });
}
const summary = {};
for (const arm of ["topic5", "fact64", "topic5_fact64"]) {
  const positives = rows.filter((r) => r.expectedDecision === "inject");
  const injected = rows.filter((r) => r.arms[arm].decision === "inject");
  const hit = (r) => r.arms[arm].selected.some((id) => r.expectedFacts.includes(id));
  summary[arm] = {
    decisions: rows.length, inject: injected.length, abstain: rows.length - injected.length,
    expectedFactSelected: positives.filter(hit).length, expectedFactRate: +(positives.filter(hit).length / positives.length).toFixed(4),
    answerHit: rows.filter((r) => r.arms[arm].answerHit).length, answerHitRate: +(rows.filter((r) => r.arms[arm].answerHit).length / rows.length).toFixed(4),
    expectedFactSelectedAll: rows.filter(hit).length,
    injectionPrecision: injected.length ? +(injected.filter((r) => r.expectedDecision === "inject").length / injected.length).toFixed(4) : null,
    tokens: rows.reduce((n, r) => n + r.arms[arm].tokens, 0),
    avgCandidates: +(rows.reduce((n, r) => n + r.arms[arm].candidates, 0) / rows.length).toFixed(2),
    p50TopicMs: null,
    failures: rows.filter((r) => r.arms[arm].decision === "inject" && !hit(r)).map((r) => r.id)
  };
}
const outDir = resolve(root, "eval", "results"); mkdirSync(outDir, { recursive: true });
const payload = { schemaVersion: 1, kind: "hybrid-case-arbitration-v1", generatedAt: new Date().toISOString(), snapshot: { path: snapshotPath.replaceAll("\\", "/"), sha256: sha256(readFileSync(snapshotPath, "utf8")), tasksSha256: snapshot.tasksSha256, factsSha256: snapshot.factsSha256 }, arms: ["topic5", "fact64", "topic5_fact64"], summary, rows };
writeFileSync(join(outDir, outName + ".json"), JSON.stringify(payload, null, 2) + "\n");
console.log(JSON.stringify({ out: join(outDir, outName + ".json"), sha256: sha256(readFileSync(join(outDir, outName + ".json"))), summary }, null, 2));
