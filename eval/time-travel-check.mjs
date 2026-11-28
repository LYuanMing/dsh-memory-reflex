import { readFileSync, writeFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { parseTopicsDocument } from "../core/facts/parser.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { select } from "../core/select/pipeline.mjs";
import { OpenVikingClient } from "../core/retrieval/client.mjs";
import { isWithinScope } from "../core/security/scope.mjs";
import { sha1 } from "../core/util/hash.mjs";

const root = resolve(import.meta.dirname, "..");
const data = JSON.parse(readFileSync(join(root, "eval", "results", "live-needs-retrieved.json"), "utf8"));
const sessions = new Map(data.sessions.map((s) => [s.session, s]));
const conf = JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8"));
const vikingRoot = process.env.OPENVIKING_DATA_ROOT ?? "D:/OpenVikingData/viking";
const injections = data.needs.filter((n) => n.retrieval?.decision === "inject");
const clients = new Map();
function configFor(project) {
  const c = normalizeConfig({ mode: "shadow", scope: { project }, retrieval: { route: "find", maxTopics: 5 }, openviking: { apiKey: conf.api_key, timeoutMs: 15000 }, audit: { dir: "state/eval-audit" } });
  c.scope.scopeUri = "viking://user/admin/memories/topics/" + project + "/";
  return c;
}
function clientFor(project) { if (!clients.has(project)) clients.set(project, new OpenVikingClient(configFor(project), { redactor: null })); return clients.get(project); }
const out = [];
for (const n of injections) {
  const session = sessions.get(n.session);
  const end = session?.endTime;
  const config = configFor(n.project);
  const scope = config.scope.scopeUri;
  const payload = await clientFor(n.project).find(n.retrieval.query, { targetUri: scope, limit: 5, readContent: true, timeoutMs: 20000 });
  const raw = payload?.result?.memories ?? payload?.result?.items ?? [];
  const kept = [];
  const dropped = [];
  const facts = [];
  const seen = new Set();
  for (const item of raw) {
    const uri = String(item.uri);
    if (!isWithinScope(uri, scope)) continue;
    let mtime = null;
    try { mtime = statSync(join(vikingRoot, "default", "user", "admin", "memories", "topics", n.project, basename(uri))).mtimeMs; } catch {}
    const entry = { uri, mtime, chars: String(item.content ?? "").length };
    if (end && mtime && mtime > end) { dropped.push(entry); continue; }
    kept.push(entry);
    const text = String(item.content ?? item.abstract ?? "");
    const doc = parseTopicsDocument(text, { uri, docRevision: sha1(text), scopeUri: scope });
    for (const f of doc.facts ?? []) { if (seen.has(f.id)) continue; seen.add(f.id); facts.push(f); }
  }
  const graph = new FactGraph();
  for (const f of facts) graph.addFact(f);
  let decision = "abstain", chosen = [];
  try {
    const sel = select({ needs: [n.need], candidatesFor: () => facts, graph, runtimeFacts: { platform: process.platform, scopeUri: scope, knownFactIds: new Set() }, config });
    decision = sel.decision;
    chosen = sel.groups.flatMap((g) => g.facts).map((f) => ({ id: f.nativeId, statement: String(f.statement).slice(0, 200) }));
  } catch {}
  out.push({ session: n.session, project: n.project, rule: n.need.ruleId, question: n.questionFull.slice(0, 100), sessionEnd: end, original: { decision: n.retrieval.decision, facts: n.retrieval.facts.map((f) => f.id) }, timeFiltered: { decision, facts: chosen }, kept: kept.length, dropped: dropped.length, droppedTopics: dropped.map((d) => ({ uri: d.uri, mtime: d.mtime })) });
}
const jsonPath = join(root, "eval", "results", "time-travel-check.json");
writeFileSync(jsonPath, JSON.stringify(out, null, 2), "utf8");
console.log(JSON.stringify({ jsonPath, total: out.length, survive: out.filter((o) => o.timeFiltered.decision === "inject").length, detail: out.map((o) => ({ session: o.session.slice(0, 14), rule: o.rule, kept: o.kept, dropped: o.dropped, before: o.original.facts, after: o.timeFiltered.facts.map((f) => f.id), decision: o.timeFiltered.decision })) }, null, 2));
