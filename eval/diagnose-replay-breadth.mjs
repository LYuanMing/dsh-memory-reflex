import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { createNeed } from "../core/need/model.mjs";
import { extractEntities, parseTopicsDocument } from "../core/facts/parser.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { select } from "../core/select/pipeline.mjs";
import { necessityGate } from "../core/select/necessity.mjs";
import { OpenVikingClient } from "../core/retrieval/client.mjs";
import { isWithinScope } from "../core/security/scope.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { sha1 } from "../core/util/hash.mjs";
const root = resolve(import.meta.dirname, "..");
const stride = Number(process.env.EVAL_BREADTH_STRIDE ?? 2);
const maxTopics = Number(process.env.EVAL_BREADTH_TOPICS ?? 14);
const resultName = process.env.EVAL_BREADTH_RESULT ?? "workload-breadth";
const report = JSON.parse(readFileSync(join(root, "eval", "results", "workload-replay.json"), "utf8"));
const abstains = [];
for (const s of report.sessions) for (const x of s.results || []) if (x.decision === "abstain") abstains.push({ project: s.project, ...x });
const sample = abstains.filter((_, i) => i % Math.max(1, stride) === 0);
const conf = JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8"));
const configs = new Map();
function configFor(project) {
  if (configs.has(project)) return configs.get(project);
  const c = normalizeConfig({ mode: "active", scope: { project }, retrieval: { route: "find", maxTopics }, openviking: { apiKey: conf.api_key, timeoutMs: 15000 }, audit: { dir: "state/eval-audit" } });
  c.scope.scopeUri = "viking://user/admin/memories/topics/" + project + "/";
  configs.set(project, c);
  return c;
}
let injected = 0; const out = []; const gateCounts = {}; let candidateBase = 0; let candidateBroad = 0;
for (const item of sample) {
  const config = configFor(item.project);
  const scope = config.scope.scopeUri;
  const need = createNeed({ id: "d", kind: item.kind, question: item.question, entities: extractEntities(item.question).slice(0, 8), gap: { type: item.gap, description: item.gap }, blocking: true, step: 1, scopeUri: scope });
  const client = new OpenVikingClient(config, { redactor: null });
  let payload;
  try { payload = await client.find(buildQuery(need), { targetUri: scope, limit: maxTopics, readContent: true, timeoutMs: 15000 }); } catch (e) { out.push({ ...item, error: String(e.message) }); continue; }
  const raw = payload?.result?.memories ?? [];
  const items = raw.filter((it) => isWithinScope(String(it?.uri ?? ""), scope));
  const candidates = []; const seen = new Set();
  for (const it of items) { const text = String(it.content ?? it.abstract ?? ""); const doc = parseTopicsDocument(text, { uri: String(it.uri), docRevision: sha1(text), scopeUri: scope }); for (const f of doc.facts ?? []) { if (!seen.has(f.id)) { seen.add(f.id); candidates.push(f); } } }
  const graph = new FactGraph(); for (const f of candidates) graph.addFact(f);
  const gate = candidates.length ? necessityGate({ need, facts: candidates, config }) : { ok: false, reason: "no_candidates" };
  const sel = select({ needs: [need], candidatesFor: () => candidates, graph, runtimeFacts: { platform: process.platform, scopeUri: scope, knownFactIds: new Set() }, config });
  if (sel.decision === "inject") injected++;
  gateCounts[gate.ok ? "ok" : gate.reason] = (gateCounts[gate.ok ? "ok" : gate.reason] || 0) + 1;
  candidateBase += item.candidates;
  candidateBroad += candidates.length;
  const chosen = sel.groups.flatMap((g) => g.facts);
  out.push({ project: item.project, rule: item.rule, class: item.messageClass ?? "tool", question: String(item.question).slice(0, 120), baseCandidates: item.candidates, broadCandidates: candidates.length, gate: gate.ok ? "ok" : gate.reason, decision: sel.decision, facts: chosen.length, statements: chosen.slice(0, 3).map((f) => String(f.statement).slice(0, 140)) });
}
const summary = {
  generatedAt: new Date().toISOString(),
  kind: "replay-breadth-diagnostic",
  source: "eval/results/workload-replay.json",
  stride, maxTopics,
  abstains: abstains.length, sampled: sample.length, injections: injected,
  gateCounts,
  candidateGrowth: candidateBase ? +(candidateBroad / candidateBase).toFixed(2) : null,
  note: "entities re-extracted from the stored 160-char question; not the original full-message entities",
  out
};
const jsonPath = join(root, "eval", "results", resultName + ".json");
writeFileSync(jsonPath, JSON.stringify(summary, null, 2), "utf8");
console.log(JSON.stringify({ jsonPath, abstains: abstains.length, sampled: sample.length, injections: injected, gateCounts, candidateGrowth: summary.candidateGrowth }, null, 1));
