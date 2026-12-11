import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { FactIndex } from "../core/retrieval/fact-index.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { extractEntities } from "../core/facts/parser.mjs";
import { bigramContainment } from "../core/util/text.mjs";
import { RollingCandidatePool } from "../core/session/candidate-pool.mjs";
import { assessGapCoverage } from "../core/select/necessity.mjs";
import { normalizeConfig } from "../core/config/schema.mjs";

const ROOT = "D:/OpenVikingData/dsh-memory-reflex";
const B = "D:/OpenVikingData/_work/reflex2-real-task/runs/reflex2-hi2821-1796907428838-e915cd29/stage";
const INDEX = "D:/OpenVikingData/_work/reflex2-real-task/reflex2-real-fact-index.json";
const OUT = path.join(ROOT, "docs/joint/j2/reflex2/REFLEX2_CANDIDATE_COVERAGE.json");
const audit = fs.readFileSync(path.join(B, "audit/decisions.jsonl"), "utf8").trim().split(/\r?\n/).map((l) => JSON.parse(l));
const pre = audit.find((row) => row.kind === "pre_step_decision" && (row.needs ?? []).length >= 7);
if (!pre) throw new Error("no pre_step_decision with needs");
const needs = pre.needs.map((n) => ({
  id: n.id, question: n.question, gap: { type: n.gap }, entities: extractEntities(n.question),
  structure: { focus: n.focus ?? null, requiredAttribute: n.requiredAttribute ?? n.gap }
}));
const rankings = new Map();
for (const row of audit.filter((r) => r.kind === "fact_ranking")) {
  if (!rankings.has(row.need) && Array.isArray(row.top)) rankings.set(row.need, row.top.map((t) => t.id));
}
const idx = new FactIndex({ scopeUri: "viking://user/admin/memories/topics/sparklink-eval/" });
idx.load(INDEX);
const byId = new Map(idx.registry.all().map((f) => [f.id, f]));
const KEY = /(反例|撤回|未验证|未证实|不能|无法|限制|仅当|前提|失败|不支持|冲突|否证|未知)/;
const perQuery = [];
const oldSet = new Set();
const newSet = new Set();
for (const need of needs) {
  const query = buildQuery(need, { decisionFrame: pre.decisionFrame });
  const result = await idx.search({ query, mode: "bm25", limit: 64, useEmbedding: false });
  const ids = result.facts.map((f) => f.id);
  const known = rankings.get(need.id) ?? [];
  const topMatch = known.length ? ids.slice(0, 3).filter((id) => known.includes(id)).length : null;
  for (const id of ids) oldSet.add(id);
  const head = ids.slice(0, 8);
  const tail = ids.slice(8);
  const keyIds = tail.filter((id) => KEY.test(String(byId.get(id)?.statement ?? "")));
  const gapIds = tail
    .filter((id) => !keyIds.includes(id) && (byId.get(id)?.answersGap ?? []).some((gap) => ["counterexample", "condition", "parameter"].includes(gap)))
    .slice(0, 8);
  const protectedIds = [...keyIds, ...gapIds];
  for (const id of [...head, ...protectedIds]) newSet.add(id);
  perQuery.push({ need: need.id, question: String(need.question).slice(0, 90), returned: ids.length, top3MatchWithRealRun: topMatch, head, protected: protectedIds });
}
const protectedSet = new Set(perQuery.flatMap((row) => row.protected));
const config = normalizeConfig({ mode: "active", scope: { project: "sparklink-eval", scopeUri: "viking://user/admin/memories/topics/sparklink-eval/" }, retrieval: { route: "find" } });
const protectedValue = [];
for (const id of protectedSet) {
  const fact = byId.get(id);
  if (!fact) continue;
  let valuable = false;
  let reason = null;
  for (const need of needs) {
    const coverage = assessGapCoverage({ need, facts: [fact], config });
    if (coverage.ok) { valuable = true; reason = "covers:" + need.id; break; }
  }
  if (!valuable) {
    const text = String(fact.statement ?? "").toLowerCase();
    const entity = (fact.entities ?? []).find((e) => text.includes(String(e).toLowerCase()));
    const lexical = Math.max(...needs.map((need) => bigramContainment(need.question ?? "", fact.statement ?? "")));
    if (entity && lexical >= 0.15) { valuable = true; reason = "lexical:" + lexical.toFixed(2); }
  }
  protectedValue.push({ id, nativeId: fact.nativeId ?? null, valuable, reason, statement: String(fact.statement).slice(0, 120) });
}
const protectedValuable = protectedValue.filter((row) => row.valuable).length;
const oldFacts = [...oldSet].map((id) => byId.get(id)).filter(Boolean);
const newFacts = [...newSet].map((id) => byId.get(id)).filter(Boolean);
const dropped = oldFacts.filter((f) => !newSet.has(f.id));
const keyDropped = dropped.filter((f) => KEY.test(f.statement));
const nearDup = keyDropped.filter((f) => newFacts.some((n) => n.id !== f.id && (n.nativeId === f.nativeId || bigramContainment(n.statement, f.statement) >= 0.6)));
const served = new Set(audit.filter((r) => r.kind === "reflex2_pool_served").flatMap((r) => r.facts ?? []));
const servedDropped = [...served].filter((id) => !newSet.has(id));
const pool = new RollingCandidatePool({ sessionId: "coverage", taskGeneration: 0 });
const firstBatch = [...perQuery[0].head, ...perQuery[0].protected].map((id) => byId.get(id)).filter(Boolean);
for (const fact of firstBatch) pool.add(fact, { needId: needs[0].id, step: 1, enforce: false });
pool.enforce(1);
const before = pool.stats();
const victim = firstBatch[0];
pool.mark(victim, "rejected", "coverage_probe");
const readded = pool.add(victim, { needId: needs[0].id, step: 3, enforce: true });
const events = pool.snapshotEvents(40);
const rejoin = {
  fact: victim.id, added: Boolean(readded), status: readded?.status ?? null,
  reopened: pool.stats().changes.reopened > 0,
  rejectedBeforeReadd: pool.get(victim)?.status === "retrieved",
  events: events.filter((row) => row.localFactId === victim.id).map((row) => row.action),
  changes: pool.stats().changes
};
const result = {
  schema: "reflex2.candidate-coverage-regression.v1",
  at: new Date().toISOString(),
  basis: "Offline replay of the real B-arm task events and the frozen 599-fact index. Not a new model run.",
  sourceRun: B,
  index: { path: INDEX, facts: idx.size, sha256: createHash("sha256").update(fs.readFileSync(INDEX)).digest("hex") },
  queries: perQuery,
  oldPool: { facts: oldFacts.length, added: oldFacts.length },
  newPool: { facts: newFacts.length, perBatchCap: 8 },
  retained: oldFacts.filter((f) => newSet.has(f.id)).length,
  dropped: dropped.length,
  keyTotal: oldFacts.filter((f) => KEY.test(f.statement)).length,
  keyDropped: keyDropped.length,
  keyRetained: oldFacts.filter((f) => KEY.test(f.statement) && newSet.has(f.id)).length,
  keyDroppedCoveredByNearDuplicate: nearDup.length,
  keyDroppedSamples: keyDropped.slice(0, 8).map((f) => ({ id: f.id, nativeId: f.nativeId, statement: String(f.statement).slice(0, 140) })),
  protectedValue: {
    total: protectedSet.size,
    valuable: protectedValuable,
    ratio: protectedSet.size ? Number((protectedValuable / protectedSet.size).toFixed(3)) : null,
    notValuable: protectedValue.filter((row) => !row.valuable).slice(0, 8)
  },
  servedFacts: [...served].length,
  servedDropped,
  rejoin,
  poolAfterProbe: { before, after: pool.stats() }
};
fs.writeFileSync(OUT, JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify({ queries: perQuery.length, old: oldFacts.length, new: newFacts.length, dropped: dropped.length, keyDropped: keyDropped.length, nearDup: nearDup.length, servedDropped, rejoin, out: OUT }, null, 1));
