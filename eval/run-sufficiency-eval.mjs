import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { homedir } from "node:os";
import { normalizeConfig } from "../core/config/schema.mjs";
import { OpenVikingClient } from "../core/retrieval/client.mjs";
import { FactIndex } from "../core/retrieval/fact-index.mjs";
import { BgeEmbeddingClient } from "../core/retrieval/embedding.mjs";
import { parseTopicsDocument } from "../core/facts/parser.mjs";
import { summarizeByQuery, summarizeSufficiency } from "./lib/sufficiency.mjs";

const root = resolve(import.meta.dirname, "..");
const casesPath = resolve(root, process.env.SUFFICIENCY_CASES ?? "eval/sufficiency-cases.json");
const outPath = resolve(root, process.env.SUFFICIENCY_RESULT ?? "eval/results/sufficiency-20261201.json");
const topicsDir = process.env.TOPICS_DIR ?? "D:/OpenVikingData/viking/default/user/admin/memories/topics";
const scope = "viking://user/admin/memories/topics/";
const cases = JSON.parse(readFileSync(casesPath, "utf8")).cases;

function credential() {
  if (process.env.OPENVIKING_API_KEY) return process.env.OPENVIKING_API_KEY;
  try { return JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8")).api_key || ""; } catch { return ""; }
}
function walk(dir, acc = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p, acc);
    else if (entry.name.endsWith(".md") && !entry.name.startsWith(".")) acc.push(p);
  }
  return acc;
}
const docs = new Map();
for (const file of walk(topicsDir)) {
  const rel = relative(topicsDir, file).replace(/\\/g, "/");
  const text = readFileSync(file, "utf8");
  const uri = scope + rel;
  const parsed = parseTopicsDocument(text, { uri, docRevision: createHash("sha1").update(text).digest("hex"), scopeUri: scope });
  if (parsed.facts.length) docs.set(rel, { rel, uri, facts: parsed.facts });
}
const caseRel = [...new Set(cases.map((c) => c.topicRel))];
const selected = new Map(caseRel.map((rel) => [rel, docs.get(rel)]).filter(([, d]) => d));
const projects = [...new Set(caseRel.map((rel) => rel.split("/")[0]))];
for (const project of projects) {
  const pool = [...docs.keys()].filter((rel) => rel.startsWith(project + "/") && !selected.has(rel))
    .sort((a, b) => createHash("sha1").update(a).digest("hex").localeCompare(createHash("sha1").update(b).digest("hex")));
  for (const rel of pool.slice(0, 2)) selected.set(rel, docs.get(rel));
}
const corpusFacts = [...selected.values()].flatMap((d) => d.facts);
const embedder = new BgeEmbeddingClient({ provider: "ollama", baseUrl: process.env.OLLAMA_BASE_URL ?? "http://127.0.0.1:11434", model: process.env.EVAL_EMBED_MODEL ?? "bge-m3:latest", dimension: 1024, timeoutMs: 30000, batchSize: 16 });
const index = new FactIndex({ scopeUri: scope, embedder });
const buildStarted = Date.now();
const inserted = index.sync(corpusFacts);
const vectors = await index.ensureVectors();
const buildMs = Date.now() - buildStarted;

const base = normalizeConfig({ mode: "shadow", scope: { project: "eval" }, retrieval: { route: "find", maxTopics: 5 }, openviking: { apiKey: credential(), timeoutMs: 15000 }, audit: { dir: "state/suff" } });
const clients = new Map();
function clientFor(project) {
  if (!clients.has(project)) {
    const cfg = structuredClone(base);
    cfg.scope.scopeUri = scope + project + "/";
    clients.set(project, new OpenVikingClient(cfg, { redactor: null }));
  }
  return clients.get(project);
}
const listItems = (payload) => {
  const raw = payload?.result?.memories ?? payload?.result?.items ?? payload?.data?.item ?? payload?.items ?? [];
  return Array.isArray(raw) ? raw : [];
};
const rows = [];
for (const c of cases) {
  const project = c.topicRel.split("/")[0];
  const client = clientFor(project);
  const queries = [["claim", c.queryClaim], ["entity", c.queryEntity]].filter(([, q]) => q);
  for (const [queryKind, query] of queries) {
    let topicItems = []; let topicError = null;
    const topicStarted = Date.now();
    try {
      const payload = await client.find(query, { targetUri: scope + project + "/", limit: 5, readContent: false, timeoutMs: 15000 });
      topicItems = listItems(payload).map((it) => String(it?.uri ?? ""));
    } catch (error) { topicError = String(error?.message ?? error); }
    const topicMs = Date.now() - topicStarted;
    const topicHit = topicItems.some((uri) => uri.replace(/\/+$/, "") === c.topicUri.replace(/\/+$/, ""));
    const topicRow = { caseId: c.caseId, queryKind, mode: "topic5", topicHit, seedHit: topicHit, evidenceHit: topicHit, setHit: topicHit, seedOnly: false, evidenceOnly: false, evidenceRank: topicHit ? 1 : null, latencyMs: topicMs, topicError };
    rows.push(topicRow);
    for (const mode of ["bm25", "dense", "hybrid"]) {
      const started = Date.now();
      const result = await index.search({ query, mode, limit: 64 });
      const latencyMs = Date.now() - started;
      const ids = result.facts.map((f) => f.id);
      const seedHit = ids.includes(c.seed.id);
      const evidenceRanks = c.evidence.map((e) => ids.indexOf(e.id)).filter((i) => i >= 0).map((i) => i + 1);
      const evidenceHit = evidenceRanks.length === c.evidence.length;
      const setHit = seedHit && evidenceHit;
      rows.push({
        caseId: c.caseId, queryKind, mode,
        seedHit, evidenceHit, setHit,
        seedOnly: seedHit && !evidenceHit,
        evidenceOnly: !seedHit && evidenceHit,
        evidenceRank: evidenceRanks.length ? Math.min(...evidenceRanks) : null,
        latencyMs,
        denseUnavailable: result.denseUnavailable ?? null
      });
    }
    const hybridIds = rows.filter((r) => r.caseId === c.caseId && r.queryKind === queryKind && r.mode === "hybrid").at(-1);
    const unionSet = topicHit || Boolean(hybridIds?.setHit);
    rows.push({ caseId: c.caseId, queryKind, mode: "topic5+hybrid64", topicHit, seedHit: topicHit || Boolean(hybridIds?.seedHit), evidenceHit: topicHit || Boolean(hybridIds?.evidenceHit), setHit: unionSet, seedOnly: false, evidenceOnly: false, evidenceRank: unionSet ? 1 : null, latencyMs: topicMs + Number(hybridIds?.latencyMs ?? 0) });
  }
}

const summary = {
  schemaVersion: 1,
  kind: "sufficiency-eval-v1",
  generatedAt: new Date().toISOString(),
  cases: cases.length,
  corpus: { docs: selected.size, facts: corpusFacts.length, inserted: { inserted: inserted.inserted, updated: inserted.updated, revisionOnly: inserted.revisionOnly, unchanged: inserted.unchanged, rejected: inserted.rejected }, embedded: vectors.embedded, buildMs, scopeUri: scope },
  overall: summarizeSufficiency(rows),
  byQuery: summarizeByQuery(rows),
  rows
};
mkdirSync(resolve(outPath, ".."), { recursive: true });
writeFileSync(outPath, JSON.stringify(summary, null, 2) + "\n");
console.log(JSON.stringify({ cases: cases.length, corpus: summary.corpus, overall: summary.overall.modes, byQuery: Object.fromEntries(Object.entries(summary.byQuery).map(([k, v]) => [k, v.modes])) }, null, 1));
