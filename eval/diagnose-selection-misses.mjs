import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { select, } from "../core/select/pipeline.mjs";
import { necessityGate } from "../core/select/necessity.mjs";
import { assessGrounding, primaryEntity } from "../core/select/grounding.mjs";
import { scoreGroup, groupTokens } from "../core/select/value.mjs";
import { rankFact, mergeRanked } from "../core/retrieval/rank.mjs";
import { bigramContainment } from "../core/util/text.mjs";
import { OpenVikingClient } from "../core/retrieval/client.mjs";
import { parseTopicsDocument } from "../core/facts/parser.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { isWithinScope } from "../core/security/scope.mjs";
import { sha1 } from "../core/util/hash.mjs";

const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, "eval", "snapshot-v2");
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const tasks = lines(join(dataset, "tasks.jsonl"));
const facts = lines(join(dataset, "facts.jsonl"));
const manifest = JSON.parse(readFileSync(join(dataset, "manifest.json"), "utf8"));
const scope = manifest.scopeUri;
const ids = (process.env.SELECTION_IDS ?? "V2-P028,V2-P033,V2-P035,V2-P036,V2-P046,V2-P047").split(",");
const ovConf = JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8"));
const config = normalizeConfig({
  mode: "active", scope: { project: "eval" }, retrieval: { route: "find", maxTopics: 5 },
  openviking: { apiKey: process.env.OPENVIKING_API_KEY || ovConf.api_key, timeoutMs: 15000 }, audit: { dir: "state/eval-audit" }
});
config.scope.scopeUri = scope;
const client = new OpenVikingClient(config, { redactor: null });
const factById = new Map(facts.map((f) => [f.id, f]));
const listItems = (p) => p?.result?.memories ?? p?.result?.items ?? p?.data?.item ?? p?.items ?? [];

function selectedIds(selection) {
  return [...new Set(selection.groups.flatMap((g) => g.facts.map((f) => f.id)))];
}

function traceFact(fact, { need, gate, selection, config }) {
  const covered = gate.covered.find((c) => c.fact.id === fact.id) ?? null;
  const rejected = gate.rejected.find((r) => r.fact.id === fact.id) ?? null;
  const grounding = assessGrounding({ need, fact });
  const relevance = bigramContainment(need.question ?? "", fact.statement ?? "");
  const rank = rankFact({ fact, need, config });
  const tokens = groupTokens([fact], config);
  const gapCoverage = covered?.confidence ?? 0;
  const scored = scoreGroup({ need, facts: [fact], gapCoverage, risk: 0, uniqueness: 1, config, decisionUtility: null });
  const chosen = selection.groups.flatMap((g) => g.facts).some((f) => f.id === fact.id);
  return {
    id: fact.id, nativeId: fact.nativeId, sourceUri: fact.sourceUri,
    statement: fact.statement,
    tags: fact.tags, answersGap: fact.answersGap, evidenceLevel: fact.evidenceLevel,
    rank: rank.score, rankComponents: rank.components,
    relevance: +relevance.toFixed(4),
    grounding,
    coverage: covered ? { ok: true, confidence: covered.confidence, method: covered.method } : { ok: false, reason: rejected?.reason ?? "not_in_gate", method: rejected?.method ?? null },
    tokens, value: scored, selected: chosen
  };
}

const out = [];
for (const id of ids) {
  const task = tasks.find((t) => t.id === id);
  if (!task) continue;
  const need = createNeed({
    id: "n-" + task.id, kind: task.needKind, question: task.question, entities: task.entities ?? [],
    gap: { type: task.gapType, description: task.gapType }, blocking: true, step: 1, scopeUri: scope
  });
  const payload = await client.find(buildQuery(need), { targetUri: scope, limit: 5, readContent: true, timeoutMs: 15000 });
  const items = listItems(payload).filter((it) => isWithinScope(String(it?.uri ?? ""), scope));
  const all = [];
  const seen = new Set();
  for (const item of items) {
    const text = String(item?.content ?? item?.abstract ?? "");
    const doc = parseTopicsDocument(text, { uri: String(item.uri), docRevision: sha1(text), scopeUri: scope });
    for (const fact of doc.facts ?? []) {
      if (seen.has(fact.id)) continue;
      seen.add(fact.id); all.push(fact);
    }
  }
  const graph = new FactGraph();
  for (const fact of all) graph.addFact(fact);
  const gate = necessityGate({ need, facts: all, config });
  const ranked64 = mergeRanked([], all, { max: 64, need, config });
  const selection = select({ needs: [need], candidatesFor: () => all, graph,
    runtimeFacts: { platform: process.platform, scopeUri: scope, knownFactIds: new Set() }, config });
  const selected = selectedIds(selection);
  const expected = task.expectedFacts.map((fid) => factById.get(fid)).filter(Boolean);
  const coveredSorted = [...gate.covered].sort((a, b) => (b.confidence - a.confidence) || (a.fact.statement.length - b.fact.statement.length));
  const seedRank = new Map(coveredSorted.map((c, i) => [c.fact.id, i + 1]));
  const traces = [];
  for (const fact of expected) {
    const trace = traceFact(fact, { need, gate, selection, config });
    trace.role = "expected"; trace.seedRank = seedRank.get(fact.id) ?? null;
    traces.push(trace);
  }
  for (const fid of selected) {
    if (expected.some((f) => f.id === fid)) continue;
    const fact = all.find((f) => f.id === fid);
    if (!fact) continue;
    const trace = traceFact(fact, { need, gate, selection, config });
    trace.role = "selected"; trace.seedRank = seedRank.get(fact.id) ?? null;
    traces.push(trace);
  }
  const expectedRejected = traces.find((t) => t.role === "expected" && !t.coverage.ok);
  out.push({
    id: task.id, question: task.question, gapType: task.gapType, entities: task.entities,
    expectedFacts: task.expectedFacts, selected, decision: selection.decision,
    topics: items.map((it) => it.uri), candidates: all.length, ranked64: ranked64.length,
    covered: gate.covered.length, rejected: gate.rejected.length,
    gateOk: gate.ok, selectionAbstained: selection.abstained, groups: selection.groups.map((g) => ({ need: g.need.id, facts: g.facts.map((f) => f.id), score: g.score })),
    expectedRejectedReason: expectedRejected?.coverage?.reason ?? null,
    seedCap: config.select.seedCap,
    topCovered: coveredSorted.slice(0, 8).map((c, i) => ({ rank: i + 1, id: c.fact.id, confidence: c.confidence, method: c.method, selected: selected.includes(c.fact.id), statement: c.fact.statement })),
    traces
  });
}
writeFileSync(join(root, "eval", "results", "selection-miss-trace.json"), JSON.stringify({ schemaVersion: 1, kind: "selection-miss-trace", generatedAt: new Date().toISOString(), ids, rows: out }, null, 2));
console.log(JSON.stringify(out.map((r) => ({ id: r.id, decision: r.decision, selected: r.selected, expectedRejectedReason: r.expectedRejectedReason, topCovered: r.topCovered.slice(0, 3).map((c) => c.id + ":" + c.confidence) })), null, 2));
