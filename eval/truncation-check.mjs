import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { extractEntities, parseTopicsDocument } from "../core/facts/parser.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { select } from "../core/select/pipeline.mjs";
import { inferQuestionGap } from "../core/need/detector.mjs";
import { OpenVikingClient } from "../core/retrieval/client.mjs";
import { isWithinScope } from "../core/security/scope.mjs";
import { sha1 } from "../core/util/hash.mjs";

const root = resolve(import.meta.dirname, "..");
const data = JSON.parse(readFileSync(join(root, "eval", "results", "live-needs-retrieved.json"), "utf8"));
const conf = JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8"));
const userNeeds = data.needs.filter((n) => n.stimulusType === "user-message");
const stats = { total: userNeeds.length, over160: 0, cutQuestion: 0, gapChanged: 0, entitiesLost: 0, questionEndsMidSentence: 0 };
const examples = [];
for (const n of userNeeds) {
  const full = String(n.stimulusFull ?? "");
  const q = String(n.need.question ?? "");
  if (full.length > 160) stats.over160++;
  if (full.length > q.length) stats.cutQuestion++;
  const gFull = inferQuestionGap(full);
  if (gFull !== n.need.gap.type) stats.gapChanged++;
  const eFull = extractEntities(full);
  const eQ = extractEntities(q);
  if (eFull.some((e) => !eQ.includes(e))) stats.entitiesLost++;
  if (full.length > 160 && !/[。！？?!]\s*$/.test(q)) stats.questionEndsMidSentence++;
  if (examples.length < 12 && full.length > 160) {
    examples.push({ session: n.session, rule: n.need.ruleId, class: n.messageClass, fullChars: full.length, questionChars: q.length, question160: q, fullHead: full.slice(0, 400), tail: full.slice(-300), gapStored: n.need.gap.type, gapFull: gFull, entitiesStored: n.need.entities, entitiesFull: eFull.slice(0, 20) });
  }
}
function configFor(project) {
  const c = normalizeConfig({ mode: "shadow", scope: { project }, retrieval: { route: "find", maxTopics: 5 }, openviking: { apiKey: conf.api_key, timeoutMs: 15000 }, audit: { dir: "state/eval-audit" } });
  c.scope.scopeUri = "viking://user/admin/memories/topics/" + project + "/";
  return c;
}
const clients = new Map();
const clientFor = (p) => { if (!clients.has(p)) clients.set(p, new OpenVikingClient(configFor(p), { redactor: null })); return clients.get(p); };
async function evaluate(project, need) {
  const config = configFor(project);
  const scope = config.scope.scopeUri;
  const query = buildQuery(need);
  const payload = await clientFor(project).find(query, { targetUri: scope, limit: 5, readContent: true, timeoutMs: 20000 });
  const raw = payload?.result?.memories ?? payload?.result?.items ?? [];
  const facts = [];
  const seen = new Set();
  for (const item of raw) {
    const uri = String(item.uri);
    if (!isWithinScope(uri, scope)) continue;
    const text = String(item.content ?? item.abstract ?? "");
    const doc = parseTopicsDocument(text, { uri, docRevision: sha1(text), scopeUri: scope });
    for (const f of doc.facts ?? []) { if (seen.has(f.id)) continue; seen.add(f.id); facts.push(f); }
  }
  const graph = new FactGraph();
  for (const f of facts) graph.addFact(f);
  const sel = select({ needs: [need], candidatesFor: () => facts, graph, runtimeFacts: { platform: process.platform, scopeUri: scope, knownFactIds: new Set() }, config });
  return { query, candidates: facts.length, decision: sel.decision, facts: sel.groups.flatMap((g) => g.facts).map((f) => f.nativeId), ids: new Set(facts.map((f) => f.id)) };
}
const comparisons = [];
const candidates = data.needs.filter((n) => n.stimulusType === "user-message" && String(n.stimulusFull ?? "").length > 160).slice(0, 14);
for (const n of candidates) {
  const config = configFor(n.project);
  const fullNeed = { ...n.need, question: String(n.stimulusFull).slice(0, 1200), entities: extractEntities(String(n.stimulusFull)) };
  fullNeed.gap = { ...n.need.gap, type: inferQuestionGap(String(n.stimulusFull)) };
  const before = await evaluate(n.project, n.need);
  const after = await evaluate(n.project, fullNeed);
  const overlap = [...before.ids].filter((id) => after.ids.has(id)).length;
  comparisons.push({ session: n.session, rule: n.need.ruleId, class: n.messageClass, stored: { decision: before.decision, facts: before.facts, candidates: before.candidates, gap: n.need.gap.type }, full: { decision: after.decision, facts: after.facts, candidates: after.candidates, gap: fullNeed.gap.type, query: after.query.slice(0, 300) }, candidateOverlap: overlap });
}
const out = { generatedAt: new Date().toISOString(), stats, examples, comparisons };
const jsonPath = join(root, "eval", "results", "truncation-check.json");
writeFileSync(jsonPath, JSON.stringify(out, null, 2), "utf8");
console.log(JSON.stringify({ jsonPath, stats, comparisons: comparisons.map((c) => ({ session: c.session.slice(0, 14), rule: c.rule, before: c.stored.decision + ":" + c.stored.facts, after: c.full.decision + ":" + c.full.facts, overlap: c.candidateOverlap })) }, null, 2));
