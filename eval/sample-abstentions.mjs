import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { parseTopicsDocument } from "../core/facts/parser.mjs";
import { OpenVikingClient } from "../core/retrieval/client.mjs";
import { isWithinScope } from "../core/security/scope.mjs";
import { necessityGate } from "../core/select/necessity.mjs";
import { bigramContainment } from "../core/util/text.mjs";
import { sha1 } from "../core/util/hash.mjs";
import { loadFullScope } from "./lib/full-scope.mjs";

const root = resolve(import.meta.dirname, "..");
const conf = JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8"));
const data = JSON.parse(readFileSync(join(root, "eval", "results", "live-needs-retrieved.json"), "utf8"));
const abstain = data.needs.filter((n) => n.retrieval?.decision === "abstain");
const strata = [
  { project: "openviking", rule: "R1", cls: "human", n: 5 },
  { project: "openviking", rule: "R2", cls: "human", n: 3 },
  { project: "openviking", rule: "R3", cls: "tool", n: 3 },
  { project: "openviking", rule: "R12", cls: "delegated", n: 2 },
  { project: "openviking", rule: "R7", cls: "delegated", n: 2 },
  { project: "6tisch-parallel-join", rule: "R3", cls: "tool", n: 2 },
  { project: "6tisch-parallel-join", rule: "R2", cls: "delegated", n: 1 },
  { project: "sparklink-eval", rule: "R3", cls: "tool", n: 1 },
  { project: "sparklink-eval", rule: "R1", cls: "long_human", n: 1 }
];
function clsOf(n) { return n.messageClass ?? (n.stimulusType === "tool-result" ? "tool" : "?"); }
const picked = [];
for (const s of strata) {
  const pool = abstain.filter((n) => n.project === s.project && n.need.ruleId === s.rule && clsOf(n) === s.cls);
  if (!pool.length) { console.error("empty stratum", s); continue; }
  const stride = Math.max(1, Math.floor(pool.length / s.n));
  for (let i = 0; i < pool.length && picked.filter((p) => p.__stratum === JSON.stringify(s)).length < s.n; i += stride) {
    const item = { ...pool[i], __stratum: JSON.stringify(s) };
    if (!picked.some((p) => p.session === item.session && p.step === item.step && p.need.id === item.need.id)) picked.push(item);
  }
}
function configFor(project) {
  const c = normalizeConfig({ mode: "shadow", scope: { project }, retrieval: { route: "find", maxTopics: 5 }, openviking: { apiKey: conf.api_key, timeoutMs: 15000 }, audit: { dir: "state/eval-audit" } });
  c.scope.scopeUri = "viking://user/admin/memories/topics/" + project + "/";
  return c;
}
const clients = new Map();
const clientFor = (p) => { if (!clients.has(p)) clients.set(p, new OpenVikingClient(configFor(p), { redactor: null })); return clients.get(p); };
const fullScopes = new Map();
async function fullFor(project, scope) {
  if (!fullScopes.has(project)) fullScopes.set(project, await loadFullScope({ project, scope, client: clientFor(project) }));
  return fullScopes.get(project);
}
const out = [];
for (const row of picked) {
  const config = configFor(row.project);
  const scope = config.scope.scopeUri;
  const client = clientFor(row.project);
  const query = buildQuery(row.need);
  let payload = null;
  try { payload = await client.find(query, { targetUri: scope, limit: 5, readContent: true, timeoutMs: 20000 }); } catch {}
  const raw = payload?.result?.memories ?? payload?.result?.items ?? [];
  const candidates = [];
  const seen = new Set();
  for (const item of raw) {
    const uri = String(item.uri);
    if (!isWithinScope(uri, scope)) continue;
    const text = String(item.content ?? item.abstract ?? "");
    const doc = parseTopicsDocument(text, { uri, docRevision: sha1(text), scopeUri: scope });
    for (const f of doc.facts ?? []) { if (seen.has(f.id)) continue; seen.add(f.id); candidates.push(f); }
  }
  const gate = necessityGate({ need: row.need, facts: candidates, config });
  const full = await fullFor(row.project, scope);
  const fullGate = necessityGate({ need: row.need, facts: full.facts, config });
  const focus = String(row.need.entities?.[0] ?? "");
  const relevant = full.facts
    .filter((f) => !focus || String(f.statement).toLowerCase().includes(focus.toLowerCase()))
    .map((f) => ({ f, relevance: bigramContainment(row.need.question, f.statement) }))
    .sort((a, b) => b.relevance - a.relevance).slice(0, 6);
  out.push({
    session: row.session, project: row.project, rule: row.need.ruleId, class: clsOf(row), step: row.step, turn: row.turn,
    question: row.need.question, need: { kind: row.need.kind, gap: row.need.gap, entities: row.need.entities, blocking: row.need.blocking, source: row.need.source },
    stimulus: String(row.stimulusFull ?? "").slice(0, 1200),
    gate: { ok: gate.ok, reason: gate.reason, maxConfidence: gate.maxConfidence, rejected: (gate.rejected ?? []).slice(0, 8).map((r) => ({ id: r.fact.nativeId, reason: r.reason, statement: String(r.fact.statement).slice(0, 160) })) },
    candidates: candidates.length,
    topCandidates: candidates.map((f) => ({ f, r: bigramContainment(row.need.question, f.statement) })).sort((a, b) => b.r - a.r).slice(0, 8).map((x) => ({ id: x.f.nativeId, r: Number(x.r.toFixed(3)), statement: String(x.f.statement).slice(0, 260) })),
    fullScope: { facts: full.facts.length, topics: full.topics, gateOk: fullGate.ok, gateReason: fullGate.reason, covered: (fullGate.covered ?? []).slice(0, 4).map((c) => ({ id: c.fact.nativeId, method: c.method, confidence: c.confidence, statement: String(c.fact.statement).slice(0, 300) })) },
    related: relevant.map((x) => ({ id: x.f.nativeId, r: Number(x.relevance.toFixed(3)), statement: String(x.f.statement).slice(0, 260) }))
  });
}
mkdirSync(join(root, "eval", "review"), { recursive: true });
const jsonPath = join(root, "eval", "review", "abstention-samples.json");
writeFileSync(jsonPath, JSON.stringify(out, null, 2), "utf8");
const lines = ["# Abstention review samples", "", "Generated: " + new Date().toISOString(), "Samples: " + out.length, ""];
for (const [i, s] of out.entries()) {
  lines.push("## S" + String(i + 1).padStart(2, "0") + " — " + s.project + " · " + s.rule + " · " + s.class + " · " + s.session.slice(0, 18) + " step " + s.step, "");
  lines.push("- question: " + s.question.replace(/\n/g, " ").slice(0, 300));
  lines.push("- need: " + s.need.kind + " · gap " + s.need.gap.type + " · blocking " + s.need.blocking);
  lines.push("- entities: " + JSON.stringify(s.need.entities) + " · candidates " + s.candidates);
  lines.push("- gate: " + (s.gate.ok ? "ok" : s.gate.reason) + " · full-scope gate: " + (s.fullScope.gateOk ? "WOULD COVER" : s.fullScope.gateReason) + " (" + s.fullScope.facts + " facts / " + s.fullScope.topics + " topics)");
  lines.push("- stimulus: " + s.stimulus.replace(/\n/g, " ").slice(0, 500));
  lines.push("- top candidates:");
  for (const c of s.topCandidates) lines.push("  - " + c.id + " r=" + c.r + ": " + c.statement);
  if (s.fullScope.covered.length) {
    lines.push("- full-scope covered:");
    for (const c of s.fullScope.covered) lines.push("  - " + c.id + " " + c.method + " " + c.confidence + ": " + c.statement);
  }
  lines.push("- related in full scope:");
  for (const c of s.related) lines.push("  - " + c.id + " r=" + c.r + ": " + c.statement);
  lines.push("");
}
const mdPath = join(root, "docs", "evidence", "abstention-samples.md");
writeFileSync(mdPath, lines.join("\n"), "utf8");
console.log(JSON.stringify({ jsonPath, mdPath, samples: out.length, fullScope: [...fullScopes.entries()].map(([k, v]) => ({ project: k, facts: v.facts.length, topics: v.topics })) }, null, 2));
