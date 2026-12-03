import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { select } from "../core/select/pipeline.mjs";
import { ContextKnowledge } from "../core/context/awareness.mjs";
import { necessityGate } from "../core/select/necessity.mjs";
import { assessBinding } from "../core/select/binding.mjs";
import { evidenceScore } from "../core/select/conflict.mjs";
import { groupTokens } from "../core/select/value.mjs";
import { bigramContainment } from "../core/util/text.mjs";

const root = process.cwd();
const payload = JSON.parse(fs.readFileSync(path.join(root, "eval/memory-gain-cases.json"), "utf8"));
const scope = payload.scope;
const baseConfig = normalizeConfig({
  mode: "active",
  scope: { project: "eval" },
  select: {
    groupGeneration: { enabled: true, maxSeeds: 4, maxSeedFacts: 2, maxGroups: 8 },
    knowledgeWeight: 0.2,
  },
  budgets: { maxTokensPerInjection: 600 },
});
baseConfig.scope.scopeUri = scope;
const lambda = baseConfig.select.lambdaToken;
const horizon = baseConfig.select.remainingRequests;
const rentOf = (tokens) => tokens * horizon * 0.25 * lambda;

function makeNeeds(item) {
  return item.needs.map((n) => createNeed({
    id: n.id, kind: "constraint", question: n.question, entities: n.entities,
    gap: { type: n.gap, description: n.gap }, blocking: true, step: 1, scopeUri: scope,
    structure: { focus: n.entities[0], requiredAttribute: n.entities[0], conditions: [], goal: n.question },
  }));
}

function factPool(item) {
  return item.facts.map((f) => ({ ...f, scopeUri: scope, sourceUri: f.sourceUri ?? scope + "cases.md" }));
}

function packSimple(sorted, config) {
  const picked = [];
  let tokens = 0;
  for (const f of sorted) {
    const t = groupTokens([f], config);
    if (tokens + t > config.budgets.maxTokensPerInjection) continue;
    picked.push(f); tokens += t;
  }
  return { picked, tokens };
}

function relevanceArm(item, needs, facts, config) {
  const selected = [];
  const selectedFacts = [];
  const trace = [];
  let tokens = 0;
  const claimed = new Set();
  let anyRelevant = false;
  for (const need of needs) {
    const ranked = facts
      .map((f) => ({ fact: f, relevance: bigramContainment(need.question, f.statement) }))
      .filter((r) => r.relevance >= config.select.minRelevance)
      .sort((a, b) => b.relevance - a.relevance || a.fact.statement.length - b.fact.statement.length);
    if (ranked.length) anyRelevant = true;
    const fresh = ranked.filter((r) => !claimed.has(r.fact.id)).map((r) => r.fact);
    const { picked, tokens: t } = packSimple(fresh, config);
    for (const f of picked) { claimed.add(f.id); selected.push(f.id); selectedFacts.push(f); }
    tokens += t;
    trace.push({ need: need.id, relevance: ranked.map((r) => ({ id: r.fact.id, value: Number(r.relevance.toFixed(4)) })), chosen: picked.map((f) => f.id), reason: picked.length ? null : "low_relevance" });
  }
  if (!selected.length) return { decision: "abstain", selected: [], selectedFacts: [], tokens: 0, reason: facts.length === 0 ? "no_candidates" : anyRelevant ? "over_group_budget" : "low_relevance", trace, groups: [] };
  return { decision: "inject", selected, selectedFacts, tokens, trace, groups: needs.map((n) => ({ need: n.id, facts: trace.find((t) => t.need === n.id)?.chosen ?? [] })) };
}

function gateArm(item, needs, facts, config, withContext) {
  const selected = [];
  const selectedFacts = [];
  const trace = [];
  const claimed = new Set();
  let tokens = 0;
  let contextKnowledge = null;
  const knownFactIds = new Set(item.knownFactIds ?? []);
  if (withContext) {
    const units = facts.filter((f) => knownFactIds.has(f.id)).map((f, i) => ({
      id: "ctx-" + i, seq: i + 1, sourceKind: "user", kind: "user",
      text: f.statement, visibility: "visible", assertionType: "assertion",
    }));
    contextKnowledge = new ContextKnowledge({ units });
  }
  for (const need of needs) {
    if (facts.length === 0) { trace.push({ need: need.id, gate: "no_candidates", chosen: [] }); continue; }
    const gate = necessityGate({ need, facts, config });
    if (!gate.ok) {
      trace.push({ need: need.id, gate: "gap_not_covered", chosen: [] });
      continue;
    }
    let covered = gate.covered.map((c) => ({ ...c, fact: c.fact }));
    if (withContext) {
      covered = covered.filter((c) => {
        const v = contextKnowledge.classify(c.fact, { need });
        c.context = v;
        if (v.state === "fully_known") return false;
        if (v.state === "outdated" && v.factOlder) return false;
        if (Number(v.increment ?? 1) <= 0) return false;
        return true;
      });
    }
    covered.sort((a, b) => (b.confidence - a.confidence) || (evidenceScore(b.fact.evidenceLevel) - evidenceScore(a.fact.evidenceLevel)) || (a.fact.statement.length - b.fact.statement.length) || (assessBinding({ need, fact: b.fact }).score - assessBinding({ need, fact: a.fact }).score));
    const fresh = covered.filter((c) => !claimed.has(c.fact.id));
    if (!fresh.length) { trace.push({ need: need.id, gate: "already_selected", chosen: [] }); continue; }
    const top = fresh.slice(0, 1).map((c) => c.fact);
    const { picked, tokens: t } = packSimple(top, config);
    if (!picked.length) { trace.push({ need: need.id, gate: "over_group_budget", chosen: [] }); continue; }
    for (const f of picked) { claimed.add(f.id); selected.push(f.id); selectedFacts.push(f); }
    tokens += t;
    trace.push({ need: need.id, gate: withContext ? "context" : "necessity", chosen: picked.map((f) => f.id), candidates: covered.map((c) => ({ id: c.fact.id, confidence: c.confidence, context: c.context?.state ?? null })) });
  }
  if (!selected.length) return { decision: "abstain", selected: [], selectedFacts: [], tokens: 0, reason: trace.find((t) => t.chosen.length === 0)?.gate ?? "no_candidates", trace, groups: [] };
  return { decision: "inject", selected, selectedFacts, tokens, trace, groups: needs.map((n) => ({ need: n.id, facts: trace.find((t) => t.need === n.id)?.chosen ?? [] })) };
}

function productionArm(item, needs, facts, config) {
  const graph = new FactGraph();
  for (const f of facts) graph.addFact(f);
  const knownFactIds = new Set(item.knownFactIds ?? []);
  let contextKnowledge = null;
  if (knownFactIds.size) {
    const units = facts.filter((f) => knownFactIds.has(f.id)).map((f, i) => ({
      id: "ctx-" + i, seq: i + 1, sourceKind: "user", kind: "user",
      text: f.statement, visibility: "visible", assertionType: "assertion",
    }));
    contextKnowledge = new ContextKnowledge({ units });
  }
  const selection = select({
    needs,
    candidatesFor: () => facts,
    graph,
    runtimeFacts: { platform: process.platform, scopeUri: scope, knownFactIds, contextKnowledge },
    config,
  });
  const selected = [...new Set(selection.groups.flatMap((g) => g.facts.map((f) => f.id)))];
  return {
    decision: selection.decision, selected, selectedFacts: selection.groups.flatMap((g) => g.facts), tokens: selection.used,
    reason: selection.abstained[0]?.reason ?? selection.rejected[0]?.reason ?? null,
    groups: selection.groups.map((g) => ({ need: g.need.id, facts: g.facts.map((f) => f.id), tokens: g.score.tokens, rank: g.score.rank, components: g.score.components, knowledgeGain: g.score.knowledgeGain, contextStates: g.contextStates })),
    trace: { abstained: selection.abstained, rejected: selection.rejected },
  };
}

const rows = [];
for (const item of payload.items) {
  const facts = factPool(item);
  const needs = makeNeeds(item);
  const arms = {
    G0_relevance: relevanceArm(item, needs, facts, baseConfig),
    G1_necessity: gateArm(item, needs, facts, baseConfig, false),
    G2_context: gateArm(item, needs, facts, baseConfig, true),
    G3_gain: productionArm(item, needs, facts, baseConfig),
  };
  const expected = item.expected;
  const row = { id: item.id, category: item.category, expected, arms: {} };
  for (const [name, arm] of Object.entries(arms)) {
    const failures = [];
    if (arm.decision !== expected.decision) failures.push("decision:" + arm.decision + "!=" + expected.decision);
    for (const id of expected.facts ?? []) if (!arm.selected.includes(id)) failures.push("missing:" + id);
    for (const id of expected.forbidden ?? []) if (arm.selected.includes(id)) failures.push("forbidden:" + id);
    if (arm.tokens > baseConfig.budgets.maxTokensPerInjection) failures.push("budget_exceeded");
    if (expected.reason && arm.decision === "abstain") {
      const want = expected.reason;
      const got = arm.reason;
      if (want === "over_group_budget" && got !== want) failures.push("reason:" + got + "!=" + want);
      if (want === "no_candidates" && got !== want) failures.push("reason:" + got + "!=" + want);
    }
    const extra = arm.selected.filter((id) => !(expected.facts ?? []).includes(id));
    const minimal = expected.decision === "inject" && (expected.facts ?? []).every((id) => arm.selected.includes(id)) && extra.length === 0;
    row.arms[name] = {
      ...arm,
      extra, minimalSufficient: minimal,
      rent: rentOf(arm.tokens),
      pass: failures.length === 0,
      failures,
    };
  }
  rows.push(row);
}

const armsSummary = {};
for (const name of ["G0_relevance", "G1_necessity", "G2_context", "G3_gain"]) {
  const list = rows.map((r) => r.arms[name]);
  const totalTokens = list.reduce((n, a) => n + a.tokens, 0);
  const inject = list.filter((a) => a.decision === "inject").length;
  const minSufficient = list.filter((a) => a.minimalSufficient).length;
  const expectedFacts = rows.reduce((n, r) => n + (r.expected.facts ?? []).length, 0);
  const retained = rows.reduce((n, r) => n + (r.expected.facts ?? []).filter((id) => r.arms[name].selected.includes(id)).length, 0);
  armsSummary[name] = {
    pass: list.filter((a) => a.pass).length,
    correctSelection: list.filter((a) => a.pass).length,
    inject, abstain: list.filter((a) => a.decision === "abstain").length,
    minimalSufficient: minSufficient,
    necessaryFactsRetained: retained,
    necessaryFactsTotal: expectedFacts,
    necessaryRetentionRate: expectedFacts ? retained / expectedFacts : 1,
    tokens: totalTokens,
    rent: rentOf(totalTokens),
    perSuccessRent: list.filter((a) => a.pass).length ? rentOf(totalTokens) / list.filter((a) => a.pass).length : null,
    byCategory: Object.fromEntries([...new Set(rows.map((r) => r.category))].map((cat) => {
      const sub = rows.filter((r) => r.category === cat).map((r) => r.arms[name]);
      return [cat, { total: sub.length, pass: sub.filter((a) => a.pass).length, tokens: sub.reduce((n, a) => n + a.tokens, 0) }];
    })),
  };
}
const summary = { cases: rows.length, arms: armsSummary, lambdaToken: lambda, horizonRequests: horizon };
const result = {
  schemaVersion: 1, kind: "memory-gain-causal-ablation-v1",
  generatedAt: new Date().toISOString(),
  dataset: "eval/memory-gain-cases.json",
  labelSource: payload.labelSource,
  note: "Fixed synthetic candidate pools. G0 relevance only, G1 +necessity gate, G2 +context awareness, G3 production Memory Gain with dependency closure and multi-group. No real model; task-success arm is separate.",
  summary, rows,
};
const outJson = path.join(root, "eval/results/memory-gain-ablation.json");
const outMd = path.join(root, "eval/results/memory-gain-ablation.md");
fs.mkdirSync(path.dirname(outJson), { recursive: true });
fs.writeFileSync(outJson, JSON.stringify(result, null, 2) + "\n");
const md = ["# Memory Gain causal ablation (E5)", "", "Fixed 40-case candidate pools; assistant_curated labels; not Task Success.", "", "| arm | pass | inject | minimal | necessary retained | tokens | rent | rent/success |", "|---|---:|---:|---:|---:|---:|---:|---:|"];
for (const [name, a] of Object.entries(armsSummary)) md.push("| " + name + " | " + a.pass + "/" + rows.length + " | " + a.inject + " | " + a.minimalSufficient + " | " + a.necessaryFactsRetained + "/" + a.necessaryFactsTotal + " | " + a.tokens + " | " + a.rent.toFixed(4) + " | " + (a.perSuccessRent == null ? "n/a" : a.perSuccessRent.toFixed(4)) + " |");
md.push("", "G0 uses a fixed relevance threshold; G1 adds the necessity/grounding gate and picks one fact per need; G2 adds visible-context classification; G3 is the production selector with dependency closure, multi-group generation and knowledge gain.", "");
fs.writeFileSync(outMd, md.join("\n"));
const bytes = fs.readFileSync(outJson);
console.log(JSON.stringify({ summary, sha256: crypto.createHash("sha256").update(bytes).digest("hex").toUpperCase(), bytes: bytes.length }, null, 2));
for (const r of rows) for (const [name, a] of Object.entries(r.arms)) if (!a.pass) console.log("FAIL", r.id, r.category, name, JSON.stringify(a.failures), "selected", JSON.stringify(a.selected), "reason", a.reason);
